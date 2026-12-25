import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { LanguageService } from '../../core/i18n/language.service';
import { CanDirective } from '../../core/permissions/can.directive';
import { ThemeService } from '../../core/theme/theme.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, SkeletonComponent } from '../../shared/ui';
import { CHART_COLORS, ChartComponent } from '../../shared/ui/chart';
import { dec, formatMoney, percent } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { SalesDayRow, SalesHeatmap, heatmapOption, trendOption, trendPoints, weekdayNames } from './dashboard-charts';
import { DashboardApi, OwnerDashboard } from './dashboard.api';

/** Owner: the month's result, where the money is, what needs attention, and the sales behind it. */
@Component({
  selector: 'erp-owner-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CanDirective, MoneyPipe, ButtonComponent, CardComponent, ChartComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, SkeletonComponent],
  template: `
    @if (state.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    } @else if (isEmpty()) {
      <erp-card>
        <erp-empty-state title="No activity this month yet" message="Buy some stock or make your first sale and the numbers appear here.">
          <a *erpCan="'purchase.quick_purchase.create'" erp-button variant="primary" routerLink="/purchase/quick">Quick Purchase</a>
          <a *erpCan="'sales.quick_sale.post'" erp-button routerLink="/sales/quick">Quick Sale</a>
        </erp-empty-state>
      </erp-card>
    } @else {
      @let d = state.data()!;
      <section class="kpis" aria-label="Result of the month">
        @for (t of result(); track t.label) {
          <a [routerLink]="t.route" [queryParams]="t.query" [class.good]="t.sign > 0" [class.bad]="t.sign < 0">
            <b>{{ t.value | money: 0 }}</b><span>{{ t.label }}</span>
          </a>
        }
      </section>

      @if (d.alerts.length) {
        <section class="alerts" aria-label="Needs attention">
          @for (a of d.alerts; track $index) {
            <p>
              <erp-icon name="alert" [size]="16" /><span dir="auto">{{ grouped(a.message) }}</span>
              @if (a.route) {
                <a [routerLink]="a.route">Open</a>
              }
            </p>
          }
        </section>
      }

      <div class="doc-split">
        @if (canSeeSales()) {
          <erp-card title="Sales by day">
            @if (trend.error(); as e) {
              <p class="muted">{{ e.title }}</p>
            } @else if (trendPts().length) {
              <erp-chart [option]="trendOpt()" height="264px" [label]="'Sales by day, ' + from() + ' to ' + to()" />
              <details>
                <summary>Show as table</summary>
                <table class="erp-table">
                  <thead>
                    <tr><th>Day</th><th class="num">Sales</th>@if (hasProfit()) {<th class="num">Profit</th>}</tr>
                  </thead>
                  <tbody>
                    @for (p of trendPts(); track p.day) {
                      <tr><td>{{ p.day }}</td><td class="num">{{ p.revenue | money }}</td>@if (hasProfit()) {<td class="num">{{ p.profit | money }}</td>}</tr>
                    }
                  </tbody>
                </table>
              </details>
            } @else {
              <erp-skeleton [lines]="6" height="24px" />
            }
          </erp-card>
        }
        <erp-card title="Where the money is" [subtitle]="'On ' + lastDay()" [flush]="true">
          <ul class="rows">
            @for (m of money(); track m.label) {
              <li>
                <a class="grow" [routerLink]="m.route" [queryParams]="m.query">{{ m.label }}@if (m.note) {<small>{{ m.note }}</small>}</a>
                <b class="num">{{ m.value | money: 0 }}</b>
              </li>
            }
          </ul>
        </erp-card>
      </div>
      <ng-content />
      <div class="three">
        <erp-card title="Overdue customers" [flush]="true">
          <ul class="rows">
            @for (o of d.overdue; track o.party_id) {
              <li><a class="grow" [routerLink]="customer(o.party_id)">{{ o.name }}<small>{{ o.days_overdue }} days late</small></a><span class="num">{{ o.amount | money }}</span></li>
            } @empty {
              <li class="muted">Nobody is overdue.</li>
            }
          </ul>
        </erp-card>
        <erp-card title="Best products by profit" [flush]="true">
          <ul class="rows">
            @for (p of d.top_profit; track p.item_id) {
              <li><a class="grow" [routerLink]="['/items', p.item_id, 'story']">{{ p.name }}@if (share(p); as pct) {<small>{{ pct }}% of its sales</small>}</a><span class="num">{{ p.profit | money }}</span></li>
            } @empty {
              <li class="muted">No sales yet.</li>
            }
          </ul>
        </erp-card>
        @if (d.loss_making.length) {
          <erp-card title="Sold at a loss" [flush]="true">
            <ul class="rows">
              @for (p of d.loss_making; track p.item_id) {
                <li><a class="grow" [routerLink]="['/items', p.item_id, 'story']">{{ p.name }}</a><span class="num bad">{{ p.profit | money }}</span></li>
              }
            </ul>
          </erp-card>
        }
        @if (heat.data()?.cells?.length) {
          <erp-card title="When customers buy" [subtitle]="peakText()">
            <erp-chart [option]="heatOpt()" height="236px" [label]="'Sales by weekday and hour. ' + peakText()" />
          </erp-card>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--sp-4);
    }
    .kpis {
      margin: 0;
    }
    .alerts {
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
      background: var(--warning-bg);
      color: var(--warning);
    }
    .alerts p {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 0;
      padding: 9px 16px;
    }
    .alerts a {
      margin-inline-start: auto;
      color: inherit;
      font-weight: 600;
    }
    .three {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
      gap: var(--sp-4);
      align-items: start;
    }
    .rows li {
      min-height: 44px;
      padding-block: 7px;
    }
    .rows a {
      display: grid;
      min-width: 0;
      color: inherit;
      font-weight: 550;
      text-decoration: none;
      overflow-wrap: anywhere;
    }
    .rows a:hover {
      color: var(--brand-500);
    }
    .grow {
      flex: 1;
    }
    .rows b {
      font-weight: 600;
      font-size: 15px;
    }
    small {
      font-size: 12.5px;
      font-weight: 400;
      color: var(--text-muted);
    }
    .bad {
      color: var(--danger);
    }
    summary {
      cursor: pointer;
      color: var(--text-muted);
      font-size: 13px;
    }
  `,
})
export class OwnerViewComponent {
  readonly from = input.required<string>();
  readonly to = input.required<string>();

  private readonly api = inject(DashboardApi);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  private readonly theme = inject(ThemeService);
  private readonly language = inject(LanguageService);

  protected readonly state = loadState<OwnerDashboard>();
  protected readonly trend = loadState<SalesDayRow[]>();
  protected readonly heat = loadState<SalesHeatmap>();
  protected readonly canSeeSales = computed(() => this.auth.can('reports.sales.view'));

  /** The month's last day, or today while the month runs: days to come are not zero sales. */
  protected readonly lastDay = computed(() => (this.to() > today() ? today() : this.to()));

  private readonly colors = computed(() => CHART_COLORS[this.theme.mode()]);
  private readonly weekdays = computed(() => weekdayNames(this.language.lang()));
  protected readonly trendPts = computed(() => {
    const rows = this.trend.data();
    return rows ? trendPoints(rows, this.from(), this.lastDay()) : [];
  });
  protected readonly hasProfit = computed(() => this.trendPts().some((p) => p.profit !== null));
  protected readonly trendOpt = computed(() => trendOption(this.trendPts(), this.colors(), { rtl: this.language.rtl(), revenue: 'Sales', profit: 'Profit' }));
  protected readonly heatOpt = computed(() => heatmapOption(this.heat.data()?.cells ?? [], this.colors(), { rtl: this.language.rtl(), weekdays: this.weekdays() }));
  protected readonly peakText = computed(() => {
    const p = this.heat.data()?.peak;
    return p ? `Busiest: ${this.weekdays()[p.weekday - 1]} ${String(p.hour).padStart(2, '0')}:00, ${formatMoney(p.revenue, 0)}` : '';
  });

  protected readonly isEmpty = computed(() => {
    const d = this.state.data();
    return !!d && [d.sales, d.purchases, d.stock_value, d.expenses, d.cash_in_hand, d.bank_balance].every((v) => dec(v).eq(0));
  });

  protected readonly result = computed(() => {
    const d = this.state.data();
    if (!d) return [];
    const period = { from: d.from, to: d.to };
    const pl = this.auth.can('reports.acct.view') ? { route: '/accounts/statements', query: { tab: 'pl', ...period } } : { route: '/reports', query: undefined };
    const sign = (v: string) => (dec(v).gt(0) ? 1 : dec(v).lt(0) ? -1 : 0);
    return [
      { label: 'Sales', value: d.sales, sign: 0, ...pl },
      { label: 'Purchases', value: d.purchases, sign: 0, route: '/reports', query: { report: 'purchases.by_vendor', ...period } },
      { label: 'Gross profit', value: d.gross_profit, sign: sign(d.gross_profit), ...pl },
      { label: 'Expenses', value: d.expenses, sign: 0, ...pl },
      { label: 'Net profit', value: d.net_profit, sign: sign(d.net_profit), ...pl },
    ];
  });

  protected readonly money = computed(() => {
    const d = this.state.data();
    if (!d) return [];
    const books = this.auth.can('acct.bank_account.view');
    return [
      { label: 'Cash in hand', value: d.cash_in_hand, note: '', route: books ? '/accounts/bank' : null, query: undefined },
      { label: 'In the bank', value: d.bank_balance, note: '', route: books ? '/accounts/bank' : null, query: undefined },
      { label: 'Customers owe', value: d.receivable, note: dec(d.overdue_amount ?? '0').gt(0) ? `${formatMoney(d.overdue_amount!, 0)} overdue` : '', route: this.auth.can('reports.acct.view') ? '/accounts/aging' : null, query: { side: 'ar' } },
      { label: 'We owe vendors', value: d.payable, note: '', route: this.auth.can('reports.acct.view') ? '/accounts/aging' : null, query: { side: 'ap' } },
      { label: 'Stock at cost', value: d.stock_value, note: d.low_stock_count ? `${d.low_stock_count} items low` : '', route: this.auth.can('reports.inventory.view') ? '/inventory/stock' : null, query: undefined },
    ];
  });

  constructor() {
    // Reload when the month or the company changes.
    effect(() => {
      this.ctx.companyId();
      this.from();
      this.to();
      untracked(() => this.load());
    });
  }

  /** The khata belongs to the Credit module; without it the customer card opens. */
  protected customer(id: string): string[] {
    return this.auth.can('reports.credit.view') ? ['/credit/customers', id] : ['/parties/customers', id];
  }

  /** Amounts in an alert come ungrouped. */
  protected grouped(text: string): string {
    return text.replace(/\b\d{4,}\.\d+/g, (n) => formatMoney(n));
  }

  protected share(p: { profit: string; revenue?: string }): string {
    return p.revenue && dec(p.revenue).gt(0) ? percent(p.profit, p.revenue, 0) : '';
  }

  protected load(): void {
    const [from, to] = [this.from(), this.to()];
    this.state.run(this.api.owner(from, to));
    if (this.canSeeSales()) {
      this.trend.run(this.api.salesByDay(from, to));
      this.heat.run(this.api.heatmap(from, to));
    }
  }
}
