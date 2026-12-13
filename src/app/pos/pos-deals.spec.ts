import { LookupResult } from './pos.api';
import { MenuGroup, cartTotals, choiceProblem, dealOpen, dropChoice, kitchenLines, lineFromLookup, saleBody, startChoices, timesPicked, toggleChoice, withChoices } from './pos-cart';

const part = (id: string, price = '0') => ({ id, name: id, sort: 0, price, item_id: 'i-' + id, qty: '1', is_active: true });
const main: MenuGroup = { id: 'm', name: 'Main', kind: 'slot', min_choices: 1, max_choices: 1, is_active: true, options: [part('Burger'), part('Zinger', '100')] };
const side: MenuGroup = { id: 's', name: 'Side', kind: 'slot', min_choices: 1, max_choices: 1, is_active: true, options: [part('Fries')] };
const drinks: MenuGroup = { id: 'd', name: 'Drinks', kind: 'slot', min_choices: 2, max_choices: 2, is_active: true, options: [part('Coke'), part('Pepsi')] };
const deal = { item_id: 'deal', code: 'D1', name: 'Lunch Deal', item_type: 'service', status: 'active', barcode: '', uom_id: 'u', uom: 'pcs', factor: '1', base_uom: 'pcs', price: '899', min_price: '0', stock: '0' } as LookupResult;
const groups = [main, side, drinks];

describe('deals at the till (R2)', () => {
  it('fills a one-item part and leaves real choices open', () => {
    expect(startChoices(groups)).toEqual(['Fries']);
    expect(choiceProblem(groups, ['Fries'])).toEqual({ group: 'Main', kind: 'required', n: 1 });
  });

  it('lets a slot hold the same item twice, up to its size, and takes one off with −', () => {
    let c = toggleChoice(groups, ['Fries'], 'Coke');
    c = toggleChoice(groups, c, 'Coke');
    expect(timesPicked(c, 'Coke')).toBe(2);
    expect(toggleChoice(groups, c, 'Pepsi')).toEqual(c); // full
    c = dropChoice(c, 'Coke');
    c = toggleChoice(groups, c, 'Pepsi');
    expect(c).toEqual(['Fries', 'Coke', 'Pepsi']);
    expect(toggleChoice(groups, [...c, 'Burger'], 'Zinger')).toEqual([...c, 'Zinger']); // one-pick slot swaps
  });

  it('prices two deals with a Zinger upgrade at 1,998 and sends every pick', () => {
    const chosen = ['Zinger', 'Fries', 'Coke', 'Coke'];
    expect(choiceProblem(groups, chosen)).toBeNull();
    const l = withChoices(lineFromLookup(deal, '2'), groups, chosen, '');
    expect(cartTotals([l]).total).toBe('1998.00');
    expect(l.mod_label).toBe('Zinger, Fries, 2× Coke');
    expect(saleBody({ shiftId: 's', lines: [l], tenders: [], customer: null, clientUuid: 'c' }).lines[0].modifiers).toEqual(['Zinger', 'Fries', 'Coke', 'Coke']);
    expect(kitchenLines([l])[0].detail).toBe('Zinger, Fries, 2× Coke');
  });

  it('knows when a deal is on', () => {
    const lunch = { days: 31, from_time: '12:00', to_time: '16:00', valid_from: '', valid_to: '2026-12-31', is_active: true };
    expect(dealOpen(lunch, new Date(2026, 11, 14, 13, 0))).toBeTrue(); // Monday 13:00
    expect(dealOpen(lunch, new Date(2026, 11, 14, 11, 59))).toBeFalse();
    expect(dealOpen(lunch, new Date(2026, 11, 13, 13, 0))).toBeFalse(); // Sunday
    expect(dealOpen(lunch, new Date(2027, 0, 4, 13, 0))).toBeFalse(); // after the last day
    expect(dealOpen({ ...lunch, days: 127, from_time: '22:00', to_time: '02:00' }, new Date(2026, 11, 14, 1, 0))).toBeTrue();
    expect(dealOpen({ ...lunch, is_active: false }, new Date(2026, 11, 14, 13, 0))).toBeFalse();
    expect(dealOpen(undefined)).toBeTrue();
  });
});
