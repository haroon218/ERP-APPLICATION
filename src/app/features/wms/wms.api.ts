import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, catchError, forkJoin, from, map, mergeMap, of, switchMap, throwError } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { toProblem } from '../../core/errors/problem';
import { ApiClient, Page } from '../../core/http/api-client';
import { ItemRef, LookupApi, Warehouse, warehouseOptionsFor } from '../../shared/data/lookup.api';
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
  capacity_weight?: string | null;
  pick_sequence: number;
  frozen: boolean;
  /** One of the bins every warehouse has: only its capacity and order can change. */
  is_system: boolean;
  version: number;
}

/** GET /wms/putaway-rules?warehouse_id= : where received goods go, lowest priority first. */
export interface PutawayRule {
  id: string;
  priority: number;
  strategy: string;
  item_name: string;
  category_name: string;
  bin_code: string;
  /** The nil UUID when the rule is not for one item, category or place. */
  item_id: string;
  category_id: string;
  bin_id: string;
  version: number;
}

/** GET /wms/replenishment-rules?warehouse_id= : least and most of an item on its picking shelf. */
export interface ReplenishRule {
  id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  pick_bin_id: string;
  bin_code: string;
  min_qty: string;
  max_qty: string;
  /** What is on the shelf now. */
  qty: string;
  version: number;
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

/** A goods receipt in a pick list (GET /purchase/grns). */
export interface ReceiptRow {
  id: string;
  doc_no: string;
  vendor_name: string;
  warehouse_id: string;
}

const BIN_TYPE_TEXT: Record<string, string> = { receiving: 'receiving', qc: 'quality check', staging: 'staging', damaged: 'damaged goods', pick: 'picking shelf', bulk: 'storage', reserve: 'reserve storage' };

/** A kind of bin in words. */
export function binTypeText(type: string): string {
  const t = BIN_TYPE_TEXT[type] ?? type;
  return t.charAt(0).toUpperCase() + t.slice(1);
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
  length?: string;
  width?: string;
  height?: string;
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
  /** The sales delivery that shipping a sales order posted. */
  delivery_id?: string;
  delivery_doc_no?: string;
}

/** GET /wms/packing-slips/{source_id}: the cartons of one order. */
export interface PackingSlip {
  cartons: SlipCarton[];
  carton_count: number;
  total_qty: string;
  total_weight: string;
}

export interface SlipCarton {
  package_id: string;
  doc_no: string;
  carton_type: string;
  weight: string;
  tracking_no: string;
  status: string;
  lines: { item_code: string; item_name: string; lot_no: string; qty: string; uom: string }[];
}

/** A sales order as shipping needs it (GET /sales/orders). Quantities are in the base unit. */
export interface OrderToShip {
  id: string;
  doc_no: string;
  doc_date: string;
  expected_date: string | null;
  status: string;
  customer_name: string;
  warehouse_id: string;
  qty: string;
  qty_delivered: string;
}

export interface OrderToShipDetail extends OrderToShip {
  lines: { id: string; item_id: string; item_name: string; uom: string; qty: string; qty_delivered: string }[];
}

// ---- Gate, quality check, kits ---------------------------------------------------------------

export interface GateRequest {
  warehouse_id: string;
  asn_id?: string;
  vehicle_no: string;
  driver_name?: string;
  driver_phone?: string;
  notes?: string;
}

/** GET /wms/gate-entries row: a vehicle that came in, and when it left. */
export interface GateRow {
  id: string;
  doc_no: string;
  warehouse_id: string;
  vehicle_no: string;
  driver_name: string;
  driver_phone: string;
  notes: string;
  asn_id: string | null;
  asn_no: string;
  time_in: string;
  /** Null while the vehicle is inside. */
  time_out: string | null;
}

export interface QcLineRequest {
  grn_line_id?: string;
  item_id?: string;
  lot_id?: string;
  bin_id?: string;
  accepted: string;
  rejected: string;
  /** Which units of a serial item are rejected, one for each. */
  rejected_serials?: string[];
  quarantined: string;
  qty2_per_qty?: string;
  reject_bin_id?: string;
  reason?: string;
}

export interface QcRequest {
  warehouse_id: string;
  date?: string;
  source_type?: string;
  source_id?: string;
  notes?: string;
  lines: QcLineRequest[];
}

export interface CrossDockRequest {
  warehouse_id: string;
  from_bin_id: string;
  staging_bin_id: string;
  item_id: string;
  lot_id?: string;
  qty: string;
  qty2?: string;
  source_type?: string;
  source_id?: string;
  source_line_id?: string;
}

export interface Kit {
  id: string;
  doc_no: string;
  warehouse_id: string;
  kit_item_id: string;
  qty: string;
  staging_bin_id: string;
  status: string;
  assembly_id: string;
  assembly_doc_no: string;
}

export interface KitRequest {
  warehouse_id: string;
  kit_item_id: string;
  qty: string;
  staging_bin_id?: string;
  components: { item_id: string; lot_id?: string; qty: string }[];
}

/** GET /wms/counts/due: planned counts whose day has come. */
export interface DueCount {
  id: string;
  doc_no: string;
  kind: string;
  status: string;
  scheduled_date: string | null;
}

/** A person tasks can be given to (GET /users). */
export interface Worker {
  id: string;
  full_name: string;
  is_active: boolean;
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
  /** Second measure of a dual-unit item (weight or pieces). */
  system_qty2?: string | null;
  counted_qty2?: string | null;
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

/** A line of GET /wms/transfers/{id}. */
export interface TransferLine {
  line_id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  lot_no: string;
  qty: string;
  qty_received: string;
  qty_remaining: string;
}

export interface Transfer extends TransferRow {
  notes: string;
  lines: TransferLine[];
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

/** Items by id, read once each: warehouse lists carry only the ids. */
@Injectable({ providedIn: 'root' })
export class WmsItems {
  private readonly lookups = inject(LookupApi);
  private readonly asked = new Set<string>();
  readonly byId = signal<Record<string, ItemRef>>({});

  need(ids: string[]): void {
    const fresh = [...new Set(ids)].filter((id) => id && !this.asked.has(id));
    fresh.forEach((id) => this.asked.add(id));
    from(fresh)
      .pipe(mergeMap((id) => this.lookups.item(id).pipe(catchError(() => of(null))), 4))
      .subscribe((i) => i && this.byId.update((m) => ({ ...m, [i.id]: i })));
  }

  name(id: string): string {
    return this.byId()[id]?.name ?? '';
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

  assignTask(id: string, userId: string | null): Observable<void> {
    return this.api.post<void>(`/wms/tasks/${id}/assign`, clean({ user_id: userId ?? undefined }), { silent: true });
  }

  workers(): Observable<Worker[]> {
    return this.api.list<Worker>('/users', { limit: 200 }, { silent: true }).pipe(map((p) => p.data.filter((u) => u.is_active)));
  }

  /** Sends goods from the dock straight to a staging bin for an order, without storing them. */
  crossDock(body: CrossDockRequest, idempotencyKey: string): Observable<WmsTask> {
    return this.api.post<WmsTask>('/wms/cross-docks', clean(body), { silent: true, idempotencyKey });
  }

  freezeBins(warehouseId: string, binIds: string[], frozen: boolean): Observable<void> {
    return this.api.post<void>('/wms/bins/freeze', { warehouse_id: warehouseId, bin_ids: binIds, frozen }, { silent: true });
  }

  bins(warehouseId: string): Observable<Bin[]> {
    return this.api.list<Bin>('/wms/bins', { warehouse_id: warehouseId }, { silent: true }).pipe(map((p) => p.data));
  }

  createBin(body: { warehouse_id: string; parent_id?: string; level: string; code: string; bin_type?: string; capacity_qty?: string; pick_sequence?: number }): Observable<Bin> {
    return this.api.post<Bin>('/wms/bins', clean(body), { silent: true });
  }

  /** Makes the missing system bins (receiving, checking, staging, damaged). */
  setupWarehouse(warehouseId: string): Observable<unknown> {
    return this.api.post<unknown>(`/wms/warehouses/${warehouseId}/setup`, null, { silent: true });
  }

  changeBin(id: string, body: { code: string; bin_type?: string; capacity_qty?: string; capacity_weight?: string; pick_sequence: number; version: number }): Observable<Bin> {
    return this.api.put<Bin>(`/wms/bins/${id}`, clean(body), { silent: true });
  }

  /** Takes a location, a putaway rule or a refill rule away; the server says why when it cannot. */
  remove(list: 'bins' | 'putaway-rules' | 'replenishment-rules', id: string): Observable<void> {
    return this.api.delete<void>(`/wms/${list}/${id}`, { silent: true });
  }

  putawayRules(warehouseId: string): Observable<PutawayRule[]> {
    return this.api.list<PutawayRule>('/wms/putaway-rules', { warehouse_id: warehouseId }, { silent: true }).pipe(map((p) => p.data));
  }

  addPutawayRule(body: { warehouse_id: string; strategy: string; priority: number; item_id?: string; category_id?: string; bin_id?: string }): Observable<{ id: string }> {
    return this.api.post<{ id: string }>('/wms/putaway-rules', clean(body), { silent: true });
  }

  changePutawayRule(id: string, body: { strategy: string; priority: number; item_id?: string; category_id?: string; bin_id?: string; version: number }): Observable<void> {
    return this.api.put<void>(`/wms/putaway-rules/${id}`, clean(body), { silent: true });
  }

  replenishRules(warehouseId: string): Observable<ReplenishRule[]> {
    return this.api.list<ReplenishRule>('/wms/replenishment-rules', { warehouse_id: warehouseId }, { silent: true }).pipe(map((p) => p.data));
  }

  changeReplenishRule(id: string, body: { min_qty: string; max_qty: string; version: number }): Observable<void> {
    return this.api.put<void>(`/wms/replenishment-rules/${id}`, body, { silent: true });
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

  /** Purchase orders with goods still to come, without their lines (purchase module). */
  approvedOrders(): Observable<OpenPurchaseOrder[]> {
    const withStatus = (status: string): Observable<OpenPurchaseOrder[]> =>
      this.api.list<OpenPurchaseOrder>('/purchase/orders', { status, limit: 100 }, { silent: true }).pipe(map((p) => p.data));
    return forkJoin([withStatus('approved'), withStatus('partially_received')]).pipe(map((l) => l.flat()));
  }

  purchaseOrder(id: string): Observable<OpenPurchaseOrder> {
    return this.api.get<OpenPurchaseOrder>(`/purchase/orders/${id}`, undefined, { silent: true });
  }

  /** Receipts in stock, those that wait for a quality check first. */
  recentReceipts(): Observable<ReceiptRow[]> {
    const of = (status: string) => this.api.list<ReceiptRow>('/purchase/grns', { status, limit: 50 }, { silent: true }).pipe(map((p) => p.data));
    return forkJoin([of('qc_pending'), of('posted')]).pipe(map((l) => l.flat()));
  }

  goodsReceipt(id: string): Observable<ReceiptToPutAway> {
    return this.api.get<ReceiptToPutAway>(`/purchase/grns/${id}`, undefined, { silent: true });
  }

  gateEntries(warehouseId: string, status: 'in' | 'out', cursor: string | null): Observable<Page<GateRow>> {
    return this.api.list<GateRow>('/wms/gate-entries', { warehouse_id: warehouseId, status, cursor, limit: 50 }, { silent: true });
  }

  gateIn(body: GateRequest, idempotencyKey: string): Observable<{ id: string; doc_no: string }> {
    return this.api.post<{ id: string; doc_no: string }>('/wms/gate-entries', clean(body), { silent: true, idempotencyKey });
  }

  gateOut(id: string): Observable<void> {
    return this.api.post<void>(`/wms/gate-entries/${id}/out`, null, { silent: true });
  }

  inspect(body: QcRequest, idempotencyKey: string): Observable<{ id: string; doc_no: string; purchase_returns: string[] | null }> {
    return this.api.post<{ id: string; doc_no: string; purchase_returns: string[] | null }>('/wms/qc-inspections', clean(body), { silent: true, idempotencyKey });
  }

  // Kits.
  createKit(body: KitRequest, idempotencyKey: string): Observable<{ kit: Kit; picks: PickPlan }> {
    return this.api.post<{ kit: Kit; picks: PickPlan }>('/wms/kits', clean(body), { silent: true, idempotencyKey });
  }

  kit(id: string): Observable<Kit> {
    return this.api.get<Kit>(`/wms/kits/${id}`, undefined, { silent: true });
  }

  /** The newest kits: there is no list of kits, so they are found through their pick tasks. */
  recentKits(warehouseId: string): Observable<Kit[]> {
    return this.api.list<WmsTask>('/wms/tasks', { warehouse_id: warehouseId, type: 'pick', limit: 200 }, { silent: true }).pipe(
      switchMap((p) => {
        const ids = [...new Set(p.data.filter((t) => t.source_type === 'wms.kit').map((t) => t.source_id))].slice(0, 30);
        return ids.length ? forkJoin(ids.map((id) => this.kit(id))) : of([]);
      }),
    );
  }

  completeKit(id: string, date: string, idempotencyKey: string): Observable<Kit> {
    return this.api.post<Kit>(`/wms/kits/${id}/complete`, dateBody(date), { silent: true, idempotencyKey });
  }

  // Outbound.
  /** Sales orders of a warehouse that still have goods to send. */
  ordersToShip(warehouseId: string): Observable<OrderToShip[]> {
    const withStatus = (status: string): Observable<OrderToShip[]> =>
      this.api.list<OrderToShip>('/sales/orders', { status, limit: 200 }, { silent: true }).pipe(map((p) => p.data));
    return forkJoin([withStatus('confirmed'), withStatus('partially_delivered')]).pipe(map((l) => l.flat().filter((o) => o.warehouse_id === warehouseId)));
  }

  salesOrder(id: string): Observable<OrderToShipDetail> {
    return this.api.get<OrderToShipDetail>(`/sales/orders/${id}`, undefined, { silent: true });
  }

  /** The pick tasks of one document. The list has no filter for it: the newest 600 picks are read. */
  picksOf(warehouseId: string, sourceId: string, pages = 3): Observable<WmsTask[]> {
    const page = (cursor: string | null, left: number): Observable<WmsTask[]> =>
      this.api.list<WmsTask>('/wms/tasks', { warehouse_id: warehouseId, type: 'pick', cursor, limit: 200 }, { silent: true }).pipe(
        switchMap((p) => {
          const mine = p.data.filter((t) => t.source_id === sourceId);
          return p.next_cursor && left > 1 ? page(p.next_cursor, left - 1).pipe(map((rest) => [...mine, ...rest])) : of(mine);
        }),
      );
    return page(null, pages);
  }

  /** The cartons of an order; none yet is an empty slip. */
  packingSlip(sourceId: string): Observable<PackingSlip> {
    return this.api.get<PackingSlip>(`/wms/packing-slips/${sourceId}`, undefined, { silent: true }).pipe(
      catchError((e: unknown) => (toProblem(e).status === 404 ? of({ cartons: [], carton_count: 0, total_qty: '0', total_weight: '0' }) : throwError(() => e))),
    );
  }

  shipment(id: string): Observable<Shipment> {
    return this.api.get<Shipment>(`/wms/shipments/${id}`, undefined, { silent: true });
  }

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

  dueCounts(asOf: string): Observable<DueCount[]> {
    return this.api.list<DueCount>('/wms/counts/due', { as_of: asOf }, { silent: true }).pipe(map((p) => p.data));
  }

  startCount(id: string): Observable<void> {
    return this.api.post<void>(`/wms/counts/${id}/start`, null, { silent: true });
  }

  sheet(id: string): Observable<CountSheetLine[]> {
    return this.api.list<CountSheetLine>(`/wms/counts/${id}/sheet`, undefined, { silent: true }).pipe(map((p) => p.data));
  }

  enterCount(id: string, lineId: string, qty: string, qty2?: string): Observable<{ status: string }> {
    return this.api.post<{ status: string }>(`/wms/counts/${id}/entries`, clean({ line_id: lineId, qty, qty2 }), { silent: true });
  }

  /** Stock found where the system expects none. */
  enterFound(id: string, body: { bin_id?: string; item_id: string; lot_id?: string; qty: string }): Observable<{ status: string }> {
    return this.api.post<{ status: string }>(`/wms/counts/${id}/entries`, clean(body), { silent: true });
  }

  count(id: string): Observable<CountRow> {
    return this.api.get<CountRow>(`/wms/counts/${id}`, undefined, { silent: true });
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

  transfer(id: string): Observable<Transfer> {
    return this.api.get<Transfer>(`/wms/transfers/${id}`, undefined, { silent: true });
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
