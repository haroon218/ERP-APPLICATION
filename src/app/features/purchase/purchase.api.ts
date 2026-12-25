import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, expand, map, reduce } from 'rxjs';
import { ApiClient, Page, Query } from '../../core/http/api-client';
import { PaymentMethod } from '../../shared/data/lookup.api';
import { clean } from '../../shared/util/body';

/**
 * Purchase API (backend/internal/modules/purchase/http.go, mounted at /api/v1/purchase).
 * Bodies follow the json tags exactly: the server rejects unknown fields, and "" for a UUID or a
 * decimal, so optional values are left out (see `clean`). Dates in bodies are YYYY-MM-DD.
 */

// ---- Shared pieces --------------------------------------------------------------------------

/** PaymentInput: paid now, on a bill. The server picks the cash or bank account from the method. */
export interface PaymentInput {
  method: PaymentMethod;
  amount: string;
  reference?: string;
}

/** ChargeInput: freight and similar costs added to the items' cost. */
export interface ChargeInput {
  charge_type: 'freight' | 'duty' | 'insurance' | 'loading' | 'other';
  amount: string;
  alloc_method: 'qty' | 'value' | 'weight' | 'volume';
  vendor_id?: string;
  pay_method?: PaymentMethod;
}

export interface Allocation {
  open_item_id: string;
  amount: string;
}

// ---- Quick Purchase -------------------------------------------------------------------------

/** quickLineBody = QuickPurchaseLine + expiry_date. Unit: entered_uom_id or uom (code); both empty = base unit. */
export interface QuickPurchaseLine {
  item_id: string;
  /** Serial numbers / IMEIs of a serial item, one per base unit. */
  serials?: string[];
  entered_qty: string;
  entered_uom_id?: string;
  uom?: string;
  unit_price?: string;
  line_total?: string;
  lot_no?: string;
  expiry_date?: string;
  /** Count-and-weight items: this many pieces were counted and weighed sample_weight (item's base unit). */
  sample_qty?: string;
  sample_weight?: string;
}

/** quickBody = QuickPurchaseInput + doc_date + due_date + lines. */
export interface QuickPurchaseRequest {
  vendor_id: string;
  warehouse_id: string;
  doc_date: string;
  due_date?: string;
  vendor_ref?: string;
  notes?: string;
  lines: QuickPurchaseLine[];
  charges?: ChargeInput[];
  payment?: PaymentInput;
}

export interface PurchaseLineResult {
  id: string;
  item_id: string;
  lot_id: string;
  lot_no: string;
  qty: string;
  qty2: string;
  unit_price: string;
  line_total: string;
  landed_cost: string;
  unit_cost: string;
}

/** PurchaseResult: also returned by "bill a receipt". */
export interface PurchaseResult {
  id: string;
  doc_no: string;
  journal_id: string;
  open_item_id: string;
  due_date: string | null;
  subtotal: string;
  charges_total: string;
  tax_total?: string;
  withholding_total?: string;
  /** What the vendor is owed: the total less withholding. */
  payable?: string;
  total: string;
  advance_applied: string;
  paid_amount: string;
  open_amount: string;
  payment_id: string;
  vendor_balance: string;
  lines: PurchaseLineResult[];
}

// ---- Purchase orders ------------------------------------------------------------------------

export interface OrderLineInput {
  item_id: string;
  entered_qty: string;
  entered_uom_id?: string;
  uom?: string;
  unit_price: string;
}

/** orderBody = OrderInput + doc_date + expected_date. */
export interface OrderRequest {
  vendor_id: string;
  warehouse_id: string;
  doc_date: string;
  expected_date?: string;
  notes?: string;
  lines: OrderLineInput[];
}

export interface OrderLine {
  id: string;
  line_no: number;
  item_id: string;
  item_name: string;
  entered_qty: string;
  entered_uom_id: string;
  uom_factor: string;
  qty: string;
  unit_price: string;
  line_total: string;
  qty_received: string;
  qty_billed: string;
}

export type OrderStatus = 'draft' | 'submitted' | 'approved' | 'partially_received' | 'received' | 'closed' | 'cancelled';
export type OrderAction = 'submit' | 'approve' | 'reopen' | 'close' | 'cancel';

export interface Order {
  id: string;
  company_id: string;
  doc_no: string;
  doc_date: string;
  vendor_id: string;
  vendor_name: string;
  warehouse_id: string;
  expected_date?: string | null;
  /** Lines without tax; total is with tax. */
  subtotal: string;
  tax_total: string;
  total: string;
  status: OrderStatus;
  notes?: string;
  version: number;
  lines: OrderLine[];
}

// ---- Receipts (GRN) and bills ---------------------------------------------------------------

/** Receive body line: ReceiveLine (+ Capture) + expiry_date. */
export interface ReceiveLineInput {
  po_line_id: string;
  entered_qty: string;
  entered_uom_id?: string;
  uom?: string;
  lot_no?: string;
  expiry_date?: string;
  /** Count-and-weight items: every piece was counted. */
  qty2?: string;
  /** A serial item: one number for each unit in its base unit. */
  serials?: string[];
}

export interface ReceiveRequest {
  doc_date: string;
  /** The goods wait for a quality check before they can be billed or sold. */
  qc_required?: boolean;
  vendor_ref?: string;
  notes?: string;
  lines: ReceiveLineInput[];
}

export interface GrnLine {
  id: string;
  po_line_id: string;
  item_id: string;
  item_name: string;
  lot_id: string;
  entered_qty: string;
  qty: string;
  qty2: string;
  unit_cost: string;
  value: string;
  qty_billed: string;
  qc_required: boolean;
  qc_status: 'pending' | 'accepted' | 'rejected' | 'partial' | string;
  qty_pending: string;
  qty_accepted: string;
  qty_rejected: string;
  /** Serial numbers of a serial item, one for each unit received. */
  serials?: string[];
}

/** What a quality check decides about one received line. */
export interface GrnCheckLine {
  grn_line_id: string;
  accepted: string;
  rejected: string;
  /** Which units of a serial item are rejected, one for each. */
  rejected_serials?: string[];
}

export interface Grn {
  id: string;
  doc_no: string;
  doc_date: string;
  purchase_order_id: string;
  purchase_order_no: string;
  vendor_id: string;
  vendor_name: string;
  vendor_ref?: string;
  warehouse_id: string;
  total_value: string;
  status: string;
  journal_id: string;
  order_status?: string;
  lines: GrnLine[];
}

/** BillGRNLine. unit_price left out = the order price. */
export interface BillGrnLine {
  grn_line_id: string;
  entered_qty: string;
  unit_price?: string;
}

export interface BillGrnRequest {
  doc_date: string;
  due_date?: string;
  vendor_ref?: string;
  notes?: string;
  grn_ids: string[];
  lines?: BillGrnLine[];
  accept_variance?: boolean;
  /** Prices of a receipt come from its order, which are without tax. */
  prices_include_tax?: boolean;
  payment?: PaymentInput;
}

/** One charge added later to a posted bill (landed.go). */
export interface LandedCost {
  id: string;
  doc_no: string;
  charge_type: string;
  alloc_method: string;
  total: string;
  tax_amount: string;
  /** Went onto stock still here, and onto goods already sold. */
  stock_amount: string;
  cogs_amount: string;
}

export interface GrnFilter extends BillFilter {
  purchase_order_id?: string | null;
}

export interface BillLine {
  id: string;
  line_no: number;
  grn_line_id: string;
  grn_id: string;
  item_id: string;
  item_name: string;
  lot_id: string;
  lot_no?: string;
  expiry_date?: string | null;
  tax_amount: string;
  entered_qty: string;
  entered_uom_id: string;
  qty: string;
  qty2: string;
  unit_price: string;
  line_total: string;
  landed_cost: string;
  returned_qty: string;
  count_method?: string;
}

export interface Bill {
  id: string;
  company_id: string;
  doc_no: string;
  doc_date: string;
  kind: string;
  vendor_id: string;
  vendor_name: string;
  warehouse_id: string;
  grn_id: string;
  vendor_ref?: string;
  due_date: string;
  subtotal: string;
  freight_total: string;
  tax_total: string;
  /** Withholding kept back: the vendor is owed total less this. */
  wht_total: string;
  total: string;
  paid_amount: string;
  open_amount: string;
  payment_method?: string;
  status: string;
  journal_id: string;
  open_item_id: string;
  cancel_reason?: string;
  version: number;
  lines?: BillLine[];
}

export interface MatchRow {
  bill_line_id: string;
  item_id: string;
  item_name: string;
  ordered_qty: string;
  received_qty: string;
  billed_qty: string;
  order_price: string;
  bill_price: string;
  received_value: string;
  billed_value: string;
  price_variance: string;
  variance_pct: string;
  status: 'matched' | 'within_tolerance' | 'variance';
}

export interface Match {
  vendor_bill_id: string;
  tolerance_pct: string;
  matched: boolean;
  rows: MatchRow[];
}

// ---- Paying vendors -------------------------------------------------------------------------

export interface Payable {
  open_item_id: string;
  vendor_id: string;
  vendor_name: string;
  source_type: string;
  source_id: string;
  doc_no: string;
  doc_date: string;
  due_date: string;
  amount: string;
  open_amount: string;
  days_overdue: number;
  overdue: boolean;
}

/** PayVendorInput + doc_date. Allocations need acct.payment.allocate; left out = oldest bills first. */
export interface PayVendorRequest {
  vendor_id: string;
  doc_date: string;
  method: PaymentMethod;
  amount: string;
  reference?: string;
  notes?: string;
  allocations?: Allocation[];
}

export interface PaymentResult {
  id: string;
  doc_no: string;
  journal_id: string;
  allocations: Allocation[];
  unallocated_amount: string;
  party_balance: string;
}

export interface VendorLedgerRow {
  doc_date: string;
  due_date?: string;
  doc_no: string;
  source_type: string;
  source_id: string;
  description: string;
  debit: string;
  credit: string;
  balance: string;
}

export interface VendorLedger {
  vendor_id: string;
  vendor_name: string;
  opening_balance: string;
  rows: VendorLedgerRow[];
  closing_balance: string;
}

export interface BillFilter {
  vendor_id?: string | null;
  status?: string | null;
  from?: string | null;
  to?: string | null;
}

@Injectable({ providedIn: 'root' })
export class PurchaseApi {
  private readonly api = inject(ApiClient);

  quickPurchase(body: QuickPurchaseRequest, idempotencyKey: string): Observable<PurchaseResult> {
    return this.api.post<PurchaseResult>('/purchase/quick-purchases', clean(body), { silent: true, idempotencyKey });
  }

  /** Runs the whole posting and rolls it back: the totals with tax, before saving. */
  previewPurchase(body: QuickPurchaseRequest): Observable<PurchaseResult> {
    return this.api.post<PurchaseResult>('/purchase/quick-purchases/preview', clean(body), { silent: true });
  }

  // Orders.
  orders(status: string | null, vendorId: string | null, cursor: string | null = null): Observable<Page<Order>> {
    return this.api.list<Order>('/purchase/orders', { status, vendor_id: vendorId, cursor, limit: 100 }, { silent: true });
  }

  order(id: string): Observable<Order> {
    return this.api.get<Order>(`/purchase/orders/${id}`, undefined, { silent: true });
  }

  createOrder(body: OrderRequest, idempotencyKey: string): Observable<Order> {
    return this.api.post<Order>('/purchase/orders', clean(body), { silent: true, idempotencyKey });
  }

  updateOrder(id: string, version: number, body: OrderRequest): Observable<Order> {
    return this.api.put<Order>(`/purchase/orders/${id}?version=${version}`, clean(body), { silent: true });
  }

  orderAction(id: string, action: OrderAction, version: number, reason = ''): Observable<Order> {
    return this.api.post<Order>(`/purchase/orders/${id}/${action}`, clean({ version, reason }), { silent: true });
  }

  receive(orderId: string, body: ReceiveRequest, idempotencyKey: string): Observable<Grn> {
    return this.api.post<Grn>(`/purchase/orders/${orderId}/receive`, clean(body), { silent: true, idempotencyKey });
  }

  // Receipts.
  grn(id: string): Observable<Grn> {
    return this.api.get<Grn>(`/purchase/grns/${id}`, undefined, { silent: true });
  }

  grns(f: GrnFilter, cursor: string | null = null): Observable<Page<Grn>> {
    return this.api.list<Grn>('/purchase/grns', { ...f, cursor, limit: 100 }, { silent: true });
  }

  /** One vendor bill for one or more goods receipts of that vendor. */
  billGrns(body: BillGrnRequest, idempotencyKey: string): Observable<PurchaseResult> {
    return this.api.post<PurchaseResult>('/purchase/vendor-bills/from-grns', clean(body), { silent: true, idempotencyKey });
  }

  checkGrn(id: string, body: { doc_date: string; reason?: string; lines: GrnCheckLine[] }, idempotencyKey: string): Observable<unknown> {
    return this.api.post(`/purchase/grns/${id}/qc`, clean(body), { silent: true, idempotencyKey });
  }

  cancelGrn(id: string, reason: string, date: string): Observable<unknown> {
    return this.api.post(`/purchase/grns/${id}/cancel`, clean({ reason, date }), { silent: true });
  }

  // Bills.
  bills(f: BillFilter, cursor: string | null = null): Observable<Page<Bill>> {
    const q: Query = { vendor_id: f.vendor_id, status: f.status, from: f.from, to: f.to, cursor, limit: 100 };
    return this.api.list<Bill>('/purchase/vendor-bills', q, { silent: true });
  }

  bill(id: string): Observable<Bill> {
    return this.api.get<Bill>(`/purchase/vendor-bills/${id}`, undefined, { silent: true });
  }

  match(id: string): Observable<Match> {
    return this.api.get<Match>(`/purchase/vendor-bills/${id}/match`, undefined, { silent: true });
  }

  /** Freight, duty and the like that came later: spread over the bill's goods. */
  addLandedCost(id: string, body: { doc_date: string; charges: ChargeInput[] }, idempotencyKey: string): Observable<LandedCost[]> {
    return this.api.post<{ items: LandedCost[] | null }>(`/purchase/vendor-bills/${id}/landed-costs`, clean(body), { silent: true, idempotencyKey }).pipe(map((r) => r?.items ?? []));
  }

  cancelBill(id: string, reason: string, date: string): Observable<Bill> {
    return this.api.post<Bill>(`/purchase/vendor-bills/${id}/cancel`, clean({ reason, date }), { silent: true });
  }

  // Paying.
  payables(vendorId: string | null, asOf: string, overdueOnly: boolean): Observable<Payable[]> {
    const page = (cursor: string | null) =>
      this.api.list<Payable>('/purchase/payables', { vendor_id: vendorId, as_of: asOf, overdue: overdueOnly || null, cursor, limit: 200 }, { silent: true });
    // Every page: the totals and the oldest-first clearing need all of them.
    return page(null).pipe(
      expand((p) => (p.next_cursor ? page(p.next_cursor) : EMPTY)),
      reduce((all, p) => [...all, ...p.data], [] as Payable[]),
    );
  }

  payVendor(body: PayVendorRequest, idempotencyKey: string): Observable<PaymentResult> {
    return this.api.post<PaymentResult>('/purchase/vendor-payments', clean(body), { silent: true, idempotencyKey });
  }

  vendorLedger(vendorId: string, from: string, to: string): Observable<VendorLedger> {
    return this.api.get<VendorLedger>(`/purchase/vendors/${vendorId}/ledger`, { from, to }, { silent: true });
  }
}
