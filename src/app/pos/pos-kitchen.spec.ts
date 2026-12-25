import { reasonLines } from '../features/settings/order-flow.page';
import { KitchenTicketLine, KitchenTicketRow, LookupResult } from './pos.api';
import { addToCart, afterKotVoid, kitchenLines, kotToVoid, markSent, withKot, withoutRefused } from './pos-cart';
import { groupOrders } from './pos-orders';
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

describe('order flow', () => {
  const ticket = (state: string, ...lines: object[]) => ({ id: state, state, lines }) as unknown as KitchenTicketRow;

  it('groups orders by what the till has to do', () => {
    const g = groupOrders([
      ticket('pending', { status: 'new' }),
      ticket('accepted', { status: 'ready' }, { status: 'new' }),
      ticket('accepted', { status: 'preparing' }, { status: 'voided', reject_unread: true }),
      ticket('rejected', { status: 'voided', reject_unread: true }),
    ]);
    expect([g.waiting.length, g.ready.length, g.refused.length, g.cooking.length]).toEqual([1, 1, 2, 1]);
    expect(g.ready[0].lines.length).toBe(1);
  });

  it('takes what the kitchen refused off the bill, and only that', () => {
    let lines = addToCart([], burger, '3').lines;
    lines = withKot(markSent(lines), [{ key: lines[0].key, id: 'k1', qty: '3' }]);
    expect(withoutRefused(lines, [{ id: 'k1', qty: '3', voided_qty: '0' }])).toEqual({ lines, gone: [] });
    const one = withoutRefused(lines, [{ id: 'k1', qty: '3', voided_qty: '1' }]);
    expect(one.gone).toEqual(['Burger']);
    expect([one.lines[0].qty, one.lines[0].sent]).toEqual(['2', '2']);
    // Already taken back at the till: the cart holds 2 of the 3, and the kitchen has 2 left.
    expect(withoutRefused(one.lines, [{ id: 'k1', qty: '3', voided_qty: '1' }]).gone).toEqual([]);
    expect(withoutRefused(lines, [{ id: 'k1', qty: '3', voided_qty: '3' }]).lines).toEqual([]);
  });

  it('reads one reason from each line', () => {
    expect(reasonLines(' Busy \n\nClosing\nBusy')).toEqual(['Busy', 'Closing']);
  });
});
