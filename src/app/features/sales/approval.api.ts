import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { PaymentMethod } from '../../shared/data/lookup.api';
import { clean } from '../../shared/util/body';
import { dec, sum, toFixed, toMoneyString } from '../../shared/util/decimal';
import { ItemLine, lineUnit, trimZeros } from '../../shared/util/doc-lines';
import { SaleResult, Tender } from './sales.api';

/**
 * Goods on approval (Scenario 6): backend/internal/modules/sales/approval.go. Issuing moves stock from
 * "available" to "on approval" with no journal; settling sells what was kept (credit invoice) and puts
 * the rest back. Note lines are per lot and in the item's base unit.
 */
export interface ApprovalLineRequest {
  item_id: string;
  qty: string;
  uom_id?: string;
  uom?: string;
  /** Left out = the customer's price list, then the item price. */
  unit_price?: string;
}

/** ApprovalInput. */
export interface ApprovalRequest {
  customer_id: string;
  warehouse_id: string;
  date: string;
  return_by?: string;
  lines: ApprovalLineRequest[];
  notes?: string;
}

/** ApprovalLineResult: quantities and price per base unit. */
export interface ApprovalNoteLine {
  id: string;
  item_id: string;
  lot_id: string;
  qty: string;
  qty_kept: string;
  qty_returned: string;
  unit_price: string;
}

/** ApprovalResult. */
export interface ApprovalNote {
  id: string;
  doc_no: string;
  status: 'issued' | 'partly_closed' | 'closed';
  customer_id: string;
  lines: ApprovalNoteLine[];
  /** The credit invoice for what the customer kept, after a settlement. */
  invoice?: SaleResult;
}

/** OnApprovalRow: one item of one note still with the customer. */
export interface OnApprovalRow {
  approval_note_id: string;
  doc_no: string;
  doc_date: string;
  return_by: string | null;
  customer_id: string;
  customer_name: string;
  item_id: string;
  item_name: string;
  qty: string;
  sale_value: string;
}

/** SettleInput. */
export interface SettleRequest {
  date: string;
  lines: { line_id: string; kept: string; returned: string }[];
  payments?: Tender[];
  override_credit?: boolean;
}

export interface ApprovalForm {
  customerId: string;
  warehouseId: string;
  date: string;
  returnBy: string;
  notes: string;
  lines: ItemLine[];
}

/** POST /sales/approval-notes body; the price is sent as typed so the agreed price is kept. */
export function approvalBody(f: ApprovalForm): ApprovalRequest {
  return clean({
    customer_id: f.customerId,
    warehouse_id: f.warehouseId,
    date: f.date,
    return_by: f.returnBy || undefined,
    notes: f.notes.trim() || undefined,
    lines: f.lines
      .filter((l) => l.item)
      .map((l) => {
        const u = lineUnit(l);
        return { item_id: l.item!.id, qty: l.qty, uom_id: u.id, uom: u.code, unit_price: l.price === '' ? undefined : toMoneyString(l.price) };
      }),
  }) as ApprovalRequest;
}

/** One approval note in the "out on approval" list. */
export interface OutNote {
  noteId: string;
  docNo: string;
  docDate: string;
  returnBy: string | null;
  customerId: string;
  customer: string;
  items: { itemId: string; name: string; qty: string }[];
  value: string;
}

/** Groups the per-item rows of GET /sales/on-approval by note, keeping the server's order. */
export function outNotes(rows: OnApprovalRow[]): OutNote[] {
  const byNote = new Map<string, OutNote>();
  for (const r of rows) {
    let n = byNote.get(r.approval_note_id);
    if (!n) {
      n = { noteId: r.approval_note_id, docNo: r.doc_no, docDate: r.doc_date, returnBy: r.return_by, customerId: r.customer_id, customer: r.customer_name, items: [], value: '0' };
      byNote.set(r.approval_note_id, n);
    }
    n.items.push({ itemId: r.item_id, name: r.item_name, qty: trimZeros(r.qty) });
    n.value = toFixed(sum([n.value, r.sale_value]), 2);
  }
  return [...byNote.values()];
}

/** True when the return date has passed (dates as YYYY-MM-DD or RFC 3339). */
export function overdue(returnBy: string | null, today: string): boolean {
  return !!returnBy && returnBy.slice(0, 10) < today;
}

/** A note line on the settle card: what is still out and what the user says came back or was kept. */
export interface SettleRow {
  lineId: string;
  name: string;
  out: string;
  price: string;
  kept: string;
  returned: string;
}

/** Lines of a note still with the customer; names come from the list rows. */
export function settleRows(note: ApprovalNote, names: Record<string, string>): SettleRow[] {
  return note.lines
    .map((l) => ({ l, out: dec(l.qty).minus(l.qty_kept).minus(l.qty_returned) }))
    .filter((x) => x.out.gt(0))
    .map(({ l, out }) => ({ lineId: l.id, name: names[l.item_id] ?? l.item_id, out: trimZeros(out.toFixed(6)), price: l.unit_price, kept: '', returned: '' }));
}

/** What is left with the customer on a row after this settlement. */
export function stillOut(r: SettleRow): string {
  return trimZeros(dec(r.out).minus(r.kept || '0').minus(r.returned || '0').toFixed(6));
}

/** The settle card's checks; the first problem, or ''. */
export function settleProblem(rows: SettleRow[]): string {
  if (!rows.some((r) => dec(r.kept || '0').plus(r.returned || '0').gt(0))) return 'Enter what was kept or returned.';
  const over = rows.find((r) => dec(stillOut(r)).lt(0));
  if (over) return `Only ${over.out} of ${over.name} is with the customer.`;
  return '';
}

/** Sale value of the kept goods, at the agreed price. */
export function keptValue(rows: SettleRow[]): string {
  return toFixed(sum(rows.map((r) => (r.kept ? dec(r.kept).times(r.price).toFixed(2) : '0'))), 2);
}

/** POST /sales/approval-notes/{id}/settle body. Money paid now goes against the invoice for kept goods. */
export function settleBody(date: string, rows: SettleRow[], paid: string, method: PaymentMethod | null, override: boolean): SettleRequest {
  const lines = rows
    .filter((r) => dec(r.kept || '0').plus(r.returned || '0').gt(0))
    .map((r) => ({ line_id: r.lineId, kept: r.kept || '0', returned: r.returned || '0' }));
  const kept = keptValue(rows);
  const pay = paid !== '' && method && dec(paid).gt(0) && dec(kept).gt(0);
  return clean({
    date,
    lines,
    payments: pay ? [{ method: method!, amount: toMoneyString(dec(paid).gt(kept) ? kept : paid) }] : undefined,
    override_credit: override || undefined,
  }) as SettleRequest;
}

@Injectable({ providedIn: 'root' })
export class ApprovalApi {
  private readonly api = inject(ApiClient);

  issue(body: ApprovalRequest, idempotencyKey: string): Observable<ApprovalNote> {
    return this.api.post<ApprovalNote>('/sales/approval-notes', body, { silent: true, idempotencyKey });
  }

  /** Goods still out, every customer. */
  outstanding(): Observable<OnApprovalRow[]> {
    return this.api.list<OnApprovalRow>('/sales/on-approval', {}, { silent: true }).pipe(map((p) => p.data));
  }

  get(id: string): Observable<ApprovalNote> {
    return this.api.get<ApprovalNote>(`/sales/approval-notes/${id}`, undefined, { silent: true });
  }

  settle(id: string, body: SettleRequest, idempotencyKey: string): Observable<ApprovalNote> {
    return this.api.post<ApprovalNote>(`/sales/approval-notes/${id}/settle`, body, { silent: true, idempotencyKey });
  }
}
