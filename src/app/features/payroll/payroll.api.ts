import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { rfc3339 } from '../../shared/util/dates';

/**
 * Payroll API (backend/internal/modules/payroll/http.go, mounted at /api/v1/payroll).
 * Dates in bodies are RFC 3339 (Go time.Time).
 */

export type RunStatus = 'draft' | 'computed' | 'approved' | 'posted' | 'paid' | 'reversed';
export const RUN_STEPS: RunStatus[] = ['draft', 'computed', 'approved', 'posted', 'paid'];

export interface Run {
  id: string;
  company_id: string;
  doc_no: string;
  pay_group_id: string;
  kind: string;
  employee_id: string;
  period_start: string;
  period_end: string;
  status: RunStatus;
  employee_count: number;
  gross: string;
  deductions: string;
  employer_contributions: string;
  net: string;
  error_count: number;
  journal_id: string;
  payment_journal_id: string;
  reversal_journal_id: string;
  version: number;
}

/** GET /payroll/pay-groups row. */
/** When the periods of a pay group start, close and are paid. */
export interface PayCalendar {
  anchor_date?: string;
  start_day?: number;
  split_day?: number;
  cutoff_days?: number;
  pay_day_offset?: number;
}

export interface PayGroup {
  id: string;
  code: string;
  name: string;
  frequency: string;
  country: string;
  tax_year_start_month: number;
  net_rounding: string;
  pay_without_attendance?: boolean;
  calendar?: PayCalendar | null;
  is_active: boolean;
  version: number;
}

/** GET /payroll/pay-groups/{id}/periods item: one pay period, with the regular run that covers it. */
export interface PayPeriod {
  start: string;
  end: string;
  /** Attendance and inputs close on this day. */
  cutoff: string;
  pay_date: string;
  days: number;
  run_id?: string;
  run_no?: string;
  run_status?: string;
}

export interface RunRequest {
  pay_group_id: string;
  period_start: string;
  period_end: string;
}

export interface PayslipLine {
  code: string;
  name: string;
  kind: string;
  amount: string;
  account_role: string;
  formula?: string;
  inputs?: Record<string, string>;
}

export interface Payslip {
  id: string;
  company_id: string;
  run_id: string;
  employee_id: string;
  employee_no: string;
  name: string;
  period_start: string;
  period_end: string;
  gross: string;
  deductions: string;
  employer_contributions: string;
  net: string;
  taxable_gross: string;
  tax: string;
  vars?: Record<string, string>;
  error?: string;
  lines?: PayslipLine[];
}

export type RunAction = 'compute' | 'unlock' | 'approve' | 'post' | 'pay' | 'reverse';

/** What a run offers in each status (payroll/run.go). */
export function runActions(status: RunStatus): RunAction[] {
  switch (status) {
    case 'draft':
      return ['compute'];
    case 'computed':
      return ['compute', 'unlock', 'approve'];
    case 'approved':
      return ['post'];
    case 'posted':
      return ['pay', 'reverse'];
    default:
      return [];
  }
}

/** POST /runs body. */
export function runBody(payGroupId: string, start: string, end: string): RunRequest {
  return { pay_group_id: payGroupId.trim(), period_start: rfc3339(start), period_end: rfc3339(end) };
}

/** Lines of a payslip grouped by kind (earning, deduction, employer…), in the order they come. */
export function payslipSections(lines: PayslipLine[] | undefined): { kind: string; lines: PayslipLine[] }[] {
  const out: { kind: string; lines: PayslipLine[] }[] = [];
  for (const l of lines ?? []) {
    let s = out.find((x) => x.kind === l.kind);
    if (!s) out.push((s = { kind: l.kind, lines: [] }));
    s.lines.push(l);
  }
  return out;
}

@Injectable({ providedIn: 'root' })
export class PayrollApi {
  private readonly api = inject(ApiClient);

  /** Needs payroll.structure.view. */
  payGroups(): Observable<PayGroup[]> {
    return this.api.list<PayGroup>('/payroll/pay-groups', { limit: 500 }, { silent: true }).pipe(map((p) => p.data));
  }

  /** Pay periods of a group from the one that covers `from` (YYYY-MM-DD). */
  periods(groupId: string, from: string, count: number): Observable<PayPeriod[]> {
    return this.api.get<PayPeriod[] | null>(`/payroll/pay-groups/${groupId}/periods`, { from, count }, { silent: true }).pipe(map((l) => l ?? []));
  }

  runs(cursor: string | null): Observable<Page<Run>> {
    return this.api.list<Run>('/payroll/runs', { cursor, limit: 50 }, { silent: true });
  }

  run(id: string): Observable<Run> {
    return this.api.get<Run>(`/payroll/runs/${id}`, undefined, { silent: true });
  }

  createRun(body: RunRequest, idempotencyKey: string): Observable<Run> {
    return this.api.post<Run>('/payroll/runs', body, { silent: true, idempotencyKey });
  }

  /** compute and post return the run; unlock and approve answer 204. No body. */
  runAction(id: string, action: 'compute' | 'unlock' | 'approve' | 'post'): Observable<Run | null> {
    return this.api.post<Run | null>(`/payroll/runs/${id}/${action}`, null, { silent: true });
  }

  pay(id: string, method: 'bank' | 'cash', date: string): Observable<Run> {
    return this.api.post<Run>(`/payroll/runs/${id}/pay`, { method, date: rfc3339(date) }, { silent: true });
  }

  reverse(id: string, date: string): Observable<Run> {
    return this.api.post<Run>(`/payroll/runs/${id}/reverse`, { date: rfc3339(date) }, { silent: true });
  }

  payslips(runId: string, cursor: string | null): Observable<Page<Payslip>> {
    return this.api.list<Payslip>(`/payroll/runs/${runId}/payslips`, { cursor, limit: 100 }, { silent: true });
  }

  payslip(id: string): Observable<Payslip> {
    return this.api.get<Payslip>(`/payroll/payslips/${id}`, undefined, { silent: true });
  }

  /** GET /runs/{id}/bank-file: the salary transfer file (CSV). */
  bankFile(id: string): Observable<string> {
    return this.api.text(`/payroll/runs/${id}/bank-file`);
  }
}
