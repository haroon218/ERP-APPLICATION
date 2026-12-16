import { patchRequest, shelfLifeDays, valuesOf, ItemDetail } from '../items/items.api';
import { StaleRow, bakeLines, pickupText, preorderProblem, preorderTotal, staleSaleValue } from './bakery.api';

describe('bakery (X4)', () => {
  it('bakes only lines with a positive quantity', () => {
    expect(bakeLines([{ item_id: 'a', qty: '20' }, { item_id: 'b', qty: '0' }, { item_id: 'c', qty: '' }, { item_id: 'd', qty: ' 1 ' }])).toEqual([
      { item_id: 'a', qty: '20' },
      { item_id: 'd', qty: '1' },
    ]);
  });

  it('adds up a pre-order and checks it', () => {
    expect(preorderTotal([{ qty: '1', price: '3000' }, { qty: '2', price: '150.5' }])).toBe('3301.00');
    expect(preorderProblem(false, '2027-01-02', '16:00', 1, '3000', '1000')).toBe('Choose the customer.');
    expect(preorderProblem(true, '2027-01-02', '', 1, '3000', '1000')).toBe('Give the pickup date and time.');
    expect(preorderProblem(true, '2027-01-02', '16:00', 0, '0', '')).toBe('Add what the customer ordered.');
    expect(preorderProblem(true, '2027-01-02', '16:00', 1, '3000', '5000')).toBe('The deposit is more than the order.');
    expect(preorderProblem(true, '2027-01-02', '16:00', 1, '3000', '1000')).toBeNull();
    expect(preorderProblem(true, '2027-01-02', '16:00', 1, '3000', '')).toBeNull();
  });

  it('says when a pickup is', () => {
    expect(pickupText('2027-01-02T16:00', '2027-01-02')).toBe('Today 16:00');
    expect(pickupText('2027-01-03T11:30', '2027-01-02')).toBe('Tomorrow 11:30');
    expect(pickupText('2027-01-01T09:00', '2026-12-31')).toBe('Tomorrow 09:00');
    expect(pickupText('2027-01-18T16:00', '2027-01-02')).toBe('18 Jan 16:00');
  });

  it('values the stale stock at sale price', () => {
    const r = { qty: '5', sale_price: '200' } as StaleRow;
    expect(staleSaleValue([r, { ...r, qty: '1.5', sale_price: '100' }])).toBe('1150.00');
  });

  it('sends the shelf life only when the form holds it', () => {
    const item = { name: 'Bread', base_uom: 'pcs', last_cost: '100', sale_price: '200', version: 3, shelf_life_days: null } as unknown as ItemDetail;
    expect('shelf_life_days' in patchRequest(3, valuesOf(item))).toBe(false);
    expect(patchRequest(3, { ...valuesOf(item), shelf_life_days: '2' }).shelf_life_days).toBe(2);
    expect(patchRequest(3, { ...valuesOf({ ...item, shelf_life_days: 1 }), shelf_life_days: '' }).shelf_life_days).toBe(0);
    expect(valuesOf({ ...item, shelf_life_days: 1 })['shelf_life_days']).toBe('1');
    expect(shelfLifeDays('-3')).toBe(0);
    expect(shelfLifeDays('2.7')).toBe(2);
  });
});
