import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiWarning } from '../../core/errors/problem';
import { ApiClient, Page } from '../../core/http/api-client';
import { PartyRef } from '../../shared/data/lookup.api';
import { Allocation, OpenItem } from '../../shared/util/allocation';

export interface ReceiptRequest {
  party_id: string;
  doc_date: string;
  method: string;
  account_id: string;
  amount: string;
  reference?: string;
  /** Send either explicit allocations or auto_allocate. */
  allocations?: Allocation[];
  auto_allocate?: 'oldest_first';
}

export interface ReceiptResult {
  id: string;
  doc_no: string;
  amount: string;
  allocated: string;
  /** Kept as an advance when the payment is more than the open bills. */
  unallocated: string;
  balance_after: string;
  warnings?: ApiWarning[];
}

/** One row of the party ledger (khata), oldest first, with a running balance. */
export interface LedgerRow {
  id: string;
  date: string;
  doc_type: string;
  doc_no: string;
  description: string;
  /** Increases what the customer owes. */
  debit: string;
  /** Reduces what the customer owes. */
  credit: string;
  balance: string;
}

/** GET /sales/customers/{id}/credit */
export interface CreditSummary {
  customer_id: string;
  balance: string;
  credit_limit: string;
  credit_days: number;
  overdue_amount: string;
  oldest_due_date?: string | null;
  on_hold: boolean;
}

@Injectable({ providedIn: 'root' })
export class CreditApi {
  private readonly api = inject(ApiClient);

  party(id: string): Observable<PartyRef> {
    return this.api.get<PartyRef>(`/core/parties/${id}`, undefined, { silent: true });
  }

  openItems(partyId: string): Observable<OpenItem[]> {
    return this.api
      .list<OpenItem>(`/acct/parties/${partyId}/open-items`, { limit: 200 }, { silent: true })
      .pipe(map((p) => p.data));
  }

  summary(customerId: string): Observable<CreditSummary> {
    return this.api.get<CreditSummary>(`/sales/customers/${customerId}/credit`, undefined, { silent: true });
  }

  ledger(partyId: string, from: string, to: string, cursor: string | null): Observable<Page<LedgerRow>> {
    return this.api.list<LedgerRow>(`/acct/parties/${partyId}/ledger`, { from, to, cursor, limit: 100 }, { silent: true });
  }

  receive(body: ReceiptRequest, idempotencyKey: string): Observable<ReceiptResult> {
    return this.api.post<ReceiptResult>('/acct/receipts', body, { silent: true, idempotencyKey });
  }
}
