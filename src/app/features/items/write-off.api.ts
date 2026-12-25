import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { ItemRef } from '../../shared/data/lookup.api';
import { Tone } from '../../shared/ui/basics';
import { clean } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { ItemLine, lineUnit } from '../../shared/util/doc-lines';

/** A reason code (GET /inventory/reason-codes). The kind and account role decide the loss account. */
export interface ReasonCode {
  id: string;
  code: string;
  name: string;
  kind: string;
  account_role: string;
}

/** A stock adjustment, write-off or opening stock document (inventory.Adjustment). */
export interface Adjustment {
  id: string;
  doc_no: string;
  doc_date: string;
  kind: 'adjust' | 'write_off' | 'opening';
  warehouse_id: string;
  reason_code_id: string | null;
  status: 'draft' | 'submitted' | 'approved' | 'posted' | 'cancelled';
  total_value: string;
  notes: string | null;
  journal_id?: string | null;
  version?: number;
  lines?: AdjustmentLine[] | null;
}

/** A line of an adjustment as read back: base units, minus = taken out. */
export interface AdjustmentLine {
  id: string;
  item_id: string;
  lot_id: string;
  qty_delta: string;
  qty2_delta: string;
  unit_cost: string | null;
  value: string;
  reason_code_id: string | null;
  note: string | null;
}

export const ADJUSTMENT_KIND: Record<string, string> = { adjust: 'Adjustment', write_off: 'Write-off', opening: 'Opening stock' };

/** One line of the adjustment form: add or take out a quantity. */
export interface AdjustRow extends ItemLine {
  way: 'in' | 'out';
  cost: string;
}

/** POST /inventory/adjustments body: what is taken out goes as a minus; a cost only with stock added. */
export function adjustBody(f: { warehouseId: string; date: string; reason: string; notes: string; draft: boolean; lines: AdjustRow[] }) {
  return clean({
    warehouse_id: f.warehouseId,
    date: rfc3339(f.date),
    reason_code: f.reason,
    notes: f.notes.trim() || undefined,
    draft: f.draft || undefined,
    lines: f.lines
      .filter((l) => l.item && l.qty !== '')
      .map((l) => {
        const u = lineUnit(l);
        const lot = batchItem(l.item) ? String(l['lot_no'] ?? '').trim() : '';
        return {
          item_id: l.item!.id,
          qty: l.way === 'out' ? `-${l.qty}` : l.qty,
          uom_id: u.id || undefined,
          uom: u.code || undefined,
          lot_no: lot || undefined,
          expiry_date: l.way === 'in' && lot ? rfc3339(String(l['expiry'] ?? '')) || undefined : undefined,
          unit_cost: l.way === 'in' && l.cost !== '' ? l.cost : undefined,
        };
      }),
  });
}

/** Name and badge colour of each status. */
export const ADJUSTMENT_STATUS: Record<Adjustment['status'], { label: string; tone: Tone }> = {
  posted: { label: 'Posted', tone: 'success' },
  submitted: { label: 'Waiting for approval', tone: 'warning' },
  approved: { label: 'Approved', tone: 'info' },
  draft: { label: 'Draft', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
};

/** One line of POST /inventory/write-offs (inventory.AdjustLine). Qty is positive and in the entered unit. */
export interface WriteOffLine {
  item_id: string;
  qty: string;
  uom_id?: string;
  uom?: string;
  /** Batch to take from; empty takes the earliest expiry first. */
  lot_no?: string;
  note?: string;
}

export interface WriteOffRequest {
  warehouse_id: string;
  date: string;
  reason_code: string;
  notes?: string;
  lines: WriteOffLine[];
}

export interface WriteOffForm {
  warehouseId: string;
  date: string;
  reason: string;
  notes: string;
  lines: ItemLine[];
}

/** Losses only take stock out, so the reasons offered are the loss kinds (not "found" or "correction"). */
export const LOSS_KINDS = ['damage', 'expiry', 'theft', 'waste', 'sample'];

export function lossReasons(all: ReasonCode[]): ReasonCode[] {
  return all.filter((r) => LOSS_KINDS.includes(r.kind) || r.account_role.startsWith('loss_'));
}

/** True when a line's item keeps stock by batch, so the user may name the batch that was lost. */
export function batchItem(item: ItemRef | null | undefined): boolean {
  return item?.tracking === 'lot';
}

/** The POST /inventory/write-offs body. Unfinished lines are dropped; a batch is sent only for batch items. */
export function writeOffBody(f: WriteOffForm): WriteOffRequest {
  return clean({
    warehouse_id: f.warehouseId,
    date: rfc3339(f.date),
    reason_code: f.reason,
    notes: f.notes.trim() || undefined,
    lines: f.lines
      .filter((l) => l.item && l.qty !== '')
      .map((l) => {
        const u = lineUnit(l);
        const lot = batchItem(l.item) ? String(l['lot_no'] ?? '').trim() : '';
        return { item_id: l.item!.id, qty: l.qty, uom_id: u.id || undefined, uom: u.code || undefined, lot_no: lot || undefined };
      }),
  });
}

@Injectable({ providedIn: 'root' })
export class WriteOffApi {
  private readonly api = inject(ApiClient);

  reasons(): Observable<ReasonCode[]> {
    return this.api.get<{ items: ReasonCode[] }>('/inventory/reason-codes', undefined, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  /** The latest write-offs, newest first. */
  recent(limit = 10): Observable<Adjustment[]> {
    return this.api.list<Adjustment>('/inventory/adjustments', { kind: 'write_off', limit }, { silent: true }).pipe(map((p) => p.data));
  }

  /** Adjustments, write-offs and opening stock, newest first. */
  list(kind: string | null, status: string | null, cursor: string | null): Observable<Page<Adjustment>> {
    return this.api.list<Adjustment>('/inventory/adjustments', { kind: kind || null, status: status || null, cursor, limit: 50 }, { silent: true });
  }

  get(id: string): Observable<Adjustment> {
    return this.api.get<Adjustment>(`/inventory/adjustments/${id}`, undefined, { silent: true });
  }

  adjust(body: ReturnType<typeof adjustBody>, idempotencyKey: string): Observable<Adjustment> {
    return this.api.post<Adjustment>('/inventory/adjustments', body, { silent: true, idempotencyKey });
  }

  act(id: string, action: 'post' | 'approve' | 'cancel', reason: string, idempotencyKey: string): Observable<Adjustment> {
    return this.api.post<Adjustment>(`/inventory/adjustments/${id}/${action}`, reason ? { reason } : {}, { silent: true, idempotencyKey });
  }

  writeOff(body: WriteOffRequest, idempotencyKey: string): Observable<Adjustment> {
    return this.api.post<Adjustment>('/inventory/write-offs', body, { silent: true, idempotencyKey });
  }
}
