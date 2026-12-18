import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { dec, toFixed } from '../../shared/util/decimal';
import { rfc3339 } from '../../shared/util/dates';
import { AssembleRequest } from './assembly.api';

/** One ingredient of a batch (mfg.BatchPlanLine). */
export interface BatchPlanLine {
  item_id: string;
  code: string;
  name: string;
  uom: string;
  /** The need at the formula's strength. */
  standard: string;
  /** What the batch takes from the lot used. */
  need: string;
  on_hand: string;
  short: string;
  /** The strength the formula quotes the quantity at; 0 = not by strength. */
  potency_pct: string;
  lot_id: string | null;
  lot_no: string;
  /** The lot's recorded strength; 0 = none, taken at the formula's strength. */
  lot_potency_pct: string;
}

export interface BatchPlanByproduct {
  item_id: string;
  code: string;
  name: string;
  uom: string;
  qty: string;
}

/** mfg.BatchPlan: a batch before it is made. */
export interface BatchPlan {
  item_id: string;
  version: number;
  qty: string;
  byproduct_method: string;
  lines: BatchPlanLine[];
  byproducts: BatchPlanByproduct[];
  short: boolean;
}

/** What stops a batch, or null. */
export function batchProblem(hasItem: boolean, size: string, made: string, short: boolean): string | null {
  if (!hasItem) return 'Choose the product.';
  if (!(dec(size || '0').gt(0))) return 'Give the batch size.';
  if (made !== '' && !dec(made).gt(0)) return 'Give how much was made.';
  if (short) return 'An ingredient is short. Buy it or make a smaller batch.';
  return null;
}

/** Made ÷ batch size, in percent with one decimal; empty when there is no batch size. */
export function yieldPct(size: string, made: string): string {
  const s = dec(size || '0');
  return s.gt(0) ? toFixed(dec(made || size).div(s).times(100), 1) : '';
}

/** The POST /mfg/assemblies body of a batch. By-products go only when their weighed quantity differs from the formula's. */
export function batchBody(
  f: { warehouseId: string; date: string; itemId: string; size: string; made: string; lotNo: string; expiry: string },
  plan: BatchPlanByproduct[],
  weighed: string[],
): AssembleRequest {
  const byproducts = plan.map((b, i) => ({ item_id: b.item_id, qty: weighed[i] === '' ? '0' : weighed[i] })).filter((b, i) => !dec(b.qty).eq(dec(plan[i].qty)));
  return {
    warehouse_id: f.warehouseId,
    date: rfc3339(f.date),
    item_id: f.itemId,
    qty: f.size,
    actual_qty: f.made !== '' && !dec(f.made).eq(dec(f.size)) ? f.made : undefined,
    lot_no: f.lotNo.trim() || undefined,
    expiry_date: f.expiry ? rfc3339(f.expiry) : undefined,
    byproducts: byproducts.length ? byproducts : undefined,
  };
}

@Injectable({ providedIn: 'root' })
export class ProcessApi {
  private readonly api = inject(ApiClient);

  /** What a batch takes, by the strength of the lots it would use. Nothing is posted. */
  plan(warehouseId: string, date: string, itemId: string, qty: string): Observable<BatchPlan> {
    return this.api.post<BatchPlan>('/mfg/batch-plan', { warehouse_id: warehouseId, date: rfc3339(date), item_id: itemId, qty }, { silent: true });
  }

  /** Records a lot's strength in percent (0 clears it). */
  setPotency(lotId: string, pct: string): Observable<void> {
    return this.api.put<void>(`/inventory/lots/${lotId}/potency`, { potency_pct: pct || '0' }, { silent: true });
  }
}
