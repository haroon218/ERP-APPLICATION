import { blankBy, blankPart, recipeBody } from '../items/recipe.api';
import { batchBody, batchProblem, yieldPct } from './process.api';

describe('process batches (X9)', () => {
  const item = (id: string) => ({ id, base_uom_code: 'kg' }) as never;

  it('works out the yield', () => {
    expect(yieldPct('200', '190')).toBe('95.0');
    expect(yieldPct('200', '')).toBe('100.0');
    expect(yieldPct('', '190')).toBe('');
  });

  it('checks a batch before it is made', () => {
    expect(batchProblem(true, '200', '190', false)).toBeNull();
    expect(batchProblem(true, '200', '', false)).toBeNull();
    expect(batchProblem(false, '200', '', false)).toBe('Choose the product.');
    expect(batchProblem(true, '0', '', false)).toBe('Give the batch size.');
    expect(batchProblem(true, '200', '0', false)).toBe('Give how much was made.');
    expect(batchProblem(true, '200', '190', true)).toBe('An ingredient is short. Buy it or make a smaller batch.');
  });

  it('sends what was made and only the by-products weighed differently', () => {
    const f = { warehouseId: 'w', date: '2027-01-02', itemId: 'syrup', size: '200', made: '190', lotNo: ' SY-1 ', expiry: '2027-08-31' };
    const plan = [
      { item_id: 'pulp', code: 'PULP', name: 'Pulp', uom: 'kg', qty: '10.000000' },
      { item_id: 'peel', code: 'PEEL', name: 'Peel', uom: 'kg', qty: '4.000000' },
    ];
    const body = batchBody(f, plan, ['10', '']);
    expect(body).toEqual({
      warehouse_id: 'w',
      date: '2027-01-02T00:00:00Z',
      item_id: 'syrup',
      qty: '200',
      actual_qty: '190',
      lot_no: 'SY-1',
      expiry_date: '2027-08-31T00:00:00Z',
      byproducts: [{ item_id: 'peel', qty: '0' }],
    });
    const plain = batchBody({ ...f, made: '', lotNo: '', expiry: '' }, plan, ['10', '4']);
    expect(plain.actual_qty).toBeUndefined();
    expect(plain.byproducts).toBeUndefined();
    expect(plain.lot_no).toBeUndefined();
  });

  it('puts strengths and by-products on a formula, never on a combo', () => {
    const rows = [{ ...blankPart(), item: item('conc'), qty: '0.2', strength: '50' }, { ...blankPart(), item: item('sugar'), qty: '0.5' }];
    const by = [{ ...blankBy(), item: item('pulp'), qty: '0.05' }, blankBy()];
    const formula = recipeBody('syrup', 'stock', rows, '', { byproducts: by, method: 'net_realisable' });
    expect(formula.lines).toEqual([
      { item_id: 'conc', qty: '0.2', uom: 'kg', scrap_pct: undefined, is_packing: undefined, potency_pct: '50' },
      { item_id: 'sugar', qty: '0.5', uom: 'kg', scrap_pct: undefined, is_packing: undefined, potency_pct: undefined },
      { item_id: 'pulp', qty: '0.05', uom: 'kg', is_byproduct: true },
    ]);
    expect(formula.byproduct_method).toBe('net_realisable');
    const combo = recipeBody('box', 'combo', rows, '', { byproducts: by, method: 'share' });
    expect(combo.lines.length).toBe(2);
    expect(combo.lines[0].potency_pct).toBeUndefined();
    expect(combo.byproduct_method).toBeUndefined();
  });
});
