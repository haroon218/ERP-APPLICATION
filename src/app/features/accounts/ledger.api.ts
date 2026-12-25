import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { PartyRef } from '../../shared/data/lookup.api';
import { dec, formatMoney, toFixed } from '../../shared/util/decimal';
import { Account } from './accounts.api';

/*
 * Accounts screens beyond Expenses (NEXT C1): chart of accounts, journal entries and opening balances,
 * financial statements, bank and cash with reconciliation, cheques, fiscal periods and year end.
 * Shapes follow backend/api/openapi.json (acct.* and core.FiscalPeriod). Money is a string.
 */

export const ACCOUNT_TYPES = [
  { value: 'asset', label: 'Asset' },
  { value: 'liability', label: 'Liability' },
  { value: 'equity', label: 'Equity' },
  { value: 'income', label: 'Income' },
  { value: 'expense', label: 'Expense' },
];

/** The subtypes the statements understand, per type (acct/accounts.go accountSubtypes). */
export const SUBTYPES: Record<string, { value: string; label: string }[]> = {
  asset: [
    { value: 'cash', label: 'Cash' },
    { value: 'bank', label: 'Bank' },
    { value: 'receivable', label: 'Receivable' },
    { value: 'inventory', label: 'Inventory' },
    { value: 'fixed', label: 'Fixed asset' },
    { value: 'other', label: 'Other asset' },
  ],
  liability: [
    { value: 'payable', label: 'Payable' },
    { value: 'tax', label: 'Tax' },
    { value: 'other', label: 'Other liability' },
  ],
  equity: [
    { value: 'capital', label: 'Capital' },
    { value: 'retained', label: 'Retained earnings' },
    { value: 'other', label: 'Other equity' },
  ],
  income: [
    { value: 'revenue', label: 'Sales' },
    { value: 'revenue_contra', label: 'Returns and discounts' },
    { value: 'other_income', label: 'Other income' },
  ],
  expense: [
    { value: 'cogs', label: 'Cost of sales' },
    { value: 'inventory_loss', label: 'Stock losses' },
    { value: 'operating', label: 'Running cost' },
    { value: 'other', label: 'Other expense' },
  ],
};

export interface AccountInput {
  code: string;
  name: string;
  type: string;
  subtype: string;
  is_group?: boolean;
  is_active?: boolean;
  version?: number;
}

export interface AccountRow extends Account {
  version: number;
}

/** Why the account cannot be saved; null when it can. */
export function accountProblem(v: { code: string; name: string; type: string | null }): string | null {
  if (!v.code.trim()) return 'Give the account a code, e.g. 5150.';
  if (!v.name.trim()) return 'Give the account a name.';
  if (!v.type) return 'Choose what kind of account it is.';
  return null;
}

/** Accounts a journal line may use: active, not a group. */
export function postingAccounts(accounts: Account[]): { value: string; label: string }[] {
  return accounts.filter((a) => a.is_active && !a.is_group).map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }));
}

export interface JournalSummary {
  id: string;
  doc_no: string;
  doc_date: string | null;
  kind: string;
  source_type: string;
  source_id: string;
  memo: string | null;
  reverses_journal_id: string | null;
  total: string;
}

export interface JournalLine {
  line_no: number;
  account_id: string;
  account_code: string;
  account_name: string;
  debit: string;
  credit: string;
  party_id: string | null;
  party_name: string | null;
  memo: string | null;
}

export interface JournalDetail extends JournalSummary {
  reversed_by: string | null;
  created_at: string;
  lines: JournalLine[];
}

export interface ManualJournalInput {
  doc_date: string;
  kind: 'manual' | 'opening';
  memo?: string;
  lines: { account_id: string; debit: string; credit: string; party_id?: string; memo?: string }[];
}

/** One row of the journal entry form. */
export interface JournalFormLine {
  key: number;
  account_id: string | null;
  party: PartyRef | null;
  debit: string;
  credit: string;
  memo: string;
}

/** Debit and credit totals of the form, and how far apart they are (debit minus credit). */
export function journalTotals(lines: Pick<JournalFormLine, 'debit' | 'credit'>[]): { debit: string; credit: string; diff: string } {
  let d = dec('0');
  let c = dec('0');
  for (const l of lines) {
    d = d.plus(dec(l.debit || '0'));
    c = c.plus(dec(l.credit || '0'));
  }
  return { debit: toFixed(d, 2), credit: toFixed(c, 2), diff: toFixed(d.minus(c), 2) };
}

/** Rows with something entered. */
const filledLines = (lines: JournalFormLine[]): JournalFormLine[] => lines.filter((l) => l.account_id || dec(l.debit || '0').gt(0) || dec(l.credit || '0').gt(0));

/**
 * Why the entry cannot be posted; null when it can. Opening balances need not balance: the
 * difference goes to Opening Balance Equity (see openingLines).
 */
export function journalProblem(v: { date: string; lines: JournalFormLine[]; opening: boolean }, controlIds: Set<string>): string | null {
  if (!v.date) return 'Choose the date.';
  const filled = filledLines(v.lines);
  if (filled.length < (v.opening ? 1 : 2)) return v.opening ? 'Enter at least one balance.' : 'An entry needs at least two lines.';
  for (const [i, l] of filled.entries()) {
    const d = dec(l.debit || '0');
    const c = dec(l.credit || '0');
    if (!l.account_id) return `Line ${i + 1}: choose the account.`;
    if (d.gt(0) === c.gt(0)) return `Line ${i + 1}: enter a debit or a credit, not both.`;
    if (controlIds.has(l.account_id) && !l.party) return `Line ${i + 1}: this account keeps a balance per customer or vendor; choose who.`;
  }
  if (!v.opening && !dec(journalTotals(filled).diff).eq(0)) return `Debits and credits differ by ${formatMoney(dec(journalTotals(filled).diff).abs())}.`;
  return null;
}

/** POST body: empty rows dropped; an opening entry is balanced against Opening Balance Equity. */
export function journalBody(v: { date: string; memo: string; lines: JournalFormLine[]; opening: boolean }, equityId: string | null): ManualJournalInput {
  const lines: ManualJournalInput['lines'] = filledLines(v.lines).map((l) => ({
    account_id: l.account_id!,
    debit: l.debit || '0',
    credit: l.credit || '0',
    ...(l.party ? { party_id: l.party.id } : {}),
    ...(l.memo.trim() ? { memo: l.memo.trim() } : {}),
  }));
  const diff = dec(journalTotals(lines).diff);
  if (v.opening && !diff.eq(0) && equityId) {
    lines.push(diff.gt(0) ? { account_id: equityId, debit: '0', credit: toFixed(diff, 2) } : { account_id: equityId, debit: toFixed(diff.abs(), 2), credit: '0' });
  }
  return { doc_date: v.date, kind: v.opening ? 'opening' : 'manual', ...(v.memo.trim() ? { memo: v.memo.trim() } : {}), lines };
}

export const JOURNAL_KIND: Record<string, string> = {
  manual: 'Journal entry',
  opening: 'Opening balances',
  reversal: 'Reversal',
};

/** The documents that post journals, by the source type the ledger keeps. */
export const JOURNAL_SOURCES: { value: string; label: string }[] = [
  { value: 'sales.invoice', label: 'Sales invoice' },
  { value: 'sales.sales_return', label: 'Sales return' },
  { value: 'pos.shift', label: 'Till shift' },
  { value: 'purchase.grn', label: 'Goods receipt' },
  { value: 'purchase.vendor_bill', label: 'Vendor bill' },
  { value: 'purchase.purchase_return', label: 'Purchase return' },
  { value: 'acct.payment', label: 'Receipt or payment' },
  { value: 'acct.expense', label: 'Expense' },
  { value: 'acct.cheque', label: 'Cheque' },
  { value: 'acct.fixed_asset', label: 'Asset bought' },
  { value: 'acct.depreciation_run', label: 'Depreciation' },
  { value: 'acct.asset_disposal', label: 'Asset sold or scrapped' },
  { value: 'inventory.adjustment', label: 'Stock adjustment' },
  { value: 'mfg.transformation', label: 'Production' },
  { value: 'projects.material', label: 'Project material' },
  { value: 'projects.labor', label: 'Project labour' },
  { value: 'projects.expense', label: 'Project expense' },
  { value: 'projects.bill', label: 'Project bill' },
  { value: 'inventory.landed_cost', label: 'Landed cost' },
  { value: 'payroll.run', label: 'Payroll' },
  { value: 'payroll.payment', label: 'Salary payment' },
  { value: 'acct.manual_journal', label: 'Typed by hand' },
];

/** What a journal came from, in words: "Journal entry", "Sales invoice", "Expense". */
export function journalSource(j: Pick<JournalSummary, 'kind' | 'source_type'>): string {
  if (j.source_type === 'acct.manual_journal') return JOURNAL_KIND[j.kind] ?? 'Journal entry';
  const known = JOURNAL_SOURCES.find((x) => x.value === j.source_type)?.label;
  if (known) return j.kind === 'reversal' ? `${known} (reversed)` : known;
  const last = j.source_type.split('.').pop() ?? j.source_type;
  const words = last.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** acct.AccountRole: the account one kind of automatic posting uses. */
export interface AccountRole {
  role: string;
  account_id: string;
  account_code: string;
  account_name: string;
}

export interface AgingRow {
  party_id: string;
  code: string;
  name: string;
  phone: string | null;
  not_due: string;
  d1_30: string;
  d31_60: string;
  d61_90: string;
  d90_plus: string;
  credits: string;
  total: string;
  oldest_due: string | null;
}
/** GET /acct/reports/ar-aging and ap-aging: open balances by how late they are, and whether they agree with the ledger. */
export interface Aging {
  as_of: string;
  items: AgingRow[];
  totals: Omit<AgingRow, 'party_id' | 'code' | 'name' | 'phone' | 'oldest_due'> & { gl_balance: string; difference: string };
}

// Financial statements.

export interface TBRow {
  account_id: string;
  code: string;
  name: string;
  type: string;
  opening: string;
  debit: string;
  credit: string;
  closing: string;
  closing_debit: string;
  closing_credit: string;
}
export interface TrialBalance {
  rows: TBRow[];
  totals: { debit: string; credit: string; closing_debit: string; closing_credit: string };
  balanced: boolean;
}
export interface StatementLine {
  account_id: string;
  code: string;
  name: string;
  amount: string;
}
export interface Section {
  key: string;
  title: string;
  lines: StatementLine[];
  total: string;
}
export interface ProfitLoss {
  sections: Section[];
  net_sales: string;
  cost_of_sales: string;
  gross_profit: string;
  expenses: string;
  net_profit: string;
}
export interface BalanceSheet {
  assets: Section[];
  liabilities: Section[];
  equity: Section;
  profit_for_year: string;
  unclosed_prior_profit: string;
  total_assets: string;
  total_liabilities: string;
  total_equity: string;
  difference: string;
  balanced: boolean;
}
export interface GLRow {
  line_id: string;
  journal_id: string;
  doc_no: string;
  date: string | null;
  kind: string;
  source_type: string;
  memo: string;
  party_name: string | null;
  debit: string;
  credit: string;
  balance: string;
}
export interface GeneralLedger {
  account: { id: string; code: string; name: string; type: string; normal_balance: string };
  opening_balance: string;
  period_debit: string;
  period_credit: string;
  closing_balance: string;
  items: GLRow[];
  next_cursor: string;
  truncated: boolean;
}
export interface CashBook {
  accounts: (GeneralLedger & { kind: string })[];
  opening: string;
  receipts: string;
  payments: string;
  closing: string;
}

// Bank and cash.

export interface BankAccount {
  id: string;
  account_id: string;
  code: string;
  name: string;
  kind: string;
  is_active: boolean;
  bank_name: string;
  branch_name: string;
  account_title: string;
  account_number: string;
  iban: string;
  reconcile_from: string | null;
  statement_opening_balance: string | null;
  notes: string;
  balance: string;
  version: number;
}
export interface BankAccountInput {
  reconcile_from?: string;
  statement_opening_balance?: string;
  code: string;
  name: string;
  kind: string;
  bank_name?: string;
  branch_name?: string;
  account_title?: string;
  account_number?: string;
  iban?: string;
  notes?: string;
  version?: number;
}
export interface RegisterRow extends GLRow {
  cleared: boolean;
  cleared_date: string | null;
  cheque_no: string;
}
export interface BankRegister {
  opening_balance: string;
  period_debit: string;
  period_credit: string;
  closing_balance: string;
  items: RegisterRow[];
}
export interface StatementLineRow {
  id: string;
  txn_date: string | null;
  description: string;
  reference: string;
  amount: string;
  balance?: string | null;
  matched_line_id: string | null;
  matched_line_date?: string | null;
  matched_journal_id?: string | null;
  match_kind: string;
  matched_at?: string | null;
}
export interface RecBookLine {
  line_id: string;
  journal_id: string;
  doc_no: string;
  date: string | null;
  memo: string;
  amount: string;
}
export interface Reconciliation {
  /** What the last imported statement says itself; missing without one. */
  statement_reported_balance?: string | null;
  statement_opening?: string;
  as_of: string | null;
  statement_balance: string;
  deposits_in_transit: string;
  outstanding_payments: string;
  adjusted_bank_balance: string;
  book_balance: string;
  unrecorded_receipts: string;
  unrecorded_payments: string;
  adjusted_book_balance: string;
  difference: string;
  reconciled: boolean;
  uncleared_book_lines: RecBookLine[];
  unmatched_statement_lines: StatementLineRow[];
}
export interface StatementImport {
  lines: number;
  duplicates: number;
  skipped: number;
  matched: number;
}

/** Why the bank or cash account cannot be saved; null when it can. */
export function bankProblem(v: { code: string; name: string; kind: string | null }): string | null {
  if (!v.code.trim()) return 'Give it a short code, e.g. MCB-1.';
  if (!v.name.trim()) return 'Give it a name, e.g. MCB current account.';
  if (!v.kind) return 'Choose cash, bank or wallet.';
  return null;
}

/**
 * Book lines a statement line could be: same amount and direction (money in = debit on the book),
 * not cleared yet, nearest date first.
 */
export function matchCandidates(line: Pick<StatementLineRow, 'amount' | 'txn_date'>, book: RecBookLine[]): RecBookLine[] {
  const amt = dec(line.amount);
  const day = (s: string | null): number => (s ? Date.parse(s.slice(0, 10)) : 0);
  return book
    .filter((b) => dec(b.amount).eq(amt))
    .sort((a, b) => Math.abs(day(a.date) - day(line.txn_date)) - Math.abs(day(b.date) - day(line.txn_date)));
}

// Cheques.

export interface Cheque {
  id: string;
  doc_no: string;
  direction: 'in' | 'out' | string;
  party_id: string;
  party_name: string;
  cheque_no: string;
  drawn_on: string;
  amount: string;
  doc_date: string | null;
  cheque_date: string | null;
  bank_account_id: string | null;
  status: string;
  post_dated: boolean;
  return_reason: string;
  version: number;
  payment_id?: string | null;
  journal_id?: string | null;
  deposit_date?: string | null;
  cleared_date?: string | null;
  returned_date?: string | null;
  return_journal_id?: string | null;
  allocations?: { doc_type?: string; doc_id?: string; amount: string }[];
  reference?: string;
  notes?: string;
}
export interface ChequeInput {
  direction: 'in' | 'out';
  party_id: string;
  cheque_no: string;
  drawn_on?: string;
  amount: string;
  doc_date: string;
  cheque_date: string;
  bank_account_id?: string;
  reference?: string;
  notes?: string;
}

export const CHEQUE_STATUS: Record<string, { label: string; tone: 'success' | 'neutral' | 'danger' | 'warning' | 'info' }> = {
  received: { label: 'In hand', tone: 'info' },
  deposited: { label: 'Deposited', tone: 'warning' },
  issued: { label: 'Issued', tone: 'warning' },
  cleared: { label: 'Cleared', tone: 'success' },
  bounced: { label: 'Bounced', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** What can be done to a cheque next (docs/11 §7.2). */
export function chequeActions(c: Pick<Cheque, 'status'>): ('deposit' | 'clear' | 'bounce' | 'cancel')[] {
  switch (c.status) {
    case 'received':
      return ['deposit', 'cancel'];
    case 'deposited':
      return ['clear', 'bounce'];
    case 'issued':
      return ['clear', 'bounce', 'cancel'];
    case 'cleared':
      return ['bounce'];
    default:
      return [];
  }
}

/** The steps a cheque goes through, for the stepper of its page. */
export function chequeSteps(c: Pick<Cheque, 'direction' | 'status'>): string[] {
  const last = c.status === 'bounced' || c.status === 'cancelled' ? c.status : 'cleared';
  const first = c.direction === 'in' ? 'received' : 'issued';
  if (c.status === 'cancelled') return [first, 'cancelled'];
  return c.direction === 'in' ? [first, 'deposited', last] : [first, last];
}

/** Totals of the cheques still on their way: with us, at the bank, and ours not presented yet. */
export function chequeTotals(rows: Pick<Cheque, 'status' | 'amount' | 'cheque_date'>[], on: string): { inHand: string; ready: number; atBank: string; ours: string } {
  const total = (s: string): string => toFixed(rows.filter((c) => c.status === s).reduce((t, c) => t.plus(dec(c.amount)), dec('0')), 2);
  return {
    inHand: total('received'),
    ready: rows.filter((c) => c.status === 'received' && (c.cheque_date ?? '').slice(0, 10) <= on).length,
    atBank: total('deposited'),
    ours: total('issued'),
  };
}

/** Why the cheque cannot be recorded; null when it can. */
export function chequeProblem(v: { direction: string; party: unknown; chequeNo: string; amount: string; chequeDate: string; bank: string | null }): string | null {
  if (!v.party) return v.direction === 'in' ? 'Choose the customer who gave the cheque.' : 'Choose the vendor the cheque is for.';
  if (!v.chequeNo.trim()) return 'Enter the cheque number.';
  if (!dec(v.amount || '0').gt(0)) return 'Enter the amount.';
  if (!v.chequeDate) return 'Enter the date written on the cheque.';
  if (v.direction === 'out' && !v.bank) return 'Choose the bank account the cheque is drawn on.';
  return null;
}

// Periods and year end.

export interface FiscalPeriod {
  id: string;
  fiscal_year_id: string;
  fiscal_year: string;
  period_no: number;
  start_date: string;
  end_date: string;
  status: string;
}
export interface YearClosing {
  id: string;
  fiscal_year_id: string | null;
  start_date: string | null;
  end_date: string | null;
  status: string;
  net_profit: string;
  memo: string;
  closed_at: string;
  reopened_at: string | null;
  reopen_reason: string;
  closing_journal_id?: string | null;
  reopen_journal_id?: string | null;
}

/** Fiscal years from their periods: name, first and last day, how many periods are still open. */
export function fiscalYears(periods: FiscalPeriod[]): { id: string; name: string; start: string; end: string; open: number; total: number }[] {
  const out = new Map<string, { id: string; name: string; start: string; end: string; open: number; total: number }>();
  for (const p of periods) {
    const y = out.get(p.fiscal_year_id) ?? { id: p.fiscal_year_id, name: p.fiscal_year, start: p.start_date, end: p.end_date, open: 0, total: 0 };
    if (p.start_date < y.start) y.start = p.start_date;
    if (p.end_date > y.end) y.end = p.end_date;
    y.total++;
    if (p.status === 'open') y.open++;
    out.set(p.fiscal_year_id, y);
  }
  return [...out.values()].sort((a, b) => b.start.localeCompare(a.start));
}

const day = (s: string | null | undefined): string | null => (s ? s.slice(0, 10) : null);

@Injectable({ providedIn: 'root' })
export class LedgerApi {
  private readonly api = inject(ApiClient);

  chart(all = true): Observable<AccountRow[]> {
    return this.api.list<AccountRow>('/acct/accounts', { active: all ? null : true, limit: 500 }, { silent: true }).pipe(map((p) => p.data));
  }

  saveAccount(id: string | null, body: AccountInput): Observable<AccountRow> {
    return id ? this.api.put<AccountRow>(`/acct/accounts/${id}`, body, { silent: true }) : this.api.post<AccountRow>('/acct/accounts', body, { silent: true });
  }

  roles(): Observable<AccountRole[]> {
    return this.api.list<AccountRole>('/acct/account-roles', undefined, { silent: true }).pipe(map((p) => p.data));
  }

  saveRole(role: string, accountId: string, reason: string): Observable<AccountRole> {
    return this.api.put<AccountRole>(`/acct/account-roles/${role}`, { account_id: accountId, reason }, { silent: true });
  }

  aging(side: 'ar' | 'ap', asOf: string): Observable<Aging> {
    return this.api.get<Aging>(`/acct/reports/${side}-aging`, { as_of: asOf || null }, { silent: true });
  }

  journals(f: { from?: string; to?: string; kind?: string | null; source?: string | null }, cursor: string | null): Observable<Page<JournalSummary>> {
    return this.api.list<JournalSummary>('/acct/journals', { from: f.from || null, to: f.to || null, kind: f.kind || null, source: f.source || null, cursor, limit: 100 }, { silent: true });
  }

  journal(id: string): Observable<JournalDetail> {
    return this.api.get<JournalDetail>(`/acct/journals/${id}`, undefined, { silent: true });
  }

  postJournal(body: ManualJournalInput, idempotencyKey: string): Observable<JournalDetail> {
    return this.api.post<JournalDetail>('/acct/journals', body, { silent: true, idempotencyKey });
  }

  reverseJournal(id: string, date: string, memo: string): Observable<JournalDetail> {
    return this.api.post<JournalDetail>(`/acct/journals/${id}/reverse`, { doc_date: date, memo }, { silent: true });
  }

  /** Balances on a date; with a first day also what moved between the two. */
  trialBalance(asOf: string, from = ''): Observable<TrialBalance> {
    return this.api.get<TrialBalance>('/acct/reports/trial-balance', { from: from || null, as_of: asOf || null }, { silent: true });
  }

  profitLoss(from: string, to: string): Observable<ProfitLoss> {
    return this.api.get<ProfitLoss>('/acct/reports/profit-loss', { from: from || null, to: to || null }, { silent: true });
  }

  balanceSheet(asOf: string): Observable<BalanceSheet> {
    return this.api.get<BalanceSheet>('/acct/reports/balance-sheet', { as_of: asOf || null }, { silent: true });
  }

  generalLedger(accountId: string, from: string, to: string): Observable<GeneralLedger> {
    return this.api.get<GeneralLedger>('/acct/reports/general-ledger', { account_id: accountId, from: from || null, to: to || null, limit: 500 }, { silent: true });
  }

  cashBook(from: string, to: string): Observable<CashBook> {
    return this.api.get<CashBook>('/acct/reports/cash-book', { from: from || null, to: to || null }, { silent: true });
  }

  banks(): Observable<BankAccount[]> {
    return this.api.list<BankAccount>('/acct/bank-accounts', undefined, { silent: true }).pipe(map((p) => p.data));
  }

  saveBank(id: string | null, body: BankAccountInput): Observable<BankAccount> {
    return id ? this.api.put<BankAccount>(`/acct/bank-accounts/${id}`, body, { silent: true }) : this.api.post<BankAccount>('/acct/bank-accounts', body, { silent: true });
  }

  register(id: string, from: string, to: string): Observable<BankRegister> {
    return this.api.get<BankRegister>(`/acct/bank-accounts/${id}/register`, { from: from || null, to: to || null, limit: 500 }, { silent: true });
  }

  reconciliation(id: string, asOf: string): Observable<Reconciliation> {
    return this.api.get<Reconciliation>(`/acct/bank-accounts/${id}/reconciliation`, { as_of: asOf || null }, { silent: true });
  }

  importStatement(id: string, fileName: string, csv: string, dateFormat: string, closing = ''): Observable<StatementImport> {
    return this.api.post<StatementImport>(`/acct/bank-accounts/${id}/statements`, { file_name: fileName, csv, date_format: dateFormat, auto_match: true, ...(closing ? { closing_balance: closing } : {}) }, { silent: true });
  }

  autoMatch(id: string): Observable<{ matched: number }> {
    return this.api.post<{ matched: number }>(`/acct/bank-accounts/${id}/auto-match`, {}, { silent: true });
  }

  match(lineId: string, journalLineId: string): Observable<StatementLineRow> {
    return this.api.post<StatementLineRow>(`/acct/bank-statement-lines/${lineId}/match`, { journal_line_id: journalLineId }, { silent: true });
  }

  unmatch(lineId: string): Observable<StatementLineRow> {
    return this.api.post<StatementLineRow>(`/acct/bank-statement-lines/${lineId}/unmatch`, {}, { silent: true });
  }

  statementLines(id: string, f: { status?: string | null; from?: string; to?: string }, cursor: string | null): Observable<Page<StatementLineRow>> {
    return this.api.list<StatementLineRow>(`/acct/bank-accounts/${id}/statement-lines`, { status: f.status || null, from: f.from || null, to: f.to || null, cursor, limit: 100 }, { silent: true });
  }

  postStatementLine(lineId: string, accountId: string, memo: string): Observable<StatementLineRow> {
    return this.api.post<StatementLineRow>(`/acct/bank-statement-lines/${lineId}/journal`, { account_id: accountId, memo }, { silent: true });
  }

  cheques(f: { direction?: string | null; status?: string | null; from?: string; to?: string; due_by?: string }, cursor: string | null): Observable<Page<Cheque>> {
    return this.api.list<Cheque>('/acct/cheques', { direction: f.direction || null, status: f.status || null, from: f.from || null, to: f.to || null, due_by: f.due_by || null, cursor, limit: 100 }, { silent: true });
  }

  cheque(id: string): Observable<Cheque> {
    return this.api.get<Cheque>(`/acct/cheques/${id}`, undefined, { silent: true });
  }

  bank(id: string): Observable<BankAccount> {
    return this.api.get<BankAccount>(`/acct/bank-accounts/${id}`, undefined, { silent: true });
  }

  yearClosing(id: string): Observable<YearClosing> {
    return this.api.get<YearClosing>(`/acct/year-closings/${id}`, undefined, { silent: true });
  }

  recordCheque(body: ChequeInput, idempotencyKey: string): Observable<Cheque> {
    return this.api.post<Cheque>('/acct/cheques', body, { silent: true, idempotencyKey });
  }

  chequeAction(c: Cheque, action: string, body: { date: string; bank_account_id?: string; reason?: string; bank_charge?: string }): Observable<Cheque> {
    return this.api.post<Cheque>(`/acct/cheques/${c.id}/${action}`, { ...body, version: c.version }, { silent: true });
  }

  periods(): Observable<FiscalPeriod[]> {
    return this.api.list<FiscalPeriod>('/fiscal-periods', { limit: 500 }, { silent: true }).pipe(map((p) => p.data.map((x) => ({ ...x, start_date: day(x.start_date)!, end_date: day(x.end_date)! }))));
  }

  closePeriod(id: string): Observable<FiscalPeriod> {
    return this.api.post<FiscalPeriod>(`/fiscal-periods/${id}/close`, {}, { silent: true });
  }

  reopenPeriod(id: string): Observable<FiscalPeriod> {
    return this.api.post<FiscalPeriod>(`/fiscal-periods/${id}/reopen`, {}, { silent: true });
  }

  yearClosings(): Observable<YearClosing[]> {
    return this.api.list<YearClosing>('/acct/year-closings', undefined, { silent: true }).pipe(map((p) => p.data));
  }

  closeYear(fiscalYearId: string, memo: string): Observable<YearClosing> {
    return this.api.post<YearClosing>('/acct/year-closings', { fiscal_year_id: fiscalYearId, memo }, { silent: true });
  }

  reopenYear(id: string, reason: string): Observable<YearClosing> {
    return this.api.post<YearClosing>(`/acct/year-closings/${id}/reopen`, { reason }, { silent: true });
  }
}
