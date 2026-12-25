import {
  DecimalLike,
  dec,
  mul,
  sum,
  toFixed,
  toMoneyString,
  toQtyString,
} from '../shared/util/decimal';
import {
  LookupLot,
  LookupResult,
  Prescription,
  SaleInput,
  SaleLineInput,
  TenderInput,
  TenderMethod,
  DeliveryInput,
  DeliveryZone,
  OrderType,
} from './pos.api';

/**
 * Register logic with no Angular in it: cart lines, totals, tenders, change and the sale body.
 * Money and quantities stay decimal strings; all maths goes through big.js.
 */

export interface CartLine {
  key: number;
  item_id: string;
  code: string;
  name: string;
  barcode: string;
  uom_id: string;
  uom: string;
  factor: string;
  base_uom: string;
  /** Price of one `uom`. */
  price: string;
  min_price: string;
  /** Available in the register's warehouse when scanned (base unit, advisory). */
  stock: string;
  /** Quantity in `uom`. */
  qty: string;
  /** Money off this line given at the till (line or bill discount, coupon). */
  discount: string;
  /** Money off this line from a promotion the server quoted (X1, ADR-0047), and its name. */
  promo?: string;
  promo_name?: string;
  /** Sell by amount: the money asked for. The server works out the quantity. */
  amount?: string;
  /** Count-and-weight items (Scenario 11): second unit, price per kg, and the weight on the scale in kg. */
  secondary_uom?: string;
  kg_price?: string;
  weight?: string;
  /** Batch items (pharmacy): the batches on hand, first to expire first, and the one chosen (empty = automatic). */
  lots?: LookupLot[];
  lot_id?: string;
  /** Restaurant: quantity already sent to the kitchen; the service charge line is marked `service`. */
  sent?: string;
  service?: boolean;
  /** Kitchen ticket lines (server ids) holding what was sent, oldest first (R4, ADR-0041). */
  kot?: { id: string; qty: string }[];
  /** Serial items (electronics): the item needs an IMEI per unit; `serials` are the ones scanned. */
  serial_item?: boolean;
  serials?: string[];
  /** A service item (no stock): the bill may carry a job or reference number (phase P). */
  service_item?: boolean;
  /** Pharmacy (X5): a prescription or controlled medicine (the sale needs the doctor and patient). */
  schedule?: 'prescription' | 'controlled';
  /** Menu choices (R1, ADR-0038): option ids, their names for the screen and kitchen, the price they add per unit, and the cook's note. */
  modifiers?: string[];
  mod_label?: string;
  mod_price?: string;
  note?: string;
}

/** Days a batch item has before it expires (counted to the batch the line sells), or null. */
export function daysToExpiry(l: CartLine, today: string): number | null {
  const lot = lineLot(l);
  if (!lot?.expiry_date) return null;
  return Math.round((Date.parse(lot.expiry_date) - Date.parse(today)) / 86_400_000);
}

/** The batch a line sells: the chosen one, else the first to expire (what the server takes). */
export function lineLot(l: CartLine): LookupLot | undefined {
  return l.lots?.find((x) => x.lot_id === l.lot_id) ?? l.lots?.[0];
}

/** Within this many days a batch shows the near-expiry warning. */
export const NEAR_EXPIRY_DAYS = 90;

/** A count-and-weight item whose second measure is a weight: it may be sold by the scale. */
export function weighable(l: CartLine): boolean {
  return l.secondary_uom === 'g' || l.secondary_uom === 'kg';
}

export interface CartCustomer {
  id: string;
  code: string;
  name: string;
  phone?: string | null;
  credit_limit?: string | null;
}

/** What a held cart saves (server `cart` json, or IndexedDB when offline). */
export interface HeldCartBody {
  lines: CartLine[];
  customer: CartCustomer | null;
  /** Restaurant: guests at the table and kitchen tickets sent so far. */
  covers?: number;
  kots?: number;
}

export interface TenderLine {
  method: TenderMethod;
  amount: string;
  reference?: string;
}

/** Tenders the pay screen offers, with the F-key that fills each with what is left. */
export const TENDERS: { method: TenderMethod; key: string }[] = [
  { method: 'cash', key: 'F1' },
  { method: 'card', key: 'F2' },
  { method: 'bank', key: 'F3' },
  { method: 'wallet', key: 'F4' },
];

/** Notes and coins counted at close (Pakistani rupee). */
export const DENOMINATIONS = ['5000', '1000', '500', '100', '50', '20', '10', '5', '2', '1'];

let nextKey = 1;

/** "3.500000" → "3.5". */
export function trimZeros(v: string): string {
  return v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v;
}

export function lineFromLookup(r: LookupResult, qty: string = '1'): CartLine {
  return {
    key: nextKey++,
    item_id: r.item_id,
    code: r.code,
    name: r.name,
    barcode: r.barcode,
    uom_id: r.uom_id,
    uom: r.uom,
    factor: r.factor,
    base_uom: r.base_uom,
    price: r.price,
    min_price: r.min_price,
    stock: r.stock,
    qty,
    discount: '0',
    secondary_uom: r.track_mode === 'dual' ? r.secondary_uom || undefined : undefined,
    kg_price: r.track_mode === 'dual' && dec(r.kg_price || '0').gt(0) ? r.kg_price : undefined,
    lots: r.lots?.length ? r.lots : undefined,
    serial_item: r.tracking === 'serial' || undefined,
    service_item: r.item_type === 'service' || undefined,
    serials: r.serial ? [r.serial] : undefined,
    schedule: r.schedule === 'prescription' || r.schedule === 'controlled' ? r.schedule : undefined,
  };
}

/** What the cart needs on paper (X5): nothing, a prescription, or a prescription with its number (controlled). */
export function rxNeed(lines: CartLine[]): 'none' | 'prescription' | 'controlled' {
  if (lines.some((l) => l.schedule === 'controlled')) return 'controlled';
  return lines.some((l) => l.schedule === 'prescription') ? 'prescription' : 'none';
}

/** The first thing missing from a prescription for this cart, as an i18n key under pos.rx, or null. */
export function rxProblem(
  rx: Prescription | null,
  need: 'none' | 'prescription' | 'controlled',
): string | null {
  if (need === 'none') return null;
  if (!rx?.doctor_name?.trim()) return 'needDoctor';
  if (!rx.patient_name?.trim()) return 'needPatient';
  if (need === 'controlled' && !rx.rx_no?.trim()) return 'needRxNo';
  return null;
}

/** Gives lines brought back from a held cart fresh keys for this screen. */
export function rekey(lines: CartLine[]): CartLine[] {
  return lines.map((l) => ({ ...l, key: nextKey++ }));
}

/** Adds a scanned item: the same item in the same unit gets more quantity, otherwise a new line. */
export function addToCart(
  lines: CartLine[],
  r: LookupResult,
  qty: string = '1',
): { lines: CartLine[]; key: number } {
  const same = lines.find(
    (l) =>
      l.item_id === r.item_id &&
      l.uom_id === r.uom_id &&
      !l.amount &&
      !l.weight &&
      !l.lot_id &&
      !l.serial_item &&
      !l.modifiers?.length &&
      !l.note,
  );
  if (same) {
    const next = lines.map((l) =>
      l === same ? { ...l, qty: trimZeros(toFixed(dec(l.qty).plus(dec(qty)), 6)) } : l,
    );
    return { lines: next, key: same.key };
  }
  const line = lineFromLookup(r, qty);
  return { lines: [...lines, line], key: line.key };
}

/** Line value before its discount. */
export function lineGross(l: CartLine): string {
  if (l.weight) return toFixed(mul(l.weight, l.kg_price || '0'), 2);
  return l.amount ? toFixed(l.amount, 2) : toFixed(mul(l.qty, unitPrice(l)), 2);
}

/** Price of one unit with its menu choices. */
export function unitPrice(l: CartLine): string {
  return l.mod_price ? toFixed(dec(l.price).plus(dec(l.mod_price)), 4) : l.price;
}

/** What the customer pays for the line. */
export function lineTotal(l: CartLine): string {
  return l.amount
    ? toFixed(l.amount, 2)
    : toFixed(
        dec(lineGross(l))
          .minus(dec(l.discount))
          .minus(dec(l.promo || '0')),
        2,
      );
}

/** All the money off a line: the till's discount and the promotion's. */
export function lineDiscount(l: CartLine): string {
  return toFixed(dec(l.discount || '0').plus(dec(l.promo || '0')), 2);
}

/** Quantity a sell-by-amount line works out to (shown only; the server is the authority). */
export function amountQty(amount: DecimalLike, price: DecimalLike): string {
  const p = dec(price);
  return p.gt(0) ? trimZeros(toFixed(dec(amount).div(p), 3)) : '0';
}

/** Quantity shown on the line. */
export function lineQty(l: CartLine): string {
  return l.amount ? amountQty(l.amount, l.price) : trimZeros(toFixed(l.qty, 6));
}

export interface CartTotals {
  items: number;
  subtotal: string;
  discount: string;
  total: string;
}

export function cartTotals(lines: CartLine[]): CartTotals {
  const subtotal = sum(lines.map(lineGross));
  const discount = sum(lines.map((l) => (l.amount ? '0' : lineDiscount(l))));
  return {
    items: lines.length,
    subtotal: toFixed(subtotal, 2),
    discount: toFixed(discount, 2),
    total: toFixed(subtotal.minus(discount), 2),
  };
}

export function setLine(lines: CartLine[], key: number, patch: Partial<CartLine>): CartLine[] {
  return lines.map((l) => (l.key === key ? { ...l, ...patch } : l));
}

/** + and − on a line: never below one unit (Delete removes the line). */
export function bumpQty(lines: CartLine[], key: number, delta: 1 | -1): CartLine[] {
  return lines.map((l) => {
    if (l.key !== key || l.amount || l.weight) return l;
    const next = dec(l.qty).plus(delta);
    return { ...l, qty: trimZeros(toFixed(next.lt(1) ? dec(1) : next, 6)) };
  });
}

/** Discount as a percentage of the line value. */
export function discountPct(l: CartLine, discount: DecimalLike = l.discount): string {
  const gross = dec(lineGross(l));
  return gross.gt(0) ? toFixed(dec(discount).times(100).div(gross), 2) : '0.00';
}

/**
 * Whether the cashier may give this discount without a supervisor: within the register's line
 * limit (no limit set = allowed) and never more than the line is worth.
 */
export function discountWithinLimit(
  l: CartLine,
  discount: DecimalLike,
  maxPct: string | null,
): boolean {
  if (dec(discount).gt(dec(lineGross(l)))) return false;
  if (maxPct === null || maxPct === undefined || maxPct === '') return true;
  return dec(discountPct(l, discount)).lte(dec(maxPct));
}

export interface PayState {
  total: string;
  /** Card, bank and wallet. */
  nonCash: string;
  cash: string;
  /** What the sale takes: non-cash plus the cash that is kept. */
  paid: string;
  /** Left on the customer's account. */
  onCredit: string;
  change: string;
  /** Non-cash tenders may not be more than the bill. */
  overpaid: boolean;
}

export function payState(total: DecimalLike, tenders: TenderLine[]): PayState {
  const t = dec(total);
  const nonCash = sum(tenders.filter((x) => x.method !== 'cash').map((x) => x.amount || '0'));
  const cash = sum(tenders.filter((x) => x.method === 'cash').map((x) => x.amount || '0'));
  const dueInCash = t.minus(nonCash).gt(0) ? t.minus(nonCash) : dec(0);
  const change = cash.minus(dueInCash).gt(0) ? cash.minus(dueInCash) : dec(0);
  const kept = cash.minus(change);
  const paid = nonCash.plus(kept);
  const left = t.minus(paid);
  return {
    total: toFixed(t, 2),
    nonCash: toFixed(nonCash, 2),
    cash: toFixed(cash, 2),
    paid: toFixed(paid, 2),
    onCredit: toFixed(left.gt(0) ? left : 0, 2),
    change: toFixed(change, 2),
    overpaid: nonCash.gt(t),
  };
}

/** Fills one tender with what is still due (F-keys on the pay screen). */
export function fillTender(
  tenders: TenderLine[],
  method: TenderMethod,
  total: DecimalLike,
): TenderLine[] {
  const others = tenders.filter((x) => x.method !== method);
  const left = dec(total).minus(sum(others.map((x) => x.amount || '0')));
  const amount = left.gt(0) ? toFixed(left, 2) : '0.00';
  return [...others, { method, amount }];
}

/** Round-up amounts a customer is likely to hand over. */
export function quickCash(total: DecimalLike): string[] {
  const t = dec(total);
  if (t.lte(0)) return [];
  const out = new Set<string>();
  for (const step of [100, 500, 1000, 5000]) {
    const up = t.div(step).round(0, 3).times(step); // round up
    if (up.gte(t)) out.add(toFixed(up, 0));
  }
  return [...out].slice(0, 4);
}

/** The receipt as the API takes it: lines, tenders with an amount, and the device's receipt id. */
export function saleBody(o: {
  shiftId: string;
  lines: CartLine[];
  tenders: TenderLine[];
  customer: CartCustomer | null;
  clientUuid: string;
  offlineAt?: string;
  date?: string;
  order?: OrderInfo;
  couponCode?: string;
  prescription?: Prescription | null;
  /** Job or reference number of a bill with services (phase P). */
  notes?: string;
}): SaleInput {
  const lines: SaleLineInput[] = o.lines.map((l) =>
    l.weight
      ? {
          item_id: l.item_id,
          uom_id: l.uom_id,
          qty: toQtyString(l.qty),
          price_basis: 'qty2',
          price_uom: 'kg',
          qty2: toQtyString(l.weight),
          unit_price: toMoneyString(l.kg_price || '0'),
        }
      : l.amount
        ? {
            item_id: l.item_id,
            uom_id: l.uom_id,
            unit_price: toMoneyString(l.price),
            amount: toMoneyString(l.amount),
          }
        : {
            item_id: l.item_id,
            uom_id: l.uom_id,
            qty: toQtyString(l.qty),
            unit_price: toMoneyString(l.price),
            discount: dec(lineDiscount(l)).gt(0) ? toMoneyString(lineDiscount(l)) : undefined,
            ...(l.lot_id ? { lot_id: l.lot_id } : {}),
            ...(l.serials?.length ? { serials: l.serials } : {}),
            ...(l.modifiers?.length ? { modifiers: l.modifiers } : {}),
            ...(l.note?.trim() ? { note: l.note.trim() } : {}),
          },
  );
  const tenders: TenderInput[] = o.tenders
    .filter((t) => t.amount !== '' && dec(t.amount).gt(0))
    .map((t) => ({
      method: t.method,
      amount: toMoneyString(t.amount),
      reference: t.reference?.trim() || undefined,
    }));
  return {
    shift_id: o.shiftId,
    customer_id: o.customer?.id || undefined,
    date: o.date || undefined,
    lines,
    tenders,
    client_uuid: o.clientUuid,
    offline_at: o.offlineAt,
    ...orderFields(o.order),
    ...(o.couponCode ? { coupon_code: o.couponCode } : {}),
    ...(o.prescription ? { prescription: o.prescription } : {}),
    ...(o.notes?.trim() ? { notes: o.notes.trim() } : {}),
  };
}

// ---------- bill discount, coupons and split bill (R5, ADR-0042) ----------

/** Lines a bill discount reaches: not charges (service, delivery), not sold by amount, with a price. */
function discountable(l: CartLine): boolean {
  return !l.service && !l.amount && !l.weight && dec(lineGross(l)).gt(0);
}

/** The food part of the bill, before any discount: what a bill discount and a coupon are worked out on. */
export function billBase(lines: CartLine[]): string {
  return toFixed(sum(lines.filter(discountable).map(afterPromo)), 2);
}

/** A line's value after its promotion: what a bill discount is spread on. */
function afterPromo(l: CartLine): string {
  return toFixed(dec(lineGross(l)).minus(dec(l.promo || '0')), 2);
}

/** A % or an amount off the bill, as money (an amount is capped at the bill). */
export function billDiscountAmount(
  lines: CartLine[],
  kind: 'amount' | 'pct',
  value: DecimalLike,
): string {
  const base = dec(billBase(lines));
  const v = dec(value || '0');
  if (!v.gt(0) || !base.gt(0)) return '0.00';
  const amt = kind === 'pct' ? base.times(v.gt(100) ? 100 : v).div(100) : v;
  return toFixed(amt.gt(base) ? base : amt, 2);
}

/**
 * Spreads a bill discount over the lines as line discounts, in proportion to each line's value (cents; the rest
 * goes to the largest line), replacing the line discounts the lines had. Zero clears them.
 */
export function spreadDiscount(lines: CartLine[], amount: DecimalLike): CartLine[] {
  const idx = lines.map((l, i) => (discountable(l) ? i : -1)).filter((i) => i >= 0);
  const base = sum(idx.map((i) => afterPromo(lines[i])));
  const total = dec(amount || '0');
  const out = lines.map((l) => (discountable(l) ? { ...l, discount: '0' } : l));
  if (!total.gt(0) || !base.gt(0)) return out;
  let given = dec(0);
  let largest = idx[0];
  for (const i of idx) {
    const share = dec(afterPromo(lines[i])).times(total).div(base).round(2, 0);
    out[i] = { ...out[i], discount: toFixed(share, 2) };
    given = given.plus(share);
    if (dec(afterPromo(lines[i])).gt(dec(afterPromo(lines[largest])))) largest = i;
  }
  const rest = total.minus(given);
  if (!rest.eq(0))
    out[largest] = { ...out[largest], discount: toFixed(dec(out[largest].discount).plus(rest), 2) };
  return out;
}

/** Equal shares of a total for n guests: cents spread so the shares add up exactly (the first pay the extra cent). */
export function equalShares(total: DecimalLike, n: number): string[] {
  if (n < 1) return [];
  const cents = Math.round(dec(total).times(100).toNumber());
  const each = Math.floor(cents / n);
  const extra = cents - each * n;
  return Array.from({ length: n }, (_, i) => toFixed(dec(each + (i < extra ? 1 : 0)).div(100), 2));
}

/** How the order is served (R3, ADR-0040): dine-in at a table, takeaway, or delivery. */
export interface OrderInfo {
  type: OrderType;
  tableId?: string;
  covers?: number;
  delivery?: DeliveryInput;
}

function orderFields(o?: OrderInfo): Partial<SaleInput> {
  if (!o) return {};
  return {
    order_type: o.type,
    ...(o.type === 'dine_in' && o.tableId ? { table_id: o.tableId } : {}),
    ...(o.type === 'dine_in' && o.covers ? { covers: o.covers } : {}),
    ...(o.type === 'delivery' && o.delivery ? { delivery: o.delivery } : {}),
  };
}

/** The cart's total before the delivery charge line. */
function totalWithout(lines: CartLine[], itemId: string): string {
  return cartTotals(lines.filter((l) => l.item_id !== itemId)).total;
}

/**
 * A delivery bill carries its zone's charge once, as a line of the zone's charge item; an order of at
 * least free_above delivers free. Any other zone's charge line is taken off.
 */
export function withDeliveryCharge(
  lines: CartLine[],
  zone: DeliveryZone | null,
  all: DeliveryZone[],
  item: LookupResult | null,
): CartLine[] {
  const others = new Set(all.filter((z) => z.id !== zone?.id).map((z) => z.item_id));
  let out = lines.filter((l) => !others.has(l.item_id));
  if (!zone || !item) return out;
  const free = zone.free_above && dec(totalWithout(out, zone.item_id)).gte(dec(zone.free_above));
  out = out.filter((l) => l.item_id !== zone.item_id);
  if (free || !dec(zone.charge).gt(0)) return out;
  return [
    ...out,
    { ...lineFromLookup({ ...item, price: zone.charge }, '1'), min_price: '0', service: true },
  ];
}

/** "3*8964000123" sells 3; a plain code sells 1. */
export function parseScan(raw: string): { qty: string; code: string } {
  const text = raw.trim();
  const m = /^(\d+(?:\.\d+)?)\s*\*\s*(.+)$/.exec(text);
  if (m && dec(m[1]).gt(0)) return { qty: trimZeros(m[1]), code: m[2].trim() };
  return { qty: '1', code: text };
}

/** Cash counted at close. */
export function countedTotal(rows: { value: string; count: number | string }[]): string {
  return toFixed(sum(rows.map((r) => mul(r.value, Number(r.count) || 0))), 2);
}

/**
 * Number the register gives a receipt rung up offline, unique without a round trip
 * (docs/10 §8.1): POS-<register>-<shift>-<sequence>. The server gives the final number on sync.
 */
export function offlineReceiptNo(terminalCode: string, shiftNo: number, seq: number): string {
  return `POS-${terminalCode}-${shiftNo}-${String(seq).padStart(4, '0')}`;
}

/** Time-ordered UUID (version 7): the receipt id the register generates. */
export function uuidv7(now: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let ts = now;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ts % 256;
    ts = Math.floor(ts / 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ---------- restaurant (ADR-0035) ----------

export interface KitchenLine {
  /** The cart line it comes from. */
  key?: number;
  item_id?: string;
  name: string;
  qty: string;
  uom: string;
  /** Choices and the cook's note, printed under the dish. */
  detail?: string;
}

/** What the kitchen has not seen yet: each line's quantity over what was sent (no prices). */
export function kitchenLines(lines: CartLine[]): KitchenLine[] {
  return lines
    .filter((l) => !l.service && !l.amount)
    .map((l) => ({
      key: l.key,
      item_id: l.item_id,
      name: l.name,
      qty: trimZeros(toFixed(dec(l.qty).minus(dec(l.sent || '0')), 6)),
      uom: l.uom,
      ...(lineChoices(l) ? { detail: lineChoices(l) } : {}),
    }))
    .filter((k) => dec(k.qty).gt(0));
}

/** Records the kitchen ticket lines the server made for each cart line just sent. */
export function withKot(
  lines: CartLine[],
  sent: { key?: number; id: string; qty: string }[],
): CartLine[] {
  return lines.map((l) => {
    const mine = sent.filter((s) => s.key === l.key).map((s) => ({ id: s.id, qty: s.qty }));
    return mine.length ? { ...l, kot: [...(l.kot ?? []), ...mine] } : l;
  });
}

/**
 * Which kitchen lines to take back to bring a sent line down to newQty: newest first, as { id, qty }.
 * Null when some of it was sent without a server ticket (offline), so it cannot be taken back here.
 */
export function kotToVoid(l: CartLine, newQty: string): { id: string; qty: string }[] | null {
  let left = dec(l.sent || '0').minus(dec(newQty));
  if (!left.gt(0)) return [];
  const out: { id: string; qty: string }[] = [];
  for (const k of [...(l.kot ?? [])].reverse()) {
    if (!left.gt(0)) break;
    const take = dec(k.qty).lt(left) ? dec(k.qty) : left;
    if (take.gt(0)) out.push({ id: k.id, qty: trimZeros(toFixed(take, 6)) });
    left = left.minus(take);
  }
  return left.gt(0) ? null : out;
}

/** The cart line after kitchen lines were taken back: sent and kot reduced. */
export function afterKotVoid(l: CartLine, voided: { id: string; qty: string }[]): CartLine {
  const by = new Map(voided.map((v) => [v.id, dec(v.qty)]));
  const kot = (l.kot ?? [])
    .map((k) => ({ ...k, qty: trimZeros(toFixed(dec(k.qty).minus(by.get(k.id) ?? dec(0)), 6)) }))
    .filter((k) => dec(k.qty).gt(0));
  const total = voided.reduce((a, v) => a.plus(dec(v.qty)), dec(0));
  return { ...l, kot, sent: trimZeros(toFixed(dec(l.sent || '0').minus(total), 6)) };
}

/**
 * Takes off the cart what the kitchen refused: `lines` are the kitchen's own lines, so whatever is left there is what
 * the bill may charge. Returns the cart and the dishes that went.
 */
export function withoutRefused(
  cart: CartLine[],
  lines: { id: string; qty: string; voided_qty: string }[],
): { lines: CartLine[]; gone: string[] } {
  const left = new Map(lines.map((l) => [l.id, dec(l.qty).minus(dec(l.voided_qty || '0'))]));
  const gone: string[] = [];
  const out = cart.flatMap((l) => {
    const taken = (l.kot ?? [])
      .map((k) => ({ id: k.id, qty: dec(k.qty).minus(left.get(k.id) ?? dec(k.qty)) }))
      .filter((k) => k.qty.gt(0));
    if (!taken.length) return [l];
    const total = taken.reduce((a, k) => a.plus(k.qty), dec(0));
    gone.push(l.name);
    const qty = dec(l.qty).minus(total);
    if (!qty.gt(0)) return [];
    const less = afterKotVoid(l, taken.map((k) => ({ id: k.id, qty: trimZeros(toFixed(k.qty, 6)) })));
    return [{ ...less, qty: trimZeros(toFixed(qty, 6)) }];
  });
  return { lines: out, gone };
}

/** Marks every line as sent to the kitchen. */
export function markSent(lines: CartLine[]): CartLine[] {
  return lines.map((l) => (l.service ? l : { ...l, sent: l.qty }));
}

/**
 * The bill of a table: the service charge line (a service item) replaced by pct of the other lines'
 * total, rounded to 2 places; pct 0 removes it.
 */
export function withServiceCharge(
  lines: CartLine[],
  pct: DecimalLike,
  svc: LookupResult,
): CartLine[] {
  const food = lines.filter((l) => !l.service);
  if (!dec(pct).gt(0)) return food;
  const amount = toFixed(mul(cartTotals(food).total, pct).div(100), 2);
  if (!dec(amount).gt(0)) return food;
  return [...food, { ...lineFromLookup(svc), price: amount, min_price: '0', service: true }];
}

/** A serial line is ready when it has one IMEI per unit. */
export function serialsMissing(l: CartLine): boolean {
  return (
    !!l.serial_item &&
    String(l.serials?.length ?? 0) !== trimZeros(toFixed(dec(l.qty).times(dec(l.factor || '1')), 6))
  );
}

// ---------- menu choices (R1, ADR-0038) ----------

export interface MenuOption {
  id: string;
  name: string;
  sort: number;
  price: string;
  /** A stock item the option sells (extra cheese); the all-zero id when it is a price or an instruction only. */
  item_id: string;
  item_name?: string;
  qty: string;
  is_active: boolean;
}

export interface MenuGroup {
  id: string;
  name: string;
  /** choice: menu choices (R1); slot: a part of a deal (R2), where the same item may be picked more than once. */
  kind?: 'choice' | 'slot';
  min_choices: number;
  /** 0 = any number. */
  max_choices: number;
  is_active: boolean;
  options: MenuOption[];
  item_ids?: string[];
}

/** When a deal may be sold (inventory.DealWindow): days are bits, Monday = 1 … Sunday = 64. */
export interface DealWindow {
  days: number;
  from_time: string;
  to_time: string;
  valid_from: string;
  valid_to: string;
  is_active: boolean;
}

/** GET /inventory/menu: the active groups and, per item, its groups in order; deals with their hours. */
export interface PosMenu {
  groups: MenuGroup[];
  items: Record<string, string[]>;
  deals?: Record<string, DealWindow>;
}

/** Whether a deal may be sold at this moment (the till's clock; the server checks again). */
export function dealOpen(w: DealWindow | undefined, now: Date = new Date()): boolean {
  if (!w) return true;
  if (!w.is_active) return false;
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (w.valid_from && day < w.valid_from) return false;
  if (w.valid_to && day > w.valid_to) return false;
  const isoDow = ((now.getDay() + 6) % 7) + 1; // Monday = 1
  if (!(w.days & (1 << (isoDow - 1)))) return false;
  if (w.from_time && w.to_time) {
    const t = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    return w.from_time < w.to_time
      ? t >= w.from_time && t < w.to_time
      : t >= w.from_time || t < w.to_time;
  }
  return true;
}

/** The active groups an item asks for, each with its active options. */
export function menuGroupsFor(menu: PosMenu | null, itemId: string): MenuGroup[] {
  if (!menu) return [];
  const byId = new Map(menu.groups.map((g) => [g.id, g]));
  return (menu.items[itemId] ?? [])
    .map((id) => byId.get(id))
    .filter((g): g is MenuGroup => !!g && g.is_active)
    .map((g) => ({ ...g, options: g.options.filter((o) => o.is_active) }))
    .filter((g) => g.options.length > 0);
}

/** A group whose rule the choice breaks: fewer than its minimum or more than its maximum. */
export function choiceProblem(
  groups: MenuGroup[],
  chosen: string[],
): { group: string; kind: 'required' | 'tooMany'; n: number } | null {
  for (const g of groups) {
    const n = pickedIn(g, chosen);
    if (n < g.min_choices) return { group: g.name, kind: 'required', n: g.min_choices };
    if (g.max_choices > 0 && n > g.max_choices)
      return { group: g.name, kind: 'tooMany', n: g.max_choices };
  }
  return null;
}

/** How many picks a group has (a deal slot may hold the same item twice). */
export function pickedIn(g: MenuGroup, chosen: string[]): number {
  return chosen.filter((id) => g.options.some((o) => o.id === id)).length;
}

/** How many times an option is picked. */
export function timesPicked(chosen: string[], optionId: string): number {
  return chosen.filter((id) => id === optionId).length;
}

/**
 * Taps an option: a one-choice group swaps, others toggle (no more than the maximum). In a deal slot a tap
 * adds one more of the item while the slot has room, and a full one-pick slot swaps.
 */
export function toggleChoice(groups: MenuGroup[], chosen: string[], optionId: string): string[] {
  const g = groups.find((x) => x.options.some((o) => o.id === optionId));
  if (!g) return chosen;
  if (g.kind === 'slot') {
    const inGroup = g.options.map((o) => o.id);
    if (g.max_choices === 1) return [...chosen.filter((x) => !inGroup.includes(x)), optionId];
    return g.max_choices > 0 && pickedIn(g, chosen) >= g.max_choices
      ? chosen
      : [...chosen, optionId];
  }
  if (chosen.includes(optionId)) return chosen.filter((x) => x !== optionId);
  const inGroup = g.options.map((o) => o.id);
  if (g.max_choices === 1) return [...chosen.filter((x) => !inGroup.includes(x)), optionId];
  if (g.max_choices > 0 && chosen.filter((x) => inGroup.includes(x)).length >= g.max_choices)
    return chosen;
  return [...chosen, optionId];
}

/** Takes one pick of an option off (the − on a deal slot). */
export function dropChoice(chosen: string[], optionId: string): string[] {
  const i = chosen.lastIndexOf(optionId);
  return i < 0 ? chosen : [...chosen.slice(0, i), ...chosen.slice(i + 1)];
}

/** Fills what needs no thought: a deal slot with one item, and a required one-pick group (its first option). */
export function startChoices(groups: MenuGroup[]): string[] {
  const out: string[] = [];
  for (const g of groups) {
    if (g.kind === 'slot' && g.options.length === 1)
      for (let i = 0; i < Math.max(1, g.min_choices); i++) out.push(g.options[0].id);
    else if (g.kind !== 'slot' && g.min_choices === 1 && g.max_choices === 1)
      out.push(g.options[0].id);
  }
  return out;
}

/** Puts the choices on a line: ids in menu order (repeats kept), names, the price they add to one unit, and the note. */
export function withChoices(
  l: CartLine,
  groups: MenuGroup[],
  chosen: string[],
  note: string,
): CartLine {
  const opts = groups.flatMap((g) =>
    g.options.flatMap((o) => Array.from({ length: timesPicked(chosen, o.id) }, () => o)),
  );
  const extra = sum(opts.map((o) => o.price || '0'));
  const names: string[] = [];
  for (const o of opts) {
    const n = timesPicked(chosen, o.id);
    const label = n > 1 ? `${n}× ${o.name}` : o.name;
    if (!names.includes(label)) names.push(label);
  }
  return {
    ...l,
    modifiers: opts.length ? opts.map((o) => o.id) : undefined,
    mod_label: opts.length ? names.join(', ') : undefined,
    mod_price: extra.gt(0) ? toFixed(extra, 4) : undefined,
    note: note.trim() || undefined,
  };
}

/** "Large, Extra cheese · well done": what the line shows and the kitchen reads. */
export function lineChoices(l: CartLine): string {
  return [l.mod_label, l.note].filter(Boolean).join(' · ');
}

// ---------- promotions (X1, ADR-0047) ----------

export interface PromoQuoteLine {
  item_id: string;
  qty: string;
  unit_price: string;
}

/** A line of the server's promotion quote, in the cart's order. */
export interface PromoQuote {
  lines: { promotion_id?: string; name?: string; discount: string }[];
  total: string;
}

/**
 * The cart as the promotions see it: every line in order, at its own price (menu choices are not promoted);
 * weighed lines and lines sold by amount are sent at zero, so they get no promotion (the server does the same).
 */
export function promoQuoteLines(lines: CartLine[]): PromoQuoteLine[] {
  return lines.map((l) => ({
    item_id: l.item_id,
    qty: l.weight || l.amount ? '0' : toQtyString(l.qty),
    unit_price: toMoneyString(l.price || '0'),
  }));
}

/** What the quote depends on: when it changes, the till asks again. */
export function promoKey(lines: CartLine[]): string {
  return JSON.stringify(promoQuoteLines(lines));
}

/** Puts the quote's promotions on the lines (a promotion never takes a line below zero). */
export function withPromos(lines: CartLine[], q: PromoQuote): CartLine[] {
  return lines.map((l, i) => {
    const p = q.lines[i];
    let off = p && dec(p.discount || '0').gt(0) ? dec(p.discount) : dec(0);
    const room = dec(lineGross(l)).minus(dec(l.discount || '0'));
    if (off.gt(room)) off = room.gt(0) ? room : dec(0);
    return off.gt(0)
      ? { ...l, promo: toFixed(off, 2), promo_name: p!.name }
      : { ...l, promo: undefined, promo_name: undefined };
  });
}
