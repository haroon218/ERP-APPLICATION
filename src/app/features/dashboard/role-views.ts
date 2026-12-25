import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { CanDirective } from '../../core/permissions/can.directive';
import { LookupApi } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { dec } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { AccountantDashboard, AgingTotals, CashierDashboard, DashboardApi, StorekeeperDashboard, storeTiles } from './dashboard.api';
import { TileGridComponent } from './tile-grid';

/** Money owed by age, as bars of one colour: the older the lower on the list. */
export function agingBars(t: AgingTotals): { label: string; value: string; share: number; late: boolean }[] {
  const rows = [
    { label: 'Not due yet', value: t.not_due },
    { label: '1 to 30 days late', value: t.d1_30 },
    { label: '31 to 60 days', value: t.d31_60 },
    { label: '61 to 90 days', value: t.d61_90 },
    { label: 'Over 90 days', value: t.d90_plus },
  ];
  const max = rows.reduce((m, r) => (dec(r.value).gt(m) ? dec(r.value) : m), dec('0'));
  return rows.map((r, i) => ({ ...r, late: i > 0 && dec(r.value).gt(0), share: max.gt(0) ? Math.max(0, Number(dec(r.value).div(max).times(100).toFixed(1))) : 0 }));
}

/** Accountant: money, what is owed both ways by age, and whether the books agree. */
@Component({
  selector: 'erp-accountant-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, BadgeComponent, CardComponent, ErrorStateComponent, SkeletonComponent, TileGridComponent],
  template: `
    @if (state.error(); as e) {
      <erp-error-state [problem]="e" (retry)="load()" />
    } @else if (state.data(); as d) {
      <div class="doc-stack">
        <erp-tile-grid [tiles]="d.tiles" />
        <div class="three">
          @for (a of ages(); track a.title) {
            <erp-card [title]="a.title">
              <a card-actions class="link" [routerLink]="'/accounts/aging'" [queryParams]="{ side: a.side }">By name</a>
              <ul class="bars">
                @for (b of a.bars; track b.label) {
                  <li>
                    <span>{{ b.label }}</span><span class="num">{{ b.value | money: 0 }}</span>
                    <i aria-hidden="true"><s [style.inline-size.%]="b.share"></s></i>
                  </li>
                }
              </ul>
            </erp-card>
          }
          <erp-card title="Do the books agree?" [flush]="true">
            <ul class="rows">
              @for (c of d.checks; track c.name) {
                <li>
                  <span class="grow">{{ c.message }}</span>
                  <erp-badge [tone]="c.ok ? 'success' : 'danger'">{{ c.ok ? 'Agrees' : (c.difference | money) + ' off' }}</erp-badge>
                </li>
              }
            </ul>
          </erp-card>
        </div>
      </div>
    } @else {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    }
  `,
  styles: `
    .three {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
      gap: var(--sp-4);
      align-items: start;
    }
    .link {
      color: var(--brand-500);
      font-size: 13px;
      font-weight: 550;
      text-decoration: none;
    }
    .grow {
      flex: 1;
    }
    .bars {
      list-style: none;
      display: grid;
      gap: 12px;
      margin: 0;
      padding: 0;
    }
    .bars li {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 4px;
    }
    .bars i {
      grid-column: 1 / -1;
      height: 6px;
      border-radius: 3px;
      background: var(--surface-2);
    }
    .bars s {
      display: block;
      height: 100%;
      border-radius: 3px;
      background: var(--brand-500);
    }
  `,
})
export class AccountantViewComponent {
  private readonly api = inject(DashboardApi);
  private readonly ctx = inject(ContextStore);
  protected readonly state = loadState<AccountantDashboard>();
  private readonly ar = loadState<AgingTotals>();
  private readonly ap = loadState<AgingTotals>();
  protected readonly ages = computed(() => [
    ...(this.ar.data() ? [{ title: 'Customers owe, by age', side: 'ar', bars: agingBars(this.ar.data()!) }] : []),
    ...(this.ap.data() ? [{ title: 'We owe vendors, by age', side: 'ap', bars: agingBars(this.ap.data()!) }] : []),
  ]);

  constructor() {
    effect(() => {
      this.ctx.companyId();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    const day = today();
    this.state.run(this.api.accountant(day));
    this.ar.run(this.api.aging('ar', day));
    this.ap.run(this.api.aging('ap', day));
  }
}

/** Storekeeper: what comes in, goes out and runs low, for one warehouse or all. */
@Component({
  selector: 'erp-store-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CardComponent, ErrorStateComponent, SelectComponent, SkeletonComponent, TileGridComponent],
  template: `
    @if (warehouses().length > 1) {
      <erp-select class="wh" [options]="options()" [value]="warehouse()" (valueChange)="warehouse.set($event ?? '')" ariaLabel="Warehouse" />
    }
    @if (state.error(); as e) {
      <erp-error-state [problem]="e" (retry)="load()" />
    } @else if (state.data(); as d) {
      <div class="doc-stack">
        <erp-tile-grid [tiles]="tiles()" />
        @if (d.workers.length) {
          <erp-card title="Tasks by worker" [flush]="true">
            <div class="scroll">
              <table class="erp-table">
                <thead><tr><th>Worker</th><th class="num">Waiting</th><th class="num">Started</th><th class="num">Done today</th></tr></thead>
                <tbody>
                  @for (w of d.workers; track w.user_id) {
                    <tr><td>{{ w.name }}</td><td class="num">{{ w.open }}</td><td class="num">{{ w.in_progress }}</td><td class="num">{{ w.done_today }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </erp-card>
        }
      </div>
    } @else {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    }
  `,
  styles: `
    .wh {
      max-width: 260px;
      margin-block-end: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
  `,
})
export class StoreViewComponent {
  private readonly api = inject(DashboardApi);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  protected readonly state = loadState<StorekeeperDashboard>();
  protected readonly warehouse = signal('');
  protected readonly warehouses = toSignal(inject(LookupApi).warehouses().pipe(catchError(() => of([]))), { initialValue: [] });
  protected readonly options = computed(() => [{ value: '', label: 'All warehouses' }, ...this.warehouses().map((w) => ({ value: w.id, label: w.name }))]);
  protected readonly tiles = computed(() => storeTiles(this.state.data()?.tiles ?? [], (p) => this.auth.can(p)));

  constructor() {
    effect(() => {
      this.ctx.companyId();
      this.warehouse();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.state.run(this.api.storekeeper(today(), this.warehouse() || null));
  }
}

/** Cashier: the open shift, what should be in the drawer, and the day so far. */
@Component({
  selector: 'erp-cashier-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CanDirective, MoneyPipe, QtyPipe, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, SkeletonComponent, TileGridComponent],
  template: `
    @if (state.error(); as e) {
      <erp-error-state [problem]="e" (retry)="load()" />
    } @else if (state.data(); as d) {
      <div class="doc-stack">
        <erp-tile-grid [tiles]="d.tiles" />
        @if (d.shift; as x) {
          <div class="two">
            <erp-card [title]="'Shift ' + x.shift_no + ' on ' + x.terminal_code">
              <erp-badge card-actions tone="success">Open</erp-badge>
              <dl class="totals">
                <dt>Cash at the start</dt><dd>{{ x.opening_float | money }}</dd>
                <dt>Cash sales</dt><dd>{{ x.cash_sales | money }}</dd>
                <dt>Cash put in</dt><dd>{{ x.cash_in | money }}</dd>
                <dt>Cash taken out</dt><dd>{{ x.cash_out | money }}</dd>
                <dt>Moved to the safe</dt><dd>{{ x.drops | money }}</dd>
                <dt class="grand">Should be in the drawer</dt><dd class="grand">{{ x.expected_cash | money }}</dd>
              </dl>
              <a erp-button variant="primary" class="go" routerLink="/pos"><erp-icon name="till" [size]="16" />Back to the till</a>
            </erp-card>
            <erp-card title="Paid by" subtitle="This shift" [flush]="true">
              <table class="erp-table">
                <thead><tr><th>Method</th><th class="num">Receipts</th><th class="num">Amount</th></tr></thead>
                <tbody>
                  @for (t of x.tenders ?? []; track t.method) {
                    <tr><td>{{ label(t.method) }}</td><td class="num">{{ t.count }}</td><td class="num">{{ t.amount | money }}</td></tr>
                  } @empty {
                    <tr><td colspan="3" class="muted">No sale yet.</td></tr>
                  }
                </tbody>
              </table>
            </erp-card>
            <erp-card title="Sold by category" subtitle="This shift" [flush]="true">
              <table class="erp-table">
                <thead><tr><th>Category</th><th class="num">Qty</th><th class="num">Sales</th></tr></thead>
                <tbody>
                  @for (c of x.categories ?? []; track c.category_id) {
                    <tr><td>{{ c.name }}</td><td class="num">{{ c.qty | qty }}</td><td class="num">{{ c.sales | money }}</td></tr>
                  } @empty {
                    <tr><td colspan="3" class="muted">No sale yet.</td></tr>
                  }
                </tbody>
              </table>
            </erp-card>
          </div>
        } @else {
          <erp-card>
            <erp-empty-state title="You have no open shift" message="Open the till and count the starting cash to begin selling.">
              <a *erpCan="'pos.shift.open'" erp-button variant="primary" routerLink="/pos">Open the till</a>
            </erp-empty-state>
          </erp-card>
        }
      </div>
    } @else {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    }
  `,
  styles: `
    .two {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
      gap: var(--sp-4);
      align-items: start;
    }
    .go {
      margin-block-start: var(--sp-4);
      width: 100%;
    }
  `,
})
export class CashierViewComponent {
  private readonly api = inject(DashboardApi);
  private readonly ctx = inject(ContextStore);
  protected readonly label = statusLabel;
  protected readonly state = loadState<CashierDashboard>();

  constructor() {
    effect(() => {
      this.ctx.companyId();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.state.run(this.api.cashier(today()));
  }
}
