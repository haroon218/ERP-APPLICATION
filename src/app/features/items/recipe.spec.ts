import { ItemRef } from '../../shared/data/lookup.api';
import { PartRow, blankPart, partCost, partUnits, recipeBody, recipeCost } from './recipe.api';

const item = (id: string, unit: string, cost: string): ItemRef => ({ id, code: id, name: id, item_type: 'stockable', base_uom_code: unit, last_cost: cost, uoms: [] }) as unknown as ItemRef;
const row = (r: Partial<PartRow>): PartRow => ({ ...blankPart(), ...r });

describe('the recipe of a dish', () => {
  const rows = [row({ item: item('mince', 'kg', '1000'), qty: '150', unit: 'g', waste: '10' }), row({ item: item('bun', 'pcs', '30'), qty: '1' })];

  it('is written in the small unit of a part bought by the kilo', () => {
    expect(partUnits(item('mince', 'kg', '0')).map((u) => u.value)).toEqual(['kg', 'g']);
    expect(partUnits(item('bun', 'pcs', '0')).map((u) => u.value)).toEqual(['pcs']);
  });

  it('counts what is lost in preparing', () => {
    expect(partCost(rows[0])).toBe('165');
    expect(recipeCost(rows, '', '600')).toEqual({ parts: '195.00', total: '195.00', margin: '405.00', marginPct: '67.5' });
  });

  it('may be written for a whole pot', () => {
    expect(recipeCost([row({ item: item('rice', 'kg', '300'), qty: '4' })], '', '200', '40').total).toBe('30.00');
    const body = recipeBody('d', 'combo', rows, '', { makes: '40' });
    expect(body.output_qty).toBe('40');
    expect(body.lines[0]).toEqual({ item_id: 'mince', qty: '150', uom: 'g', scrap_pct: '10', is_packing: undefined, potency_pct: undefined });
  });
});
