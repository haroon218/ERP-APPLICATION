import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient, Query, ReportPage } from '../../core/http/api-client';
import { HIDDEN, formatMoney, formatQty } from '../../shared/util/decimal';
import { statusLabel } from '../../shared/util/status';

/**
 * Reports engine (backend/internal/modules/reports, mounted at /api/v1/reports).
 * List reports answer {items, next_cursor, totals}; ?format=csv sends the whole report as CSV.
 * Cost and value fields are null without inventory.cost.view, profit fields without sales.profit.view.
 */

/** GET /reports/catalog entry: the reports the caller may run. */
export interface ReportInfo {
  id: string;
  title: string;
  permission: string;
  /** CSV header row. */
  columns: string[] | null;
}

export type ReportRow = Record<string, unknown>;

/** Filters the catalog reports read. Each report ignores the ones it does not use. */
export interface ReportFilter {
  from: string;
  to: string;
  as_of: string;
  q: string;
  warehouse_id: string | null;
  category_id: string | null;
  days: string;
  show_zero: boolean;
}

export const blankReportFilter = (): ReportFilter => ({ from: '', to: '', as_of: '', q: '', warehouse_id: null, category_id: null, days: '', show_zero: false });

/** Query of a report run: empty filters left out. */
export function reportQuery(f: ReportFilter): Query {
  return {
    from: f.from || null,
    to: f.to || null,
    as_of: f.as_of || null,
    q: f.q.trim() || null,
    warehouse_id: f.warehouse_id || null,
    category_id: f.category_id || null,
    days: f.days.trim() || null,
    show_zero: f.show_zero || null,
  };
}

const GROUPS: Record<string, string> = { stock: 'Stock', purchases: 'Purchases', sales: 'Sales', profit: 'Profit' };

/** Catalog grouped by area (the part of the id before the dot), groups and reports in a stable order. */
export function groupCatalog(list: ReportInfo[]): { label: string; reports: ReportInfo[] }[] {
  const out = new Map<string, ReportInfo[]>();
  for (const r of [...list].sort((a, b) => a.title.localeCompare(b.title))) {
    const key = r.id.split('.')[0];
    const label = GROUPS[key] ?? statusLabel(key);
    if (!out.has(label)) out.set(label, []);
    out.get(label)!.push(r);
  }
  return [...out].map(([label, reports]) => ({ label, reports })).sort((a, b) => a.label.localeCompare(b.label));
}

const MONEY = /(amount|value|cost|price|revenue|profit|total|sales|purchases|margin|cogs|balance|spend|tax|discount|per_receipt|per_cover|cod|settled|unsettled)(_|$)/;
const QTY = /(^|_)(qty|quantity|on_hand|reserved|available|sold|bought|days|count|rows)(_|$)/;
const DATE = /(^|_)(date|day|at|from|to|as_of)$/;
const PCT = /(_pct|percent|_rate)$/;

/** Columns of a report page: the keys of its rows, without internal ids. */
export function reportColumns(rows: ReportRow[]): string[] {
  const keys: string[] = [];
  for (const row of rows.slice(0, 20)) {
    for (const k of Object.keys(row)) if (!keys.includes(k)) keys.push(k);
  }
  return keys.filter((k) => k !== 'id' && !k.endsWith('_id'));
}

/** True for a column shown right-aligned (a number). */
export function isNumericColumn(key: string): boolean {
  return !DATE.test(key) && (PCT.test(key) || MONEY.test(key) || QTY.test(key));
}

/** One report cell as text. null is a figure the caller may not see: "—", never 0. */
export function reportCell(key: string, v: unknown): string {
  if (v === null) return HIDDEN;
  if (v === undefined || v === '') return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object') return Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') : JSON.stringify(v);
  const s = String(v);
  if (DATE.test(key)) return s.slice(0, 10);
  const numeric = /^-?\d+(\.\d+)?$/.test(s);
  if (!numeric) return s;
  if (PCT.test(key)) return `${formatQty(s, 2)}%`;
  if (QTY.test(key)) return formatQty(s, 6);
  if (MONEY.test(key)) return formatMoney(s);
  return s;
}

/** Header of a report column: "avg_cost" → "Avg cost". */
export function reportHeader(key: string): string {
  return statusLabel(key);
}

@Injectable({ providedIn: 'root' })
export class ReportsApi {
  private readonly api = inject(ApiClient);

  catalog(): Observable<ReportInfo[]> {
    return this.api.get<ReportInfo[]>('/reports/catalog', undefined, { silent: true });
  }

  /** One page of any catalog report (its permission is checked on the server). */
  run(id: string, f: ReportFilter, cursor: string | null): Observable<ReportPage<ReportRow, Record<string, unknown>>> {
    return this.api.report<ReportRow, Record<string, unknown>>(`/reports/run/${encodeURIComponent(id)}`, { ...reportQuery(f), cursor, limit: 100 }, { silent: true });
  }

  /** The whole report as CSV (needs reports.export as well). */
  csv(id: string, f: ReportFilter): Observable<string> {
    return this.api.text(`/reports/run/${encodeURIComponent(id)}`, { ...reportQuery(f), format: 'csv' });
  }
}
