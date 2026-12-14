import { KitchenTicketLine, LookupResult } from './pos.api';
import { addToCart, afterKotVoid, kitchenLines, kotToVoid, markSent, withKot } from './pos-cart';
import { ageTone, bumpTarget } from './kds.page';

const burger = { item_id: 'b', code: 'B', name: 'Burger', item_type: 'stock', status: 'active', barcode: '', uom_id: 'u', uom: 'pcs', factor: '1', base_uom: 'pcs', price: '600', min_price: '0', stock: '10' } as LookupResult;
const line = (status: KitchenTicketLine['status']) => ({ status }) as KitchenTicketLine;

describe('kitchen tickets at the till (R4)', () => {
  it('keeps the server ticket lines of each sent line and takes back newest first', () => {
    let lines = addToCart([], burger, '2').lines;
    const key = lines[0].key;
    const first = kitchenLines(lines);
    expect(first[0]).toEqual(jasmine.objectContaining({ key, item_id: 'b', qty: '2' }));
    lines = withKot(markSent(lines), [{ key, id: 'k1', qty: '2' }]);
    lines = addToCart(lines, burger, '1').lines; // a third burger, not sent yet
    lines = withKot(markSent(lines), [{ key, id: 'k2', qty: '1' }]);
    expect(lines[0].kot).toEqual([{ id: 'k1', qty: '2' }, { id: 'k2', qty: '1' }]);

    expect(kotToVoid(lines[0], '3')).toEqual([]);
    const plan = kotToVoid(lines[0], '1')!;
    expect(plan).toEqual([{ id: 'k2', qty: '1' }, { id: 'k1', qty: '1' }]);
    const after = afterKotVoid(lines[0], plan);
    expect(after.sent).toBe('1');
    expect(after.kot).toEqual([{ id: 'k1', qty: '1' }]);
  });

  it('cannot take back what was sent without a ticket (offline)', () => {
    const lines = markSent(addToCart([], burger, '2').lines);
    expect(kotToVoid(lines[0], '1')).toBeNull();
  });
});

describe('Kitchen Display (R4)', () => {
  it('bumps a ticket one step past its least advanced open dish', () => {
    expect(bumpTarget([line('new'), line('ready')])).toBe('preparing');
    expect(bumpTarget([line('preparing'), line('voided')])).toBe('ready');
    expect(bumpTarget([line('ready'), line('served')])).toBe('served');
    expect(bumpTarget([line('served'), line('voided')])).toBeNull();
  });

  it('turns amber at 10 minutes and red at 20', () => {
    const now = Date.parse('2026-12-14T10:30:00Z');
    expect(ageTone('2026-12-14T10:25:00Z', now)).toEqual({ min: 5, tone: '' });
    expect(ageTone('2026-12-14T10:18:00Z', now)).toEqual({ min: 12, tone: 'warn' });
    expect(ageTone('2026-12-14T10:05:00Z', now)).toEqual({ min: 25, tone: 'late' });
  });
});
