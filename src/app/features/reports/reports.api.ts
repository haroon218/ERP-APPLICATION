import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Page, Query, toPage, WirePage } from '../../core/http/api-client';
import { statusLabel } from '../../shared/util/status';
import { Drill } from './report-links';

/**
 * Reports engine (backend/internal/modules/reports, mounted at /api/v1/reports).
 * List reports answer {items, next_cursor, totals, drill, checks}; ?format=csv|xlsx sends the whole report.
 * Cost and value fields are null without inventory.cost.view, profit fields without sales.profit.view.
 */

/** One filter a report reads. */
export interface ReportFilterSpec {
  name: string;
  type: 'date' | 'enum' | 'uuid' | 'bool' | 'int' | 'text';
  label: string;
  required?: boolean;
  default?: string;
  options?: string[] | null;
  /** The list a uuid is picked from. */
  lookup?: string;
}

/** GET /reports/catalog entry: the reports the caller may run. */
export interface ReportInfo {
  id: string;
  title: string;
  permission: string;
  /** Header row of its file. */
  columns: string[] | null;
  group?: string;
  filters?: ReportFilterSpec[] | null;
  /** The same figures grouped another way, each its own report. */
  groupings?: { key: string; label: string; report?: string }[] | null;
}

export type ReportRow = Record<string, unknown>;
export type ReportParams = Record<string, string>;

/** A figure compared with where it must agree, for example stock value with the ledger. */
export interface ReportCheck {
  name: string;
  ok: boolean;
  expected: string;
  actual: string;
  difference: string;
  message: string;
}

export interface ReportRun {
  data: ReportRow[];
  next_cursor: string | null;
  totals: Record<string, unknown> | null;
  /** Where each row leads, in the order of the rows. */
  drill: (Drill | null)[];
  checks: ReportCheck[];
}

/** reports.SavedView: filters, visible columns and order of a report, under a name. */
export interface SavedView {
  id: string;
  report_id: string;
  name: string;
  config: { params: ReportParams; columns: string[]; group_by: string[]; sort: { column: string; desc: boolean }[] };
  is_shared: boolean;
  is_default: boolean;
  mine: boolean;
  version: number;
}
export type ViewBody = Pick<SavedView, 'name' | 'config' | 'is_shared' | 'is_default'> & { version?: number };

/** reports.Schedule: a report made and mailed on its own. */
export interface ReportSchedule {
  id: string;
  name: string;
  report_id: string;
  params: ReportParams;
  cron: string;
  timezone: string;
  format: string;
  recipients: string[];
  is_active: boolean;
  last_run_at: string | null;
  next_run_at: string;
  version: number;
}
export type ScheduleBody = Pick<ReportSchedule, 'name' | 'report_id' | 'params' | 'cron' | 'timezone' | 'recipients' | 'is_active'> & { version?: number };

export interface ScheduleRun {
  id: string;
  report_id: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  row_count: number;
  bytes: number;
  error: string | null;
  delivered_to: string[] | null;
}

/** GET /reports/consolidated/…: one column per company and their sum. */
export interface Consolidated {
  from?: string;
  to: string;
  currency: string;
  companies: { id: string; code: string; name: string; currency: string }[];
  rows: { key: string; label: string; section?: string; values: (string | null)[]; total: string | null }[];
  checks?: ReportCheck[] | null;
}

const GROUPS: Record<string, string> = { stock: 'Stock', inventory: 'Stock', purchases: 'Purchases', purchase: 'Purchases', sales: 'Sales', profit: 'Profit', acct: 'Accounts', credit: 'Credit and dues', pos: 'Shop counter', mfg: 'Production', wms: 'Warehouse', hr: 'People', payroll: 'Payroll', audit: 'Audit' };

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

/** Reports whose title or area has every word typed. */
export function findReports(list: ReportInfo[], q: string): ReportInfo[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((r) => {
    const text = `${r.title} ${GROUPS[r.id.split('.')[0]] ?? r.id}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The first required filter that is still empty. */
export function missingFilter(info: ReportInfo, params: ReportParams): ReportFilterSpec | null {
  return (info.filters ?? []).find((f) => f.required && !params[f.name]) ?? null;
}

/** Only the filters this report has. */
export function ownParams(info: ReportInfo, params: ReportParams): ReportParams {
  const names = new Set((info.filters ?? []).map((f) => f.name));
  return Object.fromEntries(Object.entries(params).filter(([k, v]) => v !== '' && names.has(k)));
}

/** Filters of a report opened without any: this month, where it reads a period. */
export function startParams(info: ReportInfo): ReportParams {
  return (info.filters ?? []).some((f) => f.name === 'range') ? { range: 'this_month' } : {};
}

@Injectable({ providedIn: 'root' })
export class ReportsApi {
  private readonly api = inject(ApiClient);

  catalog(): Observable<ReportInfo[]> {
    return this.api.get<ReportInfo[]>('/reports/catalog', undefined, { silent: true });
  }

  /** One page of any catalog report (its permission is checked on the server). */
  run(id: string, params: ReportParams, cursor: string | null, limit = 100): Observable<ReportRun> {
    return this.api
      .get<WirePage<ReportRow> & Partial<Omit<ReportRun, 'data'>>>(`/reports/run/${encodeURIComponent(id)}`, { ...params, cursor, limit }, { silent: true })
      .pipe(map((b) => ({ ...toPage(b), totals: b?.totals ?? null, drill: b?.drill ?? [], checks: b?.checks ?? [] })));
  }

  /** The whole report as a file (needs reports.export as well). A saved view keeps its own columns. */
  file(id: string, params: ReportParams, format: 'csv' | 'xlsx', view: string | null): Observable<Blob> {
    const q: Query = { ...params, format };
    return this.api.blob(view ? `/reports/views/${view}/run` : `/reports/run/${encodeURIComponent(id)}`, q);
  }

  views(report?: string): Observable<SavedView[]> {
    return this.api.list<SavedView>(report ? `/reports/${encodeURIComponent(report)}/views` : '/reports/views', { limit: 100 }, { silent: true }).pipe(map((p) => p.data));
  }

  saveView(report: string, v: SavedView | null, body: ViewBody): Observable<SavedView> {
    return v ? this.api.put<SavedView>(`/reports/views/${v.id}`, { ...body, version: v.version }, { silent: true }) : this.api.post<SavedView>(`/reports/${encodeURIComponent(report)}/views`, body, { silent: true });
  }

  removeView(id: string): Observable<void> {
    return this.api.delete<void>(`/reports/views/${id}`, { silent: true });
  }

  schedules(cursor: string | null): Observable<Page<ReportSchedule>> {
    return this.api.list<ReportSchedule>('/reports/schedules', { cursor, limit: 50 }, { silent: true });
  }

  saveSchedule(s: ReportSchedule | null, body: ScheduleBody): Observable<ReportSchedule> {
    return s ? this.api.put<ReportSchedule>(`/reports/schedules/${s.id}`, { ...body, version: s.version }, { silent: true }) : this.api.post<ReportSchedule>('/reports/schedules', body, { silent: true });
  }

  removeSchedule(id: string): Observable<void> {
    return this.api.delete<void>(`/reports/schedules/${id}`, { silent: true });
  }

  scheduleRuns(id: string, cursor: string | null): Observable<Page<ScheduleRun>> {
    return this.api.list<ScheduleRun>(`/reports/schedules/${id}/runs`, { cursor, limit: 20 }, { silent: true });
  }

  runOutput(id: string): Observable<string> {
    return this.api.text(`/reports/runs/${id}/output`);
  }

  consolidated(kind: 'financial' | 'operations', params: Query): Observable<Consolidated> {
    return this.api.get<Consolidated>(`/reports/consolidated/${kind}`, params, { silent: true });
  }
}
