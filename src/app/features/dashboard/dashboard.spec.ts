import { drillLink } from '../reports/report-links';
import { Tile, storeTiles, tileText, viewsFor } from './dashboard.api';
import { panelsFor, shownPanels } from './module-panels';
import { agingBars } from './role-views';

const having = (...list: string[]) => (p: string) => list.includes(p);

describe('home dashboard', () => {
  it('gives each person the dashboard of their role first', () => {
    expect(viewsFor(having('reports.pos.view')).map((v) => v.id)).toEqual(['cashier']);
    expect(viewsFor(having('reports.pos.view', 'reports.acct.view')).map((v) => v.id)).toEqual(['accountant', 'cashier']);
    expect(viewsFor(having())).toEqual([]);
  });

  it('leaves warehouse and purchase order figures out without those modules', () => {
    const t = (key: string): Tile => ({ key, label: key, kind: 'count', value: '0' });
    expect(storeTiles([t('putaway'), t('expected'), t('low_stock')], having()).map((x) => x.key)).toEqual(['low_stock']);
    expect(storeTiles([t('putaway'), t('expected')], having('wms.task.view', 'purchase.grn.view')).length).toBe(2);
  });

  it('shows only panels of modules in use, the trade first, and empty ones only at the top', () => {
    const can = having('projects.project.view', 'purchase.order.view', 'hr.leave_request.view');
    expect(panelsFor('construction', can).map((p) => p.id)).toEqual(['projects', 'purchase', 'leave']);
    expect(shownPanels([{ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }, { rows: [1] }]).length).toBe(4);
  });

  it('writes figures by kind', () => {
    expect(tileText({ kind: 'money', value: '18430' })).toBe('18,430');
    expect(tileText({ kind: 'pct', value: '97.25' })).toBe('97.3%');
  });

  it('scales ageing bars to the largest bucket', () => {
    const bars = agingBars({ not_due: '50', d1_30: '100', d31_60: '0', d61_90: '0', d90_plus: '0', credits: '0', total: '150' });
    expect(bars.map((b) => b.share)).toEqual([50, 100, 0, 0, 0]);
  });

  it('opens the document of a drill before its report', () => {
    expect(drillLink({ report: 'x', doc_type: 'sales.invoice', doc_id: '7' })?.route).toBe('/sales/invoices/7');
    expect(drillLink({ report: 'stock.on_hand', params: { q: 'a' } })).toEqual({ route: '/reports', query: { q: 'a', report: 'stock.on_hand' } });
    expect(drillLink({ doc_type: 'nothing.here', doc_id: '7' })).toBeNull();
  });
});
