import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Query } from '../../core/http/api-client';
import { formatMoney, formatQty } from '../../shared/util/decimal';
import { Drill } from '../reports/report-links';
import { SalesDayRow, SalesHeatmap } from './dashboard-charts';

/** Response of GET /dashboards/owner?from=&to= (docs/23 Scenario 9). All amounts are strings. */
export interface OwnerDashboard {
  from: string;
  to: string;
  purchases: string;
  sales: string;
  cogs: string;
  gross_profit: string;
  other_income?: string;
  expenses: string;
  net_profit: string;
  cash_in_hand: string;
  bank_balance: string;
  receivable: string;
  payable: string;
  stock_value: string;
  overdue_count?: number;
  overdue_amount?: string;
  low_stock_count?: number;
  overdue: { party_id: string; name: string; amount: string; days_overdue: number }[];
  top_profit: { item_id: string; name: string; profit: string; revenue?: string }[];
  loss_making: { item_id: string; name: string; profit: string; revenue?: string }[];
  alerts: { kind: string; message: string; route?: string }[];
}

/** One figure of a role dashboard (reports.Tile). `drill` is missing when the person may not open the report. */
export interface Tile {
  key: string;
  label: string;
  kind: 'count' | 'money' | 'pct';
  value: string;
  note?: string;
  alert?: boolean;
  drill?: Drill | null;
}

/** The X report of the cashier's open shift, as far as the dashboard shows it. */
export interface ShiftReport {
  shift_no: number;
  terminal_code: string;
  business_date: string;
  opened_at: string;
  receipts: number;
  net_sales: string;
  returns_total: string;
  opening_float: string;
  cash_sales: string;
  cash_in: string;
  cash_out: string;
  drops: string;
  expected_cash: string;
  tenders: { method: string; count: number; amount: string }[] | null;
  categories: { category_id: string; name: string; qty: string; sales: string }[] | null;
}

export interface CashierDashboard {
  date: string;
  shift: ShiftReport | null;
  tiles: Tile[];
}

export interface StorekeeperDashboard {
  date: string;
  warehouse_id: string | null;
  tiles: Tile[];
  workers: { user_id: string; name: string; open: number; in_progress: number; done_today: number }[];
}

export interface BookCheck {
  name: string;
  ok: boolean;
  expected: string;
  actual: string;
  difference: string;
  message: string;
}

export interface AccountantDashboard {
  as_of: string;
  tiles: Tile[];
  checks: BookCheck[];
}

export interface AgingTotals {
  not_due: string;
  d1_30: string;
  d31_60: string;
  d61_90: string;
  d90_plus: string;
  credits: string;
  total: string;
}

/** Text of a tile's figure. A share comes without its sign. */
export function tileText(t: Pick<Tile, 'kind' | 'value'>): string {
  if (t.kind === 'money') return formatMoney(t.value, 0);
  return t.kind === 'pct' ? `${formatQty(t.value, 1)}%` : formatQty(t.value, 0);
}

export type DashboardView = 'owner' | 'accountant' | 'storekeeper' | 'cashier';

/** The dashboards of the backend with the permission each asks for, in the order a person gets them. */
export const VIEWS: { id: DashboardView; label: string; permission: string }[] = [
  { id: 'owner', label: 'Business', permission: 'reports.exec.view' },
  { id: 'accountant', label: 'Accounts', permission: 'reports.acct.view' },
  { id: 'storekeeper', label: 'Store', permission: 'reports.inventory.view' },
  { id: 'cashier', label: 'Till', permission: 'reports.pos.view' },
];

/** The dashboards a person may open; the first one is theirs. */
export function viewsFor(can: (p: string) => boolean): typeof VIEWS {
  return VIEWS.filter((v) => can(v.permission));
}

const WMS_TILES = new Set(['putaway', 'to_pick', 'to_dispatch', 'count_accuracy']);

/** Store tiles that mean something without the Warehouse and Purchase order modules. */
export function storeTiles(tiles: Tile[], can: (p: string) => boolean): Tile[] {
  return tiles.filter((t) => (WMS_TILES.has(t.key) ? can('wms.task.view') : t.key === 'expected' || t.key === 'receipts' ? can('purchase.grn.view') : true));
}

@Injectable({ providedIn: 'root' })
export class DashboardApi {
  private readonly api = inject(ApiClient);

  owner(from: string, to: string): Observable<OwnerDashboard> {
    return this.api.get<OwnerDashboard>('/dashboards/owner', { from, to }, { silent: true });
  }

  cashier(date: string): Observable<CashierDashboard> {
    return this.api.get<CashierDashboard>('/dashboards/cashier', { date }, { silent: true });
  }

  storekeeper(date: string, warehouseId: string | null): Observable<StorekeeperDashboard> {
    return this.api.get<StorekeeperDashboard>('/dashboards/storekeeper', { date, warehouse_id: warehouseId }, { silent: true });
  }

  accountant(asOf: string): Observable<AccountantDashboard> {
    return this.api.get<AccountantDashboard>('/dashboards/accountant', { as_of: asOf }, { silent: true });
  }

  aging(side: 'ar' | 'ap', asOf: string): Observable<AgingTotals> {
    return this.api.get<{ totals: AgingTotals }>(`/acct/reports/${side}-aging`, { as_of: asOf }, { silent: true }).pipe(map((r) => r.totals));
  }

  /** Sales per day of the period, in date order (reports.sales.view). */
  salesByDay(from: string, to: string): Observable<SalesDayRow[]> {
    return this.api.report<SalesDayRow>('/reports/sales/by/day', { from, to, limit: 400 }, { silent: true }).pipe(map((p) => p.data));
  }

  /** Sales by weekday and hour (reports.sales.view). */
  heatmap(from: string, to: string): Observable<SalesHeatmap> {
    return this.api.get<SalesHeatmap>('/reports/sales/heatmap', { from, to }, { silent: true });
  }

  /** The first rows of any list, for the module panels. */
  rows(path: string, query: Query): Observable<Record<string, unknown>[]> {
    return this.api.list<Record<string, unknown>>(path, { limit: 5, ...query }, { silent: true }).pipe(map((p) => p.data));
  }
}
