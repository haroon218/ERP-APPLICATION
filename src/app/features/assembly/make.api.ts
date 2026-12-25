import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { ItemRef } from '../../shared/data/lookup.api';
import { LineRow, newRowId } from '../../shared/ui/line-grid';
import { clean } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { dec, sum, toFixed } from '../../shared/util/decimal';
import { trimZeros, uomOf } from '../../shared/util/doc-lines';
import { ChargeLine, TransformResult } from './assembly.api';

/** The documents behind Make (mfg.TransformationSummary), recipes in every version, and the work order trace. */

/** Empty ids come as zeros. */
export const NIL_ID = '00000000-0000-0000-0000-000000000000';
export const hasId = (id: string | null | undefined): id is string => !!id && id !== NIL_ID;

export type MadeKind = 'assemble' | 'disassemble' | 'break_bulk' | 'mix' | 'repack' | 'work_order' | 'subcontract';

export const MADE_KINDS: { value: MadeKind; label: string }[] = [
  { value: 'assemble', label: 'Assembly' },
  { value: 'disassemble', label: 'Taken apart' },
  { value: 'break_bulk', label: 'Break bulk' },
  { value: 'mix', label: 'Mix' },
  { value: 'repack', label: 'Repack' },
  { value: 'work_order', label: 'Work order output' },
  { value: 'subcontract', label: 'Back from vendor' },
];

export function madeLabel(kind: string): string {
  return MADE_KINDS.find((k) => k.value === kind)?.label ?? kind;
}

/** mfg.TransformationSummary: the item is what was made, or what was taken apart. */
export interface MadeSummary {
  id: string;
  doc_no: string;
  date: string;
  kind: MadeKind;
  status: 'posted' | 'cancelled';
  warehouse_id: string;
  alloc_method: string;
  input_cost: string;
  charge_cost: string;
  output_cost: string;
  waste_cost: string;
  loss_cost: string;
  yield_pct: string;
  bom_id: string;
  work_order_id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  qty: string;
  notes: string;
  cancelled_at?: string | null;
}

export interface MadeLine {
  line_no: number;
  item_id: string;
  item_code: string;
  item_name: string;
  lot_id: string;
  lot_no: string;
  entered_qty: string;
  entered_uom: string;
  qty: string;
  qty2: string;
  unit_cost: string;
  cost: string;
  is_waste?: boolean;
}

export interface MadeDoc extends MadeSummary {
  journal_id: string;
  reversal_journal_id: string;
  ref_transformation_id: string;
  cancel_reason: string;
  inputs: MadeLine[] | null;
  outputs: MadeLine[] | null;
  charges: { type: string; description: string; amount: string }[] | null;
}

export interface MadeFilter {
  kind?: string | null;
  status?: string | null;
  item_id?: string | null;
  from?: string | null;
  to?: string | null;
}

/** Output of an order is corrected from the order, everything else can be cancelled while it is posted. */
export function canCancelMade(m: Pick<MadeSummary, 'kind' | 'status'>): boolean {
  return m.status === 'posted' && m.kind !== 'work_order' && m.kind !== 'subcontract';
}

/** POST /mfg/disassemblies: an item into the outputs of its disassembly recipe. */
export interface DisassembleRequest {
  warehouse_id: string;
  date: string;
  item_id: string;
  lot_id?: string;
  bom_id?: string;
  qty: string;
  charges?: ChargeLine[];
  notes?: string;
}

export type RecipeKind = 'assembly' | 'virtual' | 'disassembly' | 'recipe';
export type ByValue = 'none' | 'net_realisable' | 'manual' | 'share';

export const RECIPE_KINDS: { value: RecipeKind; label: string }[] = [
  { value: 'assembly', label: 'Made from parts' },
  { value: 'disassembly', label: 'Comes apart' },
  { value: 'virtual', label: 'Sold as a set' },
  { value: 'recipe', label: 'Made to order' },
];

export function recipeLabel(kind: string): string {
  return RECIPE_KINDS.find((k) => k.value === kind)?.label ?? kind;
}

/** What the lines of a recipe are: parts that go in, or pieces that come out. */
export function linesTitle(kind: RecipeKind): string {
  return kind === 'disassembly' ? 'Comes apart into' : 'Made from';
}

export const BY_VALUES: { value: ByValue; label: string }[] = [
  { value: 'none', label: 'At no cost: the main product carries all' },
  { value: 'net_realisable', label: 'At their sale price' },
  { value: 'manual', label: 'At a fixed value' },
  { value: 'share', label: 'Share the cost by sales value' },
];

export interface RecipeLine {
  id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  qty: string;
  uom: string;
  scrap_pct: string;
  is_packing: boolean;
  count_in_net_weight: boolean;
  qty2: string;
  substitute_of: string;
  is_byproduct: boolean;
  byproduct_value: string;
  potency_pct: string;
}

/** mfg.Bom: one version of a recipe. */
export interface Recipe {
  id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  code: string;
  version: number;
  kind: RecipeKind;
  output_qty: string;
  routing_id: string;
  is_default: boolean;
  is_active: boolean;
  lines: RecipeLine[] | null;
  substitutes: RecipeLine[] | null;
  byproducts: RecipeLine[] | null;
  charges: { type: string; description: string; amount_per_unit: string; credit_role?: string }[] | null;
  valid_from: string | null;
  valid_to: string | null;
  byproduct_method: ByValue;
  qc_required: boolean;
}

export interface RecipeLineInput {
  item_id: string;
  qty: string;
  uom?: string;
  scrap_pct?: string;
  is_packing?: boolean;
  not_in_net_weight?: boolean;
  qty2?: string;
  substitute_of_line?: number;
  is_byproduct?: boolean;
  byproduct_value?: string;
  potency_pct?: string;
}

export interface RecipeRequest {
  item_id: string;
  kind: RecipeKind;
  output_qty: string;
  routing_id?: string;
  lines: RecipeLineInput[];
  charges?: { type: string; description: string; amount_per_unit: string; credit_role?: string }[];
  valid_from?: string;
  byproduct_method?: ByValue;
  qc_required?: boolean;
}

export type RecipeRole = 'main' | 'packing' | 'by';

/** One line of the recipe form. What the form does not show (weight rule, second quantity, strength) is kept from the version it copies. */
export interface RecipeRow extends LineRow {
  item: ItemRef | null;
  qty: string;
  uom_id: string;
  scrap: string;
  role: RecipeRole;
  value: string;
  kept?: Pick<RecipeLine, 'id' | 'count_in_net_weight' | 'qty2' | 'potency_pct'>;
}

export const blankRecipeRow = (): RecipeRow => ({ _id: newRowId(), item: null, qty: '', uom_id: '', scrap: '', role: 'main', value: '' });

export interface RecipeForm {
  item: ItemRef | null;
  kind: 'assembly' | 'disassembly';
  output: string;
  method: ByValue;
  labor: string;
  from: string;
  qc: boolean;
  routingId: string | null;
}

export function recipeProblem(f: RecipeForm, rows: RecipeRow[]): string | null {
  if (!f.item) return f.kind === 'assembly' ? 'Choose the item that is made.' : 'Choose the item that is taken apart.';
  if (!dec(f.output || '0').gt(0)) return 'Say for how many the recipe is written.';
  const used = rows.filter((r) => r.item);
  if (!used.some((r) => r.role !== 'by')) return f.kind === 'assembly' ? 'Add at least one part.' : 'Add at least one main piece that comes out.';
  if (used.some((r) => !dec(r.qty || '0').gt(0))) return 'Every line needs a quantity.';
  if (used.some((r) => r.item!.id === f.item!.id)) return 'An item cannot be in its own recipe.';
  if (used.some((r) => r.scrap && (dec(r.scrap).lt(0) || dec(r.scrap).gte(100)))) return 'Scrap is a percentage below 100.';
  if (f.kind === 'disassembly' && f.method === 'share') return 'Pieces already share the cost by sales value. Choose another way to value the by-products.';
  return null;
}

/** POST /mfg/boms: the next version, which becomes the current one. `base` is the version it was copied from. */
export function recipeRequest(f: RecipeForm, rows: RecipeRow[], base: Recipe | null): RecipeRequest {
  const used = rows.filter((r) => r.item);
  const by = used.some((r) => r.role === 'by');
  const lines = used.map<RecipeLineInput>((r) => ({
    item_id: r.item!.id,
    qty: r.qty,
    uom: uomOf(r.item, r.uom_id)?.code || r.item!.base_uom_code || undefined,
    scrap_pct: dec(r.scrap || '0').gt(0) ? r.scrap : undefined,
    is_packing: r.role === 'packing' || undefined,
    is_byproduct: r.role === 'by' || undefined,
    byproduct_value: r.role === 'by' && f.method === 'manual' && r.value ? r.value : undefined,
    not_in_net_weight: r.kept && !r.kept.count_in_net_weight ? true : undefined,
    qty2: r.kept && dec(r.kept.qty2 || '0').gt(0) ? r.kept.qty2 : undefined,
    potency_pct: r.role !== 'by' && r.kept && dec(r.kept.potency_pct || '0').gt(0) ? r.kept.potency_pct : undefined,
  }));
  for (const s of base?.substitutes ?? []) {
    const line = used.findIndex((r) => r.kept?.id === s.substitute_of);
    if (line >= 0) lines.push({ item_id: s.item_id, qty: s.qty, uom: s.uom || undefined, substitute_of_line: line + 1 });
  }
  const others = (base?.charges ?? []).filter((c) => c.type !== 'labor');
  const charges = [...(dec(f.labor || '0').gt(0) ? [{ type: 'labor', description: 'Labour', amount_per_unit: f.labor }] : []), ...others];
  return {
    item_id: f.item!.id,
    kind: f.kind,
    output_qty: f.output,
    routing_id: f.kind === 'assembly' ? (f.routingId ?? undefined) : undefined,
    lines,
    charges: charges.length ? charges : undefined,
    valid_from: f.from ? rfc3339(f.from) : undefined,
    byproduct_method: by ? f.method : undefined,
    qc_required: (f.kind === 'assembly' && f.qc) || undefined,
  };
}

/** The labour of a recipe for one unit. */
export function recipeLabor(r: Pick<Recipe, 'charges'>): string {
  const l = (r.charges ?? []).filter((c) => c.type === 'labor').map((c) => c.amount_per_unit);
  return l.length ? trimZeros(toFixed(sum(l), 4)) : '';
}

/** What a disassembly recipe gives for a quantity. */
export function piecesFor(r: Recipe, qty: string): { id: string; name: string; code: string; qty: string; uom: string; by: boolean }[] {
  const out = dec(r.output_qty || '1');
  const factor = out.gt(0) ? dec(qty || '0').div(out) : dec(0);
  return [...(r.lines ?? []), ...(r.byproducts ?? [])].map((l) => ({ id: l.item_id, name: l.item_name, code: l.item_code, qty: trimZeros(toFixed(dec(l.qty).times(factor), 6)), uom: l.uom, by: l.is_byproduct }));
}

export interface TraceLot {
  item_id: string;
  item_name: string;
  lot_id: string;
  lot_no: string;
  qty: string;
  cost: string;
  transformation_id?: string;
  doc_no?: string;
  date?: string | null;
}

export interface LotReceipt {
  move_type: string;
  source_type: string;
  source_id: string;
  date: string;
  qty: string;
  value: string;
  party_id: string | null;
  party_name: string;
}

/** What a work order made, the lots that went in and where each of them came from. */
export interface WorkOrderTrace {
  work_order_id: string;
  doc_no: string;
  outputs: TraceLot[] | null;
  materials: (TraceLot & { made_from: TraceLot[] | null; receipts: LotReceipt[] | null })[] | null;
}

@Injectable({ providedIn: 'root' })
export class MakeApi {
  private readonly api = inject(ApiClient);

  history(f: MadeFilter, cursor: string | null, limit = 50): Observable<Page<MadeSummary>> {
    return this.api.list<MadeSummary>('/mfg/transformations', { kind: f.kind, status: f.status, item_id: f.item_id, from: f.from, to: f.to, cursor, limit }, { silent: true });
  }

  /** What can be used of an item in one warehouse, in its base unit. */
  inStock(itemId: string, warehouseId: string): Observable<string> {
    return this.api
      .get<{ items: { warehouse_id: string; state: string; qty: string; reserved: string }[] | null }>(`/inventory/stock/${itemId}`, undefined, { silent: true })
      .pipe(map((r) => sum((r.items ?? []).filter((x) => x.warehouse_id === warehouseId && x.state === 'available').map((x) => x.qty)).toString()));
  }

  made(id: string): Observable<MadeDoc> {
    return this.api.get<MadeDoc>(`/mfg/transformations/${id}`, undefined, { silent: true });
  }

  cancel(id: string, date: string, reason: string, idempotencyKey: string): Observable<unknown> {
    return this.api.post(`/mfg/transformations/${id}/cancel`, { date: rfc3339(date), reason }, { silent: true, idempotencyKey });
  }

  disassemble(body: DisassembleRequest, idempotencyKey: string): Observable<TransformResult> {
    return this.api.post<TransformResult>('/mfg/disassemblies', clean(body), { silent: true, idempotencyKey });
  }

  recipes(f: { status?: string | null; kind?: string | null; item_id?: string | null }, cursor: string | null, limit = 50): Observable<Page<Recipe>> {
    return this.api.list<Recipe>('/mfg/boms', { status: f.status, kind: f.kind, item_id: f.item_id, cursor, limit }, { silent: true });
  }

  recipe(id: string): Observable<Recipe> {
    return this.api.get<Recipe>(`/mfg/boms/${id}`, undefined, { silent: true });
  }

  saveRecipe(body: RecipeRequest, idempotencyKey: string): Observable<Recipe> {
    return this.api.post<Recipe>('/mfg/boms', clean(body), { silent: true, idempotencyKey });
  }

  workOrderTrace(id: string): Observable<WorkOrderTrace> {
    return this.api.get<WorkOrderTrace>(`/mfg/work-orders/${id}/trace`, undefined, { silent: true });
  }
}
