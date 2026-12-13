import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { ItemRef } from '../../shared/data/lookup.api';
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
}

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

  writeOff(body: WriteOffRequest, idempotencyKey: string): Observable<Adjustment> {
    return this.api.post<Adjustment>('/inventory/write-offs', body, { silent: true, idempotencyKey });
  }
}
