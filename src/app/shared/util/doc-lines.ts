import { ItemRef, ItemUom } from '../data/lookup.api';
import { dec, div, mul, toFixed } from './decimal';
import { computeLine } from './totals';

/** An item line as typed on a quick document. `_id` is a client-side key. */
export interface ItemLine {
  _id: number;
  [key: string]: unknown;
  item: ItemRef | null;
  uom_id: string;
  qty: string;
  /** Price or cost per entered unit. */
  price: string;
  /** Line amount. On a sale the user may type this instead of the quantity ("Rs 520 worth"). */
  amount: string;
  /** True when the user typed the amount and the quantity was worked out from it. */
  by_amount: boolean;
}

let seq = 0;
export function blankItemLine(): ItemLine {
  return { _id: ++seq + 1_000_000, item: null, uom_id: '', qty: '', price: '', amount: '', by_amount: false };
}

/** Units an item can be entered in. The base unit is always present with factor 1. */
export function itemUoms(item: ItemRef | null): ItemUom[] {
  if (!item) return [];
  const list = item.uoms ?? [];
  if (list.some((u) => u.uom_id === item.base_uom_id)) return list;
  return [
    { uom_id: item.base_uom_id, code: item.base_uom_code, factor: '1', precision: item.base_uom_precision ?? 3 },
    ...list,
  ];
}

export function uomOf(item: ItemRef | null, uomId: string): ItemUom | undefined {
  return itemUoms(item).find((u) => u.uom_id === uomId);
}

export function uomOptions(item: ItemRef | null): { value: string; label: string }[] {
  return itemUoms(item).map((u) => ({ value: u.uom_id, label: u.code }));
}

export function linePrecision(line: ItemLine): number {
  return uomOf(line.item, line.uom_id)?.precision ?? 3;
}

export function lineUomCode(line: ItemLine): string {
  return uomOf(line.item, line.uom_id)?.code ?? '';
}

/**
 * Unit of a line as the API takes it: the unit id when known, else the unit code; both are optional
 * on the server (empty = the item's base unit), so an unknown unit is left out.
 */
export function lineUnit(line: { item: ItemRef | null; uom_id: string }): { id?: string; code?: string } {
  if (line.uom_id) return { id: line.uom_id };
  const code = uomOf(line.item, line.uom_id)?.code || line.item?.base_uom_code;
  return code ? { code } : {};
}

/** Default unit and price when an item is picked: purchase unit + last cost, or sales unit + sale price. */
export function defaultsFor(item: ItemRef, side: 'purchase' | 'sales'): { uom_id: string; price: string } {
  const uoms = itemUoms(item);
  const uom =
    uoms.find((u) => (side === 'purchase' ? u.is_purchase_default : u.is_sales_default)) ??
    uoms.find((u) => u.uom_id === item.base_uom_id) ??
    uoms[0];
  return { uom_id: uom.uom_id, price: priceIn(item, uom, side) };
}

/** Price of one `uom`: its own price if set, otherwise the base price × factor. */
export function priceIn(item: ItemRef, uom: ItemUom, side: 'purchase' | 'sales'): string {
  if (side === 'sales' && uom.sale_price) return trimZeros(toFixed(uom.sale_price, 4));
  const base = side === 'purchase' ? item.last_cost : item.sale_price;
  return trimZeros(toFixed(mul(base, uom.factor), 4));
}

/** "3500.0000" → "3500"; "2.50" → "2.5". */
export function trimZeros(v: string): string {
  return v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v;
}

/** Quantity of a line in the item's base unit. */
export function baseQty(line: ItemLine): string {
  const factor = uomOf(line.item, line.uom_id)?.factor ?? '1';
  return trimZeros(toFixed(mul(line.qty, factor), 6));
}

/**
 * "= 250 kg @ 200/kg" for a line entered in a bigger unit (Scenario 2: 10 Bag @ 5,000), so the user sees
 * what reaches stock and the cost per base unit. Empty in the base unit or without a quantity.
 */
export function baseHint(line: ItemLine): string {
  const u = uomOf(line.item, line.uom_id);
  if (!line.item || !u || dec(u.factor).eq(1) || !dec(line.qty).gt(0)) return '';
  const base = line.item.base_uom_code;
  const per = dec(line.price).gt(0) ? ` @ ${trimZeros(toFixed(div(line.price, u.factor), 2))}/${base}` : '';
  return `= ${baseQty(line)} ${base}${per}`;
}

/** True when the line has an item and a positive quantity. */
export function isFilled(line: ItemLine): boolean {
  return !!line.item && line.qty !== '' && dec(line.qty).gt(0);
}

/**
 * Keeps quantity, price and amount of a line consistent after an edit.
 * Editing the amount works out the quantity (sell by amount); editing anything else works out the amount.
 */
export function reconcileLine(prev: ItemLine | undefined, next: ItemLine, allowByAmount: boolean): ItemLine {
  if (!next.item) return next;
  const precision = linePrecision(next);
  const amountEdited = !!prev && prev.amount !== next.amount && prev.qty === next.qty && prev.price === next.price;
  const byAmount = allowByAmount && (amountEdited || (next.by_amount && prev?.qty === next.qty));
  if (byAmount && next.amount !== '' && next.price !== '' && dec(next.price).gt(0)) {
    const r = computeLine({ qty: 0, unitPrice: next.price, amount: next.amount, qtyPrecision: precision });
    return { ...next, qty: trimZeros(r.qty), by_amount: true };
  }
  if (next.qty === '' || next.price === '') return { ...next, amount: byAmount ? next.amount : '', by_amount: false };
  const r = computeLine({ qty: next.qty, unitPrice: next.price, qtyPrecision: precision });
  return { ...next, amount: r.lineTotal, by_amount: false };
}

/** Applies `reconcileLine` to every row of an edited grid. */
export function reconcileLines(prev: ItemLine[], next: ItemLine[], allowByAmount: boolean): ItemLine[] {
  const byId = new Map(prev.map((l) => [l._id, l]));
  return next.map((l) => {
    const p = byId.get(l._id);
    return p === l ? l : reconcileLine(p, l, allowByAmount);
  });
}

/** A line whose item keeps a serial number / IMEI per unit (electronics). */
export function serialLine(l: ItemLine): boolean {
  return l.item?.tracking === 'serial';
}

/** Serials typed or scanned into one cell: commas, spaces or new lines between them. */
export function serialList(raw: unknown): string[] {
  return String(raw ?? '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** A serial line needs exactly one serial per base unit. */
export function serialsMatch(l: ItemLine): boolean {
  return !serialLine(l) || String(serialList(l['serials']).length) === baseQty(l);
}
