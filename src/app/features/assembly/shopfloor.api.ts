import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { dec } from '../../shared/util/decimal';

/** mfg.WorkCenter: capacity in minutes a day, rates per hour. */
export interface WorkCenter {
  id: string;
  code: string;
  name: string;
  capacity_per_day: string;
  labor_rate: string;
  machine_rate: string;
  overhead_rate: string;
  is_active: boolean;
  version: number;
}

export interface WorkCenterInput {
  code: string;
  name: string;
  capacity_per_day: string;
  labor_rate: string;
  machine_rate: string;
  overhead_rate: string;
}

export interface RoutingOp {
  seq: number;
  work_center_id: string;
  work_center_code: string;
  work_center_name: string;
  description: string;
  setup_minutes: string;
  run_minutes_per_unit: string;
}

export interface Routing {
  id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  code: string;
  name: string;
  is_default: boolean;
  version: number;
  operations: RoutingOp[];
}

export interface RoutingOpInput {
  seq: number;
  work_center_id: string;
  description?: string;
  setup_minutes: string;
  run_minutes_per_unit: string;
}

/** mfg.Suggestion: something to buy or make. */
export interface Suggestion {
  id: string;
  item_id: string;
  item_name: string;
  kind: 'purchase' | 'produce';
  qty: string;
  net_qty: string;
  need_date: string;
  order_date: string;
  lead_time_days: number;
  late: boolean;
  vendor_id?: string | null;
}

export interface OpenSuggestions {
  run_id: string | null;
  run_date: string | null;
  ran_at: string | null;
  suggestions: Suggestion[];
}

export interface ConvertResult {
  purchase_orders: { id: string; doc_no: string }[];
  work_orders: { id: string; doc_no: string }[];
}

/** mfg.SubcontractOrder (list row). */
export interface SubcontractOrder {
  id: string;
  doc_no: string;
  date: string;
  status: 'draft' | 'sent' | 'partially_received' | 'received' | 'cancelled';
  vendor_id: string;
  vendor_name: string;
  item_id: string;
  item_code: string;
  item_name: string;
  qty_ordered: string;
  qty_received: string;
  fee_per_unit: string;
}

export interface SubcontractInput {
  warehouse_id: string;
  date: string;
  vendor_id: string;
  item_id: string;
  qty: string;
  fee_per_unit: string;
  materials: { item_id: string; qty: string }[];
  notes?: string;
}

/** Minutes a routing step takes for a quantity: setup + run per unit × qty. */
export function stepMinutes(op: Pick<RoutingOp, 'setup_minutes' | 'run_minutes_per_unit'>, qty: string): string {
  return dec(op.setup_minutes || '0').plus(dec(op.run_minutes_per_unit || '0').times(dec(qty || '0'))).toString();
}

/** What stops a work center from being saved, or null. */
export function workCenterProblem(w: WorkCenterInput): string | null {
  if (!w.code.trim() || !w.name.trim()) return 'Give the work center a code and a name.';
  for (const v of [w.capacity_per_day, w.labor_rate, w.machine_rate, w.overhead_rate]) if (v && dec(v).lt(0)) return 'Capacity and rates cannot be negative.';
  return null;
}

/** What stops a routing from being saved, or null. */
export function routingProblem(item: boolean, code: string, ops: { work_center_id: string | null; setup: string; run: string }[]): string | null {
  if (!item) return 'Choose the product.';
  if (!code.trim()) return 'Give the routing a code.';
  const used = ops.filter((o) => o.work_center_id);
  if (!used.length) return 'Add at least one step with its work center.';
  if (used.some((o) => dec(o.setup || '0').plus(dec(o.run || '0')).lte(0))) return 'Each step needs setup or run minutes.';
  return null;
}

/** Steps as the API takes them, numbered 10, 20, 30… in the order shown. */
export function routingOps(ops: { work_center_id: string | null; description: string; setup: string; run: string }[]): RoutingOpInput[] {
  return ops
    .filter((o) => o.work_center_id)
    .map((o, i) => ({ seq: (i + 1) * 10, work_center_id: o.work_center_id!, description: o.description.trim() || undefined, setup_minutes: o.setup || '0', run_minutes_per_unit: o.run || '0' }));
}

/** "Make" or "Buy", with "late" when the order date has passed. */
export function suggestionText(s: Pick<Suggestion, 'kind' | 'late'>): string {
  return (s.kind === 'produce' ? 'Make' : 'Buy') + (s.late ? ' · late' : '');
}

@Injectable({ providedIn: 'root' })
export class ShopfloorApi {
  private readonly api = inject(ApiClient);

  workCenters(): Observable<WorkCenter[]> {
    return this.api.get<{ items: WorkCenter[] | null }>('/mfg/work-centers', undefined, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  createWorkCenter(body: WorkCenterInput): Observable<{ id: string }> {
    return this.api.post<{ id: string }>('/mfg/work-centers', body, { silent: true });
  }

  changeWorkCenter(id: string, body: WorkCenterInput & { is_active: boolean; version: number }): Observable<WorkCenter> {
    return this.api.put<WorkCenter>(`/mfg/work-centers/${id}`, body, { silent: true });
  }

  routings(itemId?: string): Observable<Routing[]> {
    return this.api.get<{ items: Routing[] | null }>('/mfg/routings', { item_id: itemId }, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  createRouting(body: { item_id: string; code: string; name: string; operations: RoutingOpInput[] }): Observable<{ id: string }> {
    return this.api.post<{ id: string }>('/mfg/routings', body, { silent: true });
  }

  /** The product stays; the steps are replaced by those sent. */
  changeRouting(id: string, body: { code: string; name: string; operations: RoutingOpInput[]; version: number }): Observable<Routing> {
    return this.api.put<Routing>(`/mfg/routings/${id}`, body, { silent: true });
  }

  openSuggestions(): Observable<OpenSuggestions> {
    return this.api.get<OpenSuggestions>('/mfg/mrp-suggestions', undefined, { silent: true });
  }

  runMrp(date: string, horizonDays: number): Observable<{ run_id: string; suggestions: Suggestion[] }> {
    return this.api.post('/mfg/mrp-runs', { date, horizon_days: horizonDays }, { silent: true });
  }

  convert(body: { suggestion_ids: string[]; date: string; warehouse_id?: string; vendor_id?: string }): Observable<ConvertResult> {
    return this.api.post<ConvertResult>('/mfg/mrp-suggestions/convert', clean(body), { silent: true });
  }

  subcontracts(status: string): Observable<SubcontractOrder[]> {
    return this.api.get<{ items: SubcontractOrder[] | null }>('/mfg/subcontract-orders', { status: status || undefined, limit: 100 }, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  sendSubcontract(body: SubcontractInput, idempotencyKey: string): Observable<SubcontractOrder> {
    return this.api.post<SubcontractOrder>('/mfg/subcontract-orders', clean(body), { silent: true, idempotencyKey });
  }

  receiveSubcontract(id: string, body: { date: string; qty: string; final: boolean; shortage?: string }, idempotencyKey: string): Observable<{ status: string; doc_no: string; output_cost: string }> {
    return this.api.post(`/mfg/subcontract-orders/${id}/receipts`, clean(body), { silent: true, idempotencyKey });
  }
}
