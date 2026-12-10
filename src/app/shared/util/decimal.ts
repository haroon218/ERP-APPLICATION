import Big from 'big.js';

/**
 * Decimal helpers. The API sends money and quantity as strings ("21000.0000").
 * All arithmetic goes through big.js; JS floats are never used for totals.
 */
export type DecimalLike = string | number | Big | null | undefined;

Big.RM = Big.roundHalfUp;

/** Parses a value into a Big. Empty, null and invalid input become 0. */
export function dec(v: DecimalLike): Big {
  if (v instanceof Big) return v;
  if (v === null || v === undefined) return new Big(0);
  const s = typeof v === 'number' ? String(v) : v.trim().replace(/,/g, '');
  if (s === '' || s === '-' || s === '.') return new Big(0);
  try {
    return new Big(s);
  } catch {
    return new Big(0);
  }
}

/** True when the text is a valid decimal with at most `precision` fraction digits. */
export function isValidDecimal(text: string, precision: number, allowNegative = false): boolean {
  const s = text.trim().replace(/,/g, '');
  if (s === '') return true;
  const sign = allowNegative ? '-?' : '';
  const frac = precision > 0 ? `(\\.\\d{0,${precision}})?` : '';
  return new RegExp(`^${sign}\\d*${frac}$`).test(s) && /\d/.test(s);
}

export const add = (a: DecimalLike, b: DecimalLike): Big => dec(a).plus(dec(b));
export const sub = (a: DecimalLike, b: DecimalLike): Big => dec(a).minus(dec(b));
export const mul = (a: DecimalLike, b: DecimalLike): Big => dec(a).times(dec(b));
export const div = (a: DecimalLike, b: DecimalLike): Big => {
  const d = dec(b);
  return d.eq(0) ? new Big(0) : dec(a).div(d);
};
export const sum = (values: DecimalLike[]): Big =>
  values.reduce<Big>((acc, v) => acc.plus(dec(v)), new Big(0));
export const min = (a: DecimalLike, b: DecimalLike): Big => (dec(a).lt(dec(b)) ? dec(a) : dec(b));
export const max = (a: DecimalLike, b: DecimalLike): Big => (dec(a).gt(dec(b)) ? dec(a) : dec(b));

/** Rounds half-up to `dp` decimals and returns the API string form. */
export function toFixed(v: DecimalLike, dp: number): string {
  return dec(v).round(dp, Big.roundHalfUp).toFixed(dp);
}

/** API string for money (4 decimals stored in ledgers). */
export const toMoneyString = (v: DecimalLike): string => toFixed(v, 4);
/** API string for quantity (6 decimals). */
export const toQtyString = (v: DecimalLike): string => toFixed(v, 6);

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Formats with thousands separators and a fixed number of decimals. No float math. */
export function formatDecimal(v: DecimalLike, dp: number): string {
  const fixed = toFixed(v, dp);
  const negative = fixed.startsWith('-');
  const [i, f] = (negative ? fixed.slice(1) : fixed).split('.');
  const body = f ? `${group(i)}.${f}` : group(i);
  // Avoid "-0.00".
  const isZero = /^[0.]+$/.test(body.replace(/,/g, ''));
  return negative && !isZero ? `-${body}` : body;
}

/** Money for display: 2 decimals by default (PKR), half-up. */
export function formatMoney(v: DecimalLike, decimals = 2, symbol = ''): string {
  const s = formatDecimal(v, decimals);
  return symbol ? `${symbol} ${s}` : s;
}

/** Shown for a figure the server hides (null without inventory.cost.view or sales.profit.view). Never 0. */
export const HIDDEN = '—';

/** Money, or "—" when the server sent null. */
export function moneyOrDash(v: DecimalLike, decimals = 2): string {
  return v === null || v === undefined ? HIDDEN : formatMoney(v, decimals);
}

/** Quantity for display: up to `precision` decimals, trailing zeros trimmed. */
export function formatQty(v: DecimalLike, precision = 3, uom = ''): string {
  let s = formatDecimal(v, precision);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return uom ? `${s} ${uom}` : s;
}

/** Percentage of part in whole, e.g. margin. Returns "0.00" when whole is zero. */
export function percent(part: DecimalLike, whole: DecimalLike, dp = 2): string {
  const w = dec(whole);
  if (w.eq(0)) return toFixed(0, dp);
  return toFixed(dec(part).times(100).div(w), dp);
}

/**
 * Shows a base quantity as whole larger units plus the rest: 240.5 kg with a 25 kg bag
 * becomes "9 Bag + 15.5 kg".
 */
export function uomBreakdown(
  baseQty: DecimalLike,
  factor: DecimalLike,
  bigUom: string,
  baseUom: string,
  precision = 3,
): string {
  const q = dec(baseQty);
  const f = dec(factor);
  if (f.lte(0) || q.lt(f)) return formatQty(q, precision, baseUom);
  const whole = q.div(f).round(0, Big.roundDown);
  const rest = q.minus(whole.times(f));
  const head = `${formatQty(whole, 0)} ${bigUom}`;
  return rest.eq(0) ? head : `${head} + ${formatQty(rest, precision, baseUom)}`;
}
