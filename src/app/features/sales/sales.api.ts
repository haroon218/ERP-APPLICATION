import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiWarning } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';

/** A line is entered by quantity, or by amount ("Rs 520 worth"): send one of `entered_qty` or `amount`. */
export interface QuickSaleLine {
  item_id: string;
  entered_qty?: string;
  amount?: string;
  entered_uom_id: string;
  unit_price: string;
}

export interface QuickSaleRequest {
  /** Omit for a walk-in cash sale. */
  customer_id?: string;
  doc_date: string;
  warehouse_id: string;
  lines: QuickSaleLine[];
  payments: { method: string; account_id: string; amount: string }[];
  /** When part of the sale goes on credit. */
  due_date?: string;
  /** Decisions the user confirmed after a 422, e.g. ["credit_limit"]. */
  confirm?: string[];
}

export interface QuickSaleResult {
  id: string;
  doc_no: string;
  total: string;
  paid: string;
  on_credit: string;
  status: 'paid' | 'partly_paid' | 'credit';
  warnings?: ApiWarning[];
}

/** GET /sales/customers/{id}/credit */
export interface CustomerCredit {
  customer_id: string;
  balance: string;
  credit_limit: string;
  credit_days: number;
  overdue_amount: string;
  oldest_due_date?: string | null;
  on_hold: boolean;
}

@Injectable({ providedIn: 'root' })
export class SalesApi {
  private readonly api = inject(ApiClient);

  quickSale(body: QuickSaleRequest, idempotencyKey: string): Observable<QuickSaleResult> {
    return this.api.post<QuickSaleResult>('/sales/quick-sales', body, { silent: true, idempotencyKey });
  }

  customerCredit(customerId: string): Observable<CustomerCredit> {
    return this.api.get<CustomerCredit>(`/sales/customers/${customerId}/credit`, undefined, { silent: true });
  }
}
