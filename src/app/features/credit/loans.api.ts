import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { dec, toFixed, toMoneyString } from '../../shared/util/decimal';

/**
 * Cash lent to a customer (Scenario 7): backend/internal/modules/sales/loans.go. Dr Loans Receivable /
 * Cr Cash or Bank on the loan's own ledger side; repayments come in through Receive Payment.
 */
export type LoanFrequency = 'monthly' | 'weekly';

/** LoanInput. */
export interface LoanRequest {
  party_id: string;
  date: string;
  principal: string;
  method: 'cash' | 'bank';
  installments: number;
  frequency: LoanFrequency;
  first_due?: string;
  notes?: string;
}

export interface LoanInstallment {
  installment_no: number;
  due_date: string;
  amount: string;
  open_amount: string;
  paid: boolean;
}

/** LoanResult. */
export interface LoanResult {
  id: string;
  doc_no: string;
  party_id: string;
  doc_date: string;
  principal: string;
  outstanding: string;
  installments_paid: number;
  schedule: LoanInstallment[];
}

export interface LoanSummaryRow {
  party_id: string;
  party_name: string;
  lent: string;
  recovered: string;
  outstanding: string;
  overdue: string;
}

/** GET /sales/loans/summary ("Money lent and recovered"). */
export interface LoanSummary {
  rows: LoanSummaryRow[] | null;
  lent: string;
  recovered: string;
  outstanding: string;
}

export interface LoanForm {
  customerId: string;
  date: string;
  amount: string;
  method: 'cash' | 'bank';
  installments: string;
  frequency: LoanFrequency;
  firstDue: string;
  notes: string;
}

/** YYYY-MM-DD plus n months; the day is kept, or the month's last day when the month is shorter (as the server). */
export function addMonths(date: string, n: number): string {
  const y = +date.slice(0, 4);
  const m = +date.slice(5, 7) - 1 + n;
  const day = +date.slice(8, 10);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
}

/** First repayment date the server uses when none is given: a week or a month after the loan. */
export function defaultFirstDue(date: string, frequency: LoanFrequency): string {
  if (frequency === 'monthly') return addMonths(date, 1);
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + 7));
  return d.toISOString().slice(0, 10);
}

/** The repayment plan the server will make: equal parts cut to 2 decimals, the last part takes the rest. */
export function loanSchedule(amount: string, count: number, frequency: LoanFrequency, firstDue: string): { no: number; due: string; amount: string }[] {
  if (!amount || !firstDue || !(count >= 1) || dec(amount).lte(0)) return [];
  const principal = dec(toFixed(amount, 2));
  const each = principal.div(count).round(2, 0);
  const out: { no: number; due: string; amount: string }[] = [];
  let left = principal;
  for (let i = 0; i < count; i++) {
    const amt = i === count - 1 ? left : each;
    const due = frequency === 'weekly' ? weeksAfter(firstDue, i) : addMonths(firstDue, i);
    out.push({ no: i + 1, due, amount: amt.toFixed(2) });
    left = left.minus(amt);
  }
  return out;
}

function weeksAfter(date: string, weeks: number): string {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + 7 * weeks));
  return d.toISOString().slice(0, 10);
}

/** POST /sales/loans body. */
export function loanBody(f: LoanForm): LoanRequest {
  return clean({
    party_id: f.customerId,
    date: f.date,
    principal: toMoneyString(f.amount),
    method: f.method,
    installments: Math.max(1, parseInt(f.installments, 10) || 1),
    frequency: f.frequency,
    first_due: f.firstDue || undefined,
    notes: f.notes.trim() || undefined,
  }) as LoanRequest;
}

@Injectable({ providedIn: 'root' })
export class LoansApi {
  private readonly api = inject(ApiClient);

  lend(body: LoanRequest, idempotencyKey: string): Observable<LoanResult> {
    return this.api.post<LoanResult>('/sales/loans', body, { silent: true, idempotencyKey });
  }

  get(id: string): Observable<LoanResult> {
    return this.api.get<LoanResult>(`/sales/loans/${id}`, undefined, { silent: true });
  }

  summary(): Observable<LoanSummary> {
    return this.api.get<LoanSummary>('/sales/loans/summary', undefined, { silent: true });
  }
}
