import { REPORT_PACKS, packFor } from './report-packs';
import { ReportInfo } from './reports.api';

const info = (id: string): ReportInfo => ({ id, title: id, permission: '', columns: null });

describe('report packs', () => {
  it('keeps pack order and drops reports the person cannot open', () => {
    const catalog = [info('stock.slow'), info('pos.daily_summary'), info('hr.headcount_turnover')];
    expect(packFor('retail', catalog).map((r) => r.id)).toEqual(['pos.daily_summary', 'stock.slow']);
    expect(packFor('', catalog)).toEqual([]);
    expect(packFor('unknown', catalog)).toEqual([]);
  });

  it('has a pack without repeats for each of the 12 templates', () => {
    expect(Object.keys(REPORT_PACKS).length).toBe(12);
    for (const [code, ids] of Object.entries(REPORT_PACKS)) {
      expect(ids.length).withContext(code).toBeGreaterThan(4);
      expect(new Set(ids).size).withContext(code).toBe(ids.length);
    }
  });
});
