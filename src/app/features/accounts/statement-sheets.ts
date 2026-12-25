import { addDays } from '../../shared/util/dates';
import { dec, percent, toFixed } from '../../shared/util/decimal';
import { AppLink } from '../reports/report-links';
import { ACCOUNT_TYPES, BalanceSheet, CashBook, GeneralLedger, ProfitLoss, Section, StatementLine, TrialBalance, journalSource } from './ledger.api';
import { Sheet, SheetColumn, SheetRow } from './sheet';

type Period = { from: string; to: string };

const monthsBack = (day: string, n: number): string => {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - n, Math.min(d, last))).toISOString().slice(0, 10);
};

/**
 * The period to compare with: whole months step back by as many months (1 to 25 December against 1 to
 * 25 November), any other range by its own length in days.
 */
export function previousPeriod(p: Period): Period {
  if (p.from.endsWith('-01')) {
    const months = (+p.to.slice(0, 4) - +p.from.slice(0, 4)) * 12 + +p.to.slice(5, 7) - +p.from.slice(5, 7) + 1;
    const wholeMonth = addDays(p.to, 1).endsWith('-01');
    return { from: monthsBack(p.from, months), to: wholeMonth ? addDays(p.from, -1) : monthsBack(p.to, months) };
  }
  const days = Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86400000) + 1;
  return { from: addDays(p.from, -days), to: addDays(p.from, -1) };
}

const ledger = (account: string, p: Period): AppLink => ({ route: '/accounts/statements', query: { tab: 'gl', account, ...p } });
const change = (now: string, before: string): string => toFixed(dec(now).minus(dec(before)), 2);

/** Lines of a section with what each was before; an account that only had amounts before still shows. */
function merged(s: Section | undefined, before: Section | undefined): (StatementLine & { prev: string })[] {
  const old = new Map((before?.lines ?? []).map((l) => [l.account_id, l]));
  const rows = (s?.lines ?? []).map((l) => ({ ...l, prev: old.get(l.account_id)?.amount ?? '0' }));
  const seen = new Set(rows.map((r) => r.account_id));
  return [...rows, ...[...old.values()].filter((l) => !seen.has(l.account_id)).map((l) => ({ ...l, amount: '0', prev: l.amount }))];
}

/** Profit and loss in reading order: sales down to net sales, cost to gross profit, running costs to the result. */
export function profitLossSheet(d: ProfitLoss, p: Period, prev: ProfitLoss | null, prevLabel = 'Before'): Sheet {
  const columns: SheetColumn[] = [
    { label: 'Account' },
    { label: 'Amount', num: true, width: '150px' },
    { label: '% of net sales', num: true, plain: true, width: '120px' },
    ...(prev ? [{ label: prevLabel, num: true, width: '150px' }, { label: 'Change', num: true, width: '140px' }] : []),
  ];
  const share = (v: string): string => (dec(d.net_sales).eq(0) ? '' : `${percent(v, d.net_sales, 1)}%`);
  const cells = (label: string, now: string, before: string): string[] => [label, now, share(now), ...(prev ? [before, change(now, before)] : [])];
  const rows: SheetRow[] = [];
  const section = (key: string): void => {
    const s = d.sections.find((x) => x.key === key);
    const o = prev?.sections.find((x) => x.key === key);
    const lines = merged(s, o);
    if (!s || !lines.length) return;
    rows.push({ kind: 'head', cells: [s.title] });
    for (const l of lines) rows.push({ kind: 'line', cells: cells(l.name, l.amount, l.prev), note: l.code, link: l.account_id ? ledger(l.account_id, p) : null });
    rows.push({ kind: 'sub', cells: cells(`Total ${s.title.toLowerCase()}`, s.total, o?.total ?? '0') });
  };
  const result = (label: string, key: 'net_sales' | 'gross_profit' | 'net_profit', kind: SheetRow['kind'] = 'total'): void => {
    rows.push({ kind, cells: cells(label, d[key], prev?.[key] ?? '0') });
  };
  section('revenue');
  section('revenue_contra');
  result('Net sales', 'net_sales');
  section('cogs');
  result('Gross profit', 'gross_profit');
  const known = ['revenue', 'revenue_contra', 'cogs'];
  for (const s of d.sections) if (!known.includes(s.key)) section(s.key);
  result(dec(d.net_profit).lt(0) ? 'Net loss' : 'Net profit', 'net_profit');
  return { label: 'Profit and loss', columns, rows };
}

/** The two sides of the balance sheet; with an earlier one, what each figure was then. */
export function balanceSheets(d: BalanceSheet, asOf: string, prev: BalanceSheet | null, prevLabel = 'Before'): [Sheet, Sheet] {
  const columns = (first: string): SheetColumn[] => [
    { label: first },
    { label: 'Amount', num: true, width: '150px' },
    ...(prev ? [{ label: prevLabel, num: true, width: '150px' }] : []),
  ];
  const cells = (label: string, now: string, before: string): string[] => [label, now, ...(prev ? [before] : [])];
  const from = `${asOf.slice(0, 4)}-01-01`;
  const side = (now: Section[], before: Section[]): SheetRow[] =>
    now.flatMap((s) => {
      const o = before.find((x) => x.key === s.key);
      const lines = merged(s, o);
      if (!lines.length) return [];
      return [
        { kind: 'head' as const, cells: [s.title] },
        ...lines.map((l) => ({ kind: 'line' as const, cells: cells(l.name, l.amount, l.prev), note: l.code, link: l.account_id ? ledger(l.account_id, { from, to: asOf }) : null })),
        { kind: 'sub' as const, cells: cells(`Total ${s.title.toLowerCase()}`, s.total, o?.total ?? '0') },
      ];
    });
  const le = (b: BalanceSheet): string => toFixed(dec(b.total_liabilities).plus(dec(b.total_equity)), 2);
  return [
    { label: 'Assets', columns: columns('Assets'), rows: [...side(d.assets, prev?.assets ?? []), { kind: 'total', cells: cells('Total assets', d.total_assets, prev?.total_assets ?? '0') }] },
    {
      label: 'Liabilities and equity',
      columns: columns('Liabilities and equity'),
      rows: [...side([...d.liabilities, d.equity], prev ? [...prev.liabilities, prev.equity] : []), { kind: 'total', cells: cells('Total liabilities and equity', le(d), prev ? le(prev) : '0') }],
    },
  ];
}

/** Trial balance by kind of account: what it opened with, what moved and where it stands. */
export function trialBalanceSheet(d: TrialBalance, p: Period): Sheet {
  const rows: SheetRow[] = [];
  for (const t of ACCOUNT_TYPES) {
    const of = d.rows.filter((r) => r.type === t.value && [r.opening, r.debit, r.credit, r.closing].some((v) => !dec(v).eq(0)));
    if (!of.length) continue;
    rows.push({ kind: 'head', cells: [{ asset: 'Assets', liability: 'Liabilities', equity: 'Equity', income: 'Income', expense: 'Expenses' }[t.value] ?? t.label] });
    for (const r of of) rows.push({ kind: 'line', cells: [r.name, r.opening, r.debit, r.credit, r.closing_debit, r.closing_credit], note: r.code, link: ledger(r.account_id, p) });
  }
  rows.push({ kind: 'total', cells: ['Total', null, d.totals.debit, d.totals.credit, d.totals.closing_debit, d.totals.closing_credit] });
  const n = (label: string): SheetColumn => ({ label, num: true, width: '130px' });
  return { label: 'Trial balance', columns: [{ label: 'Account' }, n('Opening'), n('Debit'), n('Credit'), n('Balance debit'), n('Balance credit')], rows };
}

/** One account's ledger: every posting with the balance after it. */
export function ledgerSheet(d: GeneralLedger): Sheet {
  const n = (label: string): SheetColumn => ({ label, num: true, width: '130px' });
  return {
    label: 'General ledger',
    columns: [{ label: 'Journal', width: '130px' }, { label: 'Date', width: '110px' }, { label: 'From', width: '150px' }, { label: 'Note' }, { label: 'Customer or vendor' }, n('Debit'), n('Credit'), n('Balance')],
    rows: [
      { kind: 'sub', cells: ['Opening balance', null, null, null, null, null, null, d.opening_balance] },
      ...d.items.map((r) => ({
        kind: 'line' as const,
        cells: [r.doc_no, r.date?.slice(0, 10) ?? '', journalSource(r), r.memo, r.party_name ?? '', r.debit, r.credit, r.balance],
        link: { route: `/accounts/journals/${r.journal_id}` },
      })),
      { kind: 'total', cells: ['Closing balance', null, null, null, null, d.period_debit, d.period_credit, d.closing_balance] },
    ],
  };
}

/** Cash boxes, banks and wallets: what each opened with, took in, paid out and holds. */
export function cashBookSheet(d: CashBook, p: Period): Sheet {
  const n = (label: string): SheetColumn => ({ label, num: true, width: '150px' });
  return {
    label: 'Cash and bank book',
    columns: [{ label: 'Account' }, n('Opening'), n('Money in'), n('Money out'), n('Closing')],
    rows: [
      ...d.accounts.map((a) => ({ kind: 'line' as const, cells: [a.account.name, a.opening_balance, a.period_debit, a.period_credit, a.closing_balance], note: a.account.code, link: ledger(a.account.id, p) })),
      { kind: 'total', cells: ['All cash and bank', d.opening, d.receipts, d.payments, d.closing] },
    ],
  };
}
