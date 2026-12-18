import { ReorderRow, openingProblem, openingTotal, ordersFrom, priceProblem } from './stock-setup';

describe('stock set-up (C5)', () => {
  it('checks a price before it is saved', () => {
    expect(priceProblem('i', '90', '10')).toBeNull();
    expect(priceProblem('i', '0', '')).toBeNull();
    expect(priceProblem(undefined, '90', '')).toBe('Choose the item.');
    expect(priceProblem('i', '', '')).toBe('Give the price.');
    expect(priceProblem('i', '90', '-1')).toContain('below zero');
  });

  it('checks and values opening stock', () => {
    const line = { item_id: 'i', qty: '10', unit_cost: '25' };
    expect(openingProblem('w', [line])).toBeNull();
    expect(openingProblem('w', [{ ...line, unit_cost: '0' }])).toBeNull();
    expect(openingProblem(null, [line])).toBe('Choose the warehouse.');
    expect(openingProblem('w', [])).toBe('Add at least one item.');
    expect(openingProblem('w', [{ ...line, qty: '' }])).toContain('quantity');
    expect(openingProblem('w', [{ ...line, unit_cost: '' }])).toContain('cost');
    expect(openingTotal([line, { qty: '2', unit_cost: '100.5' }, { qty: '3', unit_cost: '' }])).toBe('451');
  });

  it('makes one purchase order per vendor from the suggestions', () => {
    const row = (item_id: string, vendor_id: string | null, suggested_qty: string, last_price: string | null): ReorderRow => ({
      item_id, code: item_id, name: item_id, uom: 'pcs', on_hand: '1', reorder_level: '5', max_qty: null, suggested_qty, vendor_id, vendor_name: vendor_id, last_price,
    });
    const orders = ordersFrom([row('a', 'v1', '10', '50'), row('b', 'v2', '4', null), row('c', 'v1', '6', '20'), row('d', null, '9', null), row('e', 'v2', '5', '7')], { c: '12', e: '0' }, 'w', '2027-01-05');
    expect(orders.length).toBe(2);
    expect(orders[0]).toEqual({ vendor_id: 'v1', warehouse_id: 'w', doc_date: '2027-01-05', notes: 'From reorder suggestions',
      lines: [{ item_id: 'a', entered_qty: '10', unit_price: '50' }, { item_id: 'c', entered_qty: '12', unit_price: '20' }] });
    expect(orders[1].lines).toEqual([{ item_id: 'b', entered_qty: '4', unit_price: '0' }]);
  });
});
