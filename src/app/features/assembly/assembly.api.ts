import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { DecimalLike, dec, div, mul, sum, toFixed } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';

/**
 * Quick manufacturing flows (backend/internal/modules/mfg/http.go, mounted at /api/v1/mfg).
 * Bodies follow AssembleInput, MixInput and BreakBulkInput; dates are RFC 3339.
 */

/** engine.ChargeLine: labour and other costs added to what is made. */
export interface ChargeLine {
  /** labor (default), packing, overhead, other */
  type: 'labor' | 'packing' | 'overhead' | 'other';
  description?: string;
  amount: string;
}

/** engine.InputLine: unit by code; empty = the item's base unit. */
export interface InputLine {
  item_id: string;
  lot_id?: string;
  qty: string;
  uom?: string;
}

/** engine.OutputLine */
export interface OutputLine {
  item_id: string;
  lot_id?: string;
  lot_no?: string;
  qty: string;
  uom?: string;
  is_waste?: boolean;
  alloc_basis?: string;
  expiry_date?: string;
}

/** POST /mfg/assemblies: the parts come from the item's recipe (BOM). */
export interface AssembleRequest {
  warehouse_id: string;
  date: string;
  item_id: string;
  /** Left out = the item's default recipe. */
  bom_id?: string;
  qty: string;
  lot_no?: string;
  expiry_date?: string;
  extra_charges?: ChargeLine[];
  auto_sub_assemble?: boolean;
  notes?: string;
  /** Process batches (X9): what was really made (left out = qty), and the weighed by-products. */
  actual_qty?: string;
  byproducts?: { item_id: string; qty: string }[];
}

/** POST /mfg/mixes: any parts into one item (used when the item has no recipe). */
export interface MixRequest {
  warehouse_id: string;
  date: string;
  inputs: InputLine[];
  output: OutputLine;
  waste?: OutputLine[];
  charges?: ChargeLine[];
  notes?: string;
}

export type AllocMethod = 'qty' | 'weight' | 'sales_value' | 'manual';

/** POST /mfg/break-bulks: one input, several outputs. */
export interface BreakBulkRequest {
  warehouse_id: string;
  date: string;
  input: InputLine;
  outputs: OutputLine[];
  alloc_method: AllocMethod;
  charges?: ChargeLine[];
  notes?: string;
}

/** POST /mfg/repacks: several inputs (stock + packing) into one or more packed outputs. */
export interface RepackRequest {
  warehouse_id: string;
  date: string;
  inputs: InputLine[];
  outputs: OutputLine[];
  alloc_method: AllocMethod;
  charges?: ChargeLine[];
  notes?: string;
}

/** POST /mfg/unpacks body (UnpackInput). An empty labor_mode uses the company setting. */
export interface UnpackRequest {
  warehouse_id: string;
  date: string;
  item_id: string;
  qty: string;
  labor_mode?: 'loss' | 'spread';
  notes?: string;
}

/** engine.Result */
export interface TransformResult {
  id: string;
  doc_no: string;
  kind: string;
  journal_id: string;
  input_cost: string;
  charge_cost: string;
  output_cost: string;
  waste_cost: string;
  loss_cost: string;
  yield_pct: string;
  inputs: { item_id: string; lot_id: string; qty: string; qty2: string; unit_cost: string; cost: string }[];
  outputs: { item_id: string; lot_id: string; qty: string; qty2: string; is_waste: boolean; unit_cost: string; cost: string }[];
}

/** costing.CostingLine */
export interface CostingLine {
  item_id: string;
  name: string;
  /** As written on the recipe (for recipe_output_qty of the made item). */
  qty: string;
  uom: string;
  base_qty: string;
  unit_cost: string;
  cost: string;
  weight_g: string;
  is_packing: boolean;
  count_in_net_weight: boolean;
}

/** GET /mfg/items/{id}/costing-card */
export interface CostingCard {
  item_id: string;
  name: string;
  bom_id: string;
  lines: CostingLine[] | null;
  charges: { type: string; description: string; amount_per_unit: string; credit_role: string }[] | null;
  material_cost: string;
  charge_cost: string;
  unit_cost: string;
  net_weight_g: string;
  cost_per_kg: string;
  sale_price: string;
  margin: string;
  margin_pct: string;
  sale_price_per_kg: string;
  margin_per_kg: string;
  margin_pct_per_kg: string;
  current_avg_cost: string;
  qty_on_hand: string;
  value_on_hand: string;
  recipe_output_qty: string;
}

@Injectable({ providedIn: 'root' })
export class AssemblyApi {
  private readonly api = inject(ApiClient);

  /** The default recipe of an item with today's costs. Fails with code "no_recipe" when it has none. */
  costingCard(itemId: string): Observable<CostingCard> {
    return this.api.get<CostingCard>(`/mfg/items/${itemId}/costing-card`, undefined, { silent: true });
  }

  assemble(body: AssembleRequest, idempotencyKey: string): Observable<TransformResult> {
    return this.api.post<TransformResult>('/mfg/assemblies', clean(body), { silent: true, idempotencyKey });
  }

  mix(body: MixRequest, idempotencyKey: string): Observable<TransformResult> {
    return this.api.post<TransformResult>('/mfg/mixes', clean(body), { silent: true, idempotencyKey });
  }

  repack(body: RepackRequest, idempotencyKey: string): Observable<TransformResult> {
    return this.api.post<TransformResult>('/mfg/repacks', clean(body), { silent: true, idempotencyKey });
  }

  unpack(body: UnpackRequest, idempotencyKey: string): Observable<TransformResult> {
    return this.api.post<TransformResult>('/mfg/unpacks', clean(body), { silent: true, idempotencyKey });
  }

  breakBulk(body: BreakBulkRequest, idempotencyKey: string): Observable<TransformResult> {
    return this.api.post<TransformResult>('/mfg/break-bulks', clean(body), { silent: true, idempotencyKey });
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

/** Parts of a costing card scaled from the recipe quantity to `makeQty`, with their estimated cost. */
export function scaleCard(card: CostingCard, makeQty: DecimalLike): { name: string; qty: string; uom: string; cost: string }[] {
  const out = dec(card.recipe_output_qty);
  const factor = out.gt(0) ? dec(makeQty).div(out) : dec(0);
  return (card.lines ?? []).map((l) => ({
    name: l.name,
    qty: trimZeros(toFixed(mul(l.qty, factor), 6)),
    uom: l.uom,
    cost: toFixed(mul(l.cost, factor), 2),
  }));
}
