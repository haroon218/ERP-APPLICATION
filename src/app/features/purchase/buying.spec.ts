import { billBody, billRows } from './bill-new.page';
import { checkLines, checkText } from './grn.page';
import { chargeOf } from './landed-cost';
import { orderProgress } from './order-detail.page';
import { Grn, GrnLine, Order, OrderLine } from './purchase.api';
import { receiveBody, receiveRows, serialsNeeded } from './receive.page';

describe('buying records', () => {
  it('weighs order progress by value', () => {
    const line = (line_total: string, qty: string, qty_received: string) => ({ line_total, qty, qty_received, qty_billed: '0' }) as OrderLine;
    expect(orderProgress([line('900', '9', '9'), line('100', '1', '0')], 'qty_received')).toBe(90);
    expect(orderProgress([line('900', '9', '9')], 'qty_billed')).toBe(0);
    expect(orderProgress([], 'qty_received')).toBe(0);
  });

  it('accepts what a check does not reject, never more than waits', () => {
    const lines = [{ id: 'a', item_name: 'Fan', qty_pending: '10' }, { id: 'b', item_name: 'Rice', qty_pending: '0' }] as GrnLine[];
    expect(checkLines(lines, { a: '3' })).toEqual({ lines: [{ grn_line_id: 'a', accepted: '7', rejected: '3' }], error: '' });
    expect(checkLines(lines, { a: '11' }).error).toContain('Fan: only 10');
    expect(checkText({ qc_required: true, qc_status: 'pending', qty_rejected: '0' })).toBe('Waiting for check');
    expect(checkText({ qc_required: false, qc_status: '', qty_rejected: '0' } as Pick<GrnLine, 'qc_required' | 'qc_status' | 'qty_rejected'>)).toBe('');
  });

  it('sends the rejected units of a serial item', () => {
    const lines = [{ id: 'a', item_name: 'Phone', qty_pending: '3', serials: ['S1', 'S2', 'S3'] }] as unknown as GrnLine[];
    expect(checkLines(lines, {}, { a: ['S2'] }).lines).toEqual([{ grn_line_id: 'a', accepted: '2', rejected: '1', rejected_serials: ['S2'] }]);
    expect(checkLines(lines, {}, {}).lines).toEqual([{ grn_line_id: 'a', accepted: '3', rejected: '0' }]);
  });

  it('receives one serial number for each base unit', () => {
    const [row] = receiveRows({ lines: [{ id: 'l', item_id: 'i', qty: '4', qty_received: '0', uom_factor: '2', entered_uom_id: 'pair' }] } as unknown as Order);
    expect(serialsNeeded(row)).toBe('4');
    expect(receiveBody('2026-12-25', '', [{ ...row, serials: 'A1, A2\nA3 A4' }]).lines[0].serials).toEqual(['A1', 'A2', 'A3', 'A4']);
  });

  it('bills what is received and not billed, in the unit of the receipt', () => {
    const order = { lines: [{ id: 'ol', unit_price: '1200.0000', entered_uom_id: 'box', item_name: 'Tea' }] } as Order;
    const grn = (id: string, billed: string, pending = '0') =>
      ({ id, lines: [{ id: id + '1', po_line_id: 'ol', qty: '24', entered_qty: '2', qty_billed: billed, qty_rejected: '0', qty_pending: pending, item_name: 'Tea' }] }) as unknown as Grn;
    const rows = [...billRows(grn('g', '0'), order), ...billRows(grn('h', '12'), order)];
    expect(rows.map((r) => [r.open, r.price])).toEqual([['2', '1200'], ['1', '1200']]);
    expect(billRows(grn('done', '24'), order)).toEqual([]);
    expect(billRows(grn('check', '0', '24'), order)).toEqual([]);

    const body = billBody({ docDate: '2026-12-25', dueDate: '', vendorRef: '', rows: [rows[0], { ...rows[1], price: '1250' }], paidNow: '', method: 'cash', acceptVariance: false });
    expect(body.grn_ids).toEqual(['g', 'h']);
    // The order price is left to the server; only a changed price is sent.
    expect(body.lines?.map((l) => l.unit_price)).toEqual([undefined, '1250.0000']);
    expect(body.payment).toBeUndefined();
  });

  it('owes a landed charge to its vendor, or pays it on the spot', () => {
    const f = { type: 'freight', amount: '300', share: 'value', vendor: null, method: 'cash' };
    expect(chargeOf(f)).toEqual(jasmine.objectContaining({ amount: '300.0000', pay_method: 'cash' }));
    expect(chargeOf({ ...f, vendor: 'v' }).pay_method).toBeUndefined();
  });
});
