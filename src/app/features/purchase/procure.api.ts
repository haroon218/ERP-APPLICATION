import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { dec } from '../../shared/util/decimal';
import { Order } from './purchase.api';

/**
 * Buying before the order and after the bill (backend/internal/modules/purchase/rfq.go, returns.go):
 * requisitions (staff ask for goods), RFQs (vendors are asked for prices), vendor quotations and the
 * award that makes the purchase order, and purchase returns (debit notes against a bill).
 */

export interface RequestLine {
  item_id: string;
  entered_qty: string;
  entered_uom_id?: string;
  uom?: string;
  note?: string;
}

export interface RequestedLine {
  id: string;
  item_id: string;
  item_name: string;
  entered_qty: string;
  entered_uom_id: string;
}

export interface Requisition {
  id: string;
  doc_no: string;
  doc_date: string;
  needed_by: string | null;
  status: string;
  notes: string;
  version: number;
  lines: RequestedLine[] | null;
}

export type RequisitionAction = 'submit' | 'approve' | 'close' | 'cancel';

/** What can be done to a requisition in each status (purchase/rfq.go SetRequisitionStatus). */
export function requisitionActions(status: string): RequisitionAction[] {
  switch (status) {
    case 'draft':
      return ['submit', 'approve', 'cancel'];
    case 'submitted':
      return ['approve', 'cancel'];
    case 'approved':
      return ['close', 'cancel'];
    default:
      return [];
  }
}

export interface Rfq {
  id: string;
  doc_no: string;
  doc_date: string;
  requisition_id: string;
  status: string;
  notes: string;
  quotations: number;
  lines: RequestedLine[] | null;
}

export interface QuoteRequest {
  rfq_id: string;
  vendor_id: string;
  lead_time_days?: number;
  notes?: string;
  lines: { rfq_line_id: string; item_id: string; unit_price: string }[];
  doc_date?: string;
  valid_until?: string;
}

export interface Quote {
  id: string;
  rfq_id: string;
  vendor_id: string;
  vendor_name: string;
  total: string;
  lead_time_days: number;
  status: string;
}

export interface Comparison {
  rfq_id: string;
  status: string;
  lines: {
    rfq_line_id: string;
    item_id: string;
    item_name: string;
    entered_qty: string;
    quotes: { quotation_id: string; vendor_id: string; vendor_name: string; unit_price: string; line_total: string; lowest: boolean }[] | null;
  }[] | null;
  quotations: Quote[] | null;
  lowest_quotation_id: string;
}

export interface PurchaseReturnLine {
  id: string;
  line_no: number;
  item_id: string;
  item_name: string;
  qty: string;
  unit_price: string;
  line_total: string;
  tax_amount: string;
}

export interface PurchaseReturn {
  id: string;
  doc_no: string;
  doc_date: string;
  vendor_id: string;
  vendor_name: string;
  vendor_bill_id: string;
  vendor_bill_no: string;
  grn_id: string;
  grn_no?: string;
  warehouse_id: string;
  total: string;
  tax_total: string;
  wht_total: string;
  cost_total: string;
  status: string;
  reason: string;
  lines: PurchaseReturnLine[] | null;
}

export interface ReturnRequest {
  vendor_bill_id: string;
  reason?: string;
  doc_date: string;
  lines: { vendor_bill_line_id: string; qty: string }[];
}

export interface ReturnResult {
  id: string;
  doc_no: string;
  total: string;
  vendor_credit: string;
  vendor_balance: string;
}

export interface ProcureFilter {
  vendor_id?: string | null;
  status?: string | null;
  from?: string | null;
  to?: string | null;
  cursor?: string | null;
}

/** Price lines for a quotation from what was typed; null when a price is missing or negative. */
export function quoteLines(rfq: Rfq, prices: Record<string, string | undefined>): QuoteRequest['lines'] | null {
  const out: QuoteRequest['lines'] = [];
  for (const l of rfq.lines ?? []) {
    const p = prices[l.id];
    if (p === undefined || p === '' || dec(p).lt(0)) return null;
    out.push({ rfq_line_id: l.id, item_id: l.item_id, unit_price: p });
  }
  return out;
}

@Injectable({ providedIn: 'root' })
export class ProcureApi {
  private readonly api = inject(ApiClient);

  requisitions(f: ProcureFilter): Observable<Page<Requisition>> {
    return this.api.list<Requisition>('/purchase/requisitions', { ...f, limit: 100 }, { silent: true });
  }

  requisition(id: string): Observable<Requisition> {
    return this.api.get<Requisition>(`/purchase/requisitions/${id}`, undefined, { silent: true });
  }

  createRequisition(body: { doc_date: string; needed_by?: string; notes?: string; lines: RequestLine[] }, idempotencyKey: string): Observable<Requisition> {
    return this.api.post<Requisition>('/purchase/requisitions', clean(body), { silent: true, idempotencyKey });
  }

  requisitionAction(id: string, action: RequisitionAction, version: number, reason = ''): Observable<{ id: string; status: string }> {
    return this.api.post<{ id: string; status: string }>(`/purchase/requisitions/${id}/${action}`, clean({ version, reason }), { silent: true });
  }

  rfqs(f: ProcureFilter): Observable<Page<Rfq>> {
    return this.api.list<Rfq>('/purchase/rfqs', { ...f, limit: 100 }, { silent: true });
  }

  rfq(id: string): Observable<Rfq> {
    return this.api.get<Rfq>(`/purchase/rfqs/${id}`, undefined, { silent: true });
  }

  createRfq(body: { requisition_id?: string; notes?: string; lines?: RequestLine[]; doc_date?: string }, idempotencyKey: string): Observable<Rfq> {
    return this.api.post<Rfq>('/purchase/rfqs', clean(body), { silent: true, idempotencyKey });
  }

  comparison(rfqId: string): Observable<Comparison> {
    return this.api.get<Comparison>(`/purchase/rfqs/${rfqId}/comparison`, undefined, { silent: true });
  }

  addQuote(body: QuoteRequest, idempotencyKey: string): Observable<Quote> {
    return this.api.post<Quote>('/purchase/vendor-quotations', clean(body), { silent: true, idempotencyKey });
  }

  award(quoteId: string, warehouseId: string, docDate: string, idempotencyKey: string): Observable<Order> {
    return this.api.post<Order>(`/purchase/vendor-quotations/${quoteId}/award`, { warehouse_id: warehouseId, doc_date: docDate }, { silent: true, idempotencyKey });
  }

  returns(f: ProcureFilter): Observable<Page<PurchaseReturn>> {
    return this.api.list<PurchaseReturn>('/purchase/returns', { ...f, limit: 100 }, { silent: true });
  }

  return(id: string): Observable<PurchaseReturn> {
    return this.api.get<PurchaseReturn>(`/purchase/returns/${id}`, undefined, { silent: true });
  }

  createReturn(body: ReturnRequest, idempotencyKey: string): Observable<ReturnResult> {
    return this.api.post<ReturnResult>('/purchase/returns', clean(body), { silent: true, idempotencyKey });
  }
}
