import { LookupResult } from './pos.api';
import { addToCart, billBase, billDiscountAmount, cartTotals, equalShares, spreadDiscount } from './pos-cart';

const item = (id: string, price: string, extra: Partial<LookupResult> = {}) =>
  ({ item_id: id, code: id, name: id, item_type: 'stock', status: 'active', barcode: '', uom_id: 'u', uom: 'pcs', factor: '1', base_uom: 'pcs', price, min_price: '0', stock: '10', ...extra }) as LookupResult;

function cart() {
  let lines = addToCart([], item('burger', '600'), '2').lines; // 1200
  lines = addToCart(lines, item('coke', '150'), '1').lines; // 150
  lines = addToCart(lines, item('fries', '250'), '1').lines; // 250
  return lines;
}

describe('bill discount, coupon and split (R5)', () => {
  it('takes a percent or an amount off the bill, never more than the bill', () => {
    const lines = cart();
    expect(billBase(lines)).toBe('1600.00');
    expect(billDiscountAmount(lines, 'pct', '10')).toBe('160.00');
    expect(billDiscountAmount(lines, 'amount', '100')).toBe('100.00');
    expect(billDiscountAmount(lines, 'amount', '5000')).toBe('1600.00');
    expect(billDiscountAmount(lines, 'pct', '0')).toBe('0.00');
  });

  it('spreads the discount over the lines so the bill drops by exactly that much', () => {
    const lines = spreadDiscount(cart(), '100');
    expect(lines.map((l) => l.discount)).toEqual(['75.01', '9.37', '15.62']);
    expect(cartTotals(lines).total).toBe(cartTotals(cart()).total.replace('1600', '1500'));
    const odd = spreadDiscount(cart(), '33.33');
    const given = odd.map((l) => Number(l.discount)).reduce((a, b) => a + b, 0);
    expect(given.toFixed(2)).toBe('33.33');
  });

  it('leaves service lines alone and clears the spread with zero', () => {
    let lines = cart();
    lines = [...lines, { ...lines[1], key: 99, item_id: 'delivery', service: true, discount: '0' }];
    const spread = spreadDiscount(lines, '160');
    expect(spread[3].discount).toBe('0');
    expect(spreadDiscount(spread, '0').map((l) => Number(l.discount))).toEqual([0, 0, 0, 0]);
  });

  it('splits a total into equal shares that add up to the cent', () => {
    expect(equalShares('1000', 3)).toEqual(['333.34', '333.33', '333.33']);
    expect(equalShares('90', 2)).toEqual(['45.00', '45.00']);
    expect(equalShares('10', 0)).toEqual([]);
  });
});
