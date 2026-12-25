import { companySheet } from './companies-report.page';
import { cellOf, columnsOf, flatRow, sortRows, totalTiles } from './report-columns';
import { drillLink } from './report-links';
import { ReportInfo, findReports, missingFilter, ownParams, startParams } from './reports.api';
import { movesAlong, readCron, readRecipients, scheduleProblem, whenText, writeCron } from './schedule-text';

const info = (over: Partial<ReportInfo> = {}): ReportInfo => ({ id: 'sales.by_item', title: 'Sales by item', permission: 'p', columns: [], ...over });

describe('Reports → columns', () => {
  it('names the columns as the catalog does, without ids', () => {
    const rows = [{ order_id: 'x', doc_no: 'PO-1', date: '2026-12-01', vendor_name: 'City', received_pct: '50', total: '1200.5' }];
    const cols = columnsOf('purchase.po_status', ['Date', 'PO', 'Vendor', 'Total', 'Received %'], rows);
    expect(cols.map((c) => `${c.label}=${cellOf(c.kind, rows[0][c.key as 'total'])}`)).toEqual(['Date=2026-12-01', 'PO=PO-1', 'Vendor=City', 'Total=1,200.50', 'Received %=50%']);
  });

  it('reads the ageing buckets as money and says days', () => {
    const cols = columnsOf('acct.ar_aging', ['Party', '1-30', 'Over 90'], [{ party_id: 'x', name: 'Ali', d1_30: '475000', d90_plus: '0' }]);
    expect(cols.map((c) => [c.label, c.kind])).toEqual([['Party', 'text'], ['1-30 days', 'money'], ['Over 90 days', 'money']]);
  });

  it('spreads a list inside a row over columns', () => {
    expect(flatRow({ code: 'A', buckets: [{ label: '0-30', qty: '3', value: '9' }] })).toEqual({ code: 'A', '0-30 days qty': '3', '0-30 days value': '9' });
  });

  it('never shows a hidden figure as zero, and sorts by size', () => {
    expect(cellOf('money', null)).toBe('—');
    const col = columnsOf('sales.by_item', ['Item', 'Revenue'], [{ label: 'a', revenue: '9' }])[1];
    expect(sortRows([{ revenue: '9' }, { revenue: null }, { revenue: '10' }], col, true).map((r) => r['revenue'])).toEqual(['10', '9', null]);
  });

  it('puts money before counts in the strip and leaves dates out', () => {
    expect(totalTiles('sales.by_item', { rows: 3, from: '2026-12-01', receipts: 8, revenue: '14950' })).toEqual([
      { label: 'Revenue', value: '14,950.00' },
      { label: 'Receipts', value: '8' },
    ]);
  });
});

describe('Reports → filters and links', () => {
  const r = info({ filters: [{ name: 'range', type: 'enum', label: 'Period' }, { name: 'item_id', type: 'uuid', label: 'Item', required: true }] });
  it('starts with this month, keeps its own filters and asks for what it needs', () => {
    expect(startParams(r)).toEqual({ range: 'this_month' });
    expect(startParams(info())).toEqual({});
    expect(ownParams(r, { range: 'today', report: 'x', item_id: '' })).toEqual({ range: 'today' });
    expect(missingFilter(r, {})?.name).toBe('item_id');
    expect(missingFilter(r, { item_id: 'i' })).toBeNull();
  });
  it('finds by title and area', () => {
    const list = [r, info({ id: 'stock.slow', title: 'Slow and dead stock' })];
    expect(findReports(list, 'item sales').map((x) => x.id)).toEqual(['sales.by_item']);
    expect(findReports(list, 'stock').map((x) => x.id)).toEqual(['stock.slow']);
  });
  it('opens the document before the report', () => {
    expect(drillLink({ doc_type: 'mfg.work_order', doc_id: 'w', report: 'x' })?.route).toBe('/make/work-orders/w');
    expect(drillLink({ report: 'a.b', params: { item_id: 'i' } })).toEqual({ route: '/reports', query: { item_id: 'i', report: 'a.b' } });
    expect(drillLink({ doc_type: 'no.such', doc_id: '1' })).toBeNull();
  });
});

describe('Reports → schedules', () => {
  it('reads and writes the usual times', () => {
    for (const c of ['0 8 * * *', '30 7 * * 1', '15 18 28 * *', '0 8 * * 1-5']) expect(writeCron(readCron(c))).toBe(c);
    expect(whenText('30 7 * * 1')).toBe('Every Monday at 07:30');
    expect(whenText('0 8 1 * *')).toBe('Day 1 of every month at 08:00');
    expect(whenText('*/5 * * * *')).toBe('*/5 * * * *');
  });
  it('checks the addresses', () => {
    expect(readRecipients('a@b.co, c@d.co;a@b.co')).toEqual(['a@b.co', 'c@d.co']);
    expect(scheduleProblem('Daily', ['x'], readCron('0 8 * * *'))).toContain('x is not');
    expect(scheduleProblem('Daily', [], readCron('0 8 * * *'))).toBeNull();
    expect(movesAlong({ params: { range: 'today' } })).toBeTrue();
    expect(movesAlong({ params: { from: '2026-01-01' } })).toBeFalse();
  });
});

describe('Reports → several companies', () => {
  const c = (n: string) => ({ id: n, code: n, name: n, currency: 'PKR' });
  const rows = [{ key: 'sales', label: 'Sales', section: 'Profit and loss', values: ['1', '2'], total: '3' }];
  it('adds a sum only for two or more', () => {
    expect(companySheet({ to: '', currency: 'PKR', companies: [c('A'), c('B')], rows }).rows).toEqual([
      { kind: 'head', cells: ['Profit and loss'] },
      { kind: 'line', count: false, cells: ['Sales', '1', '2', '3'] },
    ]);
    expect(companySheet({ to: '', currency: 'PKR', companies: [c('A')], rows: [] }).columns.length).toBe(2);
  });
});
