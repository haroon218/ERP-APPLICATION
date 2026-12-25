import { chartFilter, subtypeLabel } from './chart.page';
import { partySide } from './journal-form.page';
import { AccountRow, JournalFormLine, accountProblem, chequeActions, chequeProblem, fiscalYears, journalBody, journalProblem, journalSource, journalTotals, matchCandidates } from './ledger.api';
import { yearStart } from './statements.page';
import { TaxCode, groupText, missingStarter, rateOn, taxCodeProblem } from './tax.api';

const line = (o: Partial<JournalFormLine>): JournalFormLine => ({ key: 1, account_id: null, party: null, debit: '', credit: '', memo: '', ...o });
const acc = (o: Partial<AccountRow>): AccountRow => ({ id: 'a', code: '1000', name: 'Cash', type: 'asset', subtype: 'cash', is_group: false, is_control: false, is_active: true, roles: [], version: 1, ...o });

describe('Accounts → Journal entries', () => {
  it('needs balanced debits and credits, one side per line, and a party on control accounts', () => {
    const controls = new Set(['ar']);
    const ok = [line({ account_id: 'rent', debit: '2000' }), line({ account_id: 'cash', credit: '2000' })];
    expect(journalProblem({ date: '2027-01-05', lines: ok, opening: false }, controls)).toBeNull();
    expect(journalProblem({ date: '', lines: ok, opening: false }, controls)).toBe('Choose the date.');
    expect(journalProblem({ date: '2027-01-05', lines: [ok[0]], opening: false }, controls)).toBe('An entry needs at least two lines.');
    expect(journalProblem({ date: '2027-01-05', lines: [ok[0], line({ account_id: 'cash', credit: '1500' })], opening: false }, controls)).toBe('Debits and credits differ by 500.00.');
    expect(journalProblem({ date: '2027-01-05', lines: [line({ account_id: 'x', debit: '1', credit: '1' }), ok[1]], opening: false }, controls)).toContain('not both');
    expect(journalProblem({ date: '2027-01-05', lines: [line({ account_id: 'ar', debit: '2000' }), ok[1]], opening: false }, controls)).toContain('choose who');
    expect(journalTotals(ok)).toEqual({ debit: '2000.00', credit: '2000.00', diff: '0.00' });
  });

  it('balances opening balances against Opening Balance Equity and keeps customer lines on the customer', () => {
    const bilal = { id: 'p1', name: 'Bilal' } as JournalFormLine['party'];
    const lines = [line({ account_id: 'cash', debit: '100000' }), line({ account_id: 'ar', party: bilal, debit: '5600' }), line({ account_id: 'ap', party: { id: 'v1', name: 'X' } as JournalFormLine['party'], credit: '25000' }), line({})];
    expect(journalProblem({ date: '2027-01-01', lines, opening: true }, new Set(['ar', 'ap']))).toBeNull();
    const body = journalBody({ date: '2027-01-01', memo: ' b/f ', lines, opening: true }, 'equity');
    expect(body.kind).toBe('opening');
    expect(body.memo).toBe('b/f');
    expect(body.lines.length).toBe(4);
    expect(body.lines[1]).toEqual({ account_id: 'ar', debit: '5600', credit: '0', party_id: 'p1' });
    expect(body.lines[3]).toEqual({ account_id: 'equity', debit: '0', credit: '80600.00' });
    const owing = journalBody({ date: '2027-01-01', memo: '', lines: [line({ account_id: 'loan', credit: '9000' })], opening: true }, 'equity');
    expect(owing.lines[1]).toEqual({ account_id: 'equity', debit: '9000.00', credit: '0' });
  });

  it('says where a journal came from and which parties a control account takes', () => {
    expect(journalSource({ kind: 'opening', source_type: 'acct.manual_journal' })).toBe('Opening balances');
    expect(journalSource({ kind: 'sale', source_type: 'sales.invoice' })).toBe('Sales invoice');
    expect(journalSource({ kind: 'reversal', source_type: 'sales.invoice' })).toBe('Sales invoice (reversed)');
    expect(journalSource({ kind: 'expense', source_type: 'acct.expense' })).toBe('Expense');
    expect(partySide({ type: 'asset', roles: ['ar'] })).toBe('customer');
    expect(partySide({ type: 'liability', roles: ['ap'] })).toBe('vendor');
    expect(partySide({ type: 'liability', roles: ['customer_advances'] })).toBe('customer');
    expect(partySide({ type: 'asset', roles: ['vendor_advances'] })).toBe('vendor');
  });
});

describe('Accounts → Chart of accounts', () => {
  it('filters by kind and search, hides accounts no longer used, sorts by code', () => {
    const rows = [acc({ id: '2', code: '5100', name: 'Rent', type: 'expense', subtype: 'operating' }), acc({ id: '1', code: '1000' }), acc({ id: '3', code: '5200', name: 'Old', type: 'expense', is_active: false })];
    expect(chartFilter(rows, null, '', false).map((a) => a.code)).toEqual(['1000', '5100']);
    expect(chartFilter(rows, 'expense', '', true).map((a) => a.code)).toEqual(['5100', '5200']);
    expect(chartFilter(rows, null, 'ren', false).map((a) => a.code)).toEqual(['5100']);
    expect(subtypeLabel('expense', 'operating')).toBe('Running cost');
    expect(accountProblem({ code: '5150', name: '', type: 'expense' })).toBe('Give the account a name.');
    expect(accountProblem({ code: '5150', name: 'Fuel', type: 'expense' })).toBeNull();
  });
});

describe('Accounts → Bank, cheques, periods', () => {
  it('offers book entries of the same amount, nearest date first', () => {
    const book = [
      { line_id: 'a', journal_id: 'j', doc_no: 'J1', date: '2027-01-02', memo: '', amount: '5000' },
      { line_id: 'b', journal_id: 'j', doc_no: 'J2', date: '2027-01-09', memo: '', amount: '5000' },
      { line_id: 'c', journal_id: 'j', doc_no: 'J3', date: '2027-01-09', memo: '', amount: '-5000' },
    ];
    expect(matchCandidates({ amount: '5000.00', txn_date: '2027-01-10' }, book).map((b) => b.line_id)).toEqual(['b', 'a']);
  });

  it('moves a cheque only along its path and checks what is needed to record it', () => {
    expect(chequeActions({ status: 'received' })).toEqual(['deposit', 'cancel']);
    expect(chequeActions({ status: 'deposited' })).toEqual(['clear', 'bounce']);
    expect(chequeActions({ status: 'issued' })).toEqual(['clear', 'bounce', 'cancel']);
    expect(chequeActions({ status: 'bounced' })).toEqual([]);
    const v = { direction: 'out', party: { id: 'v' }, chequeNo: '1001', amount: '500', chequeDate: '2027-02-01', bank: null };
    expect(chequeProblem(v)).toBe('Choose the bank account the cheque is drawn on.');
    expect(chequeProblem({ ...v, direction: 'in' })).toBeNull();
  });

  it('groups months into financial years, newest first', () => {
    const p = (y: string, n: number, s: string, e: string, status = 'open') => ({ id: y + n, fiscal_year_id: y, fiscal_year: y, period_no: n, start_date: s, end_date: e, status });
    const years = fiscalYears([p('2026', 1, '2026-01-01', '2026-01-31', 'closed'), p('2026', 2, '2026-02-01', '2026-02-28'), p('2027', 1, '2027-01-01', '2027-01-31')]);
    expect(years.map((y) => [y.name, y.start, y.end, y.open, y.total])).toEqual([
      ['2027', '2027-01-01', '2027-01-31', 1, 1],
      ['2026', '2026-01-01', '2026-02-28', 1, 2],
    ]);
    expect(yearStart('2027-06-15')).toBe('2027-01-01');
  });
});

describe('Accounts → Tax', () => {
  const code = (o: Partial<TaxCode>): TaxCode => ({ id: 'g', code: 'GST18', name: 'Sales tax', kind: 'tax', treatment: 'standard', compound: false, recoverable: true, withholding_base: 'gross', active: true, rate: '18', version: 1, rates: [], ...o });

  it('checks a new tax, finds the rate of a day and words a group', () => {
    expect(taxCodeProblem({ code: 'GST18', name: 'Sales tax', rate: '', isNew: true, treatment: 'standard' })).toBe('Enter the rate in percent, e.g. 18.');
    expect(taxCodeProblem({ code: 'EX', name: 'Exempt', rate: '', isNew: true, treatment: 'exempt' })).toBeNull();
    expect(taxCodeProblem({ code: 'X', name: 'X', rate: '150', isNew: true, treatment: 'standard' })).toBe('A rate is a percentage up to 100.');
    const rates = [
      { id: '1', effective_from: '2024-07-01', rate: '17' },
      { id: '2', effective_from: '2025-07-01T00:00:00Z', rate: '18' },
    ];
    expect(rateOn(rates, '2025-06-30')).toBe('17');
    expect(rateOn(rates, '2025-07-01')).toBe('18');
    expect(rateOn(rates, '2020-01-01')).toBeNull();
    const codes = [code({}), code({ id: 'f', code: 'FT4', name: 'Further tax', rate: '4', recoverable: false })];
    expect(groupText({ components: [{ tax_code_id: 'f', code: 'FT4', name: 'Further tax', sort_order: 2 }, { tax_code_id: 'g', code: 'GST18', name: 'Sales tax', sort_order: 1 }] }, codes)).toBe('Sales tax 18% + Further tax 4%');
  });

  it('adds only the starter taxes and groups that are missing', () => {
    const m = missingStarter([code({})], [{ id: 'x', code: 'GST', name: 'Sales tax 18%', region: '', active: true, version: 1, components: [] }]);
    expect(m.codes.map((c) => c.code)).toEqual(['FT4', 'ZR', 'EX']);
    expect(m.groups.map((g) => g.code)).toEqual(['GST-UNREG', 'ZERO', 'EXEMPT']);
    expect(missingStarter([], []).codes.length).toBe(4);
  });
});
