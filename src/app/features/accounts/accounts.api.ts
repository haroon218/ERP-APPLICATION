import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { dec, sum, toFixed } from '../../shared/util/decimal';

/** acct.Account: one account of the chart. */
export interface Account {
  id: string;
  code: string;
  name: string;
  type: string;
  subtype: string;
  is_group: boolean;
  is_control: boolean;
  is_active: boolean;
  roles: string[];
}

/** acct.BankAccount: a cash, bank or wallet account money can be paid from. account_id is its ledger account. */
export interface MoneyAccount {
  id: string;
  account_id: string;
  code: string;
  name: string;
  kind: 'cash' | 'bank' | 'wallet' | string;
  is_active: boolean;
  bank_name?: string;
  balance?: string;
}

/** acct.ExpenseRow: one row of GET /acct/expenses. */
export interface ExpenseRow {
  id: string;
  doc_no: string;
  doc_date: string;
  paid_from_account_id: string;
  paid_from_code: string;
  paid_from: string;
  party_id: string | null;
  party_name: string | null;
  total: string;
  status: 'posted' | 'cancelled' | string;
  notes: string | null;
  /** The expense heads of its lines, e.g. "Rent, Utilities". */
  accounts: string;
  created_at: string;
}

export interface ExpenseLineRow {
  line_no: number;
  account_id: string;
  account_code: string;
  account_name: string;
  amount: string;
  memo: string | null;
}

/** acct.ExpenseDetail: GET /acct/expenses/{id}. */
export interface ExpenseDetail extends ExpenseRow {
  journal_id: string | null;
  reversal_journal_id: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  lines: ExpenseLineRow[];
}

export interface ExpenseFilter {
  from?: string;
  to?: string;
  status?: string | null;
  account_id?: string | null;
  q?: string;
}

/** acct.ExpenseInput: POST /acct/expenses. account_id is the ledger account it is paid from. */
export interface ExpenseInput {
  doc_date: string;
  account_id: string;
  party_id?: string;
  notes?: string;
  lines: { account_id: string; amount: string; memo?: string }[];
}

export interface ExpenseResult {
  id: string;
  doc_no: string;
  total: string;
  journal_id: string;
}

/** A line of the Record Expense form. */
export interface ExpenseFormLine {
  key: number;
  account_id: string | null;
  amount: string;
  memo: string;
}

/** What stops an expense from being saved; null when it can be. */
export function expenseProblem(v: { date: string; paidFrom: string | null; lines: ExpenseFormLine[] }): string | null {
  if (!v.date) return 'Choose the date.';
  if (!v.paidFrom) return 'Choose where the money was paid from.';
  const filled = v.lines.filter((l) => l.account_id || dec(l.amount).gt(0));
  if (!filled.length) return 'Add what the money was spent on and how much.';
  for (const l of filled) {
    if (!l.account_id) return 'Choose the expense head of every line.';
    if (!dec(l.amount).gt(0)) return 'Every line needs an amount above zero.';
  }
  return null;
}

/** POST body of the form: empty lines dropped, optional text left out. */
export function expenseBody(v: { date: string; paidFrom: string; partyId: string | null; notes: string; lines: ExpenseFormLine[] }): ExpenseInput {
  const body: ExpenseInput = {
    doc_date: v.date,
    account_id: v.paidFrom,
    lines: v.lines
      .filter((l) => l.account_id && dec(l.amount).gt(0))
      .map((l) => ({ account_id: l.account_id!, amount: l.amount, ...(l.memo.trim() ? { memo: l.memo.trim() } : {}) })),
  };
  if (v.partyId) body.party_id = v.partyId;
  if (v.notes.trim()) body.notes = v.notes.trim();
  return body;
}

/** Total of the form lines. */
export function expenseTotal(lines: ExpenseFormLine[]): string {
  return toFixed(sum(lines.map((l) => l.amount)), 2);
}

/** Total of the posted rows (cancelled ones are not money spent). */
export function postedTotal(rows: ExpenseRow[]): string {
  return toFixed(sum(rows.filter((r) => r.status === 'posted').map((r) => r.total)), 2);
}

/** Money spent per cash box or bank account, the largest first. */
export function paidFromTotals(rows: ExpenseRow[]): { name: string; total: string }[] {
  const by = new Map<string, string[]>();
  for (const r of rows) by.set(r.paid_from, [...(by.get(r.paid_from) ?? []), r.total]);
  return [...by].map(([name, v]) => ({ name, total: toFixed(sum(v), 2) })).sort((a, b) => dec(b.total).cmp(dec(a.total)));
}

/** Expense heads a voucher may use: active posting accounts of type expense, by code. */
export function expenseHeads(accounts: Account[]): { value: string; label: string }[] {
  return headAccounts(accounts)
    .map((a) => ({ value: a.id, label: `${a.name} (${a.code})` }));
}

export const headAccounts = (accounts: Account[]): Account[] => accounts.filter((a) => a.type === 'expense' && a.is_active && !a.is_group && !a.is_control);

@Injectable({ providedIn: 'root' })
export class AccountsApi {
  private readonly api = inject(ApiClient);

  accounts(type: string): Observable<Account[]> {
    return this.api.list<Account>('/acct/accounts', { type, active: true, limit: 500 }, { silent: true }).pipe(map((p) => p.data));
  }

  /** Cash, bank and wallet accounts money can be paid from. */
  moneyAccounts(): Observable<MoneyAccount[]> {
    return this.api.list<MoneyAccount>('/acct/bank-accounts', undefined, { silent: true }).pipe(map((p) => p.data.filter((a) => a.is_active)));
  }

  expenses(f: ExpenseFilter, cursor: string | null): Observable<Page<ExpenseRow>> {
    return this.api.list<ExpenseRow>(
      '/acct/expenses',
      { from: f.from || null, to: f.to || null, status: f.status || null, account_id: f.account_id || null, q: f.q?.trim() || null, cursor, limit: 100 },
      { silent: true },
    );
  }

  expense(id: string): Observable<ExpenseDetail> {
    return this.api.get<ExpenseDetail>(`/acct/expenses/${id}`, undefined, { silent: true });
  }

  recordExpense(body: ExpenseInput, idempotencyKey: string): Observable<ExpenseResult> {
    return this.api.post<ExpenseResult>('/acct/expenses', body, { silent: true, idempotencyKey });
  }

  cancelExpense(id: string, reason: string): Observable<ExpenseDetail> {
    return this.api.post<ExpenseDetail>(`/acct/expenses/${id}/cancel`, { reason }, { silent: true });
  }
}
