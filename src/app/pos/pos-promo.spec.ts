import { LookupResult } from './pos.api';
import { addToCart, billBase, cartTotals, lineTotal, promoKey, promoQuoteLines, saleBody, setLine, spreadDiscount, withPromos } from './pos-cart';

const item = (id: string, price: string) =>
  ({ item_id: id, code: id, name: id, item_type: 'stock', status: 'active', barcode: '', uom_id: 'u', uom: 'pcs', factor: '1', base_uom: 'pcs', price, min_price: '0', stock: '10' }) as LookupResult;

function cart() {
  let lines = addToCart([], item('shampoo', '320'), '2').lines; // 640
  lines = addToCart(lines, item('juice', '80'), '3').lines; // 240
  lines = addToCart(lines, item('chips', '100'), '2').lines; // 200
  return lines;
}
const quote = { lines: [{ name: 'Shampoo 10%', discount: '64' }, { name: 'Juice 2+1', discount: '80' }, { discount: '0' }], total: '144' };

describe('promotions at the till (X1)', () => {
  it('asks for every line in order at its own price; weighed lines and amounts at zero', () => {
    const c = cart();
    const lines = setLine(c, c[2].key, { weight: '1.5', kg_price: '100' });
    expect(promoQuoteLines(lines)).toEqual([
      { item_id: 'shampoo', qty: '2.000000', unit_price: '320.0000' },
      { item_id: 'juice', qty: '3.000000', unit_price: '80.0000' },
      { item_id: 'chips', qty: '0', unit_price: '100.0000' },
    ]);
    // The quote depends on the cart, not on the promotions put on it.
    expect(promoKey(withPromos(cart(), quote))).toBe(promoKey(cart()));
  });

  it('puts the quote on the lines, in the totals and in the sale as the line discount', () => {
    const lines = withPromos(cart(), quote);
    expect(lines.map((l) => l.promo ?? '')).toEqual(['64.00', '80.00', '']);
    expect(lines[1].promo_name).toBe('Juice 2+1');
    expect(lineTotal(lines[0])).toBe('576.00');
    expect(cartTotals(lines)).toEqual({ items: 3, subtotal: '1080.00', discount: '144.00', total: '936.00' });
    const body = saleBody({ shiftId: 's', lines, tenders: [], customer: null, clientUuid: 'c' });
    expect(body.lines.map((l) => l.discount)).toEqual(['64.0000', '80.0000', undefined]);
    // A new quote without the offer takes it off again.
    expect(withPromos(lines, { lines: [], total: '0' }).every((l) => !l.promo)).toBeTrue();
  });

  it('a bill discount is worked out on what is left after the promotions', () => {
    const lines = withPromos(cart(), quote);
    expect(billBase(lines)).toBe('936.00');
    const spread = spreadDiscount(lines, '93.60');
    expect(cartTotals(spread).total).toBe('842.40');
    expect(spread[0].promo).toBe('64.00'); // the promotion stays
  });
});
