import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { AuthStore } from '../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import { IconComponent } from '../shared/ui/icon';
import { ProblemNoteComponent } from '../shared/ui/problem-note';
import { dec, formatQty } from '../shared/util/decimal';
import { PosFoodpandaComponent, groupFoodpanda } from './pos-foodpanda';
import { PosModalComponent } from './pos-modal';
import { PosReasonComponent, minutesTo } from './pos-orders';
import { FoodpandaOrder, KitchenStation, KitchenStatus, KitchenTicketLine, KitchenTicketRow, PosApi } from './pos.api';

const NEXT: Partial<Record<KitchenStatus, 'preparing' | 'ready' | 'served'>> = { new: 'preparing', preparing: 'ready', ready: 'served' };
const RANK: Record<KitchenStatus, number> = { new: 0, preparing: 1, ready: 2, served: 3, voided: 4 };

/** What a ticket's open dishes move to on Bump: the step after the least advanced one. */
export function bumpTarget(lines: KitchenTicketLine[]): 'preparing' | 'ready' | 'served' | null {
  const open = lines.filter((l) => l.status !== 'served' && l.status !== 'voided');
  if (!open.length) return null;
  const least = open.reduce((a, l) => (RANK[l.status] < RANK[a.status] ? l : a));
  return NEXT[least.status] ?? null;
}

/** Minutes since the ticket came in; amber from 10, red from 20. */
export function ageTone(createdAt: string, now: number): { min: number; tone: '' | 'warn' | 'late' } {
  const min = Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / 60000));
  return { min, tone: min >= 20 ? 'late' : min >= 10 ? 'warn' : '' };
}

/**
 * Kitchen Display (R4, ADR-0041): tickets as cards, oldest first, filtered by station. A tap on a dish moves it
 * one step (new → preparing → ready → served); Bump moves the whole ticket; Undo takes the last tap back. An order
 * that waits is accepted or refused first, by whoever its order type allows. Refreshes every 5 seconds.
 */
@Component({
  selector: 'erp-kds-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ProblemNoteComponent, IconComponent, PosModalComponent, PosReasonComponent, PosFoodpandaComponent],
  template: `
    <div class="kds">
      <header class="bar">
        <button type="button" class="tb" (click)="exit()" [attr.aria-label]="'pos.exit' | transloco" [title]="'pos.exit' | transloco"><erp-icon name="left" class="flip" /></button>
        <strong>{{ 'pos.kds.title' | transloco }}</strong>
        <div class="tabs" role="tablist">
          <button type="button" role="tab" class="st-tab" [attr.aria-selected]="station() === ''" (click)="pick('')">{{ 'pos.kds.all' | transloco }}</button>
          @for (s of stations(); track s.id) {
            <button type="button" role="tab" class="st-tab" [attr.aria-selected]="station() === s.id" (click)="pick(s.id)">{{ s.name }}</button>
          }
        </div>
        @if (canPrepare() && last().length) {
          <button type="button" class="st-tab" data-undo [disabled]="busy()" (click)="undo(last())"><erp-icon name="undo" /> {{ 'pos.kds.undo' | transloco }}</button>
        }
        <label class="small"><input type="checkbox" [checked]="showServed()" (change)="toggleServed()" /> {{ 'pos.kds.showServed' | transloco }}</label>
        <span class="open"><b>{{ openCount() }}</b> {{ 'pos.kds.open' | transloco }}</span>
      </header>
      <erp-problem-note [problem]="problem()" />
      @if (foodpanda().length) {
        <pos-foodpanda class="cards" [orders]="foodpanda()" [waitingOnly]="true" (changed)="load()" />
      }
      <main class="cards">
        @for (t of tickets(); track t.id) {
          @let age = ageOf(t);
          <article class="card" [class]="t.state === 'pending' ? (age.min >= t.alert_minutes ? 'late' : 'waiting') : age.tone">
            <header>
              <strong>#{{ t.ticket_no }}</strong>
              <span>{{ t.table_code ? ('pos.tables.table' | transloco: { code: t.table_code }) : t.label || ('pos.orderType.' + (t.order_type || 'takeaway') | transloco) }}</span>
              @if (t.state === 'pending') {
                <b>{{ 'pos.orders.waitingOne' | transloco }}</b>
              } @else if (t.due_at && open(t)) {
                @let m = due(t.due_at);
                <span class="small">{{ (m < 0 ? 'pos.orders.late' : 'pos.orders.due') | transloco: { n: abs(m) } }}</span>
              }
              <span class="age">{{ 'pos.kds.minutes' | transloco: { n: age.min } }}</span>
            </header>
            <ul>
              @for (l of t.lines; track l.id) {
                <li>
                  <button type="button" class="dish" [class]="l.status" [disabled]="!canPrepare() || busy() || t.state === 'pending' || l.status === 'served' || l.status === 'voided'" (click)="advance(l)">
                    <span class="q">{{ left(l) }}</span>
                    <span class="n">
                      {{ l.name }}
                      @if (l.reject_reason) {
                        <small>{{ l.reject_reason }}</small>
                      }
                      @if (l.detail) {
                        <small>{{ l.detail }}</small>
                      }
                      @if (station() === '' && l.station_name) {
                        <small class="muted">{{ l.station_name }}</small>
                      }
                    </span>
                    <span class="st">{{ (l.reject_reason ? 'pos.kds.refused' : 'pos.kds.status.' + l.status) | transloco }}</span>
                  </button>
                  @if (canPrepare() && l.status === 'served') {
                    <button type="button" class="side" [disabled]="busy()" (click)="undo([l.id])" [attr.aria-label]="'pos.kds.bringBack' | transloco: { item: l.name }"><erp-icon name="undo" /></button>
                  } @else if (t.can_reject && l.status !== 'voided') {
                    <button type="button" class="side" [disabled]="busy()" (click)="refusing.set({ ticket: t, line: l })" [attr.aria-label]="'pos.kds.cannotMake' | transloco: { item: l.name }"><erp-icon name="x" /></button>
                  }
                </li>
              }
            </ul>
            @if (t.state === 'pending') {
              <div class="decide">
                @if (t.can_reject) {
                  <button type="button" class="pos-btn" [disabled]="busy()" (click)="refusing.set({ ticket: t, line: null })">{{ 'pos.orders.reject' | transloco }}</button>
                }
                @if (t.can_accept) {
                  <button type="button" class="pos-btn primary" [disabled]="busy()" (click)="accept(t)">{{ 'pos.orders.accept' | transloco }}</button>
                }
                @if (!t.can_accept && !t.can_reject) {
                  <p class="small muted">{{ 'pos.kds.othersDecide' | transloco }}</p>
                }
              </div>
            } @else if (canPrepare() && bump(t); as next) {
              <button type="button" class="pos-btn primary bump" [disabled]="busy()" (click)="bumpTicket(t, next)">{{ 'pos.kds.bump.' + next | transloco }}</button>
            }
          </article>
        } @empty {
          <div class="empty"><erp-icon name="pot" [size]="32" /><p>{{ 'pos.kds.empty' | transloco }}</p></div>
        }
      </main>
    </div>
    @if (refusing(); as r) {
      <pos-modal [heading]="(r.line ? 'pos.kds.cannotMake' : 'pos.kds.refuseOrder') | transloco: { item: r.line?.name, no: r.ticket.ticket_no }" (closed)="refusing.set(null)">
        <erp-problem-note [problem]="problem()" />
        <pos-reason [reasons]="reasons()" [askSoldOut]="canSoldOut()" [busy]="busy()" [confirm]="'pos.orders.reject' | transloco" (chosen)="refuse($event)" />
      </pos-modal>
    }
  `,
  styles: `
    .kds { min-block-size: 100dvh; background: var(--bg); color: var(--text); }
    .bar { position: sticky; inset-block-start: 0; z-index: 2; display: flex; gap: 12px; align-items: center; min-block-size: 56px; padding: 6px 12px 6px 8px; background: var(--rail); color: var(--rail-ink); flex-wrap: wrap; }
    .bar strong { color: #fff; font-size: 15px; }
    .tb, .st-tab { min-block-size: 44px; min-inline-size: 44px; border: 0; border-radius: var(--r-md); background: transparent; color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
    .tb { display: grid; place-items: center; }
    .st-tab { padding-inline: 16px; }
    .st-tab:hover, .tb:hover, .st-tab[aria-selected='true'] { background: var(--rail-on); color: #fff; }
    .tabs { display: flex; gap: 4px; flex: 1; flex-wrap: wrap; }
    .bar label { display: flex; align-items: center; gap: 8px; min-block-size: 44px; }
    .open b { color: #fff; font-size: 20px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; padding: 16px; align-items: start; }
    .card { background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--r-lg); overflow: hidden; }
    .card header { display: flex; gap: 10px; align-items: baseline; padding: 10px 14px; background: var(--sunk); border-block-end: 1px solid var(--border); }
    .card header strong { font-size: 20px; }
    .age { margin-inline-start: auto; font-weight: 700; font-variant-numeric: tabular-nums; }
    .card.waiting { border-color: var(--brand-500); }
    .card.waiting header { background: var(--brand-50); color: var(--brand-600); }
    li { display: flex; align-items: stretch; }
    .side { flex: none; inline-size: 48px; border: 0; border-inline-start: 1px solid var(--border); background: transparent; color: var(--text-muted); display: grid; place-items: center; cursor: pointer; }
    .side:hover { background: var(--sunk); color: var(--text); }
    .decide { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 8px; padding: 8px; border-block-start: 1px solid var(--border); }
    .decide .pos-btn { min-block-size: 52px; }
    .card.warn { border-color: var(--warning); }
    .card.warn header { background: var(--warning-bg); color: var(--warning); }
    .card.late { border-color: var(--danger); }
    .card.late header { background: var(--danger); color: var(--surface); }
    ul { list-style: none; margin: 0; padding: 0; }
    li + li { border-block-start: 1px solid var(--border); }
    .dish { inline-size: 100%; min-block-size: 56px; display: flex; gap: 10px; align-items: flex-start; text-align: start; padding: 10px 14px; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; }
    .dish .q { font-weight: 700; min-inline-size: 1.6em; font-size: 20px; line-height: 1.2; }
    .dish .n { flex: 1; display: flex; flex-direction: column; font-size: 16px; font-weight: 600; }
    .dish small { font-weight: 400; font-size: 13px; }
    .dish .st { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 4px; background: var(--surface-2); color: var(--text-muted); }
    .dish.preparing .st { background: var(--warning-bg); color: var(--warning); }
    .dish.ready .st { background: var(--success-bg); color: var(--success); }
    .dish.served { opacity: 0.55; }
    .dish.voided { text-decoration: line-through; opacity: 0.5; }
    .bump { inline-size: 100%; border-radius: 0; min-block-size: 56px; font-size: 16px; }
    .empty { display: grid; justify-items: center; gap: 12px; padding: 18vh 16px; grid-column: 1 / -1; color: var(--text-muted); }
  `,
})
export class KdsPage {
  private readonly api = inject(PosApi);
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);

  protected readonly stations = signal<KitchenStation[]>([]);
  protected readonly station = signal('');
  protected readonly showServed = signal(false);
  protected readonly tickets = signal<KitchenTicketRow[]>([]);
  /** Foodpanda orders to answer, and cancelled ones nobody has read. */
  protected readonly foodpanda = signal<FoodpandaOrder[]>([]);
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly now = signal(Date.now());
  /** Dishes of the last tap, for Undo. */
  protected readonly last = signal<string[]>([]);
  protected readonly refusing = signal<{ ticket: KitchenTicketRow; line: KitchenTicketLine | null } | null>(null);
  protected readonly reasons = signal<string[]>([]);
  protected readonly canSoldOut = computed(() => this.auth.can('pos.kitchen.sold_out'));
  protected readonly abs = Math.abs;
  protected readonly canPrepare = computed(() => this.auth.can('pos.kitchen.prepare'));
  protected readonly openCount = computed(() => this.tickets().filter((t) => bumpTarget(t.lines)).length);
  protected readonly bump = (t: KitchenTicketRow) => bumpTarget(t.lines);

  constructor() {
    void firstValueFrom(this.api.orderSettings()).then((s) => this.reasons.set(s.reject_reasons), () => undefined);
    void this.loadStations();
    void this.load();
    const timer = setInterval(() => {
      this.now.set(Date.now());
      if (!this.busy()) void this.load();
    }, 5000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected ageOf(t: KitchenTicketRow) {
    return ageTone(t.created_at, this.now());
  }

  protected due(at: string): number {
    return minutesTo(at, this.now());
  }

  protected open(t: KitchenTicketRow): boolean {
    return !!bumpTarget(t.lines);
  }

  protected accept(t: KitchenTicketRow): Promise<boolean> {
    return this.run(() => firstValueFrom(this.api.decideTicket(t.id, { action: 'accept' })));
  }

  protected async refuse(v: { reason: string; soldOut: boolean }): Promise<void> {
    const r = this.refusing();
    if (!r) return;
    const body = { action: 'reject' as const, reason: v.reason, sold_out: v.soldOut, line_ids: r.line ? [r.line.id] : undefined };
    if (await this.run(() => firstValueFrom(this.api.decideTicket(r.ticket.id, body)))) this.refusing.set(null);
  }

  protected async undo(ids: string[]): Promise<void> {
    if (await this.run(() => firstValueFrom(this.api.recallKitchenLines(ids)))) this.last.set([]);
  }

  protected left(l: KitchenTicketLine): string {
    return formatQty(dec(l.qty).minus(dec(l.voided_qty || '0')).toString());
  }

  protected pick(id: string): void {
    this.station.set(id);
    void this.load();
  }

  protected toggleServed(): void {
    this.showServed.set(!this.showServed());
    void this.load();
  }

  private async loadStations(): Promise<void> {
    try {
      this.stations.set((await firstValueFrom(this.api.stations())).filter((s) => s.is_active));
    } catch {
      this.stations.set([]);
    }
  }

  async load(): Promise<void> {
    try {
      this.tickets.set(await firstValueFrom(this.api.kitchenTickets(this.station(), this.showServed())));
      this.problem.set(null);
      const g = groupFoodpanda((await firstValueFrom(this.api.orderBoard())).foodpanda ?? []);
      this.foodpanda.set([...g.cancelled, ...g.waiting]);
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
    }
  }

  protected async advance(l: KitchenTicketLine): Promise<void> {
    const next = NEXT[l.status];
    if (next) await this.move([l.id], next);
  }

  protected async bumpTicket(t: KitchenTicketRow, next: 'preparing' | 'ready' | 'served'): Promise<void> {
    const ids = t.lines.filter((l) => l.status !== 'voided' && RANK[l.status] < RANK[next]).map((l) => l.id);
    if (ids.length) await this.move(ids, next);
  }

  private async move(ids: string[], status: 'preparing' | 'ready' | 'served'): Promise<void> {
    if (await this.run(() => firstValueFrom(this.api.moveKitchenLines(ids, status)))) this.last.set(ids);
  }

  private async run(fn: () => Promise<unknown>): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    try {
      await fn();
      await this.load();
      return true;
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected exit(): void {
    void this.router.navigateByUrl('/home');
  }
}
