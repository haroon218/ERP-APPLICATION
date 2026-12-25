import { findAccounts } from './account-pick';
import { overdue } from './aging.page';
import { moneyTotals } from './bank.page';
import { paidFromTotals } from './accounts.api';
import { BankAccount, ProfitLoss, StatementLineRow, chequeSteps, chequeTotals } from './ledger.api';
import { periodPresets } from './period-picker';
import { postingGroups } from './posting-accounts.page';
import { rankBook } from './reconcile';
import { cellText, sheetCsv } from './sheet';
import { previousPeriod, profitLossSheet } from './statement-sheets';

describe('Accounts → choosing an account', () => {
  const all = [
    { id: '1', code: '5100', name: 'Cost of Goods Sold' },
    { id: '2', code: '6200', name: 'Rent' },
    { id: '3', code: '6210', name: 'Utilities and Rent of Tools' },
  ];
  it('finds by the start of the code first, then by every word typed', () => {
    expect(findAccounts(all, '62').map((a) => a.id)).toEqual(['2', '3']);
    expect(findAccounts(all, 'goods cost').map((a) => a.id)).toEqual(['1']);
    expect(findAccounts(all, 'zzz')).toEqual([]);
  });
});

describe('Accounts → periods', () => {
  it('offers the usual ranges', () => {
    const p = Object.fromEntries(periodPresets('2026-12-25').map((x) => [x.value, [x.from, x.to]]));
    expect(p['month']).toEqual(['2026-12-01', '2026-12-25']);
    expect(p['last_month']).toEqual(['2026-11-01', '2026-11-30']);
    expect(p['quarter']).toEqual(['2026-10-01', '2026-12-25']);
    expect(p['last_year']).toEqual(['2025-01-01', '2025-12-31']);
    expect(Object.fromEntries(periodPresets('2027-01-05').map((x) => [x.value, x.from]))['last_month']).toBe('2026-12-01');
  });

  it('compares months with months and other ranges with as many days before', () => {
    expect(previousPeriod({ from: '2026-12-01', to: '2026-12-25' })).toEqual({ from: '2026-11-01', to: '2026-11-25' });
    expect(previousPeriod({ from: '2026-03-01', to: '2026-03-31' })).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(previousPeriod({ from: '2026-01-01', to: '2026-12-31' })).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(previousPeriod({ from: '2026-12-10', to: '2026-12-16' })).toEqual({ from: '2026-12-03', to: '2026-12-09' });
  });
});

describe('Accounts → statements', () => {
  const sec = (key: string, title: string, lines: [string, string][]): ProfitLoss['sections'][0] => ({
    key,
    title,
    lines: lines.map(([name, amount]) => ({ account_id: name, code: '1', name, amount })),
    total: String(lines.reduce((t, [, a]) => t + +a, 0)),
  });
  const pl = (sales: string, cost: string, rent: string): ProfitLoss => ({
    sections: [sec('revenue', 'Revenue', [['Sales', sales]]), sec('cogs', 'Cost of sales', [['Cost', cost]]), sec('operating', 'Operating expenses', rent === '0' ? [] : [['Rent', rent]])],
    net_sales: sales,
    cost_of_sales: cost,
    gross_profit: String(+sales - +cost),
    expenses: rent,
    net_profit: String(+sales - +cost - +rent),
  });

  it('reads from sales down to the result, each line opening its ledger for the same dates', () => {
    const s = profitLossSheet(pl('1000', '600', '500'), { from: '2026-12-01', to: '2026-12-31' }, null);
    const names = s.rows.map((r) => r.cells[0]);
    expect(names.indexOf('Net sales')).toBeLessThan(names.indexOf('Cost of sales'));
    expect(names.indexOf('Gross profit')).toBeLessThan(names.indexOf('Rent'));
    expect(names.at(-1)).toBe('Net loss');
    expect(s.rows.at(-1)!.cells).toEqual(['Net loss', '-100', '-10.0%']);
    expect(s.rows.find((r) => r.cells[0] === 'Rent')!.link).toEqual({ route: '/accounts/statements', query: { tab: 'gl', account: 'Rent', from: '2026-12-01', to: '2026-12-31' } });
  });

  it('keeps an account that only had an amount in the period before', () => {
    const s = profitLossSheet(pl('1000', '600', '100'), { from: 'a', to: 'b' }, { ...pl('800', '500', '0'), sections: [sec('revenue', 'Revenue', [['Sales', '800']]), sec('cogs', 'Cost of sales', []), sec('operating', 'Operating expenses', [['Fuel', '40']])] });
    expect(s.columns.length).toBe(5);
    expect(s.rows.find((r) => r.cells[0] === 'Fuel')!.cells).toEqual(['Fuel', '0', '0.0%', '40', '-40.00']);
  });

  it('writes plain amounts to the file and separated ones to the screen', () => {
    const sheet = { label: 'x', columns: [{ label: 'Account' }, { label: 'Amount', num: true }], rows: [{ kind: 'line' as const, cells: ['Rent, shop', '85000'], note: '6200' }] };
    expect(sheetCsv([sheet])).toBe('Account,Amount\r\n"Rent, shop (6200)",85000');
    expect(cellText(sheet.columns[1], '85000', 'line')).toBe('85,000.00');
    expect(cellText(sheet.columns[1], '0', 'line')).toBe('–');
    expect(cellText(sheet.columns[1], '0', 'total')).toBe('0.00');
  });
});

describe('Accounts → bank, cheques and ageing', () => {
  it('puts the entries a bank line can be first', () => {
    const book = [
      { line_id: 'a', journal_id: 'j', doc_no: 'JV-1', date: '2026-12-01', memo: '', amount: '-500' },
      { line_id: 'b', journal_id: 'j', doc_no: 'JV-2', date: '2026-12-02', memo: '', amount: '700' },
    ];
    expect(rankBook(book, { amount: '700', txn_date: '2026-12-03' } as StatementLineRow).map((x) => [x.line.line_id, x.fits])).toEqual([['b', true], ['a', false]]);
    expect(rankBook(book, null).every((x) => !x.fits)).toBeTrue();
  });

  it('adds up money by kind of account and expenses by where they were paid from', () => {
    expect(moneyTotals([{ kind: 'cash', balance: '10' }, { kind: 'bank', balance: '5.5' }, { kind: 'cash', balance: '1' }] as BankAccount[])).toEqual([
      { label: 'In cash boxes', n: 2, total: '11.00' },
      { label: 'At banks', n: 1, total: '5.50' },
    ]);
    expect(paidFromTotals([{ paid_from: 'Cash', total: '1' }, { paid_from: 'Bank', total: '9' }, { paid_from: 'Cash', total: '2' }] as never[]).map((x) => `${x.name} ${x.total}`)).toEqual(['Bank 9.00', 'Cash 3.00']);
  });

  it('shows the way of a cheque and what waits', () => {
    expect(chequeSteps({ direction: 'in', status: 'deposited' })).toEqual(['received', 'deposited', 'cleared']);
    expect(chequeSteps({ direction: 'in', status: 'bounced' })).toEqual(['received', 'deposited', 'bounced']);
    expect(chequeSteps({ direction: 'out', status: 'cancelled' })).toEqual(['issued', 'cancelled']);
    const c = (status: string, amount: string, cheque_date: string) => ({ status, amount, cheque_date });
    expect(chequeTotals([c('received', '100', '2026-12-20'), c('received', '50', '2027-02-01'), c('issued', '30', '2026-12-01')], '2026-12-25')).toEqual({ inHand: '150.00', ready: 1, atBank: '0.00', ours: '30.00' });
  });

  it('counts everything past its due date as late', () => {
    expect(overdue({ d1_30: '10', d31_60: '0', d61_90: '5', d90_plus: '1.5' })).toBe('16.50');
  });
});

describe('Accounts → posting accounts', () => {
  const role = (r: string, code: string) => ({ role: r, account_id: r, account_code: code, account_name: `Account ${code}` });
  it('groups them, leaves out modules not in use and never hides an unknown one', () => {
    const g = postingGroups([role('sales', '4100'), role('wip', '1410'), role('new_thing', '9999')], () => false, '');
    expect(g.map((x) => x.title)).toEqual(['Sales', 'Other']);
    expect(postingGroups([role('sales', '4100'), role('wip', '1410')], () => true, '1410').flatMap((x) => x.rows.map((r) => r.label))).toEqual(['Work in progress']);
  });
});
