import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { PaymentMethod } from '../../shared/data/lookup.api';
import { clean } from '../../shared/util/body';

/**
 * Sales API (backend/internal/modules/sales/http.go, mounted at /api/v1/sales). Bodies follow the
 * json tags of SaleInput / SaleLine / Tender. Dates are YYYY-MM-DD strings (`date`, `due_date`).
 */

/** SaleLine. Send `qty`, or `amount` to sell by amount (the server works out the quantity). */
export interface SaleLine {
  item_id: string;
  /** Serial numbers / IMEIs sold, one per base unit (serial items). */
  serials?: string[];
  qty?: string;
  amount?: string;
  uom_id?: string;
  uom?: string;
  /** Left out = the customer's price list, then the item price. */
  unit_price?: string;
  discount?: string;
  lot_id?: string;
}

/** Tender: money taken now. The server picks the account from the method. */
export interface Tender {
  method: PaymentMethod;
  amount: string;
  reference?: string;
}

/** SaleInput (kind "quick"). A sale without a customer must be paid in full. */
export interface SaleRequest {
  kind?: 'quick' | 'invoice' | 'pos';
  customer_id?: string;
  warehouse_id: string;
  date: string;
  due_date?: string;
  lines: SaleLine[];
  payments?: Tender[];
  /** Lets a sale through that the customer's credit policy blocks (needs sales.credit.override_limit). */
  override_credit?: boolean;
  notes?: string;
}

export interface SaleResult {
  id: string;
  doc_no: string;
  kind: string;
  doc_date: string;
  customer_id: string;
  subtotal: string;
  discount_total: string;
  rounding: string;
  total: string;
  paid_amount: string;
  credit_amount: string;
  cost_total: string;
  profit: string;
  due_date: string | null;
  below_cost: boolean;
  /** Codes, e.g. credit_limit_exceeded when the policy only warns. */
  warnings: string[] | null;
  party_balance: string;
  journal_id: string;
  payment_ids: string[] | null;
}

/** acct.OpenRow */
export interface OpenRow {
  id: string;
  source_type: string;
  source_id: string;
  doc_no: string;
  doc_date: string;
  due_date: string;
  amount: string;
  open_amount: string;
}

/** GET /sales/customers/{id}/outstanding */
export interface Outstanding {
  party_id: string;
  balance: string;
  loan_balance: string;
  overdue: string;
  unused_credit: string;
  credit_limit: string;
  available_credit: string;
  open_items: OpenRow[] | null;
}

/** Codes the credit check returns (409) when the customer's policy is "block". */
export const CREDIT_BLOCK_CODES = ['credit_limit_exceeded', 'credit_overdue'];

/** sales.InvoiceRow: one row of GET /sales/invoices. A walk-in sale has no customer name. */
export interface InvoiceRow {
  id: string;
  doc_no: string;
  doc_date: string;
  kind: string;
  status: string;
  customer_id: string;
  customer_name: string;
  tax_total: string;
  total: string;
  paid_amount: string;
  credit_amount: string;
  /** What the customer still owes on it: the open item after payments and returns. */
  open_amount: string;
  profit: string;
  due_date: string | null;
  /** Goods value (without tax) brought back against the sale, and the profit those goods had made. */
  returned_amount: string;
  returned_profit: string;
}

/** sales.InvoiceLine. Quantities are in base units except entered_qty; returned_* is what came back. */
export interface InvoiceLine {
  id: string;
  line_no: number;
  item_id: string;
  item_name: string;
  lot_id: string;
  lot_no?: string;
  entered_qty: string;
  entered_uom_id: string;
  uom_code?: string;
  /** Base units: qty and returned_qty are counted in them. */
  qty: string;
  base_uom_code?: string;
  unit_price: string;
  discount: string;
  line_total: string;
  tax_amount: string;
  unit_cost: string;
  cost_total: string;
  profit: string;
  is_free: boolean;
  returned_qty: string;
  returned_amount: string;
  returned_cost: string;
}

/** sales.Invoice: GET /sales/invoices/{id}. */
export interface Invoice {
  id: string;
  doc_no: string;
  doc_date: string;
  kind: string;
  status: string;
  customer_id: string;
  customer_name?: string;
  warehouse_id: string;
  warehouse_name?: string;
  subtotal: string;
  discount_total: string;
  rounding: string;
  tax_total: string;
  total: string;
  paid_amount: string;
  credit_amount: string;
  open_amount?: string;
  cost_total: string;
  profit: string;
  due_date: string | null;
  lines: InvoiceLine[] | null;
}

export interface InvoiceFilter {
  customer_id?: string | null;
  kind?: string | null;
  from?: string | null;
  to?: string | null;
}

/** What happens to credit beyond what the customer still owes on the invoice. */
export type RefundMethod = 'credit_account' | 'cash' | 'bank';
/** The stock state returned goods come back into. */
export type ReturnState = 'available' | 'damaged';

/** sales.ReturnInput: POST /sales/returns. Line qty is in base units (the invoice line's qty). */
export interface ReturnRequest {
  invoice_id: string;
  date: string;
  lines: { invoice_line_id: string; qty: string }[];
  refund_method: RefundMethod;
  to_state: ReturnState;
  reason?: string;
}

export interface ReturnResult {
  id: string;
  doc_no: string;
  tax_total: string;
  total: string;
  cost_total: string;
  refunded: string;
  credit_kept: string;
  invoice_reduced: string;
  journal_id: string;
  party_balance: string;
}

/** sales.ReturnRow: one row of GET /sales/returns. */
export interface ReturnRow {
  id: string;
  doc_no: string;
  doc_date: string;
  status: string;
  invoice_id: string;
  invoice_no: string;
  customer_id: string;
  customer_name: string;
  warehouse_name: string;
  refund_method: string;
  tax_total: string;
  total: string;
  cost_total: string;
  reason: string;
}

@Injectable({ providedIn: 'root' })
export class SalesApi {
  private readonly api = inject(ApiClient);

  quickSale(body: SaleRequest, idempotencyKey: string): Observable<SaleResult> {
    return this.api.post<SaleResult>('/sales/quick-sales', clean(body), { silent: true, idempotencyKey });
  }

  outstanding(customerId: string): Observable<Outstanding> {
    return this.api.get<Outstanding>(`/sales/customers/${customerId}/outstanding`, undefined, { silent: true });
  }

  invoices(f: InvoiceFilter): Observable<Page<InvoiceRow>> {
    return this.api.list<InvoiceRow>('/sales/invoices', { customer_id: f.customer_id, kind: f.kind || null, from: f.from, to: f.to, limit: 200 }, { silent: true });
  }

  invoice(id: string): Observable<Invoice> {
    return this.api.get<Invoice>(`/sales/invoices/${id}`, undefined, { silent: true });
  }

  cancelInvoice(id: string, reason: string, date: string): Observable<unknown> {
    return this.api.post(`/sales/invoices/${id}/cancel`, clean({ reason, date }), { silent: true });
  }

  returnGoods(body: ReturnRequest, idempotencyKey: string): Observable<ReturnResult> {
    return this.api.post<ReturnResult>('/sales/returns', clean(body), { silent: true, idempotencyKey });
  }

  returns(f: InvoiceFilter): Observable<Page<ReturnRow>> {
    return this.api.list<ReturnRow>('/sales/returns', { customer_id: f.customer_id, from: f.from, to: f.to, limit: 200 }, { silent: true });
  }
}
