import { parentsFor, refillProblem, ruleProblem } from './locations.page';
import { Bin } from './wms.api';

const bin = (id: string, level: string): Bin => ({ id, warehouse_id: 'w', parent_id: '', level, code: id, path: `/${id}/`, bin_type: 'bulk', pick_sequence: 0, frozen: false, is_system: false, version: 1 });

describe('warehouse locations rules', () => {
  const bins = [bin('Z', 'zone'), bin('R', 'rack'), bin('B', 'bin')];

  it('offers only higher levels as the place a location sits inside', () => {
    expect(parentsFor(bins, 'bin').map((b) => b.id)).toEqual(['Z', 'R']);
    expect(parentsFor(bins, 'rack').map((b) => b.id)).toEqual(['Z']);
    expect(parentsFor(bins, 'zone')).toEqual([]);
  });

  it('asks for what a putaway rule needs', () => {
    expect(ruleProblem({ strategy: 'fixed_bin', binId: 'Z', categoryId: null }, bins)).not.toBe('');
    expect(ruleProblem({ strategy: 'fixed_bin', binId: 'B', categoryId: null }, bins)).toBe('');
    expect(ruleProblem({ strategy: 'by_category', binId: 'Z', categoryId: null }, bins)).not.toBe('');
    expect(ruleProblem({ strategy: 'by_category', binId: 'Z', categoryId: 'c' }, bins)).toBe('');
    expect(ruleProblem({ strategy: 'nearest_empty', binId: null, categoryId: null }, bins)).toBe('');
  });

  it('wants the most above the least on a refill rule', () => {
    expect(refillProblem({ item: {}, binId: 'B', min: '5', max: '5' })).not.toBe('');
    expect(refillProblem({ item: {}, binId: 'B', min: '', max: '20' })).toBe('');
    expect(refillProblem({ item: null, binId: 'B', min: '1', max: '2' })).not.toBe('');
  });
});
