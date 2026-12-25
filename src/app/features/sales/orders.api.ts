import { Injectable, inject } from '@angular/core';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ApiClient, Page } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { dec } from '../../shared/util/decimal';
import { SaleResult, Tender } from './sales.api';

/**
 * Sales documents before the invoice, and money owed after it (backend/internal/modules/sales/http.go):
 * quotations, orders, deliveries, the due list with reminders, commissions and installment plans.
 */

/** sales.OrderLine. qty is in the entered unit; no unit_price = the customer's price list, then the item price. */
export interface DocLine {
  item_id: string;
  qty: string;
  uom_id?: string;
  uom?: string;
  unit_price?: string;
  discount?: string;
}

export interface QuotationRequest {
  customer_id: string;
  date: string;
  valid_until?: string;
  lines: DocLine[];
  notes?: string;
}

export interface OrderRequest {
  customer_id?: string;
  warehouse_id: string;
  date: string;
  expected_date?: string;
  lines?: DocLine[];
  notes?: string;
  /** Takes the quotation's lines (and customer) when lines are left out. */
  quotation_id?: string;
  /** Lets the order through when stock is short; what is free is reserved. */
  allow_backorder?: boolean;
  override_credit?: boolean;
}

export interface DocResult {
  id: string;
  doc_no: string;
  status: string;
  tax_total: string;
  total: string;
  warnings: string[] | null;
}

export interface QuotationRow {
  id: string;
  doc_no: string;
  doc_date: string;
  valid_until: string | null;
  status: string;
  customer_id: string;
  customer_name: string;
  tax_total: string;
  total: string;
  order_id: string;
  order_no: string;
}

export interface OrderRow {
  id: string;
  doc_no: string;
  doc_date: string;
  expected_date: string | null;
  status: string;
  customer_id: string;
  customer_name: string;
  warehouse_id: string;
  warehouse_name: string;
  tax_total: string;
  total: string;
  qty: string;
  qty_delivered: string;
  qty_invoiced: string;
}

export interface OrderDetailLine {
  id: string;
  line_no: number;
  item_id: string;
  item_name: string;
  uom: string;
  qty: string;
  qty_delivered: string;
  qty_invoiced: string;
  unit_price: string;
  line_total: string;
  tax_amount: string;
}

export interface OrderDetail extends OrderRow {
  quotation_id: string;
  notes: string;
  lines: OrderDetailLine[] | null;
}

export interface DeliveryRequest {
  date: string;
  /** Left out = everything still open, lots first-to-expire first. */
  lines?: { order_line_id: string; qty: string }[];
  notes?: string;
}

export interface DeliveryResult {
  id: string;
  doc_no: string;
  cost_total: string;
  order_status: string;
}

export interface DeliveryRow {
  id: string;
  doc_no: string;
  doc_date: string;
  status: string;
  order_id: string;
  order_no: string;
  customer_id: string;
  customer_name: string;
  warehouse_name: string;
  qty: string;
  cost_total: string;
  invoice_id: string;
  invoice_no: string;
}

export interface DocFilter {
  customer_id?: string | null;
  status?: string | null;
  from?: string | null;
  to?: string | null;
}

/** sales.DueRow: one open item (an invoice, or one installment of it). */
export interface DueRow {
  party_id: string;
  party_name: string;
  open_item_id: string;
  source_type: string;
  source_id: string;
  doc_no: string;
  doc_date: string;
  due_date: string;
  installment_no: number;
  amount: string;
  open_amount: string;
  days_overdue: number;
  bucket: string;
}

export interface DueCustomer {
  party_id: string;
  party_name: string;
  total: string;
  not_due: string;
  overdue: string;
  d1_7: string;
  d8_30: string;
  d31_60: string;
  d61_90: string;
  d90_plus: string;
  max_days_overdue: number;
}

export interface DueList {
  as_of: string;
  rows: DueRow[] | null;
  customers: DueCustomer[] | null;
  total: string;
}

export const REMINDER_CHANNELS = [
  { value: 'call', label: 'Phone call' },
  { value: 'visit', label: 'Visit' },
  { value: 'sms', label: 'SMS' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'email', label: 'Email' },
];

export interface ReminderRequest {
  party_id: string;
  open_item_id?: string;
  channel: string;
  note?: string;
  next_follow_up?: string;
}

export interface Reminder {
  id: string;
  party_id: string;
  open_item_id: string;
  channel: string;
  note: string;
  next_follow_up: string | null;
  created_at: string;
}

export const COMMISSION_BASES = [
  { value: 'revenue', label: 'Of the sale amount' },
  { value: 'profit', label: 'Of the profit' },
];

export interface CommissionRule {
  id: string;
  name: string;
  salesperson_id: string;
  item_id: string;
  category_id: string;
  basis: string;
  /** Percent: 2 is 2%. */
  rate: string;
  is_active: boolean;
  created_at: string;
}

export interface CommissionRuleRequest {
  name: string;
  salesperson_id?: string;
  item_id?: string;
  category_id?: string;
  basis: string;
  rate: string;
}

export interface CommissionSummary {
  salesperson_id: string;
  invoices: number;
  revenue_base: string;
  profit_base: string;
  accrued: string;
  reversed: string;
  net: string;
}

export interface CommissionEntry {
  id: string;
  date: string;
  salesperson_id: string;
  source_type: string;
  source_no: string;
  invoice_id: string;
  basis: string;
  base_amount: string;
  rate: string;
  amount: string;
}

export interface CommissionPage {
  salespeople: CommissionSummary[] | null;
  total: string;
  items: CommissionEntry[] | null;
  next_cursor: string | null;
}

export const PLAN_FREQUENCIES = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'weekly', label: 'Weekly' },
];

export interface InstallmentRequest {
  frequency: string;
  count: number;
  first_due: string;
  /** Charged once on each installment paid late. */
  late_fee?: string;
}

export interface Installment {
  id: string;
  installment_no: number;
  due_date: string;
  amount: string;
  open_amount: string;
  status: string;
  late_fee_charged: boolean;
}

export interface Plan {
  id: string;
  invoice_id: string;
  total: string;
  late_fee: string;
  installments: Installment[] | null;
}

export interface LateFeeResult {
  installment_id: string;
  amount: string;
}

/** Equal installments with the rounding left on the last one, as the server splits them. */
export function splitEven(total: string, count: number): string[] {
  if (!(count >= 1)) return [];
  const each = dec(total || 0).div(count).round(2, 0);
  const last = dec(total || 0).minus(each.times(count - 1));
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? last : each).toFixed(2));
}

export { hasId } from '../../shared/util/ids';

/** Words for an order status the order list and detail show. */
export const ORDER_STEPS = ['confirmed', 'partially_delivered', 'delivered', 'closed'];

/** Base-unit quantity of an order line still to deliver. */
export function toDeliver(l: Pick<OrderDetailLine, 'qty' | 'qty_delivered'>): string {
  const left = dec(l.qty).minus(dec(l.qty_delivered));
  return left.gt(0) ? left.toString() : '0';
}

/** Share of `part` in `whole`, whole percent. */
export function pct(part: string, whole: string): string {
  const w = dec(whole || 0);
  return w.gt(0) ? dec(part || 0).times(100).div(w).round(0, 1).toString() : '0';
}

@Injectable({ providedIn: 'root' })
export class SalesDocsApi {
  private readonly api = inject(ApiClient);
  private readonly auth = inject(AuthStore);

  /**
   * People who can be a salesperson (ADR-0037): HR employees when People is on, and users who sign in
   * (sales reps taking orders). Each list needs its own view permission; a missing one is just left out.
   */
  salespeople(): Observable<{ value: string; label: string }[]> {
    const none = of([] as { value: string; label: string }[]);
    const emps = this.auth.can('hr.employee.view')
      ? this.api.list<{ id: string; name: string }>('/hr/employees', { limit: 200 }, { silent: true }).pipe(
          map((p) => p.data.map((e) => ({ value: e.id, label: e.name }))),
          catchError(() => none),
        )
      : none;
    const users = this.auth.can('core.user.view')
      ? this.api.list<{ id: string; full_name: string; email: string; is_active: boolean }>('/users', { limit: 200 }, { silent: true }).pipe(
          map((p) => p.data.filter((u) => u.is_active).map((u) => ({ value: u.id, label: u.full_name || u.email }))),
          catchError(() => none),
        )
      : none;
    return forkJoin([emps, users]).pipe(map(([e, u]) => [...e, ...u]));
  }

  quotations(f: DocFilter): Observable<Page<QuotationRow>> {
    return this.api.list<QuotationRow>('/sales/quotations', { ...f, limit: 200 }, { silent: true });
  }

  createQuotation(body: QuotationRequest, idempotencyKey: string): Observable<DocResult> {
    return this.api.post<DocResult>('/sales/quotations', clean(body), { silent: true, idempotencyKey });
  }

  orders(f: DocFilter): Observable<Page<OrderRow>> {
    return this.api.list<OrderRow>('/sales/orders', { ...f, limit: 200 }, { silent: true });
  }

  order(id: string): Observable<OrderDetail> {
    return this.api.get<OrderDetail>(`/sales/orders/${id}`, undefined, { silent: true });
  }

  createOrder(body: OrderRequest, idempotencyKey: string): Observable<DocResult> {
    return this.api.post<DocResult>('/sales/orders', clean(body), { silent: true, idempotencyKey });
  }

  /** Lets an order on credit hold go on to delivery (X2). */
  releaseOrder(id: string): Observable<unknown> {
    return this.api.post(`/sales/orders/${id}/release`, {}, { silent: true });
  }

  cancelOrder(id: string, reason: string): Observable<unknown> {
    return this.api.post(`/sales/orders/${id}/cancel`, { reason }, { silent: true });
  }

  deliver(orderId: string, body: DeliveryRequest, idempotencyKey: string): Observable<DeliveryResult> {
    return this.api.post<DeliveryResult>(`/sales/orders/${orderId}/deliveries`, clean(body), { silent: true, idempotencyKey });
  }

  invoiceOrder(orderId: string, body: { date: string; payments?: Tender[] }, idempotencyKey: string): Observable<SaleResult> {
    return this.api.post<SaleResult>(`/sales/orders/${orderId}/invoice`, clean(body), { silent: true, idempotencyKey });
  }

  deliveries(f: DocFilter): Observable<Page<DeliveryRow>> {
    return this.api.list<DeliveryRow>('/sales/deliveries', { ...f, limit: 200 }, { silent: true });
  }

  due(asOf: string, overdueOnly: boolean, customerId: string | null): Observable<DueList> {
    return this.api.get<DueList>('/sales/due', clean({ as_of: asOf, overdue_only: overdueOnly || undefined, customer_id: customerId || undefined }), { silent: true });
  }

  remind(body: ReminderRequest): Observable<{ id: string }> {
    return this.api.post<{ id: string }>('/sales/reminders', clean(body), { silent: true });
  }

  reminders(customerId: string): Observable<Reminder[]> {
    return this.api.list<Reminder>(`/sales/customers/${customerId}/reminders`, { limit: 200 }, { silent: true }).pipe(map((p) => p.data));
  }

  commissionRules(all: boolean): Observable<CommissionRule[]> {
    return this.api.list<CommissionRule>('/sales/commission-rules', { all: all || null }, { silent: true }).pipe(map((p) => p.data));
  }

  addCommissionRule(body: CommissionRuleRequest): Observable<CommissionRule> {
    return this.api.post<CommissionRule>('/sales/commission-rules', clean(body), { silent: true });
  }

  deactivateRule(id: string): Observable<unknown> {
    return this.api.post(`/sales/commission-rules/${id}/deactivate`, {}, { silent: true });
  }

  commissions(from: string, to: string, salespersonId: string | null): Observable<CommissionPage> {
    return this.api.get<CommissionPage>('/sales/commissions', clean({ from, to, salesperson_id: salespersonId || undefined }), { silent: true });
  }

  plan(invoiceId: string): Observable<Plan> {
    return this.api.get<Plan>(`/sales/invoices/${invoiceId}/installments`, undefined, { silent: true });
  }

  createPlan(invoiceId: string, body: InstallmentRequest): Observable<Plan> {
    return this.api.post<Plan>(`/sales/invoices/${invoiceId}/installments`, clean(body), { silent: true });
  }

  /** The plan's late fee on one late installment, once. */
  chargeLateFee(installmentId: string, date: string): Observable<LateFeeResult> {
    return this.api.post<LateFeeResult>(`/sales/installments/${installmentId}/late-fee`, { date }, { silent: true });
  }

  runLateFees(asOf: string): Observable<LateFeeResult[]> {
    return this.api.post<{ items: LateFeeResult[] | null }>('/sales/late-fees/run', { as_of: asOf }, { silent: true }).pipe(map((r) => r.items ?? []));
  }
}
