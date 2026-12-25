import { ItemRef, toItemRef } from '../../shared/data/lookup.api';
import { Recipe, RecipeForm, blankRecipeRow, canCancelMade, hasId, NIL_ID, piecesFor, recipeProblem, recipeRequest } from './make.api';
import { madePct } from './mfg.api';

const item = (id: string): ItemRef => toItemRef({ id, code: id.toUpperCase(), name: id, base_uom_id: 'pcs', base_uom_code: 'pcs', uoms: [{ uom_id: 'box', code: 'box', factor: '12', precision: 0 }] });
const form = (over: Partial<RecipeForm> = {}): RecipeForm => ({ item: item('table'), kind: 'assembly', output: '1', method: 'none', labor: '', from: '', qc: false, routingId: null, ...over });
const row = (id: string, over = {}) => ({ ...blankRecipeRow(), item: item(id), qty: '2', uom_id: 'pcs', ...over });

describe('Make → recipes', () => {
  it('needs a product, a part and quantities', () => {
    expect(recipeProblem(form({ item: null }), [])).toContain('item that is made');
    expect(recipeProblem(form(), [row('dust', { role: 'by' })])).toContain('at least one part');
    expect(recipeProblem(form(), [row('leg', { qty: '' })])).toContain('needs a quantity');
    expect(recipeProblem(form(), [row('table')])).toContain('its own recipe');
    expect(recipeProblem(form({ kind: 'disassembly', method: 'share' }), [row('plank')])).toContain('Choose another way');
    expect(recipeProblem(form(), [row('leg')])).toBeNull();
  });

  it('sends units by code and labour as a charge', () => {
    const body = recipeRequest(form({ labor: '150', from: '2026-12-01', qc: true }), [row('leg', { uom_id: 'box', scrap: '5' }), row('dust', { role: 'by' }), blankRecipeRow()], null);
    expect(body.lines.map((l) => [l.item_id, l.uom, l.scrap_pct, l.is_byproduct])).toEqual([['leg', 'box', '5', undefined], ['dust', 'pcs', undefined, true]]);
    expect(body.charges).toEqual([{ type: 'labor', description: 'Labour', amount_per_unit: '150' }]);
    expect(body.valid_from).toContain('2026-12-01');
    expect(body.qc_required).toBeTrue();
    expect(body.byproduct_method).toBe('none');
  });

  it('keeps what the form does not show when a version is copied', () => {
    const base = { substitutes: [{ item_id: 'steel', qty: '1', uom: 'pcs', substitute_of: 'line2' }], charges: [{ type: 'packing', description: 'Box', amount_per_unit: '5' }] } as Recipe;
    const kept = (id: string) => ({ id, count_in_net_weight: false, qty2: '3', potency_pct: '80' });
    const body = recipeRequest(form(), [row('top', { kept: kept('line1') }), row('leg', { kept: kept('line2') })], base);
    expect(body.lines[1]).toEqual(jasmine.objectContaining({ not_in_net_weight: true, qty2: '3', potency_pct: '80' }));
    expect(body.lines[2]).toEqual({ item_id: 'steel', qty: '1', uom: 'pcs', substitute_of_line: 2 });
    expect(body.charges?.map((c) => c.type)).toEqual(['packing']);
  });

  it('scales the pieces of a disassembly', () => {
    const r = { output_qty: '2', lines: [{ item_id: 'a', item_name: 'Plank', item_code: 'P', qty: '6', uom: 'pcs', is_byproduct: false }], byproducts: null } as unknown as Recipe;
    expect(piecesFor(r, '3').map((p) => p.qty)).toEqual(['9']);
  });
});

describe('Make → records', () => {
  it('cancels only what is posted and does not belong to an order', () => {
    expect(canCancelMade({ kind: 'mix', status: 'posted' })).toBeTrue();
    expect(canCancelMade({ kind: 'mix', status: 'cancelled' })).toBeFalse();
    expect(canCancelMade({ kind: 'work_order', status: 'posted' })).toBeFalse();
    expect(hasId(NIL_ID)).toBeFalse();
  });
  it('says how far a work order is', () => {
    expect(madePct({ qty_done: '3', qty_planned: '4' })).toBe(75);
    expect(madePct({ qty_done: '5', qty_planned: '4' })).toBe(100);
    expect(madePct({ qty_done: '0', qty_planned: '0' })).toBe(0);
  });
});
