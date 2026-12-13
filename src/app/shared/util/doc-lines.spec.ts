import { ItemRef } from '../data/lookup.api';
import {
  ItemLine,
  baseHint,
  baseQty,
  blankItemLine,
  defaultsFor,
  isFilled,
  itemUoms,
  linePrecision,
  priceIn,
  reconcileLine,
  reconcileLines,
  trimZeros,
  uomOptions,
} from './doc-lines';

const rice: ItemRef = {
  id: 'rice',
  code: 'RICE',
  name: 'Rice',
  item_type: 'stock',
  base_uom_id: 'kg',
  base_uom_code: 'kg',
  base_uom_precision: 3,
  sale_price: '260.0000',
  last_cost: '200.0000',
  tracking: 'none',
  track_mode: 'qty_only',
  uoms: [{ uom_id: 'bag', code: 'Bag', factor: '25', precision: 0, is_purchase_default: true }],
};

const line = (patch: Partial<ItemLine>): ItemLine => ({ ...blankItemLine(), item: rice, uom_id: 'kg', ...patch });

describe('item units', () => {
  it('always includes the base unit', () => {
    expect(itemUoms(rice).map((u) => u.uom_id)).toEqual(['kg', 'bag']);
    expect(itemUoms(null)).toEqual([]);
  });

  it('builds select options', () => {
    expect(uomOptions(rice)).toEqual([
      { value: 'kg', label: 'kg' },
      { value: 'bag', label: 'Bag' },
    ]);
  });

  it('defaults a purchase to the purchase unit at cost × factor', () => {
    expect(defaultsFor(rice, 'purchase')).toEqual({ uom_id: 'bag', price: '5000' });
  });

  it('defaults a sale to the base unit at the sale price', () => {
    expect(defaultsFor(rice, 'sales')).toEqual({ uom_id: 'kg', price: '260' });
  });

  it('uses a unit-specific sale price when one is set', () => {
    const bag = { uom_id: 'bag', code: 'Bag', factor: '25', precision: 0, sale_price: '6200.0000' };
    expect(priceIn(rice, bag, 'sales')).toBe('6200');
    expect(priceIn(rice, { ...bag, sale_price: null }, 'sales')).toBe('6500');
  });

  it('takes the quantity precision from the entered unit', () => {
    expect(linePrecision(line({ uom_id: 'bag' }))).toBe(0);
    expect(linePrecision(line({ uom_id: 'kg' }))).toBe(3);
  });

  it('converts an entered quantity to the base unit', () => {
    expect(baseQty(line({ uom_id: 'bag', qty: '4' }))).toBe('100');
    expect(baseQty(line({ uom_id: 'kg', qty: '2.5' }))).toBe('2.5');
  });

  it('says what a bag line comes to in kg (Scenario 2: 10 Bag @ 5,000)', () => {
    expect(baseHint(line({ uom_id: 'bag', qty: '10', price: '5000' }))).toBe('= 250 kg @ 200/kg');
    expect(baseHint(line({ uom_id: 'bag', qty: '10', price: '' }))).toBe('= 250 kg');
    expect(baseHint(line({ uom_id: 'kg', qty: '10', price: '200' }))).toBe('');
    expect(baseHint(line({ uom_id: 'bag', qty: '', price: '5000' }))).toBe('');
  });

  it('trims trailing zeros only after a decimal point', () => {
    expect(trimZeros('3500.0000')).toBe('3500');
    expect(trimZeros('2.50')).toBe('2.5');
    expect(trimZeros('100')).toBe('100');
  });

  it('knows when a line is filled', () => {
    expect(isFilled(line({ qty: '1' }))).toBeTrue();
    expect(isFilled(line({ qty: '' }))).toBeFalse();
    expect(isFilled({ ...blankItemLine(), qty: '1' })).toBeFalse();
  });
});

describe('reconcileLine', () => {
  it('works out the amount from quantity × price', () => {
    const prev = line({ price: '260' });
    const next = { ...prev, qty: '2.5' };
    expect(reconcileLine(prev, next, true)).toEqual(jasmine.objectContaining({ amount: '650.00', by_amount: false }));
  });

  it('works out the quantity when the amount is typed (sell by amount)', () => {
    const prev = line({ price: '260' });
    const next = { ...prev, amount: '500' };
    expect(reconcileLine(prev, next, true)).toEqual(jasmine.objectContaining({ qty: '1.923', amount: '500', by_amount: true }));
  });

  it('keeps the typed amount when the price changes afterwards', () => {
    const prev = line({ price: '260', qty: '1.923', amount: '500', by_amount: true });
    const next = { ...prev, price: '250' };
    expect(reconcileLine(prev, next, true)).toEqual(jasmine.objectContaining({ qty: '2', amount: '500', by_amount: true }));
  });

  it('goes back to quantity mode when the quantity is typed', () => {
    const prev = line({ price: '260', qty: '1.923', amount: '500', by_amount: true });
    const next = { ...prev, qty: '2' };
    expect(reconcileLine(prev, next, true)).toEqual(jasmine.objectContaining({ amount: '520.00', by_amount: false }));
  });

  it('ignores a typed amount where selling by amount is not allowed', () => {
    const prev = line({ price: '200', qty: '3', amount: '600.00' });
    const next = { ...prev, amount: '999' };
    expect(reconcileLine(prev, next, false).amount).toBe('600.00');
  });

  it('clears the amount while quantity or price is missing', () => {
    const prev = line({ price: '260', qty: '2', amount: '520.00' });
    expect(reconcileLine(prev, { ...prev, qty: '' }, true).amount).toBe('');
  });

  it('leaves a line without an item alone', () => {
    const blank = blankItemLine();
    expect(reconcileLine(undefined, blank, true)).toBe(blank);
  });
});

describe('reconcileLines', () => {
  it('only recomputes rows that changed', () => {
    const a = line({ price: '10', qty: '1', amount: '10.00' });
    const b = line({ price: '5' });
    const b2 = { ...b, qty: '3' };
    const out = reconcileLines([a, b], [a, b2], true);
    expect(out[0]).toBe(a);
    expect(out[1].amount).toBe('15.00');
  });
});
