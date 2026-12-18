import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { packFor } from '../reports/report-packs';
import { ReportsApi } from '../reports/reports.api';
import { ChangeDetectionStrategy, Component, Injectable, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Observable, map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { CanDirective } from '../../core/permissions/can.directive';
import { LanguageService } from '../../core/i18n/language.service';
import { ThemeService } from '../../core/theme/theme.service';
import { CHART_COLORS, ChartComponent } from '../../shared/ui/chart';
import { ApiClient } from '../../core/http/api-client';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';
import { SalesDayRow, SalesHeatmap, heatmapOption, trendOption, trendPoints, weekdayNames } from './dashboard-charts';
import { loadState } from '../../shared/util/load';

/** Response of GET /dashboards/owner?from=&to= (docs/23 Scenario 9). All amounts are strings. */
export interface OwnerDashboard {
  from: string;
  to: string;
  purchases: string;
  sales: string;
  cogs: string;
  gross_profit: string;
  expenses: string;
  net_profit: string;
  cash_in_hand: string;
  bank_balance: string;
  receivable: string;
  payable: string;
  stock_value: string;
  overdue: { party_id: string; name: string; amount: string; days_overdue: number }[];
  top_profit: { item_id: string; name: string; profit: string }[];
  loss_making: { item_id: string; name: string; profit: string }[];
  alerts: { kind: string; message: string; route?: string }[];
}

@Injectable({ providedIn: 'root' })
class DashboardApi {
  private readonly api = inject(ApiClient);
  owner(from: string, to: string): Observable<OwnerDashboard> {
    return this.api.get<OwnerDashboard>('/dashboards/owner', { from, to }, { silent: true });
  }

  /** Sales per day of the period, in date order (reports.sales.view). */
  salesByDay(from: string, to: string): Observable<SalesDayRow[]> {
    return this.api.report<SalesDayRow>('/reports/sales/by/day', { from, to, limit: 400 }, { silent: true }).pipe(map((p) => p.data));
  }

  /** Sales by weekday and hour (reports.sales.view). */
  heatmap(from: string, to: string): Observable<SalesHeatmap> {
    return this.api.get<SalesHeatmap>('/reports/sales/heatmap', { from, to }, { silent: true });
  }
}

function monthRange(offset: number): { from: string; to: string; label: string } {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  const iso = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { from: iso(first), to: iso(last), label: first.toLocaleString(undefined, { month: 'long', year: 'numeric' }) };
}

@Component({
  selector: 'erp-dashboard-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CanDirective, MoneyPipe, ChartComponent, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Dashboard" [subtitle]="range().label">
      <button erp-button size="sm" type="button" (click)="offset.set(offset() - 1)" aria-label="Previous month">‹</button>
      <button erp-button size="sm" type="button" [disabled]="offset() === 0" (click)="offset.set(0)">This month</button>
      <button erp-button size="sm" type="button" [disabled]="offset() >= 0" (click)="offset.set(offset() + 1)" aria-label="Next month">›</button>
    </erp-page-header>

    @if (pack().length) {
      <erp-card title="Reports for your business">
        <nav class="pack" aria-label="Reports for your business">
          @for (r of pack(); track r.id) {
            <a erp-button size="sm" routerLink="/reports" [queryParams]="{ report: r.id }">{{ r.title }}</a>
          }
        </nav>
      </erp-card>
    }

    @if (state.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (state.loading() && !state.data()) {
      <div class="tiles">
        @for (i of [1, 2, 3, 4, 5, 6, 7, 8]; track i) {
          <erp-card><erp-skeleton [lines]="2" height="20px" /></erp-card>
        }
      </div>
    } @else if (state.data(); as d) {
      @if (isEmpty()) {
        <erp-card>
          <erp-empty-state title="No activity this month yet" message="Buy some stock or make your first sale and the numbers appear here.">
            <a *erpCan="'purchase.quick_purchase.create'" erp-button variant="primary" routerLink="/purchase/quick">Quick Purchase</a>
            <a *erpCan="'sales.quick_sale.post'" erp-button routerLink="/sales/quick">Quick Sale</a>
          </erp-empty-state>
        </erp-card>
      } @else {
        <section class="tiles" aria-label="Key figures">
          @for (t of tiles(); track t.label) {
            <erp-card>
              <p class="lbl">{{ t.label }}</p>
              <p class="val num" [class.neg]="t.negative" [class.pos]="t.positive">{{ t.value | money: 0 }}</p>
              @if (t.note) {
                <p class="note">{{ t.note }}</p>
              }
            </erp-card>
          }
        </section>

        @if (canSeeSales()) {
          <div class="charts">
            <erp-card title="Sales by day">
              @if (trend.error(); as e) {
                <p class="quiet">{{ e.title }}</p>
              } @else if (trend.loading() && !trend.data()) {
                <erp-skeleton [lines]="6" height="24px" />
              } @else if (trendPts().length) {
                <erp-chart [option]="trendOpt()" height="260px" [label]="'Sales by day, ' + range().label" />
                <details class="table-view">
                  <summary>Show as table</summary>
                  <table class="erp-table">
                    <thead>
                      <tr>
                        <th>Day</th>
                        <th class="num">Sales</th>
                        @if (hasProfit()) {
                          <th class="num">Profit</th>
                        }
                      </tr>
                    </thead>
                    <tbody>
                      @for (p of trendPts(); track p.day) {
                        <tr>
                          <td>{{ p.day }}</td>
                          <td class="num">{{ p.revenue | money }}</td>
                          @if (hasProfit()) {
                            <td class="num">{{ p.profit | money }}</td>
                          }
                        </tr>
                      }
                    </tbody>
                  </table>
                </details>
              }
            </erp-card>
            <erp-card title="When customers buy">
              @if (heat.error(); as e) {
                <p class="quiet">{{ e.title }}</p>
              } @else if (heat.loading() && !heat.data()) {
                <erp-skeleton [lines]="6" height="24px" />
              } @else if (heat.data()?.cells?.length) {
                <erp-chart [option]="heatOpt()" height="260px" [label]="'Sales by weekday and hour, ' + range().label" />
                @if (peakText(); as peak) {
                  <p class="note">Busiest: {{ peak }}</p>
                }
              } @else {
                <p class="quiet">No sales in this period.</p>
              }
            </erp-card>
          </div>
        }

        <div class="cols">
          <erp-card title="Overdue customers" [flush]="true">
            @if (d.overdue.length) {
              <table class="erp-table">
                <thead><tr><th>Customer</th><th class="num">Owes</th><th class="num">Days late</th></tr></thead>
                <tbody>
                  @for (o of d.overdue; track o.party_id) {
                    <tr>
                      <td><a [routerLink]="['/credit/customers', o.party_id]">{{ o.name }}</a></td>
                      <td class="num">{{ o.amount | money }}</td>
                      <td class="num"><erp-badge tone="danger">{{ o.days_overdue }} d</erp-badge></td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="quiet">Nobody is overdue.</p>
            }
          </erp-card>

          <erp-card title="Top-profit products" [flush]="true">
            @if (d.top_profit.length) {
              <table class="erp-table">
                <tbody>
                  @for (p of d.top_profit; track p.item_id) {
                    <tr>
                      <td><a [routerLink]="['/items', p.item_id, 'story']">{{ p.name }}</a></td>
                      <td class="num pos">{{ p.profit | money }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="quiet">No sales yet.</p>
            }
          </erp-card>

          <erp-card title="Loss-making products" [flush]="true">
            @if (d.loss_making.length) {
              <table class="erp-table">
                <tbody>
                  @for (p of d.loss_making; track p.item_id) {
                    <tr>
                      <td><a [routerLink]="['/items', p.item_id, 'story']">{{ p.name }}</a></td>
                      <td class="num neg">{{ p.profit | money }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="quiet">Nothing sold at a loss.</p>
            }
          </erp-card>

          <erp-card title="Alerts" [flush]="true">
            @if (d.alerts.length) {
              <ul class="alerts">
                @for (a of d.alerts; track $index) {
                  <li>
                    <erp-badge tone="warning">{{ a.kind }}</erp-badge>
                    @if (a.route) {
                      <a [routerLink]="a.route">{{ a.message }}</a>
                    } @else {
                      <span>{{ a.message }}</span>
                    }
                  </li>
                }
              </ul>
            } @else {
              <p class="quiet">No alerts.</p>
            }
          </erp-card>
        </div>
      }
    }
  `,
  styles: `
    .pack {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-2);
    }
    erp-card:has(.pack) {
      display: block;
      margin-bottom: var(--sp-4);
    }
    .tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
      gap: var(--sp-3);
      margin-bottom: var(--sp-4);
    }
    .lbl {
      margin: 0;
      color: var(--text-muted);
      font-size: 13px;
    }
    .val {
      margin: var(--sp-1) 0 0;
      font-size: 24px;
      line-height: 32px;
      font-weight: 600;
      text-align: start;
    }
    .note {
      margin: 0;
      font-size: 12px;
      color: var(--text-muted);
    }
    .pos {
      color: var(--success);
    }
    .neg {
      color: var(--danger);
    }
    .charts {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(380px, 1fr));
      gap: var(--sp-3);
      margin-bottom: var(--sp-4);
    }
    .table-view summary {
      cursor: pointer;
      color: var(--text-muted);
      font-size: 13px;
      margin-top: var(--sp-2);
    }
    .table-view table {
      margin-top: var(--sp-2);
    }
    .cols {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
      gap: var(--sp-3);
    }
    .quiet {
      margin: 0;
      padding: var(--sp-4);
      color: var(--text-muted);
    }
    .alerts {
      list-style: none;
      margin: 0;
      padding: var(--sp-2) var(--sp-4);
      display: grid;
      gap: var(--sp-2);
    }
    .alerts li {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
    }
    a {
      color: var(--brand-500);
    }
  `,
})
export class DashboardPage {
  private readonly api = inject(DashboardApi);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  private readonly theme = inject(ThemeService);
  private readonly language = inject(LanguageService);

  /** The template's report pack, limited to what the person may open (phase T). */
  private readonly catalog = toSignal(inject(ReportsApi).catalog().pipe(catchError(() => of([]))), { initialValue: [] });
  protected readonly pack = computed(() => packFor(this.ctx.industry(), this.catalog()));

  protected readonly offset = signal(0);
  protected readonly range = computed(() => monthRange(this.offset()));
  protected readonly state = loadState<OwnerDashboard>();
  protected readonly trend = loadState<SalesDayRow[]>();
  protected readonly heat = loadState<SalesHeatmap>();
  protected readonly canSeeSales = computed(() => this.auth.can('reports.sales.view'));

  private readonly colors = computed(() => CHART_COLORS[this.theme.mode()]);
  private readonly weekdays = computed(() => weekdayNames(this.language.lang()));
  protected readonly trendPts = computed(() => {
    const rows = this.trend.data();
    const r = this.range();
    return rows ? trendPoints(rows, r.from, r.to) : [];
  });
  protected readonly hasProfit = computed(() => this.trendPts().some((p) => p.profit !== null));
  protected readonly trendOpt = computed(() => trendOption(this.trendPts(), this.colors(), { rtl: this.language.rtl(), revenue: 'Sales', profit: 'Profit' }));
  protected readonly heatOpt = computed(() => heatmapOption(this.heat.data()?.cells ?? [], this.colors(), { rtl: this.language.rtl(), weekdays: this.weekdays() }));
  protected readonly peakText = computed(() => {
    const p = this.heat.data()?.peak;
    return p ? `${this.weekdays()[p.weekday - 1]} ${String(p.hour).padStart(2, '0')}:00 · ${formatMoney(p.revenue)}` : '';
  });

  protected readonly isEmpty = computed(() => {
    const d = this.state.data();
    return !!d && dec(d.sales).eq(0) && dec(d.purchases).eq(0) && dec(d.stock_value).eq(0) && dec(d.expenses).eq(0);
  });

  protected readonly tiles = computed(() => {
    const d = this.state.data();
    if (!d) return [];
    const net = dec(d.net_profit);
    return [
      { label: 'Total sales', value: d.sales },
      { label: 'Total purchases', value: d.purchases },
      { label: 'Gross profit', value: d.gross_profit, positive: dec(d.gross_profit).gt(0), negative: dec(d.gross_profit).lt(0) },
      { label: 'Expenses', value: d.expenses },
      { label: 'Net profit', value: d.net_profit, positive: net.gt(0), negative: net.lt(0), note: 'After rent, salaries and other expenses' },
      { label: 'Cash in hand', value: d.cash_in_hand },
      { label: 'Bank balance', value: d.bank_balance },
      { label: 'Customers owe', value: d.receivable, note: d.overdue.length ? `${d.overdue.length} overdue` : '' },
      { label: 'We owe vendors', value: d.payable },
      { label: 'Stock value', value: d.stock_value },
    ];
  });

  constructor() {
    // Reload when the month or the company changes.
    effect(() => {
      this.ctx.companyId();
      this.range();
      this.load();
    });
  }

  protected load(): void {
    const r = this.range();
    this.state.run(this.api.owner(r.from, r.to));
    if (this.canSeeSales()) {
      this.trend.run(this.api.salesByDay(r.from, r.to));
      this.heat.run(this.api.heatmap(r.from, r.to));
    }
  }
}
