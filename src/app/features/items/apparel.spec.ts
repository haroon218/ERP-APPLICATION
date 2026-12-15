import { markdownProblem, markedDown } from './markdowns.page';
import { gridCell } from './variants-card';
import { VariantGrid } from './items.api';

// X6 apparel (ADR-0051): markdowns and the size × colour grid.
describe('apparel', () => {
  it('checks a markdown before it is sent', () => {
    expect(markdownProblem('', '30', 'Summer 2027', '', '')).toBe('Give the markdown a name.');
    expect(markdownProblem('End of season', '100', 'Summer 2027', '', '')).toBe('The markdown is a percent between 0 and 100.');
    expect(markdownProblem('End of season', '30', ' ', '', '')).toBe('Choose a season, a collection or a category.');
    expect(markdownProblem('End of season', '30', '', '', 'cat-1')).toBeNull();
  });

  it('works out the marked-down price to the cent', () => {
    expect(markedDown('2500', '30')).toBe('1750.00');
    expect(markedDown('999', '15')).toBe('849.15');
  });

  it('finds the cell of a size and colour', () => {
    const g: VariantGrid = {
      row_axis: 'size', col_axis: 'colour', rows: ['M', 'L'], cols: ['Black', 'White'],
      cells: [{ item_id: 'a', code: 'TEE-M-BLACK', barcode: '', sale_price: '1000', on_hand: '4', row: 'M', col: 'Black' }],
      row_totals: ['4', '0'], col_totals: ['4', '0'], total: '4',
    };
    expect(gridCell(g, 'M', 'Black')?.code).toBe('TEE-M-BLACK');
    expect(gridCell(g, 'L', 'White')).toBeNull();
    expect(gridCell(null, 'M', 'Black')).toBeNull();
  });
});
