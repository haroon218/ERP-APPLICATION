import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import { ProblemNoteComponent } from '../shared/ui/problem-note';
import { dec, formatMoney } from '../shared/util/decimal';
import { Delivery, DeliveryInput, DeliveryStatus, DeliveryZone, MenuCategory, MenuTile, PosApi, Rider } from './pos.api';

const money = (v: string | null | undefined): string => formatMoney(v ?? '0');

/**
 * The delivery details of an order (R3, ADR-0040): phone first (a known number fills the name, address
 * and zone from the last order), then the address, the zone (its charge goes on the bill) and,
 * optionally, the rider.
 */
@Component({
  selector: 'pos-delivery-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ProblemNoteComponent],
  template: `
    <div class="stack">
      <label>
        <span>{{ 'pos.delivery.phone' | transloco }}</span>
        <input class="pos-input" type="tel" autocomplete="off" [value]="phone()" (input)="phone.set($any($event.target).value)" (blur)="lookup()" (keydown.enter)="lookup()" />
      </label>
      @if (known(); as k) {
        <p class="muted small">{{ 'pos.delivery.known' | transloco: { n: k } }}</p>
      }
      <label>
        <span>{{ 'pos.delivery.name' | transloco }}</span>
        <input class="pos-input" type="text" [value]="name()" (input)="name.set($any($event.target).value)" />
      </label>
      <label>
        <span>{{ 'pos.delivery.address' | transloco }}</span>
        <textarea class="pos-input" rows="2" [value]="address()" (input)="address.set($any($event.target).value)"></textarea>
      </label>
      <label>
        <span>{{ 'pos.delivery.zone' | transloco }}</span>
        <select class="pos-input" [value]="zoneId()" (change)="zoneId.set($any($event.target).value)">
          <option value="">{{ 'pos.delivery.noZone' | transloco }}</option>
          @for (z of activeZones(); track z.id) {
            <option [value]="z.id">{{ z.name }} · {{ money(z.charge) }}{{ z.free_above ? ' · ' + ('pos.delivery.freeAbove' | transloco: { amount: money(z.free_above) }) : '' }}</option>
          }
        </select>
      </label>
      <label>
        <span>{{ 'pos.delivery.rider' | transloco }}</span>
        <select class="pos-input" [value]="riderId()" (change)="riderId.set($any($event.target).value)">
          <option value="">{{ 'pos.delivery.riderLater' | transloco }}</option>
          @for (r of activeRiders(); track r.id) {
            <option [value]="r.id">{{ r.name }}</option>
          }
        </select>
      </label>
      <label>
        <span>{{ 'pos.delivery.notes' | transloco }}</span>
        <input class="pos-input" type="text" [value]="notes()" (input)="notes.set($any($event.target).value)" />
      </label>
      <erp-problem-note [problem]="problem()" />
      <div class="pos-row">
        <button type="button" class="pos-btn primary" [disabled]="!phone().trim() || !address().trim()" (click)="save()">{{ 'pos.delivery.save' | transloco }}</button>
      </div>
    </div>
  `,
})
export class PosDeliveryFormComponent {
  private readonly api = inject(PosApi);
  readonly value = input<DeliveryInput | null>(null);
  readonly zones = input<DeliveryZone[]>([]);
  readonly riders = input<Rider[]>([]);
  readonly saved = output<DeliveryInput>();

  protected readonly phone = signal('');
  protected readonly name = signal('');
  protected readonly address = signal('');
  protected readonly zoneId = signal('');
  protected readonly riderId = signal('');
  protected readonly notes = signal('');
  protected readonly known = signal(0);
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly activeZones = computed(() => this.zones().filter((z) => z.is_active));
  protected readonly activeRiders = computed(() => this.riders().filter((r) => r.is_active));
  protected readonly money = money;
  private looked = '';

  constructor() {
    queueMicrotask(() => {
      const v = this.value();
      if (!v) return;
      this.phone.set(v.phone);
      this.name.set(v.customer_name ?? '');
      this.address.set(v.address);
      this.zoneId.set(v.zone_id ?? '');
      this.riderId.set(v.rider_id ?? '');
      this.notes.set(v.notes ?? '');
      this.looked = v.phone.trim();
    });
  }

  /** A number delivered to before fills in what the last order used (blank fields only). */
  protected async lookup(): Promise<void> {
    const p = this.phone().trim();
    if (!p || p === this.looked) return;
    this.looked = p;
    try {
      const l = await firstValueFrom(this.api.deliveryLookup(p));
      this.known.set(l.orders);
      if (!l.orders) return;
      if (!this.name().trim()) this.name.set(l.customer_name);
      if (!this.address().trim()) this.address.set(l.address);
      const NONE = '00000000-0000-0000-0000-000000000000';
      if (!this.zoneId() && l.zone_id !== NONE && this.activeZones().some((z) => z.id === l.zone_id)) this.zoneId.set(l.zone_id);
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
    }
  }

  protected save(): void {
    const phone = this.phone().trim();
    const address = this.address().trim();
    if (!phone || !address) return;
    this.saved.emit({
      phone,
      address,
      customer_name: this.name().trim() || undefined,
      zone_id: this.zoneId() || undefined,
      rider_id: this.riderId() || undefined,
      notes: this.notes().trim() || undefined,
    });
  }
}

/**
 * The delivery board at the till: orders preparing and out (send out with a rider, delivered, came
 * back), and the riders with the cash on delivery they hold, handed in to this till's drawer.
 */
@Component({
  selector: 'pos-delivery-board',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ProblemNoteComponent, DatePipe],
  template: `
    <div class="pos-row tabs" role="tablist">
      @for (t of tabs; track t) {
        <button type="button" role="tab" class="pos-btn" [class.primary]="tab() === t" [attr.aria-selected]="tab() === t" (click)="tab.set(t)">
          {{ 'pos.delivery.tab.' + t | transloco }} ({{ count(t) }})
        </button>
      }
    </div>
    <erp-problem-note [problem]="problem()" />
    @if (tab() === 'riders') {
      <table class="erp-table">
        <thead>
          <tr>
            <th>{{ 'pos.delivery.rider' | transloco }}</th>
            <th class="num">{{ 'pos.delivery.onRoad' | transloco }}</th>
            <th class="num">{{ 'pos.delivery.cashDue' | transloco }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          @for (r of riders(); track r.id) {
            <tr>
              <td>{{ r.name }} <span class="muted small">{{ r.phone }}</span></td>
              <td class="num">{{ r.out }}</td>
              <td class="num strong">{{ money(r.cash_due) }}</td>
              <td>
                @if (canDispatch()) {
                  <button type="button" class="pos-btn" [disabled]="busy() || !positive(r.cash_due)" (click)="settle(r)">{{ 'pos.delivery.settle' | transloco }}</button>
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="4" class="muted">{{ 'pos.delivery.noRiders' | transloco }}</td></tr>
          }
        </tbody>
      </table>
    } @else {
      <table class="erp-table">
        <thead>
          <tr>
            <th>{{ 'pos.delivery.order' | transloco }}</th>
            <th>{{ 'pos.delivery.customer' | transloco }}</th>
            <th class="num">{{ 'pos.total' | transloco }}</th>
            <th>{{ 'pos.delivery.rider' | transloco }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          @for (d of shown(); track d.id) {
            <tr>
              <td>
                <strong>{{ d.doc_no }}</strong>
                <div class="muted small">{{ d.created_at | date: 'shortTime' }} · {{ 'pos.delivery.status.' + d.status | transloco }}</div>
              </td>
              <td>
                {{ d.customer_name || '—' }} · {{ d.phone }}
                <div class="muted small">{{ d.address }}{{ d.zone_name ? ' · ' + d.zone_name : '' }}</div>
              </td>
              <td class="num">
                {{ money(d.total) }}
                @if (positive(d.cod_amount)) {
                  <div class="muted small">{{ 'pos.delivery.codShort' | transloco: { amount: money(d.cod_amount) } }}</div>
                }
              </td>
              <td>
                @if (d.status === 'preparing' && canDispatch()) {
                  <select class="pos-input compact" [value]="pick()[d.id] ?? riderOf(d)" (change)="setPick(d.id, $any($event.target).value)" [attr.aria-label]="'pos.delivery.rider' | transloco">
                    <option value="">—</option>
                    @for (r of activeRiders(); track r.id) {
                      <option [value]="r.id">{{ r.name }}</option>
                    }
                  </select>
                } @else {
                  {{ d.rider_name || '—' }}
                }
              </td>
              <td class="row-actions">
                @if (canDispatch()) {
                  @if (d.status === 'preparing') {
                    <button type="button" class="pos-btn primary" [disabled]="busy() || !(pick()[d.id] ?? riderOf(d))" (click)="act(d, 'dispatch')">{{ 'pos.delivery.dispatch' | transloco }}</button>
                  }
                  @if (d.status === 'out') {
                    <button type="button" class="pos-btn primary" [disabled]="busy()" (click)="act(d, 'delivered')">{{ 'pos.delivery.delivered' | transloco }}</button>
                  }
                  @if (d.status === 'preparing' || d.status === 'out') {
                    @if (returning() === d.id) {
                      <input class="pos-input compact" type="text" [placeholder]="'pos.delivery.reason' | transloco" [value]="reason()" (input)="reason.set($any($event.target).value)" (keydown.enter)="act(d, 'returned')" />
                      <button type="button" class="pos-btn danger" [disabled]="busy() || !reason().trim()" (click)="act(d, 'returned')">{{ 'pos.delivery.confirmReturn' | transloco }}</button>
                    } @else {
                      <button type="button" class="pos-btn" [disabled]="busy()" (click)="startReturn(d)">{{ 'pos.delivery.returned' | transloco }}</button>
                    }
                  }
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="5" class="muted">{{ 'pos.delivery.none' | transloco }}</td></tr>
          }
        </tbody>
      </table>
    }
  `,
  styles: `
    .tabs { margin-bottom: 10px; flex-wrap: wrap; }
    .row-actions { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  `,
})
export class PosDeliveryBoardComponent {
  private readonly api = inject(PosApi);
  readonly shiftId = input.required<string>();
  readonly canDispatch = input(false);
  /** A rider's cash went into the drawer. */
  readonly settled = output<{ rider: string; amount: string }>();
  /** A delivery came back and its receipt was voided. */
  readonly returned = output<Delivery>();

  protected readonly tabs = ['preparing', 'out', 'done', 'riders'] as const;
  protected readonly tab = signal<(typeof this.tabs)[number]>('preparing');
  protected readonly list = signal<Delivery[]>([]);
  protected readonly riders = signal<Rider[]>([]);
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly pick = signal<Record<string, string | undefined>>({});
  protected readonly returning = signal<string | null>(null);
  protected readonly reason = signal('');
  protected readonly activeRiders = computed(() => this.riders().filter((r) => r.is_active));
  protected readonly shown = computed(() => this.list().filter((d) => this.inTab(d.status, this.tab())));
  protected readonly money = money;
  protected readonly positive = (v: string | null | undefined): boolean => dec(v || '0').gt(0);

  constructor() {
    void this.load();
  }

  private inTab(s: DeliveryStatus, tab: string): boolean {
    return tab === 'done' ? s === 'delivered' || s === 'returned' : s === tab;
  }

  protected count(tab: string): number {
    return tab === 'riders' ? this.riders().length : this.list().filter((d) => this.inTab(d.status, tab)).length;
  }

  protected riderOf(d: Delivery): string {
    return d.rider_id && !/^0{8}-/.test(d.rider_id) ? d.rider_id : '';
  }

  protected setPick(id: string, rider: string): void {
    this.pick.update((p) => ({ ...p, [id]: rider }));
  }

  protected startReturn(d: Delivery): void {
    this.returning.set(d.id);
    this.reason.set('');
  }

  async load(): Promise<void> {
    try {
      const [list, riders] = await Promise.all([firstValueFrom(this.api.deliveries()), firstValueFrom(this.api.riders())]);
      this.list.set(list);
      this.riders.set(riders);
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
    }
  }

  protected async act(d: Delivery, action: 'dispatch' | 'delivered' | 'returned'): Promise<void> {
    if (this.busy()) return;
    if (action === 'returned' && !this.reason().trim()) return;
    this.busy.set(true);
    this.problem.set(null);
    try {
      const out = await firstValueFrom(
        this.api.moveDelivery(d.id, {
          action,
          rider_id: action === 'dispatch' ? (this.pick()[d.id] ?? this.riderOf(d)) || undefined : undefined,
          reason: action === 'returned' ? this.reason().trim() : undefined,
        }),
      );
      this.returning.set(null);
      if (action === 'returned') this.returned.emit(out);
      await this.load();
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected async settle(r: Rider): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.problem.set(null);
    try {
      const s = await firstValueFrom(this.api.settleRider(r.id, this.shiftId()));
      this.settled.emit({ rider: r.name, amount: s.amount });
      await this.load();
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
    } finally {
      this.busy.set(false);
    }
  }
}

/** The menu grid (restaurants): categories as tabs, deals first, a tap sells the dish. */
@Component({
  selector: 'pos-menu-grid',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <div class="cats" role="tablist">
      @for (c of tabs(); track c.id) {
        <button type="button" role="tab" [attr.aria-selected]="cat() === c.id" (click)="cat.set(c.id)">
          {{ c.id === 'deals' ? ('pos.menuGrid.deals' | transloco) : c.id === '' ? ('pos.menuGrid.all' | transloco) : c.name }}
        </button>
      }
      @if (canSoldOut()) {
        <button type="button" class="end" [attr.aria-pressed]="marking()" (click)="marking.set(!marking())">{{ (marking() ? 'pos.soldOut.done' : 'pos.soldOut.mark') | transloco }}</button>
      }
    </div>
    @if (marking()) {
      <p class="muted small hint">{{ 'pos.soldOut.hint' | transloco }}</p>
    }
    @if (problem()) {
      <p class="muted">{{ 'pos.searchOffline' | transloco }}</p>
    } @else {
      <div class="tiles">
        @for (t of shown(); track t.id) {
          @let n = counts()[t.id];
          @let gone = soldOut().includes(t.id);
          <button type="button" class="tile" [class.on]="n" [class.gone]="gone" [disabled]="gone && !marking()" (click)="marking() ? toggleSoldOut.emit({ id: t.id, name: t.name, soldOut: !gone }) : sell.emit(t.code)">
            <strong>{{ t.name }}</strong>
            <span class="code">{{ t.code }}</span>
            <span class="price">{{ gone ? ('pos.soldOut.label' | transloco) : money(t.sale_price) }}</span>
            @if (n) {
              <b class="n">{{ n }}</b>
            }
          </button>
        } @empty {
          <div class="none">
            <p class="muted">{{ (query().trim() ? 'pos.searchNone' : 'pos.menuGrid.empty') | transloco }}</p>
            @if (query().trim()) {
              <button type="button" class="pos-btn" (click)="more.emit()">{{ 'pos.searchTitle' | transloco }} <kbd>F3</kbd></button>
            }
          </div>
        }
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-block-size: 0; block-size: 100%; }
    .cats { display: flex; gap: 6px; overflow-x: auto; padding-block-end: 10px; flex: none; scrollbar-width: thin; }
    .cats button { flex: none; min-block-size: 44px; padding-inline: 16px; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface); color: var(--text-muted); font: inherit; font-weight: 550; cursor: pointer; }
    .cats button[aria-selected='true'] { background: var(--brand-50); border-color: var(--brand-500); color: var(--brand-600); }
    .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(148px, 1fr)); grid-auto-rows: minmax(96px, auto); gap: 8px; overflow: auto; align-content: start; flex: 1; min-block-size: 0; padding: 1px; }
    .tile { position: relative; display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--r-lg); background: var(--surface); color: var(--text); font: inherit; text-align: start; cursor: pointer; }
    .tile:hover { border-color: var(--brand-500); }
    .tile:active { background: var(--brand-50); }
    .tile.on { border-color: var(--brand-500); box-shadow: inset 0 0 0 1px var(--brand-500); }
    .tile.gone { opacity: 0.6; background: var(--sunk); }
    .tile.gone .price { color: var(--danger); }
    .tile:disabled { cursor: not-allowed; }
    .cats .end { margin-inline-start: auto; }
    .cats .end[aria-pressed='true'] { background: var(--warning-bg); border-color: var(--warning); color: var(--warning); }
    .hint { margin: 0 0 8px; }
    .tile strong { font-weight: 600; line-height: 1.3; padding-inline-end: 22px; overflow-wrap: anywhere; }
    .code { font-size: 12px; color: var(--text-muted); }
    .price { margin-block-start: auto; font-weight: 600; font-variant-numeric: tabular-nums; }
    .n { position: absolute; inset-block-start: 8px; inset-inline-end: 8px; min-inline-size: 22px; padding-inline: 5px; border-radius: 4px; background: var(--brand-500); color: var(--on-brand); font-size: 12px; line-height: 20px; text-align: center; }
    .none { grid-column: 1 / -1; display: grid; justify-items: center; gap: 12px; padding: 40px 16px; }
    @media (max-width: 900px) { .tiles { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); } }
  `,
})
export class PosMenuGridComponent {
  private readonly api = inject(PosApi);
  /** Item ids that are deals (shown first, in their own tab). */
  readonly deals = input<string[]>([]);
  /** Charge items (delivery zones, service charge) are not on the menu. */
  readonly hidden = input<string[]>([]);
  /** What is typed in the scan box: the tiles show only what matches it. */
  readonly query = input('');
  /** Quantity already in the cart, by item id. */
  readonly counts = input<Record<string, string>>({});
  /** Item ids not to sell now. */
  readonly soldOut = input<string[]>([]);
  readonly canSoldOut = input(false);
  readonly toggleSoldOut = output<{ id: string; name: string; soldOut: boolean }>();
  protected readonly marking = signal(false);
  readonly sell = output<string>();
  /** Search the whole item list. */
  readonly more = output<void>();

  protected readonly items = signal<MenuTile[]>([]);
  protected readonly cats = signal<MenuCategory[]>([]);
  protected readonly cat = signal('');
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly money = money;
  private readonly menuItems = computed(() => {
    const hide = new Set(this.hidden());
    const deals = new Set(this.deals());
    return this.items().filter((i) => !hide.has(i.id) && i.code !== 'SERVICE-CHARGE' && (deals.has(i.id) || dec(i.sale_price || '0').gt(0)));
  });
  protected readonly tabs = computed(() => {
    const used = new Set(this.menuItems().map((i) => i.category_id));
    const out: { id: string; name: string }[] = [];
    if (this.deals().length) out.push({ id: 'deals', name: '' });
    out.push({ id: '', name: '' });
    return out.concat(this.cats().filter((c) => used.has(c.id)));
  });
  protected readonly shown = computed(() => {
    const c = this.cat();
    const deals = new Set(this.deals());
    const list = this.menuItems();
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) return list.filter((i) => words.every((w) => `${i.name} ${i.code}`.toLowerCase().includes(w)));
    if (c === 'deals') return list.filter((i) => deals.has(i.id));
    const pick = c === '' ? list : list.filter((i) => i.category_id === c);
    return [...pick.filter((i) => deals.has(i.id)), ...pick.filter((i) => !deals.has(i.id))];
  });

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const [items, cats] = await Promise.all([firstValueFrom(this.api.menuTiles()), firstValueFrom(this.api.categories())]);
      this.items.set(items);
      this.cats.set(cats);
      if (this.deals().length) this.cat.set('deals');
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
    }
  }
}
