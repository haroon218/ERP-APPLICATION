import { blankItemLine } from '../../shared/util/doc-lines';
import { blankParty, createBody, partyToInput } from '../parties/parties.api';
import { returnableBillQty } from '../purchase/purchase-returns.page';
import { Rfq, quoteLines, requisitionActions } from '../purchase/procure.api';
import { requestLines } from '../purchase/requisitions.page';
import { ruleProblem } from './commissions.page';
import { pct } from './doc-lists.page';
import { docLines } from './doc-form.page';
import { deliveryLines } from './order-detail.page';
import { OrderDetailLine, hasId, splitEven, toDeliver } from './orders.api';

const item = { id: 'i1', code: 'C', name: 'Chair', base_uom_id: 'u1', base_uom_code: 'pcs', uoms: [] } as never;
const line = (over: Partial<OrderDetailLine>): OrderDetailLine =>
  ({ id: 'l1', line_no: 1, item_id: 'i1', item_name: 'Chair', uom: 'pcs', qty: '5', qty_delivered: '0', qty_invoiced: '0', unit_price: '150', line_total: '750', tax_amount: '0', ...over });

describe('Sell → quotations, orders, deliveries', () => {
  it('sends a blank price as no price (the price list decides) and skips empty rows', () => {
    const rows = [{ ...blankItemLine(), item, uom_id: 'u1', qty: '5', price: '' }, { ...blankItemLine(), item, uom_id: 'u1', qty: '2', price: '150' }, blankItemLine()];
    const out = docLines(rows);
    expect(out.length).toBe(2);
    expect(out[0].unit_price).toBeUndefined();
    expect(out[1].unit_price).toBe('150.0000');
    expect(out[0].qty).toBe('5');
  });

  it('works out what is left to deliver and checks a delivery', () => {
    const a = line({ qty: '5', qty_delivered: '2' });
    const b = line({ id: 'l2', qty: '3', qty_delivered: '3' });
    expect(toDeliver(a)).toBe('3');
    expect(toDeliver(b)).toBe('0');
    expect(deliveryLines([a, b], { l1: '2' })).toEqual([{ order_line_id: 'l1', qty: '2' }]);
    expect(deliveryLines([a, b], { l1: '4' })).toBeNull();
    expect(deliveryLines([a, b], { l1: '', l2: '0' })).toEqual([]);
  });

  it('reads the all-zero id as no document', () => {
    expect(hasId('00000000-0000-0000-0000-000000000000')).toBe(false);
    expect(hasId('')).toBe(false);
    expect(hasId('0190a1b2-0000-7000-8000-000000000001')).toBe(true);
  });

  it('shows the delivered share in whole percent', () => {
    expect(pct('2', '5')).toBe('40');
    expect(pct('1', '3')).toBe('33');
    expect(pct('0', '0')).toBe('0');
  });

  it('splits installments like the server: rounded down, the rest on the last part', () => {
    expect(splitEven('1000', 3)).toEqual(['333.33', '333.33', '333.34']);
    expect(splitEven('900', 3)).toEqual(['300.00', '300.00', '300.00']);
    expect(splitEven('900', 0)).toEqual([]);
  });

  it('checks a commission rule: a percent from 0 to 100', () => {
    expect(ruleProblem('Shoes 2%', '2')).toBeNull();
    expect(ruleProblem('', '2')).toContain('name');
    expect(ruleProblem('X', '0')).toContain('percent');
    expect(ruleProblem('X', '101')).toContain('percent');
  });

  it('keeps the salesperson and payment terms of a customer when it is saved', () => {
    const v = partyToInput({ id: 'p', code: 'C1', name: 'Omar', kind: 'organisation', is_customer: true, is_vendor: false, phone: null, email: null, tax_id: null, version: 1,
      customer: { credit_limit: '0', credit_days: 15, credit_policy: 'warn', payment_term_id: 'pt', salesperson_id: 'emp1' } });
    expect(v.salesperson_id).toBe('emp1');
    const body = createBody(v) as { customer: { salesperson_id?: string; payment_term_id?: string } };
    expect(body.customer.salesperson_id).toBe('emp1');
    expect(body.customer.payment_term_id).toBe('pt');
    const none = createBody({ ...blankParty('customer'), name: 'Walk' }) as { customer: { salesperson_id?: string } };
    expect(none.customer.salesperson_id).toBeUndefined();
  });
});

describe('Buy → requisitions, price requests, returns', () => {
  it('sends requested items without prices', () => {
    const out = requestLines([{ ...blankItemLine(), item, uom_id: 'u1', qty: '10' }, blankItemLine()]);
    expect(out).toEqual([{ item_id: 'i1', entered_qty: '10', entered_uom_id: 'u1', uom: undefined }].map((l) => ({ ...l, uom: out[0].uom })));
  });

  it('allows the next steps of a requisition by status', () => {
    expect(requisitionActions('draft')).toEqual(['submit', 'approve', 'cancel']);
    expect(requisitionActions('approved')).toEqual(['close', 'cancel']);
    expect(requisitionActions('closed')).toEqual([]);
  });

  it('needs a price for every item of a quote', () => {
    const rfq = { lines: [{ id: 'r1', item_id: 'i1', item_name: 'A', entered_qty: '1', entered_uom_id: 'u' }, { id: 'r2', item_id: 'i2', item_name: 'B', entered_qty: '1', entered_uom_id: 'u' }] } as Rfq;
    expect(quoteLines(rfq, { r1: '10', r2: '0' })).toEqual([
      { rfq_line_id: 'r1', item_id: 'i1', unit_price: '10' },
      { rfq_line_id: 'r2', item_id: 'i2', unit_price: '0' },
    ]);
    expect(quoteLines(rfq, { r1: '10' })).toBeNull();
    expect(quoteLines(rfq, { r1: '10', r2: '-1' })).toBeNull();
  });

  it('only lets go back what was billed and not yet returned', () => {
    expect(returnableBillQty({ qty: '10', returned_qty: '4' })).toBe('6');
    expect(returnableBillQty({ qty: '10', returned_qty: '10' })).toBe('0');
  });
});
