import { dec } from '../../shared/util/decimal';

/** Wire types and checks of the C5 stock set-up screens: price lists, opening stock, barcodes, reorder suggestions. */

/** inventory.PriceList */
export interface PriceList {
  id: string;
  code: string;
  name: string;
  kind: string;
  is_default: boolean;
}

/** inventory.PriceListItem */
export interface PriceRow {
  id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  uom: string;
  min_qty: string;
  price: string;
}

/** inventory.BarcodeInput */
export interface Barcode {
  barcode: string;
  uom: string;
  kind: string;
}

/** inventory.ReorderRow */
export interface ReorderRow {
  item_id: string;
  code: string;
  name: string;
  uom: string;
  on_hand: string;
  reorder_level: string;
  max_qty: string | null;
  suggested_qty: string;
  vendor_id: string | null;
  vendor_name: string | null;
  last_price: string | null;
}

export interface OpeningLine {
  item_id?: string;
  qty: string;
  unit_cost: string;
  lot_no?: string;
  expiry_date?: string;
}

const positive = (v: string | null | undefined): boolean => !!v && dec(v).gt(0);

/** What stops a price from being saved, or null. */
export function priceProblem(itemId: string | undefined, price: string, minQty: string): string | null {
  if (!itemId) return 'Choose the item.';
  if (price === '' || dec(price).lt(0)) return 'Give the price.';
  if (minQty !== '' && dec(minQty).lt(0)) return 'The quantity cannot be below zero.';
  return null;
}

/** What stops opening stock from being posted, or null. */
export function openingProblem(warehouseId: string | null, lines: OpeningLine[]): string | null {
  if (!warehouseId) return 'Choose the warehouse.';
  if (!lines.length) return 'Add at least one item.';
  if (!lines.every((l) => l.item_id && positive(l.qty))) return 'Every line needs an item and a quantity.';
  return lines.every((l) => l.unit_cost !== '' && dec(l.unit_cost).gte(0)) ? null : 'Every line needs what one unit cost you (0 if it was free).';
}

/** Value of the opening stock typed so far. */
export function openingTotal(lines: { qty: string; unit_cost: string }[]): string {
  return lines.reduce((s, l) => (l.qty && l.unit_cost ? s.plus(dec(l.qty).times(dec(l.unit_cost))) : s), dec('0')).toString();
}

export interface OrderBody {
  vendor_id: string;
  warehouse_id: string;
  doc_date: string;
  notes: string;
  lines: { item_id: string; entered_qty: string; unit_price: string }[];
}

/**
 * One purchase order per vendor from the suggestions that have a vendor and a quantity above zero. `qty` holds the
 * quantities the user changed, by item id; the rest take the suggested quantity. The price is the last price paid.
 */
export function ordersFrom(rows: ReorderRow[], qty: Record<string, string>, warehouseId: string, date: string): OrderBody[] {
  const byVendor = new Map<string, OrderBody>();
  for (const r of rows) {
    const q = qty[r.item_id] ?? r.suggested_qty;
    if (!r.vendor_id || !positive(q)) continue;
    let o = byVendor.get(r.vendor_id);
    if (!o) byVendor.set(r.vendor_id, (o = { vendor_id: r.vendor_id, warehouse_id: warehouseId, doc_date: date, notes: 'From reorder suggestions', lines: [] }));
    o.lines.push({ item_id: r.item_id, entered_qty: q, unit_price: r.last_price ?? '0' });
  }
  return [...byVendor.values()];
}
