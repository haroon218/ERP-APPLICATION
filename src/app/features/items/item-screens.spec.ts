import { ItemRef } from '../../shared/data/lookup.api';
import { adjustmentActions } from './adjustment.page';
import { planningBody, planningForm, planningProblem } from './item-buying-tab';
import { ItemPlanning, StockDetailRow, patchRequest } from './items.api';
import { branchOf, categoryTree, scaleExample } from './item-setup.page';
import { stockTotals } from './item-stock-tab';
import { AdjustRow, adjustBody } from './write-off.api';

type CategoryRow = Parameters<typeof categoryTree>[0][number];
type ScaleFormat = Parameters<typeof scaleExample>[0];

describe('item and stock screens', () => {
  const cats = [
    { id: 'tea', name: 'Tea', parent_id: 'drinks' },
    { id: 'food', name: 'Food', parent_id: null },
    { id: 'drinks', name: 'Drinks', parent_id: null },
    { id: 'green', name: 'Green', parent_id: 'tea' },
  ] as unknown as CategoryRow[];

  it('shows categories as a tree and knows a branch, so a category is not put under itself', () => {
    expect(categoryTree(cats).map((c) => [c.full, c.depth])).toEqual([['Drinks', 0], ['Drinks / Tea', 1], ['Drinks / Tea / Green', 2], ['Food', 0]]);
    expect([...branchOf(cats, 'drinks')].sort()).toEqual(['drinks', 'green', 'tea']);
  });

  it('shows what a scale label looks like', () => {
    expect(scaleExample({ prefix: '21', item_digits: 5, value_digits: 5, has_check_digit: true } as ScaleFormat)).toBe('21 00123 01250 C');
  });

  it('sends planning amounts the server takes', () => {
    const empty = planningForm({ safety_stock: '0', lead_time_days: 0, lot_sizing: '', min_order_qty: '0', order_multiple: '0', max_qty: '0' } as ItemPlanning);
    expect(empty.safety).toBe('');
    expect(planningBody(empty)).toEqual({ safety_stock: '0', lead_time_days: 0, lot_sizing: 'lot_for_lot', min_order_qty: '0', order_multiple: '1', max_qty: '0' });
    expect(planningProblem({ ...empty, sizing: 'order_up_to' })).toContain('most to keep');
    expect(planningProblem({ ...empty, sizing: 'order_up_to', max: '50' })).toBe('');
    expect(planningProblem({ ...empty, lead: '4000' })).toContain('3650');
  });

  it('sends the lowest price and the status only when they change', () => {
    const v = { name: 'Fan', sale_price: '10', category_id: null, reorder_level: '', min_price: '8.0000', status: 'active' };
    const same = patchRequest(3, v, { min_price: '8', status: 'active' });
    expect('min_price' in same || 'status' in same).toBeFalse();
    const changed = patchRequest(3, { ...v, min_price: '9', status: 'blocked' }, { min_price: '8', status: 'active' });
    expect([changed.min_price, changed.status]).toEqual(['9', 'blocked']);
  });

  it('adds up stock over warehouses', () => {
    const rows = [{ qty: '1.5', reserved: '1', value: '10' }, { qty: '2', reserved: '0', value: '5.5' }] as StockDetailRow[];
    expect(stockTotals(rows)).toEqual({ qty: '3.5', reserved: '1', value: '15.5000' });
  });

  it('takes stock out as a minus, with a cost only for stock added', () => {
    const item = { id: 'i', base_uom_id: 'u', base_uom_code: 'pcs', tracking: 'none', uoms: [] } as unknown as ItemRef;
    const line = (way: 'in' | 'out', qty: string) => ({ _id: 1, item, qty, way, cost: '5', uom_id: 'u' }) as unknown as AdjustRow;
    const body = adjustBody({ warehouseId: 'w', date: '2026-12-25', reason: 'found', notes: ' ', draft: true, lines: [line('in', '2'), line('out', '3'), line('in', '')] });
    expect(body.lines?.map((l) => [l.qty, l.unit_cost])).toEqual([['2', '5'], ['-3', undefined]]);
    expect(body.draft).toBeTrue();
  });

  it('offers the next step of an adjustment by status and permission', () => {
    const all = { post: true, approve: true, cancel: true };
    expect(adjustmentActions('draft', all)).toEqual(['post', 'cancel']);
    expect(adjustmentActions('submitted', all)).toEqual(['approve', 'cancel']);
    expect(adjustmentActions('posted', { ...all, cancel: false })).toEqual([]);
    expect(adjustmentActions('cancelled', all)).toEqual([]);
  });
});
