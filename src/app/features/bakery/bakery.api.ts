import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { dec, sum, toFixed } from '../../shared/util/decimal';

/** One product of a bake plan (mfg.BakePlanLine). */
export interface BakePlanLine {
  item_id: string;
  code: string;
  name: string;
  /** The shelf target when the shop opens (the item's reorder level). */
  par: string;
  /** Still sellable on the day. */
  fresh: string;
  /** Open pre-orders picked up on the day. */
  preorders: string;
  suggested: string;
  qty: string;
}

/** One ingredient a plan uses (mfg.BakeNeed). */
export interface BakeNeed {
  item_id: string;
  code: string;
  name: string;
  uom: string;
  need: string;
  on_hand: string;
  short: string;
}

export interface BakePlan {
  date: string;
  warehouse_id: string;
  lines: BakePlanLine[];
  needs: BakeNeed[];
  short: boolean;
}

export interface BakedBatch {
  item_id: string;
  code: string;
  name: string;
  qty: string;
  doc_no: string;
  lot_no: string;
  expiry_date: string | null;
  cost: string;
}

export interface BakeResult {
  date: string;
  batches: BakedBatch[];
  cost: string;
}

/** A batch past its last selling day (inventory.StaleRow). */
export interface StaleRow {
  item_id: string;
  code: string;
  name: string;
  uom: string;
  lot_id: string;
  lot_no: string;
  made_on: string;
  expiry_date: string;
  qty: string;
  sale_price: string;
}

export interface PreorderLine {
  item_id: string;
  code: string;
  name: string;
  qty: string;
  unit_price: string;
  line_total: string;
  note: string;
}

/** A pre-order (sales.Preorder). pickup_at is local "YYYY-MM-DDTHH:MM". */
export interface Preorder {
  id: string;
  doc_no: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  warehouse_id: string;
  pickup_at: string;
  message: string;
  notes: string;
  total: string;
  deposit: string;
  deposit_no: string;
  balance: string;
  status: 'open' | 'collected' | 'cancelled';
  invoice_id: string | null;
  invoice_no: string;
  cancel_reason: string;
  lines: PreorderLine[];
}

export interface PreorderLineInput {
  item_id: string;
  qty: string;
  unit_price?: string;
  note?: string;
}

export interface PreorderInput {
  customer_id: string;
  warehouse_id?: string;
  pickup_at: string;
  message?: string;
  notes?: string;
  lines: PreorderLineInput[];
  deposit: string;
  deposit_method?: string;
}

/** The plan quantities to bake: lines with a positive quantity only. */
export function bakeLines(lines: { item_id: string; qty: string }[]): { item_id: string; qty: string }[] {
  return lines.filter((l) => l.qty.trim() !== '' && dec(l.qty).gt(0)).map((l) => ({ item_id: l.item_id, qty: l.qty.trim() }));
}

/** A pre-order's total from its lines (qty × price). */
export function preorderTotal(lines: { qty: string; price: string }[]): string {
  return toFixed(sum(lines.filter((l) => l.qty && l.price).map((l) => dec(l.qty).times(dec(l.price)))), 2);
}

/** What stops a pre-order from being saved, or null. */
export function preorderProblem(customer: boolean, pickupDate: string, pickupTime: string, lineCount: number, total: string, deposit: string): string | null {
  if (!customer) return 'Choose the customer.';
  if (!pickupDate || !pickupTime) return 'Give the pickup date and time.';
  if (!lineCount) return 'Add what the customer ordered.';
  if (deposit && dec(deposit).lt(0)) return 'The deposit cannot be negative.';
  if (deposit && dec(deposit).gt(dec(total || '0'))) return 'The deposit is more than the order.';
  return null;
}

/** "Today 16:00", "Tomorrow 11:30" or "18 Dec 16:00" for a local pickup time, against today's date. */
export function pickupText(pickupAt: string, todayIso: string): string {
  const [d, t] = pickupAt.split('T');
  if (d === todayIso) return `Today ${t}`;
  const next = new Date(todayIso + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  if (d === next.toISOString().slice(0, 10)) return `Tomorrow ${t}`;
  const dt = new Date(d + 'T00:00:00Z');
  return `${dt.getUTCDate()} ${dt.toLocaleString('en', { month: 'short', timeZone: 'UTC' })} ${t}`;
}

/** The strip above the list: open orders, those due today, those past their pickup time, and what is still to collect. */
export function preorderTotals(rows: Pick<Preorder, 'status' | 'pickup_at' | 'balance'>[], nowLocal: string): { open: number; today: number; late: number; toCollect: string } {
  const open = rows.filter((r) => r.status === 'open');
  return {
    open: open.length,
    today: open.filter((r) => r.pickup_at.slice(0, 10) === nowLocal.slice(0, 10)).length,
    late: open.filter((r) => r.pickup_at < nowLocal).length,
    toCollect: toFixed(sum(open.map((r) => r.balance)), 2),
  };
}

/** Sale value of the stale batches: what the day's waste would have sold for. */
export function staleSaleValue(rows: StaleRow[]): string {
  return toFixed(sum(rows.map((r) => dec(r.qty).times(dec(r.sale_price || '0')))), 2);
}

@Injectable({ providedIn: 'root' })
export class BakeryApi {
  private readonly api = inject(ApiClient);

  plan(date: string, warehouseId: string, lines?: { item_id: string; qty: string }[]): Observable<BakePlan> {
    return this.api.post<BakePlan>('/mfg/bake-plan', { date, warehouse_id: warehouseId, lines: lines?.length ? lines : undefined }, { silent: true });
  }

  bake(date: string, warehouseId: string, lines: { item_id: string; qty: string }[], idempotencyKey: string): Observable<BakeResult> {
    return this.api.post<BakeResult>('/mfg/bakes', { date, warehouse_id: warehouseId, lines }, { silent: true, idempotencyKey });
  }

  stale(warehouseId: string, date: string): Observable<StaleRow[]> {
    return this.api.get<{ items: StaleRow[] | null }>('/inventory/stale-stock', { warehouse_id: warehouseId, date }, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  preorders(status: string, date: string): Observable<Preorder[]> {
    return this.api
      .get<{ items: Preorder[] | null }>('/sales/preorders', { status: status || undefined, date: date || undefined }, { silent: true })
      .pipe(map((r) => r.items ?? []));
  }

  preorder(id: string): Observable<Preorder> {
    return this.api.get<Preorder>(`/sales/preorders/${id}`, undefined, { silent: true });
  }

  createPreorder(body: PreorderInput, idempotencyKey: string): Observable<Preorder> {
    return this.api.post<Preorder>('/sales/preorders', body, { silent: true, idempotencyKey });
  }

  collect(id: string, payments: { method: string; amount: string }[]): Observable<Preorder> {
    return this.api.post<Preorder>(`/sales/preorders/${id}/collect`, { payments }, { silent: true });
  }

  cancel(id: string, reason: string): Observable<Preorder> {
    return this.api.post<Preorder>(`/sales/preorders/${id}/cancel`, { reason }, { silent: true });
  }
}
