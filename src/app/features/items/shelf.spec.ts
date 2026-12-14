import { code128Svg, code128Widths } from '../../shared/util/code128';
import { CountLine, countBody, countDiff, countProblem, labelsHtml } from './shelf.api';
import { pointsFor, programProblem } from '../settings/loyalty.page';

const line = (book: string, counted: string, id = 'i1'): CountLine => ({ item_id: id, code: 'C', name: 'N', uom: 'pcs', book, counted });

describe('Code 128 (shelf labels)', () => {
  it('encodes start B, one symbol per character, the check symbol and stop', () => {
    const w = code128Widths('PJJ123C')!;
    // 7 characters + start + check = 9 symbols of 6 elements (11 modules), stop is 7 elements (13 modules).
    expect(w.length).toBe(9 * 6 + 7);
    expect(w.reduce((a, b) => a + b, 0)).toBe(9 * 11 + 13);
    expect(w.slice(0, 6).join('')).toBe('211214'); // start B
    // Check = (104 + 48·1 + 42·2 + 42·3 + 17·4 + 18·5 + 19·6 + 35·7) mod 103 = 55 → '311321'
    expect(w.slice(48, 54).join('')).toBe('311321');
    expect(w.slice(54).join('')).toBe('2331112');
  });

  it('refuses what set B cannot carry', () => {
    expect(code128Widths('')).toBeNull();
    expect(code128Widths('café')).toBeNull();
    expect(code128Svg('é')).toBe('');
    expect(code128Svg('A1')).toContain('<rect');
  });
});

describe('Shelf labels', () => {
  it('prints copies of each item with price and barcode, escaping names', () => {
    const html = labelsHtml([{ id: '1', code: 'SH-1', name: 'Shampoo <big>', sale_price: '320' }], 3, 'PKR');
    expect(html.match(/class="lbl"/g)!.length).toBe(3);
    expect(html).toContain('Shampoo &lt;big&gt;');
    expect(html).toContain('PKR 320.00');
    expect(html).toContain('<svg');
  });
});

describe('Count by section', () => {
  it('works out the difference of counted lines only', () => {
    expect(countDiff(line('10', ''))).toBeNull();
    expect(countDiff(line('10', '10'))).toBeNull();
    expect(countDiff(line('10', '7'))).toBe('-3');
    expect(countDiff(line('10', '12.5'))).toBe('2.5');
    expect(countProblem(line('10', '-1'))).not.toBeNull();
    expect(countProblem(line('10', 'abc'))).not.toBeNull();
    expect(countProblem(line('10', '0'))).toBeNull();
  });

  it('posts shortages as theft and surpluses as found, leaving matches out', () => {
    const body = countBody('w1', '2026-12-14', 'Hair care', [line('10', '7', 'a'), line('5', '5', 'b'), line('2', '4', 'c'), line('1', '', 'd')]) as {
      warehouse_id: string;
      notes: string;
      lines: { item_id: string; qty: string; reason_code: string }[];
    };
    expect(body.warehouse_id).toBe('w1');
    expect(body.notes).toBe('Count: Hair care');
    expect(body.lines).toEqual([
      { item_id: 'a', qty: '-3', reason_code: 'THEFT' },
      { item_id: 'c', qty: '2', reason_code: 'FOUND' },
    ]);
    expect(countBody('w1', '2026-12-14', 'x', [line('5', '5')])).toBeNull();
  });
});

describe('Loyalty programme', () => {
  const p = { points_per_unit: '0.01', point_value: '1', min_redeem_points: '100', is_active: true, version: 1 };
  it('needs points per rupee and a point value', () => {
    expect(programProblem(p)).toBeNull();
    expect(programProblem({ ...p, points_per_unit: '0' })).toBe('perUnit');
    expect(programProblem({ ...p, point_value: '' })).toBe('value');
    expect(programProblem({ ...p, min_redeem_points: '-1' })).toBe('minRedeem');
  });
  it('earns whole points, rounded down', () => {
    expect(pointsFor(p, '936')).toBe('9');
    expect(pointsFor({ ...p, points_per_unit: '0' }, '936')).toBe('0');
  });
});
