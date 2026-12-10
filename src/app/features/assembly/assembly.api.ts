import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiWarning } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ItemRef } from '../../shared/data/lookup.api';
import { DecimalLike, dec, div, mul, sum, toFixed } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';

export type AssemblyKind = 'assemble' | 'disassemble' | 'break_bulk' | 'mix' | 'repack';

export interface BomLine {
  item: ItemRef;
  /** Quantity needed for `output_qty` of the finished item, in `uom_id`. */
  qty: string;
  uom_id: string;
}

/** Recipe of a made item. */
export interface Bom {
  id: string;
  code: string;
  name: string;
  output_item_id: string;
  output_qty: string;
  lines: BomLine[];
}

export interface AssemblyRequest {
  kind: AssemblyKind;
  doc_date: string;
  bom_id?: string;
  warehouse_id: string;
  inputs: { item_id: string; entered_qty: string; entered_uom_id: string }[];
  outputs: { item_id: string; qty: string; is_waste?: boolean; lot_no?: string }[];
  charges: { charge_type: string; amount: string }[];
  /** How the input cost is shared between several outputs. */
  alloc_method: 'qty' | 'sale_value' | 'manual';
}

export interface AssemblyResult {
  id: string;
  doc_no: string;
  total_cost: string;
  outputs: { item_id: string; qty: string; unit_cost: string }[];
  warnings?: ApiWarning[];
}

@Injectable({ providedIn: 'root' })
export class AssemblyApi {
  private readonly api = inject(ApiClient);

  /** The active recipe of an item, or null when it has none. */
  bomFor(itemId: string): Observable<Bom | null> {
    return this.api
      .list<Bom>('/mfg/boms', { item_id: itemId, status: 'active', expand: 'lines.item', limit: 1 }, { silent: true })
      .pipe(map((p) => p.data[0] ?? null));
  }

  create(body: AssemblyRequest, idempotencyKey: string): Observable<AssemblyResult> {
    return this.api.post<AssemblyResult>('/mfg/assemblies', body, { silent: true, idempotencyKey });
  }
}

/** Quantity of a recipe line needed to make `makeQty`, rounded to the unit's precision. */
export function scaleBomQty(lineQty: DecimalLike, bomOutputQty: DecimalLike, makeQty: DecimalLike, precision: number): string {
  if (dec(bomOutputQty).lte(0)) return '';
  return trimZeros(toFixed(div(mul(lineQty, makeQty), bomOutputQty), precision));
}

/**
 * Estimated cost per unit made: (cost of inputs + extra charges) / quantity made.
 * An estimate from last costs; the server posts the real cost from stock layers.
 */
export function estimateUnitCost(inputCosts: DecimalLike[], charges: DecimalLike, madeQty: DecimalLike): { total: string; perUnit: string } {
  const total = sum(inputCosts).plus(dec(charges));
  const made = dec(madeQty);
  return { total: toFixed(total, 2), perUnit: made.gt(0) ? toFixed(total.div(made), 4) : '' };
}

/** Quantity of the source not accounted for by the outputs (all in the same base unit). Negative = outputs exceed the source. */
export function breakBulkDifference(sourceBaseQty: DecimalLike, outputBaseQtys: DecimalLike[]): string {
  return trimZeros(toFixed(dec(sourceBaseQty).minus(sum(outputBaseQtys)), 6));
}
