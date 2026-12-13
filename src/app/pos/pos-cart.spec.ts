import { LookupResult } from './pos.api';
import { addToCart, cartTotals, daysToExpiry, lineFromLookup, lineGross, lineLot, saleBody, setLine, weighable } from './pos-cart';

const hit = (o: Partial<LookupResult> = {}): LookupResult => ({
  item_id: 'set',
  code: 'MSET',
  name: 'Mixed Set',
  item_type: 'kit',
  status: 'active',
  barcode: '',
  uom_id: 'u-set',
  uom: 'set',
  factor: '1',
  base_uom: 'set',
  price: '300',
  min_price: '0',
  stock: '200',
  track_mode: 'dual',
  secondary_uom: 'g',
  kg_price: '3000',
  ...o,
});

describe('POS cart: count-and-weight items (Scenario 11)', () => {
  it('lets a dual item with a weight as its second unit go on the scale', () => {
    expect(weighable(lineFromLookup(hit()))).toBeTrue();
    expect(weighable(lineFromLookup(hit({ track_mode: 'qty_only', secondary_uom: '' })))).toBeFalse();
    expect(weighable(lineFromLookup(hit({ secondary_uom: 'pcs' })))).toBeFalse();
  });

  it('charges 10 sets by count, then 25 sets weighing 2.530 kg at 3,000 per kg', () => {
    let { lines } = addToCart([], hit(), '10');
    expect(lineGross(lines[0])).toBe('3000.00');
    const weighed = lineFromLookup(hit(), '25');
    lines = [...lines, weighed];
    lines = setLine(lines, weighed.key, { weight: '2.530', kg_price: '3000' });
    expect(lineGross(lines[1])).toBe('7590.00');
    expect(cartTotals(lines).total).toBe('10590.00');
    // A weighed line keeps its own row when the same item is scanned again.
    expect(addToCart(lines, hit(), '1').lines.length).toBe(2);

    const body = saleBody({ shiftId: 's', lines, tenders: [], customer: null, clientUuid: 'c' });
    expect(body.lines[0]).toEqual({ item_id: 'set', uom_id: 'u-set', qty: '10.000000', unit_price: '300.0000', discount: undefined });
    expect(body.lines[1]).toEqual({ item_id: 'set', uom_id: 'u-set', qty: '25.000000', price_basis: 'qty2', price_uom: 'kg', qty2: '2.530000', unit_price: '3000.0000' });
  });
});

describe('POS cart: batch items (pharmacy)', () => {
  const med = (lots: LookupResult['lots']) =>
    ({ item_id: 'pan', code: 'PANA', name: 'Panadol', item_type: 'stock', status: 'active', barcode: '', uom_id: 'pcs', uom: 'pcs', factor: '1', base_uom: 'pcs', price: '5', min_price: '0', stock: '20', lots }) as LookupResult;
  const lots = [
    { lot_id: 'soon', lot_no: 'B-SOON', expiry_date: '2027-01-20', qty: '10' },
    { lot_id: 'late', lot_no: 'B-LATE', expiry_date: '2028-01-01', qty: '10' },
  ];

  it('sells the first to expire unless a batch is chosen, and counts the days left', () => {
    const l = lineFromLookup(med(lots), '2');
    expect(lineLot(l)?.lot_no).toBe('B-SOON');
    expect(daysToExpiry(l, '2026-12-21')).toBe(30);
    expect(saleBody({ shiftId: 's', lines: [l], tenders: [], customer: null, clientUuid: 'c' }).lines[0].lot_id).toBeUndefined();
    const chosen = { ...l, lot_id: 'late' };
    expect(lineLot(chosen)?.lot_no).toBe('B-LATE');
    expect(saleBody({ shiftId: 's', lines: [chosen], tenders: [], customer: null, clientUuid: 'c' }).lines[0].lot_id).toBe('late');
    // A line with a chosen batch is not topped up by the next scan of the same item.
    expect(addToCart([chosen], med(lots), '1').lines.length).toBe(2);
    expect(daysToExpiry(lineFromLookup(med(undefined)), '2026-12-21')).toBeNull();
  });
});
