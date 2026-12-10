import Big from 'big.js';
import { DecimalLike, dec, sum, toFixed } from './decimal';

/** One entered document line, before it is sent to the API. */
export interface LineInput {
  qty: DecimalLike;
  unitPrice: DecimalLike;
  /** Absolute discount on the line. */
  discount?: DecimalLike;
  /** When the user typed an amount ("Rs 520 worth") instead of a quantity. */
  amount?: DecimalLike;
  /** Decimals allowed for the line's unit (kg = 3, pcs = 0). */
  qtyPrecision?: number;
}

export interface LineResult {
  qty: string;
  lineTotal: string;
  /** Difference between the amount asked for and qty × price after rounding the quantity. */
  rounding: string;
}

/**
 * Line total. With `amount` set, quantity = amount / price rounded to the unit precision,
 * line total = qty × price rounded to 2 decimals, and the difference is a rounding amount (ADR-0005).
 */
export function computeLine(line: LineInput, moneyDecimals = 2): LineResult {
  const price = dec(line.unitPrice);
  const precision = line.qtyPrecision ?? 3;
  const hasAmount = line.amount !== undefined && line.amount !== null && line.amount !== '';
  if (hasAmount && price.gt(0)) {
    const amount = dec(line.amount);
    const qty = amount.div(price).round(precision, Big.roundHalfUp);
    const total = qty.times(price).round(moneyDecimals, Big.roundHalfUp);
    return {
      qty: toFixed(qty, precision),
      lineTotal: toFixed(total, moneyDecimals),
      rounding: toFixed(amount.minus(total), moneyDecimals),
    };
  }
  const qty = dec(line.qty);
  const total = qty
    .times(price)
    .minus(dec(line.discount))
    .round(moneyDecimals, Big.roundHalfUp);
  return { qty: toFixed(qty, precision), lineTotal: toFixed(total, moneyDecimals), rounding: toFixed(0, moneyDecimals) };
}

export interface SaleTotals {
  subtotal: string;
  rounding: string;
  total: string;
  paid: string;
  /** Part of the total that goes to the customer's account. */
  onCredit: string;
  /** Cash to give back when more was tendered than the total. */
  change: string;
  status: 'paid' | 'partly_paid' | 'credit';
}

/** Totals of a Quick Sale: what is paid now and what goes on credit. */
export function computeSaleTotals(
  lines: LineInput[],
  payments: DecimalLike[],
  moneyDecimals = 2,
): SaleTotals {
  const results = lines.map((l) => computeLine(l, moneyDecimals));
  const subtotal = sum(results.map((r) => r.lineTotal));
  const rounding = sum(results.map((r) => r.rounding));
  const total = subtotal.plus(rounding);
  const tendered = sum(payments);
  const paid = tendered.gt(total) ? total : tendered;
  const onCredit = total.minus(paid);
  const change = tendered.gt(total) ? tendered.minus(total) : new Big(0);
  const status: SaleTotals['status'] = onCredit.eq(0) ? 'paid' : paid.eq(0) ? 'credit' : 'partly_paid';
  return {
    subtotal: toFixed(subtotal, moneyDecimals),
    rounding: toFixed(rounding, moneyDecimals),
    total: toFixed(total, moneyDecimals),
    paid: toFixed(paid, moneyDecimals),
    onCredit: toFixed(onCredit, moneyDecimals),
    change: toFixed(change, moneyDecimals),
    status,
  };
}

/** Credit check shown on the sale screen before saving. */
export function creditCheck(
  currentBalance: DecimalLike,
  onCredit: DecimalLike,
  creditLimit: DecimalLike,
): { newBalance: string; over: boolean; overBy: string } {
  const newBalance = dec(currentBalance).plus(dec(onCredit));
  const limit = dec(creditLimit);
  const over = limit.gt(0) && dec(onCredit).gt(0) && newBalance.gt(limit);
  return {
    newBalance: toFixed(newBalance, 2),
    over,
    overBy: toFixed(over ? newBalance.minus(limit) : 0, 2),
  };
}
