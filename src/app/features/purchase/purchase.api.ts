import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiWarning } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';

export interface QuickPurchaseLine {
  item_id: string;
  entered_qty: string;
  entered_uom_id: string;
  unit_price: string;
  lot_no?: string;
  expiry_date?: string;
}

export interface QuickPurchaseRequest {
  vendor_id: string;
  doc_date: string;
  warehouse_id: string;
  vendor_ref?: string;
  lines: QuickPurchaseLine[];
  charges: { charge_type: string; amount: string; alloc_method: 'value' | 'qty' | 'weight' }[];
  /** Paid now. Omit when the whole bill is on credit. */
  payment?: { method: string; account_id: string; amount: string };
  /** When any part stays payable. */
  due_date?: string;
}

export interface QuickPurchaseResult {
  id: string;
  doc_no: string;
  total: string;
  paid: string;
  payable: string;
  warnings?: ApiWarning[];
}

@Injectable({ providedIn: 'root' })
export class PurchaseApi {
  private readonly api = inject(ApiClient);

  quickPurchase(body: QuickPurchaseRequest, idempotencyKey: string): Observable<QuickPurchaseResult> {
    return this.api.post<QuickPurchaseResult>('/purchase/quick-purchases', body, { silent: true, idempotencyKey });
  }
}
