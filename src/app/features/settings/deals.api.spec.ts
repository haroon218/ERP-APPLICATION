import { toItemRef } from '../../shared/data/lookup.api';
import { DealRow, blankDeal, dealBody, dealProblem, dealToDraft, listValue, windowText } from './deals.api';

const ROW: DealRow = {
  item_id: 'd1', code: 'ITM-9', name: 'Lunch Deal', price: '899.0000', list_value: '1000.0000',
  window: { days: 31, from_time: '12:00', to_time: '16:00', valid_from: '', valid_to: '', is_active: true },
  slots: [
    { id: 'g1', name: 'Main', pick: 1, parts: [
      { id: 'o1', item_id: 'b', item_name: 'Burger', qty: '1.000000', upgrade: '0.0000', list_price: '600.0000' },
      { id: 'o2', item_id: 'z', item_name: 'Zinger', qty: '1.000000', upgrade: '100.0000', list_price: '700.0000' }] },
    { id: 'g2', name: 'Drink', pick: 2, parts: [{ id: 'o3', item_id: 'c', item_name: 'Coke', qty: '1.000000', upgrade: '0.0000', list_price: '150.0000' }] },
  ],
};

describe('deals screen', () => {
  it('round-trips a deal through the form', () => {
    const d = dealToDraft(ROW);
    expect(listValue(d)).toBe('900.00'); // cheapest main 600 + 2 × 150
    const body = dealBody(d);
    expect(body.window).toEqual({ days: 31, from_time: '12:00', to_time: '16:00', valid_from: '', valid_to: '', is_active: true });
    expect(body.slots[0]).toEqual({ id: 'g1', name: 'Main', pick: 1, parts: [
      { id: 'o1', item_id: 'b', qty: '1.000000', upgrade: '0.0000' }, { id: 'o2', item_id: 'z', qty: '1.000000', upgrade: '100.0000' }] });
    expect(body.slots[1].pick).toBe(2);
  });

  it('explains what is missing', () => {
    const d = blankDeal();
    expect(dealProblem(d)).toContain('name');
    expect(dealProblem({ ...d, name: 'X' })).toContain('price');
    expect(dealProblem({ ...d, name: 'X', price: '500' })).toContain('Main: add at least one item');
    const item = toItemRef({ id: 'b', code: 'B', name: 'Burger' });
    const ok = { ...d, name: 'X', price: '500', slots: [{ ...d.slots[0], parts: [{ id: '', item, qty: '1', upgrade: '0' }] }] };
    expect(dealProblem(ok)).toBeNull();
    expect(dealProblem({ ...ok, days: 0 })).toContain('day');
    expect(dealProblem({ ...ok, from_time: '12:00' })).toContain('both');
    expect(dealProblem({ ...ok, slots: [ok.slots[0], { ...ok.slots[0] }] })).toContain('Two parts');
  });

  it('says when a deal is on', () => {
    expect(windowText(ROW.window)).toBe('Mon–Fri 12:00–16:00');
    expect(windowText({ days: 127, from_time: '', to_time: '' })).toBe('Every day');
    expect(windowText({ days: 96, from_time: '', to_time: '', valid_to: '2026-12-31' })).toBe('Sat, Sun (… to 2026-12-31)');
  });
});
