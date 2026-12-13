import { LookupResult } from './pos.api';
import { MenuGroup, PosMenu, addToCart, cartTotals, choiceProblem, kitchenLines, lineChoices, lineFromLookup, menuGroupsFor, saleBody, toggleChoice, unitPrice, withChoices } from './pos-cart';
import { kotHtml } from './pos-printer';

const NONE = '00000000-0000-0000-0000-000000000000';
const pizza = { item_id: 'pizza', code: 'PZ', name: 'Pizza', item_type: 'stock', status: 'active', barcode: '', uom_id: 'u', uom: 'pcs', factor: '1', base_uom: 'pcs', price: '1000', min_price: '0', stock: '10' } as LookupResult;
const opt = (id: string, price: string, item_id = NONE) => ({ id, name: id, sort: 0, price, item_id, qty: '1', is_active: true });
const size: MenuGroup = { id: 'g-size', name: 'Size', min_choices: 1, max_choices: 1, is_active: true, options: [opt('Regular', '0'), opt('Large', '300')] };
const tops: MenuGroup = { id: 'g-tops', name: 'Toppings', min_choices: 0, max_choices: 2, is_active: true, options: [opt('Extra cheese', '150', 'cheese'), opt('No onion', '0'), opt('Olives', '100'), { ...opt('Old', '50'), is_active: false }] };
const menu: PosMenu = { groups: [size, tops, { ...size, id: 'g-off', is_active: false }], items: { pizza: ['g-size', 'g-tops', 'g-off'] } };

describe('menu choices (R1)', () => {
  it('lists an item’s active groups with their active options, in order', () => {
    const gs = menuGroupsFor(menu, 'pizza');
    expect(gs.map((g) => g.id)).toEqual(['g-size', 'g-tops']);
    expect(gs[1].options.map((o) => o.id)).toEqual(['Extra cheese', 'No onion', 'Olives']);
    expect(menuGroupsFor(menu, 'burger')).toEqual([]);
    expect(menuGroupsFor(null, 'pizza')).toEqual([]);
  });

  it('swaps a one-choice group and caps a group at its maximum', () => {
    const gs = menuGroupsFor(menu, 'pizza');
    let c = toggleChoice(gs, [], 'Regular');
    c = toggleChoice(gs, c, 'Large');
    expect(c).toEqual(['Large']);
    c = toggleChoice(gs, c, 'Extra cheese');
    c = toggleChoice(gs, c, 'No onion');
    expect(toggleChoice(gs, c, 'Olives')).toEqual(c); // already two toppings
    expect(toggleChoice(gs, c, 'No onion')).toEqual(['Large', 'Extra cheese']);
  });

  it('names the group a choice breaks', () => {
    const gs = menuGroupsFor(menu, 'pizza');
    expect(choiceProblem(gs, [])).toEqual({ group: 'Size', kind: 'required', n: 1 });
    expect(choiceProblem(gs, ['Large', 'Extra cheese', 'No onion', 'Olives'])).toEqual({ group: 'Toppings', kind: 'tooMany', n: 2 });
    expect(choiceProblem(gs, ['Large'])).toBeNull();
  });

  it('prices two large pizzas with extra cheese at 2,900 and sends the choices and note', () => {
    const gs = menuGroupsFor(menu, 'pizza');
    const l = withChoices({ ...lineFromLookup(pizza, '2') }, gs, ['No onion', 'Large', 'Extra cheese'], ' well done ');
    expect(l.modifiers).toEqual(['Large', 'Extra cheese', 'No onion']);
    expect(unitPrice(l)).toBe('1450.0000');
    expect(cartTotals([l]).total).toBe('2900.00');
    expect(lineChoices(l)).toBe('Large, Extra cheese, No onion · well done');
    const body = saleBody({ shiftId: 's', lines: [l], tenders: [], customer: null, clientUuid: 'c' });
    const sl = body.lines[0];
    expect([sl.item_id, sl.qty, sl.unit_price, sl.note]).toEqual(['pizza', '2.000000', '1000.0000', 'well done']);
    expect(sl.modifiers).toEqual(['Large', 'Extra cheese', 'No onion']);
    const k = kitchenLines([l])[0];
    expect([k.name, k.qty, k.detail]).toEqual(['Pizza', '2', 'Large, Extra cheese, No onion · well done']);
    const kot = kotHtml({ no: 1, table: 'T1', covers: 2, at: new Date(0), by: '', lines: kitchenLines([l]) }, { title: 'K', table: 'Table', takeaway: 'Take', guests: 'G', ticket: '#' }, 'thermal80');
    expect(kot).toContain('Large, Extra cheese, No onion · well done');
  });

  it('never merges a line that has choices with a new scan', () => {
    const l = withChoices(lineFromLookup(pizza), menuGroupsFor(menu, 'pizza'), ['Large'], '');
    const { lines } = addToCart([l], pizza);
    expect(lines.length).toBe(2);
  });
});
