import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { AuthStore } from '../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../shared/data/lookup.api';
import { AutocompleteComponent } from '../shared/ui/autocomplete';
import { ProblemNoteComponent } from '../shared/ui/problem-note';
import { dec, formatMoney, formatQty } from '../shared/util/decimal';
import { minutesTo } from './pos-orders';
import { FoodpandaDecideBody, FoodpandaLine, FoodpandaOrder, PosApi } from './pos.api';

export interface FoodpandaGroups {
  waiting: FoodpandaOrder[];
  cancelled: FoodpandaOrder[];
  /** Accepted: cooking, ready to hand over, or with an answer Foodpanda did not take. */
  accepted: FoodpandaOrder[];
}

/** What staff have to do with Foodpanda's orders; the order that runs out first comes first. */
export function groupFoodpanda(orders: FoodpandaOrder[]): FoodpandaGroups {
  const end = (o: FoodpandaOrder) => (o.expires_at ? new Date(o.expires_at).getTime() : Infinity);
  return {
    waiting: orders.filter((o) => o.status === 'waiting').sort((a, b) => (end(a) === end(b) ? 0 : end(a) - end(b))),
    cancelled: orders.filter((o) => o.status === 'cancelled' && o.unseen),
    accepted: orders.filter((o) => o.status === 'accepted'),
  };
}

/** How many of them need somebody now. */
export function foodpandaCount(orders: FoodpandaOrder[]): number {
  const g = groupFoodpanda(orders);
  return g.waiting.length + g.cancelled.length + g.accepted.filter((o) => o.told === 'failed' || !!o.ready_at).length;
}

/** Orders from Foodpanda: accept or refuse, say which item an unknown dish is, hand over, read a cancellation. */
@Component({
  selector: 'pos-foodpanda',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, AutocompleteComponent, ProblemNoteComponent],
  template: `
    <erp-problem-note [problem]="problem()" />
    @let g = groups();
    @for (o of g.cancelled; track o.id) {
      <article class="bad" data-fp-cancelled>
        <header><strong>{{ name(o) }}</strong> <b class="late">{{ 'pos.foodpanda.cancelled' | transloco }}</b></header>
        <p>{{ dishes(o) }}</p>
        @if (o.note) { <p>{{ o.note }}</p> }
        <div class="acts"><button type="button" class="pos-btn" [disabled]="busy()" (click)="seen(o)">{{ 'pos.foodpanda.read' | transloco }}</button></div>
      </article>
    }
    @for (o of g.waiting; track o.id) {
      @let left = o.expires_at ? minutes(o.expires_at) : null;
      <article class="new" data-fp-waiting>
        <header>
          <strong>{{ name(o) }}</strong>
          <span>{{ 'pos.foodpanda.kind.' + o.kind | transloco }}</span>
          @if (left !== null) {
            <b class="end" [class.late]="left < 3">{{ (left < 0 ? 'pos.foodpanda.expired' : 'pos.foodpanda.answerIn') | transloco: { n: left } }}</b>
          }
        </header>
        @if (o.test) { <p class="late">{{ 'pos.foodpanda.test' | transloco }}</p> }
        <ul>
          @for (l of o.lines; track $index) {
            <li>
              <span><b>{{ qty(l.qty) }}</b> × {{ l.name }} @if (l.detail) { <small>{{ l.detail }}</small> } @if (l.sold_out) { <b class="late">{{ 'pos.foodpanda.soldOut' | transloco }}</b> }</span>
              <span>{{ money(l.amount) }}</span>
            </li>
            @if (!l.item_id && canMatch()) {
              <li class="match">
                <span>{{ 'pos.foodpanda.which' | transloco: { name: l.name } }}</span>
                <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="null" (selectedChange)="match(l.remote_key, $event)" [placeholder]="'pos.foodpanda.findItem' | transloco" [ariaLabel]="'pos.foodpanda.which' | transloco: { name: l.name }" />
              </li>
            }
          }
        </ul>
        @if (o.comment) { <p><b>{{ o.comment }}</b></p> }
        <p class="small muted">{{ who(o) }}</p>
        <p><b>{{ money(o.total) }}</b> · {{ pays(o) | transloco: { amount: money(o.collect) } }} @if (o.wanted_at) { · {{ 'pos.foodpanda.wanted' | transloco: { time: time(o.wanted_at) } }} }</p>
        @if (o.note) { <p class="late">{{ o.note }}</p> }
        @if (refusing() === o.id) {
          <div class="refuse">
            <strong>{{ 'pos.foodpanda.why' | transloco }}</strong>
            <div class="picks">
              @for (r of o.reject_reasons; track r) {
                <button type="button" class="pos-btn" [class.primary]="reason() === r" [attr.aria-pressed]="reason() === r" (click)="reason.set(r)">{{ 'pos.foodpanda.reason.' + r | transloco }}</button>
              }
            </div>
            @if (reason() === 'ITEM_UNAVAILABLE') {
              @for (l of o.lines; track $index; let i = $index) {
                <label><input type="checkbox" [checked]="missing().includes(i)" (change)="toggle(i)" /> {{ l.name }}</label>
              }
              @if (canSoldOut()) {
                <label><input type="checkbox" [checked]="soldOut()" (change)="soldOut.set($any($event.target).checked)" /> {{ 'pos.foodpanda.markSoldOut' | transloco }}</label>
              }
            }
            <div class="acts">
              <button type="button" class="pos-btn" (click)="refusing.set('')">{{ 'pos.orders.back' | transloco }}</button>
              <button type="button" class="pos-btn primary" [disabled]="busy() || !reason() || (reason() === 'ITEM_UNAVAILABLE' && !missing().length)" (click)="refuse(o)">{{ 'pos.orders.reject' | transloco }}</button>
            </div>
          </div>
        } @else if (o.can_accept || o.can_reject) {
          <div class="acts">
            @if (o.can_reject) {
              <button type="button" class="pos-btn" [disabled]="busy()" (click)="startRefuse(o)">{{ 'pos.orders.reject' | transloco }}</button>
            }
            @if (o.can_accept) {
              <select class="pos-input" [value]="prep()" (change)="prep.set(+$any($event.target).value)" [attr.aria-label]="'pos.foodpanda.prep' | transloco">
                <option value="0">{{ 'pos.foodpanda.prepUsual' | transloco }}</option>
                @for (n of [10, 15, 20, 30, 45, 60]; track n) { <option [value]="n">{{ 'pos.kds.minutes' | transloco: { n } }}</option> }
              </select>
              <button type="button" class="pos-btn primary" [disabled]="busy()" (click)="accept(o)">{{ 'pos.orders.accept' | transloco }}</button>
            }
          </div>
        } @else {
          <p class="small muted">{{ 'pos.kds.othersDecide' | transloco }}</p>
        }
      </article>
    }
    @if (!waitingOnly()) {
      @for (o of g.accepted; track o.id) {
        <article [class.good]="o.ready_at" [class.bad]="o.told === 'failed'" data-fp-accepted>
          <header>
            <strong>{{ name(o) }}</strong>
            <span>{{ (o.ready_at ? 'pos.foodpanda.ready' : 'pos.orders.cooking') | transloco }}</span>
            @if (o.courier_at) { <b>{{ 'pos.foodpanda.courierHere' | transloco }}</b> }
          </header>
          <p>{{ dishes(o) }}</p>
          @if (dec(o.collect).gt(0)) { <p><b>{{ pays(o) | transloco: { amount: money(o.collect) } }}</b></p> }
          @if (o.note) { <p class="late">{{ o.note }}</p> }
          @if (o.told === 'failed') { <p class="late">{{ 'pos.foodpanda.notTold' | transloco: { why: o.told_error } }}</p> }
          <div class="acts">
            @if (o.told === 'failed' && canMatch()) {
              <button type="button" class="pos-btn" [disabled]="busy()" (click)="again(o)">{{ 'pos.foodpanda.sendAgain' | transloco }}</button>
            }
            @if (o.kind !== 'vendor_delivery') {
              <button type="button" class="pos-btn" [class.primary]="o.ready_at" [disabled]="busy()" (click)="handOver(o)">{{ 'pos.foodpanda.handedOver' | transloco }}</button>
            }
          </div>
        </article>
      }
    }
  `,
  styles: `
    article { padding: 10px 12px; margin-block-end: 8px; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface); }
    article.new { border-color: var(--brand-500); }
    article.good { border-color: var(--success); }
    article.bad { border-color: var(--danger); }
    header { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
    .end { margin-inline-start: auto; }
    .late { color: var(--danger); }
    p { margin: 4px 0 0; overflow-wrap: anywhere; }
    ul { list-style: none; margin: 6px 0; padding: 0; }
    li { display: flex; justify-content: space-between; gap: 12px; padding: 3px 0; }
    li small { display: block; color: var(--text-muted); }
    .match { display: grid; justify-content: stretch; padding: 8px; background: var(--warning-bg); border-radius: var(--r-md); }
    .picks { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
    .refuse label { display: flex; gap: 8px; align-items: center; min-block-size: 40px; }
    .acts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-block-start: 8px; }
    .acts select { inline-size: auto; }
  `,
})
export class PosFoodpandaComponent {
  private readonly api = inject(PosApi);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  readonly orders = input.required<FoodpandaOrder[]>();
  /** The kitchen sees accepted orders as its tickets. */
  readonly waitingOnly = input(false);
  /** Something changed: the page reads the orders again. */
  readonly changed = output<void>();

  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly money = formatMoney;
  protected readonly qty = formatQty;
  protected readonly dec = dec;
  protected readonly groups = computed(() => groupFoodpanda(this.orders()));
  protected readonly canMatch = computed(() => this.auth.can('pos.kitchen.accept') || this.auth.can('pos.foodpanda.manage'));
  protected readonly canSoldOut = computed(() => this.auth.can('pos.kitchen.sold_out'));
  protected readonly refusing = signal('');
  protected readonly reason = signal('');
  protected readonly missing = signal<number[]>([]);
  protected readonly soldOut = signal(false);
  protected readonly prep = signal(0);
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  private readonly now = signal(Date.now());

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 10_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected name(o: FoodpandaOrder): string {
    return `Foodpanda #${o.short_code || o.code}`;
  }

  protected who(o: FoodpandaOrder): string {
    return [o.customer, o.phone, o.address].filter(Boolean).join(' · ');
  }

  protected dishes(o: FoodpandaOrder): string {
    return o.lines.map((l: FoodpandaLine) => `${formatQty(l.qty)} × ${l.name}`).join(', ');
  }

  /** Who hands over money, and to whom. */
  protected pays(o: FoodpandaOrder): string {
    if (!dec(o.collect).gt(0)) return 'pos.foodpanda.pays.none';
    return o.kind === 'own_delivery' ? 'pos.foodpanda.pays.rider' : 'pos.foodpanda.pays.customer';
  }

  protected minutes(at: string): number {
    return minutesTo(at, this.now());
  }

  protected time(at: string): string {
    return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  protected startRefuse(o: FoodpandaOrder): void {
    this.reason.set('');
    this.missing.set(o.lines.flatMap((l, i) => (l.sold_out ? [i] : [])));
    this.soldOut.set(false);
    this.refusing.set(o.id);
  }

  protected toggle(i: number): void {
    this.missing.update((m) => (m.includes(i) ? m.filter((x) => x !== i) : [...m, i]));
  }

  protected async accept(o: FoodpandaOrder): Promise<void> {
    if (await this.decide(o, { action: 'accept', prep_minutes: this.prep() })) this.prep.set(0);
  }

  protected async refuse(o: FoodpandaOrder): Promise<void> {
    const items = this.reason() === 'ITEM_UNAVAILABLE';
    const body = { action: 'reject' as const, reason: this.reason(), lines: items ? this.missing() : [], sold_out: items && this.soldOut() };
    if (await this.decide(o, body)) this.refusing.set('');
  }

  private decide(o: FoodpandaOrder, body: FoodpandaDecideBody): Promise<boolean> {
    return this.run(() => firstValueFrom(this.api.decideFoodpanda(o.id, body)));
  }

  protected match(remoteKey: string, item: ItemRef | null): void {
    if (item) void this.run(() => firstValueFrom(this.api.matchFoodpanda(remoteKey, item.id)));
  }

  protected handOver(o: FoodpandaOrder): void {
    void this.run(() => firstValueFrom(this.api.foodpandaAction(o.id, 'handed-over')));
  }

  protected seen(o: FoodpandaOrder): void {
    void this.run(() => firstValueFrom(this.api.foodpandaAction(o.id, 'seen')));
  }

  protected again(o: FoodpandaOrder): void {
    void this.run(() => firstValueFrom(this.api.foodpandaAction(o.id, 'send-again')));
  }

  private async run(fn: () => Promise<unknown>): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.problem.set(null);
    try {
      await fn();
      return true;
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
      return false;
    } finally {
      this.busy.set(false);
      this.changed.emit();
    }
  }
}
