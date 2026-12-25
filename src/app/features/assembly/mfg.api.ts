import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { dec, sub, toFixed } from '../../shared/util/decimal';
import { TransformResult } from './assembly.api';

/**
 * Work orders, lot trace and lot cost (backend/internal/modules/mfg/http.go, mounted at /api/v1/mfg).
 * Dates in bodies are RFC 3339 (Go time.Time); list filters `from`/`to` are YYYY-MM-DD.
 */

export type WorkOrderStatus = 'planned' | 'released' | 'in_progress' | 'done' | 'closed' | 'cancelled';
export const WORK_ORDER_STEPS: WorkOrderStatus[] = ['planned', 'released', 'in_progress', 'done', 'closed'];

/** WorkOrderInput. bom_id left out = the item's default recipe; routing_id = the recipe's routing. */
export interface WorkOrderRequest {
  warehouse_id: string;
  date: string;
  item_id: string;
  bom_id?: string;
  routing_id?: string;
  qty: string;
  manual_issue?: boolean;
  planned_start?: string;
  planned_end?: string;
  notes?: string;
}

/** WorkOrderSummary (GET /mfg/work-orders). */
export interface WorkOrderSummary {
  id: string;
  doc_no: string;
  date: string;
  item_id: string;
  item_code: string;
  item_name: string;
  warehouse_id: string;
  qty_planned: string;
  qty_done: string;
  qty_scrap: string;
  status: WorkOrderStatus;
  backflush: boolean;
  standard_cost: string;
  actual_cost: string;
  variance: string;
}

export interface WorkOrderMaterial {
  item_id: string;
  uom: string;
  qty_required: string;
  qty_issued: string;
  cost_issued: string;
}

export interface WorkOrderOperation {
  seq: number;
  work_center_id: string;
  planned_minutes: string;
  actual_minutes: string;
  status: string;
}

export interface WorkOrder {
  id: string;
  company_id: string;
  doc_no: string;
  date: string;
  item_id: string;
  bom_id: string;
  routing_id: string;
  warehouse_id: string;
  qty_planned: string;
  qty_done: string;
  qty_scrap: string;
  status: WorkOrderStatus;
  backflush: boolean;
  wip_issued: string;
  wip_relieved: string;
  wip_returned?: string;
  standard_cost: string;
  actual_cost: string;
  variance: string;
  /** Output waits in stock state "qc" until it is inspected (X8). */
  qc_required?: boolean;
  qty_qc_pending?: string;
  qty_qc_accepted?: string;
  qty_qc_rejected?: string;
  materials: WorkOrderMaterial[] | null;
  operations: WorkOrderOperation[] | null;
}

/** IssueInput: parts taken from stock into the work order. */
export interface IssueRequest {
  date: string;
  lines: { item_id: string; lot_id?: string; qty: string }[];
}

/** OperationInput: minutes are added to the time already reported. */
export interface OperationRequest {
  seq: number;
  minutes: string;
  worker_id?: string;
  done: boolean;
}

/** CompleteInput: good units made (and scrap). `final` closes the order for more output. */
export interface CompleteRequest {
  date: string;
  qty: string;
  scrap_qty?: string;
  lot_no?: string;
  expiry_date?: string;
  final?: boolean;
}

export interface TraceNode {
  depth: number;
  item_id: string;
  item_name: string;
  lot_id: string;
  lot_no: string;
  transformation_id: string;
  doc_no: string;
  kind: string;
  date: string;
  qty: string;
  cost: string;
}

export interface CostSource {
  kind: string;
  item_id: string;
  item_name: string;
  lot_id: string;
  lot_no: string;
  vendor_id: string;
  vendor_name: string;
  qty: string;
  cost: string;
}

export interface CostBreakdown {
  item_id: string;
  lot_id: string;
  qty: string;
  unit_cost: string;
  total_cost: string;
  sources: CostSource[] | null;
}

export interface WorkOrderFilter {
  status?: string | null;
  item_id?: string | null;
  from?: string | null;
  to?: string | null;
}

/** How far a work order is, in whole percent of what was planned. */
export function madePct(w: Pick<WorkOrder, 'qty_done' | 'qty_planned'>): number {
  const planned = dec(w.qty_planned || '0');
  return planned.gt(0) ? Math.min(100, Number(dec(w.qty_done || '0').div(planned).times(100).toFixed(0))) : 0;
}

/** What the work order still needs of each part: required − issued, never below zero. */
export function materialsToIssue(wo: Pick<WorkOrder, 'materials'>): { item_id: string; uom: string; qty: string }[] {
  return (wo.materials ?? [])
    .map((m) => {
      const left = sub(m.qty_required, m.qty_issued);
      return { item_id: m.item_id, uom: m.uom, qty: toFixed(left.gt(0) ? left : 0, 6) };
    })
    .filter((m) => dec(m.qty).gt(0));
}

/** Buttons a work order offers in a status (backend workorder.go rules). */
export function workOrderActions(wo: Pick<WorkOrder, 'status' | 'wip_issued' | 'qty_done'>): ('release' | 'issue' | 'operation' | 'complete' | 'close' | 'cancel')[] {
  const untouched = dec(wo.wip_issued).lte(0) && dec(wo.qty_done).lte(0);
  switch (wo.status) {
    case 'planned':
      return ['release', 'cancel'];
    case 'released':
      return untouched ? ['issue', 'operation', 'complete', 'cancel'] : ['issue', 'operation', 'complete'];
    case 'in_progress':
      return ['issue', 'operation', 'complete'];
    case 'done':
      return ['close'];
    default:
      return [];
  }
}

@Injectable({ providedIn: 'root' })
export class MfgApi {
  private readonly api = inject(ApiClient);

  workOrders(f: WorkOrderFilter, cursor: string | null): Observable<Page<WorkOrderSummary>> {
    return this.api.list<WorkOrderSummary>(
      '/mfg/work-orders',
      { status: f.status, item_id: f.item_id, from: f.from, to: f.to, cursor, limit: 50 },
      { silent: true },
    );
  }

  workOrder(id: string): Observable<WorkOrder> {
    return this.api.get<WorkOrder>(`/mfg/work-orders/${id}`, undefined, { silent: true });
  }

  createWorkOrder(body: WorkOrderRequest, idempotencyKey: string): Observable<WorkOrder> {
    return this.api.post<WorkOrder>('/mfg/work-orders', clean(body), { silent: true, idempotencyKey });
  }

  /** Finishes the order: unused parts go back to stock, or are written off with what is left in progress. */
  close(id: string, body: { date: string; write_off?: boolean }, idempotencyKey: string): Observable<WorkOrder> {
    return this.api.post<WorkOrder>(`/mfg/work-orders/${id}/close`, clean(body), { silent: true, idempotencyKey });
  }

  /** release and cancel take no body. */
  workOrderAction(id: string, action: 'release' | 'cancel'): Observable<WorkOrder> {
    return this.api.post<WorkOrder>(`/mfg/work-orders/${id}/${action}`, null, { silent: true });
  }

  issue(id: string, body: IssueRequest, idempotencyKey: string): Observable<WorkOrder> {
    return this.api.post<WorkOrder>(`/mfg/work-orders/${id}/issues`, clean(body), { silent: true, idempotencyKey });
  }

  operation(id: string, body: OperationRequest, idempotencyKey: string): Observable<WorkOrder> {
    return this.api.post<WorkOrder>(`/mfg/work-orders/${id}/operations`, clean(body), { silent: true, idempotencyKey });
  }

  /** QC decision on output waiting for inspection; the batch is found by the server when there is one. */
  inspect(id: string, body: { date: string; lot_id?: string; accept_qty: string; reject_qty: string; notes?: string }, idempotencyKey: string): Observable<WorkOrder> {
    return this.api.post<WorkOrder>(`/mfg/work-orders/${id}/inspections`, clean(body), { silent: true, idempotencyKey });
  }

  complete(id: string, body: CompleteRequest, idempotencyKey: string): Observable<TransformResult> {
    return this.api.post<TransformResult>(`/mfg/work-orders/${id}/completions`, clean(body), { silent: true, idempotencyKey });
  }

  trace(direction: 'backward' | 'forward', itemId: string, lotId: string | null): Observable<TraceNode[]> {
    return this.api.get<TraceNode[]>(`/mfg/trace/${direction}`, { item_id: itemId, lot_id: lotId }, { silent: true });
  }

  lotCost(itemId: string, lotId: string | null, qty: string | null): Observable<CostBreakdown> {
    return this.api.get<CostBreakdown>('/mfg/lot-cost-breakdown', { item_id: itemId, lot_id: lotId, qty }, { silent: true });
  }
}
