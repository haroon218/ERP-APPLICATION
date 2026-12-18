import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { ApiClient, Page } from '../../core/http/api-client';
import { LookupApi, Warehouse, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { clean } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';

/**
 * Warehouse API (backend/internal/modules/wms/http.go, mounted at /api/v1/wms).
 * Dates in bodies are RFC 3339 and default to today when left out. Lists are keyset pages
 * ({items, next_cursor}); handheld and sheet reads answer {data: [...]}.
 */

export interface WmsTask {
  id: string;
  warehouse_id: string;
  task_type: string;
  status: string;
  priority: number;
  assigned_to: string;
  item_id: string;
  lot_id: string;
  state: string;
  from_bin_id: string;
  to_bin_id: string;
  suggested_bin_id: string;
  qty: string;
  qty_done: string;
  qty2: string;
  wave_id: string;
  tote: string;
  cross_dock: boolean;
  source_type: string;
  source_id: string;
  source_line_id: string;
  /** TaskView extras (GET /tasks/mine). */
  item_code?: string;
  item_name?: string;
  lot_no?: string;
  from_bin_code?: string;
  to_bin_code?: string;
  pick_sequence?: number;
}

export interface ConfirmTaskRequest {
  qty: string;
  bin_code?: string;
  barcode?: string;
  short?: boolean;
}

/** A bin's stock line (BinQty): what a scanned bin holds, or where a scanned item is. */
export interface BinQty {
  bin_id: string;
  bin_code: string;
  item_id: string;
  lot_id: string;
  state: string;
  qty: string;
  qty2: string;
}

/** GET /wms/scan/bin?warehouse_id=&code= (BinScan). */
export interface BinScan {
  bin: Bin;
  contents: BinQty[];
}

/** GET /wms/scan/item?warehouse_id=&barcode= (ItemScan): barcode, else item code. */
export interface ItemScan {
  item_id: string;
  code: string;
  name: string;
  uom: string;
  locations: BinQty[];
}

export interface Bin {
  id: string;
  warehouse_id: string;
  parent_id: string;
  level: string;
  code: string;
  path: string;
  bin_type: string;
  capacity_qty?: string | null;
  pick_sequence: number;
  frozen: boolean;
}

/** GET /wms/putaway-rules?warehouse_id= : where received goods go, lowest priority first. */
export interface PutawayRule {
  id: string;
  priority: number;
  strategy: string;
  item_name: string;
  category_name: string;
  bin_code: string;
}

/** GET /wms/replenishment-rules?warehouse_id= : least and most of an item on its picking shelf. */
export interface ReplenishRule {
  item_id: string;
  item_code: string;
  item_name: string;
  pick_bin_id: string;
  bin_code: string;
  min_qty: string;
  max_qty: string;
  /** What is on the shelf now. */
  qty: string;
}

export interface WmsDashboard {
  open_tasks: Record<string, number> | null;
  tasks_done_today: number;
  short_picks: number;
  open_asns: number;
  planned_waves: number;
  packed_not_shipped: number;
  shipments_in_transit: number;
  open_counts: number;
  inbound_transfers: number;
  bins: number;
  bins_in_use: number;
  bins_frozen: number;
  pick_faces_below_min: number;
}

// ---- Inbound ---------------------------------------------------------------------------------

export interface AsnRow {
  id: string;
  doc_no: string;
  doc_date: string;
  warehouse_id: string;
  vendor_id: string | null;
  expected_date: string | null;
  status: string;
  source_type: string;
  source_id: string | null;
}

export interface AsnRequest {
  warehouse_id: string;
  date?: string;
  vendor_id?: string;
  source_type?: string;
  source_id?: string;
  expected_date?: string;
  over_pct?: string;
  under_pct?: string;
  notes?: string;
  lines: { item_id: string; lot_no?: string; source_line_id?: string; qty: string }[];
}

export interface DocResult {
  id: string;
  doc_no: string;
  status: string;
  line_ids?: string[];
}

export interface ReceivingLine {
  line_id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  lot_no: string;
  source_line_id: string;
  qty_expected: string;
  qty_received: string;
  qty_remaining: string;
  qty_max_receivable: string;
  complete: boolean;
}

export interface PutawayRequest {
  warehouse_id: string;
  from_bin_id?: string;
  source_type?: string;
  source_id?: string;
  lines: { item_id: string; lot_id?: string; qty: string }[];
}

/** An approved purchase order to announce (GET /purchase/orders, only what receiving needs). */
export interface OpenPurchaseOrder {
  id: string;
  doc_no: string;
  vendor_id: string;
  vendor_name: string;
  warehouse_id: string;
  expected_date?: string | null;
  lines: { id: string; item_id: string; item_name: string; qty: string; qty_received: string }[];
}

/** A goods receipt to put away (GET /purchase/grns/{id}). */
export interface ReceiptToPutAway {
  id: string;
  doc_no: string;
  warehouse_id: string;
  lines: { item_id: string; lot_id: string; qty: string }[];
}

// ---- Outbound --------------------------------------------------------------------------------

export type PickStrategy = 'single' | 'batch' | 'wave' | 'zone' | 'cluster';

export interface PickRequest {
  warehouse_id: string;
  strategy: PickStrategy;
  staging_bin_id?: string;
  priority?: number;
  orders: { source_type: string; source_id: string; lines: { line_id?: string; item_id: string; lot_id?: string; qty: string }[] }[];
}

export interface PickPlan {
  waves: { id: string; doc_no: string; strategy: string; status: string; zone_bin_id: string }[] | null;
  tasks: WmsTask[] | null;
  shortages: { source_id: string; line_id: string; item_id: string; qty: string }[] | null;
}

export interface PickStop {
  bin_id: string;
  bin_code: string;
  pick_sequence: number;
  item_id: string;
  item_code: string;
  item_name: string;
  lot_id: string;
  qty: string;
  parts: { task_id: string; source_id: string; tote: string; qty: string }[] | null;
}

export interface PackRequest {
  warehouse_id: string;
  source_type: string;
  source_id: string;
  wave_id?: string;
  bin_id?: string;
  carton_type?: string;
  weight?: string;
  lines: { item_id: string; lot_id?: string; qty: string }[];
}

export interface PackageResult {
  id: string;
  doc_no: string;
  weight: string | null;
}

export interface ShipRequest {
  warehouse_id: string;
  date?: string;
  source_type: string;
  source_id: string;
  carrier?: string;
  vehicle_no?: string;
  tracking_no?: string;
  package_ids: string[];
}

export interface ShipmentRow {
  id: string;
  doc_no: string;
  doc_date: string;
  warehouse_id: string;
  status: string;
  source_type: string;
  source_id: string | null;
  carrier: string;
  tracking_no: string;
  dispatched_at: string;
  delivered_at: string | null;
}

export interface Shipment {
  id: string;
  doc_no: string;
  status: string;
  carrier: string;
  tracking_no: string;
  total_weight: string;
  pod_ref: string;
  received_by: string;
}

// ---- Counts ----------------------------------------------------------------------------------

export interface CountRow {
  id: string;
  doc_no: string;
  doc_date: string;
  warehouse_id: string;
  kind: string;
  status: string;
  frozen: boolean;
  scheduled_date: string | null;
  lines: number;
}

export interface CountRequest {
  warehouse_id: string;
  date?: string;
  scheduled_date?: string;
  kind: 'cycle' | 'full';
  blind?: boolean;
  freeze?: boolean;
  tolerance_pct?: string;
  bin_ids?: string[];
  item_ids?: string[];
  abc_class?: string;
  notes?: string;
}

export interface CountSheetLine {
  line_id: string;
  bin_id: string;
  bin_code: string;
  item_id: string;
  item_code: string;
  item_name: string;
  lot_id: string;
  lot_no: string;
  system_qty: string | null;
  counted_qty: string | null;
  status: string;
}

export interface CountPosting {
  journal_id: string;
  adjusted: number;
  gain_qty: string;
  loss_qty: string;
  gain_value: string;
  loss_value: string;
}

// ---- Transfers -------------------------------------------------------------------------------

export interface TransferRow {
  id: string;
  doc_no: string;
  doc_date: string;
  from_warehouse_id: string;
  to_warehouse_id: string;
  status: string;
  shipped_at: string | null;
  received_at: string | null;
}

export interface TransferRequest {
  date?: string;
  from_warehouse_id: string;
  to_warehouse_id: string;
  notes?: string;
  lines: { item_id: string; lot_id?: string; qty: string }[];
}

/** Transfer lines kept in the browser when the transfer is created: the API has no GET for them. */
export interface SavedTransferLine {
  line_id: string;
  item_id: string;
  item_name: string;
  qty: string;
}

const TRANSFER_KEY = 'erp.wms.transfer.';

export function saveTransferLines(transferId: string, lines: SavedTransferLine[]): void {
  try {
    localStorage.setItem(TRANSFER_KEY + transferId, JSON.stringify(lines));
  } catch {
    // Storage full or blocked: receiving then needs the lines typed again.
  }
}

export function savedTransferLines(transferId: string): SavedTransferLine[] {
  try {
    const raw = localStorage.getItem(TRANSFER_KEY + transferId);
    return raw ? (JSON.parse(raw) as SavedTransferLine[]) : [];
  } catch {
    return [];
  }
}

/** Transfer lines from the create answer: line_ids come back in the order the lines were sent. */
export function transferLinesFromResult(
  res: Pick<DocResult, 'line_ids'>,
  sent: { item_id: string; item_name: string; qty: string }[],
): SavedTransferLine[] {
  return (res.line_ids ?? []).map((line_id, i) => ({ line_id, item_id: sent[i]?.item_id ?? '', item_name: sent[i]?.item_name ?? '', qty: sent[i]?.qty ?? '0' }));
}

/** Body of a date-only POST: RFC 3339, or {} to mean today. */
export function dateBody(date: string): { date?: string } {
  return date ? { date: rfc3339(date) } : {};
}

const WAREHOUSE_KEY = 'erp.wms.warehouse';

/** The warehouse the warehouse screens work in, shared by them and remembered across visits. */
@Injectable({ providedIn: 'root' })
export class WmsWarehouse {
  private readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  readonly list = signal<Warehouse[]>([]);
  readonly options = computed(() => warehouseOptionsFor(this.list(), this.ctx.branchId()));
  readonly allOptions = computed(() => this.list().map((w) => ({ value: w.id, label: w.name })));
  readonly id = signal<string | null>(localStorage.getItem(WAREHOUSE_KEY));
  readonly failed = signal(false);

  load(): void {
    this.lookups.warehouses().subscribe({
      next: (list) => {
        this.list.set(list);
        this.failed.set(false);
        const id = this.id();
        if (!id || !list.some((w) => w.id === id)) this.choose(this.options()[0]?.value ?? null);
      },
      error: () => this.failed.set(true),
    });
  }

  choose(id: string | null): void {
    this.id.set(id);
    if (id) localStorage.setItem(WAREHOUSE_KEY, id);
  }

  name(id: string | null | undefined): string {
    return this.list().find((w) => w.id === id)?.name ?? '';
  }
}

@Injectable({ providedIn: 'root' })
export class WmsApi {
  private readonly api = inject(ApiClient);

  dashboard(warehouseId: string): Observable<WmsDashboard> {
    return this.api.get<WmsDashboard>('/wms/dashboard', { warehouse_id: warehouseId }, { silent: true });
  }

  // Tasks.
  myTasks(warehouseId: string): Observable<WmsTask[]> {
    return this.api.list<WmsTask>('/wms/tasks/mine', { warehouse_id: warehouseId }, { silent: true }).pipe(map((p) => p.data));
  }

  tasks(warehouseId: string, status: string | null, type: string | null, cursor: string | null): Observable<Page<WmsTask>> {
    return this.api.list<WmsTask>('/wms/tasks', { warehouse_id: warehouseId, status, type, cursor, limit: 50 }, { silent: true });
  }

  startTask(id: string): Observable<WmsTask> {
    return this.api.post<WmsTask>(`/wms/tasks/${id}/start`, null, { silent: true });
  }

  confirmTask(id: string, body: ConfirmTaskRequest): Observable<WmsTask> {
    return this.api.post<WmsTask>(`/wms/tasks/${id}/confirm`, clean(body), { silent: true });
  }

  /**
   * Takes the next open task of the warehouse for the caller (assigned to them, FOR UPDATE SKIP
   * LOCKED on the server). ASSUMED ROUTE: POST /wms/tasks/next {warehouse_id, task_type?}, answering
   * the TaskView, or 204 when there is no work. Null means no task.
   */
  pullNextTask(warehouseId: string, taskType?: string | null): Observable<WmsTask | null> {
    return this.api
      .post<WmsTask | null>('/wms/tasks/next', clean({ warehouse_id: warehouseId, task_types: taskType ? [taskType] : undefined }), { silent: true })
      .pipe(map((t) => (t && t.id ? t : null)));
  }

  /** Scanner lookup of a bin label in a warehouse. */
  scanBin(warehouseId: string, code: string): Observable<BinScan> {
    return this.api.get<BinScan>('/wms/scan/bin', { warehouse_id: warehouseId, code }, { silent: true });
  }

  /** Scanner lookup of an item barcode (or item code) and where it is in the warehouse. */
  scanItem(warehouseId: string, barcode: string): Observable<ItemScan> {
    return this.api.get<ItemScan>('/wms/scan/item', { warehouse_id: warehouseId, barcode }, { silent: true });
  }

  cancelTask(id: string): Observable<void> {
    return this.api.post<void>(`/wms/tasks/${id}/cancel`, null, { silent: true });
  }

  bins(warehouseId: string): Observable<Bin[]> {
    return this.api.list<Bin>('/wms/bins', { warehouse_id: warehouseId }, { silent: true }).pipe(map((p) => p.data));
  }

  createBin(body: { warehouse_id: string; parent_id?: string; level: string; code: string; bin_type?: string; capacity_qty?: string }): Observable<Bin> {
    return this.api.post<Bin>('/wms/bins', clean(body), { silent: true });
  }

  /** Makes the missing system bins (receiving, checking, staging, damaged). */
  setupWarehouse(warehouseId: string): Observable<unknown> {
    return this.api.post<unknown>(`/wms/warehouses/${warehouseId}/setup`, null, { silent: true });
  }

  putawayRules(warehouseId: string): Observable<PutawayRule[]> {
    return this.api.list<PutawayRule>('/wms/putaway-rules', { warehouse_id: warehouseId }, { silent: true }).pipe(map((p) => p.data));
  }

  addPutawayRule(body: { warehouse_id: string; strategy: string; priority: number; item_id?: string; category_id?: string; bin_id?: string }): Observable<{ id: string }> {
    return this.api.post<{ id: string }>('/wms/putaway-rules', clean(body), { silent: true });
  }

  replenishRules(warehouseId: string): Observable<ReplenishRule[]> {
    return this.api.list<ReplenishRule>('/wms/replenishment-rules', { warehouse_id: warehouseId }, { silent: true }).pipe(map((p) => p.data));
  }

  setReplenishRule(body: { warehouse_id: string; item_id: string; pick_bin_id: string; min_qty: string; max_qty: string }): Observable<void> {
    return this.api.post<void>('/wms/replenishment-rules', body, { silent: true });
  }

  runReplenishment(warehouseId: string): Observable<WmsTask[]> {
    return this.api.post<{ data: WmsTask[] | null }>('/wms/replenishment/run', { warehouse_id: warehouseId }, { silent: true }).pipe(map((p) => p.data ?? []));
  }

  // Inbound.
  asns(warehouseId: string | null, status: string | null, cursor: string | null): Observable<Page<AsnRow>> {
    return this.api.list<AsnRow>('/wms/asns', { warehouse_id: warehouseId, status, cursor, limit: 50 }, { silent: true });
  }

  createAsn(body: AsnRequest, idempotencyKey: string): Observable<DocResult> {
    return this.api.post<DocResult>('/wms/asns', clean(body), { silent: true, idempotencyKey });
  }

  receivingList(asnId: string): Observable<ReceivingLine[]> {
    return this.api.list<ReceivingLine>(`/wms/asns/${asnId}/receiving-list`, undefined, { silent: true }).pipe(map((p) => p.data));
  }

  receive(asnId: string, lines: { line_id: string; qty: string }[], close: boolean, idempotencyKey: string): Observable<{ status: string }> {
    return this.api.post<{ status: string }>(`/wms/asns/${asnId}/receipts`, clean({ lines, close: close || undefined }), { silent: true, idempotencyKey });
  }

  putaway(body: PutawayRequest, idempotencyKey: string): Observable<WmsTask[]> {
    return this.api
      .post<{ data: WmsTask[] }>('/wms/putaway-tasks', clean(body), { silent: true, idempotencyKey })
      .pipe(map((r) => r.data ?? []));
  }

  /** Approved purchase orders still to be received (purchase module). */
  approvedOrders(): Observable<OpenPurchaseOrder[]> {
    return this.api.list<OpenPurchaseOrder>('/purchase/orders', { status: 'approved', limit: 100 }, { silent: true }).pipe(map((p) => p.data));
  }

  purchaseOrder(id: string): Observable<OpenPurchaseOrder> {
    return this.api.get<OpenPurchaseOrder>(`/purchase/orders/${id}`, undefined, { silent: true });
  }

  goodsReceipt(id: string): Observable<ReceiptToPutAway> {
    return this.api.get<ReceiptToPutAway>(`/purchase/grns/${id}`, undefined, { silent: true });
  }

  // Outbound.
  pick(body: PickRequest, idempotencyKey: string): Observable<PickPlan> {
    return this.api.post<PickPlan>('/wms/picks', clean(body), { silent: true, idempotencyKey });
  }

  pickList(waveId: string): Observable<PickStop[]> {
    return this.api.list<PickStop>(`/wms/waves/${waveId}/pick-list`, undefined, { silent: true }).pipe(map((p) => p.data));
  }

  releaseWave(waveId: string): Observable<unknown> {
    return this.api.post(`/wms/waves/${waveId}/release`, null, { silent: true });
  }

  pack(body: PackRequest, idempotencyKey: string): Observable<PackageResult> {
    return this.api.post<PackageResult>('/wms/packages', clean(body), { silent: true, idempotencyKey });
  }

  ship(body: ShipRequest, idempotencyKey: string): Observable<Shipment> {
    return this.api.post<Shipment>('/wms/shipments', clean(body), { silent: true, idempotencyKey });
  }

  shipments(warehouseId: string | null, status: string | null, cursor: string | null): Observable<Page<ShipmentRow>> {
    return this.api.list<ShipmentRow>('/wms/shipments', { warehouse_id: warehouseId, status, cursor, limit: 50 }, { silent: true });
  }

  delivered(id: string, podRef: string, receivedBy: string): Observable<void> {
    return this.api.post<void>(`/wms/shipments/${id}/delivered`, clean({ pod_ref: podRef, received_by: receivedBy }), { silent: true });
  }

  // Counts.
  counts(warehouseId: string | null, status: string | null, cursor: string | null): Observable<Page<CountRow>> {
    return this.api.list<CountRow>('/wms/counts', { warehouse_id: warehouseId, status, cursor, limit: 50 }, { silent: true });
  }

  createCount(body: CountRequest, idempotencyKey: string): Observable<DocResult & { lines: number }> {
    return this.api.post<DocResult & { lines: number }>('/wms/counts', clean(body), { silent: true, idempotencyKey });
  }

  startCount(id: string): Observable<void> {
    return this.api.post<void>(`/wms/counts/${id}/start`, null, { silent: true });
  }

  sheet(id: string): Observable<CountSheetLine[]> {
    return this.api.list<CountSheetLine>(`/wms/counts/${id}/sheet`, undefined, { silent: true }).pipe(map((p) => p.data));
  }

  enterCount(id: string, lineId: string, qty: string): Observable<{ status: string }> {
    return this.api.post<{ status: string }>(`/wms/counts/${id}/entries`, { line_id: lineId, qty }, { silent: true });
  }

  postCount(id: string, date: string): Observable<CountPosting> {
    return this.api.post<CountPosting>(`/wms/counts/${id}/post`, dateBody(date), { silent: true });
  }

  cancelCount(id: string): Observable<void> {
    return this.api.post<void>(`/wms/counts/${id}/cancel`, null, { silent: true });
  }

  // Transfers.
  transfers(warehouseId: string | null, status: string | null, cursor: string | null): Observable<Page<TransferRow>> {
    return this.api.list<TransferRow>('/wms/transfers', { warehouse_id: warehouseId, status, cursor, limit: 50 }, { silent: true });
  }

  createTransfer(body: TransferRequest, idempotencyKey: string): Observable<DocResult> {
    return this.api.post<DocResult>('/wms/transfers', clean(body), { silent: true, idempotencyKey });
  }

  shipTransfer(id: string, date: string): Observable<void> {
    return this.api.post<void>(`/wms/transfers/${id}/ship`, dateBody(date), { silent: true });
  }

  receiveTransfer(id: string, date: string, lines: { line_id: string; qty: string; to_bin_id?: string }[], idempotencyKey: string): Observable<{ status: string }> {
    return this.api.post<{ status: string }>(`/wms/transfers/${id}/receive`, clean({ ...dateBody(date), lines }), { silent: true, idempotencyKey });
  }
}
