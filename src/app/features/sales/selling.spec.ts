import { ItemRef } from '../../shared/data/lookup.api';
import { OpenItem } from '../../shared/util/allocation';
import { ItemLine } from '../../shared/util/doc-lines';
import { DueCustomer } from './orders.api';
import { preorderTotals } from '../bakery/bakery.api';
import { dueTotals } from '../credit/due-list.page';
import { installmentState } from '../credit/loan-detail.page';
import { loanOpen } from '../credit/loans.card';
import { writeOffMax } from '../credit/write-off.panel';
import { openTotals } from '../parties/party-account.page';
import { docLink } from '../parties/party-ledger.card';
import { feeDue } from './installments.card';
import { lineDiscount } from './line-discount';
import { looseReturnBody, looseReturnErrors } from './loose-return.page';

const open = (id: string, doc_no: string, amount: string, due_date = '2026-03-01'): OpenItem => ({ id, doc_no, doc_date: '2026-02-01', due_date, amount, open_amount: amount });
const item = (tracking = 'none') => ({ id: 'i1', code: 'I', name: 'Item', tracking }) as unknown as ItemRef;
const line = (v: Partial<ItemLine> & Record<string, unknown> = {}): ItemLine => ({ _id: 1, item: item(), uom_id: null, qty: '1', price: '', amount: '', by_amount: false, ...v }) as unknown as ItemLine;

describe('selling: what is owed', () => {
  it('splits an account into open bills, the late part and credits', () => {
    const items = [open('a', 'INV-1', '100.00', '2026-03-01'), open('b', 'INV-2', '50.50', '2026-03-10'), open('c', 'RCV-1', '-20.00')];
    expect(openTotals(items, '2026-03-10')).toEqual({ bills: '150.50', overdue: '100.00', credits: '20.00' });
  });

  it('writes off at most the ticked bills, or all of them, and never a credit', () => {
    const items = [open('a', 'INV-1', '100'), open('b', 'INV-2', '40'), open('c', 'RCV-1', '-20')];
    expect(writeOffMax(items, new Set())).toBe('140.00');
    expect(writeOffMax(items, new Set(['b']))).toBe('40.00');
  });

  it('adds the open installments of each loan and finds the next one due', () => {
    const m = loanOpen([open('1', 'LN-1', '500', '2026-04-30'), open('2', 'LN-1', '500', '2026-03-31'), open('3', 'LN-2', '0')]);
    expect(m.get('LN-1')).toEqual({ open: '1000.00', next: '2026-03-31' });
    expect(m.has('LN-2')).toBeFalse();
  });

  it('names the state of a loan installment', () => {
    const i = { due_date: '2026-03-31', amount: '500', open_amount: '500', paid: false } as unknown as Parameters<typeof installmentState>[0];
    expect(installmentState(i, '2026-03-31').label).toBe('Not due');
    expect(installmentState(i, '2026-04-01').label).toBe('Late');
    expect(installmentState({ ...i, open_amount: '200' }, '2026-03-01').label).toBe('Partly paid');
    expect(installmentState({ ...i, open_amount: '0' }, '2026-04-01').label).toBe('Paid');
  });

  it('counts the late customers of the due list', () => {
    const t = dueTotals([{ overdue: '10' }, { overdue: '0' }, { overdue: '5.5' }] as unknown as DueCustomer[]);
    expect(t.overdue).toBe('15.50');
    expect(t.late).toBe(2);
  });

  it('charges a late fee once, only on a late open part of a plan with a fee', () => {
    const i = { open_amount: '100', due_date: '2026-03-01', late_fee_charged: false } as Parameters<typeof feeDue>[0];
    expect(feeDue(i, '25', '2026-03-02')).toBeTrue();
    expect(feeDue(i, '25', '2026-03-01')).toBeFalse();
    expect(feeDue(i, '', '2026-03-02')).toBeFalse();
    expect(feeDue({ ...i, late_fee_charged: true } as typeof i, '25', '2026-03-02')).toBeFalse();
    expect(feeDue({ ...i, open_amount: '0' }, '25', '2026-03-02')).toBeFalse();
  });

  it('links a ledger row to its document when there is a screen for it', () => {
    expect(docLink('sales.invoice', 'x')).toEqual(['/sales/invoices', 'x']);
    expect(docLink('sales.loan', 'x')).toEqual(['/credit/loans', 'x']);
    expect(docLink('something.else', 'x')).toBeNull();
  });
});

describe('selling: lines', () => {
  it('ignores a discount on a line sold by amount', () => {
    expect(lineDiscount(line({ discount: '5' }))).toBe('5');
    expect(lineDiscount(line({ discount: '0' }))).toBe('');
    expect(lineDiscount(line({ discount: '5', by_amount: true }))).toBe('');
  });

  const form = { customerId: '', warehouseId: 'w', date: '2026-03-01', reason: ' Receipt lost ', refund: 'cash', toState: 'sellable' } as unknown as Parameters<typeof looseReturnErrors>[1];

  it('needs a reason, an item and, for a credit note, the customer', () => {
    expect(looseReturnErrors([line()], form)).toEqual({});
    expect(Object.keys(looseReturnErrors([line({ item: null })], { ...form, reason: '', refund: 'credit_note' } as typeof form)).sort()).toEqual(['customer_id', 'lines', 'reason']);
    expect(looseReturnErrors([line({ item: item('lot') })], form)['lines[0].lot_id']).toBeTruthy();
  });

  it('leaves a blank price for the server', () => {
    const b = looseReturnBody([line({ qty: '2' }), line({ item: null })], form);
    expect(b.lines).toEqual([{ item_id: 'i1', qty: '2' }]);
    expect(b.customer_id).toBeUndefined();
    expect(b.reason).toBe('Receipt lost');
  });
});

describe('pre-orders', () => {
  it('counts open, today and late orders and what is still to pay', () => {
    const rows = [
      { status: 'open' as const, pickup_at: '2026-03-01T10:00', balance: '900' },
      { status: 'open' as const, pickup_at: '2026-03-01T18:00', balance: '100.50' },
      { status: 'collected' as const, pickup_at: '2026-03-01T09:00', balance: '0' },
    ];
    expect(preorderTotals(rows, '2026-03-01T12:00')).toEqual({ open: 2, today: 2, late: 1, toCollect: '1000.50' });
  });
});
