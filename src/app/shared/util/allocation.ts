import Big from 'big.js';
import { DecimalLike, dec, toFixed } from './decimal';

export interface OpenItem {
  id: string;
  doc_no: string;
  doc_date: string;
  due_date: string;
  amount: string;
  open_amount: string;
  /** Installment of a loan or an installment plan; installments of one loan share its doc_no. */
  installment_no?: number;
  /** The document it comes from. */
  source_type?: string;
  source_id?: string;
}

export interface Allocation {
  open_item_id: string;
  amount: string;
}

export interface AllocationPreview {
  allocations: Allocation[];
  /** Amount left after every open bill is settled. It becomes a customer advance. */
  unallocated: string;
  /** Total still owed after this payment. */
  remaining: string;
}

/** Sorts open items the way the server allocates: oldest due date first, then document date, then number. */
export function sortOldestFirst<T extends OpenItem>(items: T[]): T[] {
  return [...items].sort(
    (a, b) =>
      a.due_date.localeCompare(b.due_date) ||
      a.doc_date.localeCompare(b.doc_date) ||
      a.doc_no.localeCompare(b.doc_no),
  );
}

/** Preview of an oldest-first allocation of `amount` over the open items. */
export function allocateOldestFirst(items: OpenItem[], amount: DecimalLike): AllocationPreview {
  let left = dec(amount);
  if (left.lt(0)) left = new Big(0);
  const allocations: Allocation[] = [];
  let owed = new Big(0);
  for (const item of sortOldestFirst(items)) {
    const open = dec(item.open_amount);
    if (open.lte(0)) continue;
    owed = owed.plus(open);
    if (left.lte(0)) continue;
    const take = left.lt(open) ? left : open;
    allocations.push({ open_item_id: item.id, amount: toFixed(take, 4) });
    left = left.minus(take);
  }
  const allocated = allocations.reduce((acc, a) => acc.plus(dec(a.amount)), new Big(0));
  return {
    allocations,
    unallocated: toFixed(left, 4),
    remaining: toFixed(owed.minus(allocated), 4),
  };
}

/** What is wrong with a manual allocation, as a code a screen can translate. */
export interface AllocationProblem {
  code: 'not_open' | 'negative' | 'over_open' | 'over_payment';
  /** The bill concerned, for `over_open`. */
  doc_no?: string;
}

/** Checks a manual allocation: no line above its open amount, total not above the payment. */
export function allocationProblem(items: OpenItem[], allocations: Allocation[], amount: DecimalLike): AllocationProblem | null {
  const byId = new Map(items.map((i) => [i.id, i]));
  let total = new Big(0);
  for (const a of allocations) {
    const item = byId.get(a.open_item_id);
    const value = dec(a.amount);
    if (!item) return { code: 'not_open' };
    if (value.lt(0)) return { code: 'negative' };
    if (value.gt(dec(item.open_amount))) return { code: 'over_open', doc_no: item.doc_no };
    total = total.plus(value);
  }
  if (total.gt(dec(amount))) return { code: 'over_payment' };
  return null;
}

/** English text of allocationProblem, for screens not yet translated. */
export function validateManualAllocation(items: OpenItem[], allocations: Allocation[], amount: DecimalLike): string | null {
  const p = allocationProblem(items, allocations, amount);
  if (!p) return null;
  switch (p.code) {
    case 'not_open':
      return 'An allocation points at a bill that is no longer open.';
    case 'negative':
      return 'An allocation cannot be negative.';
    case 'over_open':
      return `${p.doc_no}: allocation is more than the open amount.`;
    case 'over_payment':
      return 'Allocations add up to more than the payment.';
  }
}

/** Days overdue on `today` (YYYY-MM-DD). Zero or negative means not overdue. */
export function daysOverdue(dueDate: string, today: string): number {
  const due = Date.UTC(+dueDate.slice(0, 4), +dueDate.slice(5, 7) - 1, +dueDate.slice(8, 10));
  const now = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  return Math.round((now - due) / 86_400_000);
}

export interface PreviewRow {
  item: OpenItem;
  overdueDays: number;
  pays: string;
  left: string;
}

/** Rows of the allocation preview: each open bill with what this payment pays and what is left. */
export function previewRows(items: OpenItem[], allocations: Allocation[], onDate: string): PreviewRow[] {
  const byId = new Map(allocations.map((a) => [a.open_item_id, a.amount]));
  return sortOldestFirst(items).map((item) => {
    const pays = dec(byId.get(item.id));
    return {
      item,
      overdueDays: daysOverdue(item.due_date, onDate),
      pays: toFixed(pays, 2),
      left: toFixed(dec(item.open_amount).minus(pays), 2),
    };
  });
}
