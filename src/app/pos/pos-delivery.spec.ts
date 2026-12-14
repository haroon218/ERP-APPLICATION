import { DeliveryZone, LookupResult } from './pos.api';
import { addToCart, cartTotals, kitchenLines, saleBody, withDeliveryCharge } from './pos-cart';

const item = (item_id: string, price: string) =>
  ({ item_id, code: item_id.toUpperCase(), name: item_id, item_type: 'stock', status: 'active', barcode: '', uom_id: 'u', uom: 'pcs', factor: '1', base_uom: 'pcs', price, min_price: '0', stock: '10' }) as LookupResult;
const zone = (id: string, charge: string, free_above: string | null = null): DeliveryZone => ({ id, name: id, item_id: 'z-' + id, item_code: 'Z-' + id, charge, free_above, is_active: true });
const clifton = zone('clifton', '150', '2000');
const dha = zone('dha', '200');
const zones = [clifton, dha];

describe('delivery at the till (R3)', () => {
  const burger = addToCart([], item('burger', '640'), '1').lines;

  it('adds the zone charge once, swaps it with the zone and keeps it out of the kitchen', () => {
    let lines = withDeliveryCharge(burger, clifton, zones, item('z-clifton', '0'));
    expect(cartTotals(lines).total).toBe('790.00');
    lines = withDeliveryCharge(lines, clifton, zones, item('z-clifton', '0'));
    expect(lines.length).toBe(2);
    lines = withDeliveryCharge(lines, dha, zones, item('z-dha', '0'));
    expect(lines.map((l) => l.item_id)).toEqual(['burger', 'z-dha']);
    expect(cartTotals(lines).total).toBe('840.00');
    expect(kitchenLines(lines).map((k) => k.name)).toEqual(['burger']);
    expect(withDeliveryCharge(lines, null, zones, null).map((l) => l.item_id)).toEqual(['burger']);
  });

  it('delivers free from the zone’s free-above amount', () => {
    const big = addToCart([], item('platter', '2000'), '1').lines;
    expect(withDeliveryCharge(big, clifton, zones, item('z-clifton', '0')).map((l) => l.item_id)).toEqual(['platter']);
  });

  it('sends the order type, the table and guests for dine-in, and the delivery for a delivery', () => {
    const base = { shiftId: 's', lines: burger, tenders: [{ method: 'cod' as const, amount: '790' }], customer: null, clientUuid: 'c' };
    const del = saleBody({ ...base, order: { type: 'delivery', tableId: 't', delivery: { phone: '0321', address: 'House 7', zone_id: 'clifton' } } });
    expect(del.order_type).toBe('delivery');
    expect(del.table_id).toBeUndefined();
    expect(del.delivery).toEqual({ phone: '0321', address: 'House 7', zone_id: 'clifton' });
    expect(del.tenders).toEqual([{ method: 'cod', amount: '790.0000', reference: undefined }]);
    const dine = saleBody({ ...base, order: { type: 'dine_in', tableId: 't', covers: 3 } });
    expect([dine.order_type, dine.table_id, dine.covers, dine.delivery]).toEqual(['dine_in', 't', 3, undefined]);
    expect(saleBody(base).order_type).toBeUndefined();
  });
});
