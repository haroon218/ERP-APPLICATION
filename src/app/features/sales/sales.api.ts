import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { PaymentMethod } from '../../shared/data/lookup.api';
import { clean } from '../../shared/util/body';

/**
 * Sales API (backend/internal/modules/sales/http.go, mounted at /api/v1/sales). Bodies follow the
 * json tags of SaleInput / SaleLine / Tender. Dates are YYYY-MM-DD strings (`date`, `due_date`).
 */

/** SaleLine. Send `qty`, or `amount` to sell by amount (the server works out the quantity). */
export interface SaleLine {
  item_id: string;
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

@Injectable({ providedIn: 'root' })
export class SalesApi {
  private readonly api = inject(ApiClient);

  quickSale(body: SaleRequest, idempotencyKey: string): Observable<SaleResult> {
    return this.api.post<SaleResult>('/sales/quick-sales', clean(body), { silent: true, idempotencyKey });
  }

  outstanding(customerId: string): Observable<Outstanding> {
    return this.api.get<Outstanding>(`/sales/customers/${customerId}/outstanding`, undefined, { silent: true });
  }
}
