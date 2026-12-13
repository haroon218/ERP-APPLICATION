import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { PartyRef, PaymentMethod } from '../../shared/data/lookup.api';
import { Allocation, OpenItem } from '../../shared/util/allocation';
import { clean } from '../../shared/util/body';
import { dateOnly } from '../../shared/util/dates';

/** POST /sales/receipts (sales ReceiptInput). Allocations left out = oldest bills first. */
export interface ReceiptRequest {
  customer_id: string;
  date: string;
  method: PaymentMethod;
  amount: string;
  reference?: string;
  notes?: string;
  allocations?: Allocation[];
}

/** acct.PaymentResult */
export interface ReceiptResult {
  id: string;
  doc_no: string;
  journal_id: string;
  allocations: Allocation[] | null;
  /** Kept as an advance when the payment is more than the open bills. */
  unallocated_amount: string;
  party_balance: string;
}

/** One row of the customer ledger (khata), oldest first, with a running balance. */
export interface KhataRow {
  doc_date: string;
  due_date?: string | null;
  doc_no: string;
  source_type: string;
  source_id: string;
  description: string;
  /** Increases what the customer owes. */
  debit: string;
  /** Reduces what the customer owes. */
  credit: string;
  balance: string;
}

/** GET /sales/customers/{id}/khata */
export interface Khata {
  party_id: string;
  side: string;
  opening_balance: string;
  rows: KhataRow[] | null;
  total_debit: string;
  total_credit: string;
  closing_balance: string;
}

/** GET /sales/customers/{id}/outstanding, with the open items as plain dates. */
export interface CreditSummary {
  party_id: string;
  balance: string;
  loan_balance: string;
  overdue: string;
  unused_credit: string;
  credit_limit: string;
  available_credit: string;
  open_items: OpenItem[];
  /** Unpaid installments of cash lent to the customer, oldest due first. */
  loan_items: OpenItem[];
}

interface WireOutstanding extends Omit<CreditSummary, 'open_items' | 'loan_items'> {
  open_items: OpenItem[] | null;
  loan_items?: OpenItem[] | null;
}

/** POST /sales/loan-repayments (sales LoanRepaymentInput). Allocations left out = oldest installment first. */
export interface LoanRepaymentRequest {
  party_id: string;
  date: string;
  method: PaymentMethod;
  amount: string;
  reference?: string;
  allocations?: Allocation[];
}

const plainDates = (items: OpenItem[] | null | undefined): OpenItem[] =>
  (items ?? []).map((i) => ({ ...i, doc_date: dateOnly(i.doc_date), due_date: dateOnly(i.due_date) }));

@Injectable({ providedIn: 'root' })
export class CreditApi {
  private readonly api = inject(ApiClient);

  party(id: string): Observable<PartyRef> {
    return this.api.get<PartyRef>(`/core/parties/${id}`, undefined, { silent: true });
  }

  /** Balance, credit position and open bills of a customer. */
  summary(customerId: string): Observable<CreditSummary> {
    return this.api.get<WireOutstanding>(`/sales/customers/${customerId}/outstanding`, undefined, { silent: true }).pipe(
      map((o) => ({ ...o, open_items: plainDates(o.open_items), loan_items: plainDates(o.loan_items) })),
    );
  }

  openItems(customerId: string): Observable<OpenItem[]> {
    return this.summary(customerId).pipe(map((s) => s.open_items));
  }

  khata(customerId: string, from: string, to: string): Observable<Khata> {
    return this.api.get<Khata>(`/sales/customers/${customerId}/khata`, { side: 'ar', from, to }, { silent: true });
  }

  receive(body: ReceiptRequest, idempotencyKey: string): Observable<ReceiptResult> {
    return this.api.post<ReceiptResult>('/sales/receipts', clean(body), { silent: true, idempotencyKey });
  }

  /** Dr Cash/Bank, Cr Loans Receivable; never revenue (Scenario 7). */
  repayLoan(body: LoanRepaymentRequest, idempotencyKey: string): Observable<ReceiptResult> {
    return this.api.post<ReceiptResult>('/sales/loan-repayments', clean(body), { silent: true, idempotencyKey });
  }
}
