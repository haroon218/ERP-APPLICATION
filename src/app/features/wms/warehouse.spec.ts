import { rowChanged } from './count-sheet.page';
import { stayText } from './gate.page';
import { kitParts } from './kits.page';
import { QcRow, qcLines, receiptRows } from './qc.page';
import { countGap } from './receiving.page';
import { taskFor } from './tasks.page';
import { transferStatus } from './transfers.page';
import { BinQty, binTypeText } from './wms.api';

const NIL = '00000000-0000-0000-0000-000000000000';

describe('warehouse screens', () => {
  it('compares a dock count with the announcement', () => {
    const line = { qty_remaining: '10', qty_max_receivable: '12' };
    expect(countGap(line, '')).toEqual({ text: '', over: false });
    expect(countGap(line, '10').text).toBe('');
    expect(countGap(line, '7').text).toBe('3 still missing');
    expect(countGap(line, '12')).toEqual({ text: '2 more than announced', over: false });
    expect(countGap(line, '13')).toEqual({ text: 'At most 12 more can be accepted', over: true });
  });

  it('works out the parts of a kit, the same part once', () => {
    const lines = [{ item_id: 'a', qty: '2' }, { item_id: 'b', qty: '1' }, { item_id: 'a', qty: '1' }];
    expect(kitParts(lines, '2', '4')).toEqual([{ item_id: 'a', qty: '6.000000' }, { item_id: 'b', qty: '2.000000' }]);
    expect(kitParts(lines, '1', '')).toEqual([]);
  });

  describe('quality check', () => {
    const row = (change: Partial<QcRow>): QcRow => ({ key: 'k', grn_line_id: '', item_id: 'a', lot_id: '', bin_id: '', bin_code: '', waiting: '10', perQty2: '', rejected: '', held: '', reason: '', ...change }) as QcRow;
    const name = () => 'Fan';

    it('accepts what is not rejected or held', () => {
      const { lines, error } = qcLines([row({ rejected: '2', held: '1', lot_id: 'l', reason: 'Bent' })], name);
      expect(error).toBe('');
      expect(lines[0]).toEqual(jasmine.objectContaining({ accepted: '7.000000', rejected: '2.000000', quarantined: '1.000000', reason: 'Bent' }));
    });

    it('asks for a reason, a lot to hold, and not more than waits', () => {
      expect(qcLines([row({ rejected: '2' })], name).error).toContain('say why');
      expect(qcLines([row({ held: '2' })], name).error).toContain('lot number');
      expect(qcLines([row({ rejected: '11', reason: 'x' })], name).error).toContain('more is rejected');
    });

    it('takes the waiting lines of a receipt and the bin they lie in', () => {
      const lines = [{ id: 'g1', item_id: 'a', lot_id: NIL, qty_pending: '5.000000' }, { id: 'g2', item_id: 'b', lot_id: NIL, qty_pending: '0' }];
      const stock = [{ item_id: 'a', lot_id: NIL, qty: '5', bin_id: 'q', bin_code: 'QC' }] as unknown as BinQty[];
      const rows = receiptRows(lines, stock);
      expect(rows.length).toBe(1);
      expect(rows[0]).toEqual(jasmine.objectContaining({ grn_line_id: 'g1', lot_id: '', bin_code: 'QC', waiting: '5' }));
    });
  });

  it('rejects the ticked units of a serial item', () => {
    const [row] = receiptRows([{ id: 'g', item_id: 'a', lot_id: NIL, qty_pending: '3', serials: ['S1', 'S2', 'S3'] }], []);
    expect(qcLines([{ ...row, bad: ['S2'], rejected: '1', reason: 'broken' }], () => 'Phone').lines[0]).toEqual(jasmine.objectContaining({ accepted: '2.000000', rejected: '1.000000', rejected_serials: ['S2'] }));
  });

  it('says how long a vehicle stayed', () => {
    expect(stayText('2026-12-25T08:00:00Z', '2026-12-25T08:45:00Z')).toBe('45 min');
    expect(stayText('2026-12-25T08:00:00Z', '2026-12-25T10:05:00Z')).toBe('2 h 05 min');
  });

  it('knows which count lines still have to be saved', () => {
    const row = (status: string, counted_qty: string | null, qty: string) => rowChanged({ line: { status, counted_qty }, qty });
    expect(row('pending', null, '')).toBeFalse();
    expect(row('pending', null, '0')).toBeTrue();
    expect(row('counted', '5.000000', '5')).toBeFalse();
    // The second count is sent even when it is the same figure; a final line never.
    expect(row('recount', '5', '5')).toBeTrue();
    expect(row('final', '5', '6')).toBeFalse();
  });

  it('puts codes into words', () => {
    expect(taskFor({ source_type: 'sales.order', cross_dock: false })).toBe('Sales order');
    expect(taskFor({ source_type: 'sales.order', cross_dock: true })).toBe('Cross-dock');
    expect(taskFor({ source_type: '', cross_dock: false })).toBe('Shelf refill or move');
    expect(transferStatus('shipped')).toBe('In transit');
    expect(binTypeText('pick')).toBe('Picking shelf');
  });
});
