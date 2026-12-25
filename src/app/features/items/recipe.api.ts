import { Injectable, inject } from '@angular/core';
import { Observable, map, of, switchMap } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { ItemRef } from '../../shared/data/lookup.api';
import { LineRow, newRowId } from '../../shared/ui/line-grid';
import { dec, sum, toFixed } from '../../shared/util/decimal';

/** A recipe line as GET /mfg/boms/{id} sends it (mfg.BomLine). */
export interface BomLine {
  id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  qty: string;
  uom: string;
  is_packing: boolean;
  /** Lost in preparing (peel, bone, trimming), on top of the quantity. */
  scrap_pct?: string;
  /** Process formulas (X9): the strength the quantity is quoted at; "0" = taken as it is. */
  potency_pct?: string;
}

export interface BomCharge {
  type: string;
  description: string;
  amount_per_unit: string;
}

/** mfg.Bom: one version of an item's recipe. */
export interface Bom {
  id: string;
  item_id: string;
  code: string;
  version: number;
  kind: 'assembly' | 'virtual' | 'disassembly' | 'recipe';
  output_qty: string;
  is_default: boolean;
  is_active: boolean;
  /** Manufacturing (X8): the routing work orders follow, and whether their output waits for QC. */
  routing_id?: string | null;
  qc_required?: boolean;
  lines: BomLine[] | null;
  charges: BomCharge[] | null;
  /** Process formulas (X9): what also comes out of a batch, and how it is valued. */
  byproducts?: BomLine[] | null;
  byproduct_method?: ByproductMethod;
}

/** How by-products are valued: at no cost, at their sale price, or sharing the cost by sales value (co-products). */
export type ByproductMethod = 'none' | 'net_realisable' | 'manual' | 'share';

/** POST /mfg/boms: a new version that becomes the default. */
export interface BomRequest {
  item_id: string;
  kind: 'assembly' | 'virtual';
  output_qty: string;
  lines: { item_id: string; qty: string; uom?: string; is_packing?: boolean; scrap_pct?: string; potency_pct?: string; is_byproduct?: boolean }[];
  byproduct_method?: ByproductMethod;
  charges?: { type: string; description: string; amount_per_unit: string }[];
  routing_id?: string;
  qc_required?: boolean;
}

/** One part in the recipe editor. */
export interface PartRow extends LineRow {
  item: ItemRef | null;
  qty: string;
  /** The unit the quantity is written in (150 g of a part stocked in kg); empty = the part's own unit. */
  unit?: string;
  /** Lost in preparing, in percent. */
  waste?: string;
  packing: 'no' | 'yes';
  /** Process formulas (X9): the strength the quantity is quoted at, in percent. */
  strength?: string;
}

export const blankPart = (): PartRow => ({ _id: newRowId(), item: null, qty: '1', packing: 'no' });

/** Small units a recipe is written in, by the unit the part is stocked in: how many of the stock unit one is. */
const SMALL: Record<string, Record<string, string>> = { kg: { g: '0.001' }, l: { ml: '0.001' }, g: { kg: '1000' }, ml: { l: '1000' } };

/** The units a part can be written in, its own unit first. */
export function partUnits(item: ItemRef | null): { value: string; label: string; factor: string }[] {
  if (!item) return [];
  const own = item.base_uom_code;
  const list = [{ value: own, label: own, factor: '1' }];
  for (const [code, factor] of Object.entries(SMALL[own] ?? {})) list.push({ value: code, label: code, factor });
  for (const u of item.uoms ?? []) if (!list.some((x) => x.value === u.code)) list.push({ value: u.code, label: u.code, factor: u.factor });
  return list;
}

/** What one line costs: quantity in the part's own unit, waste included, at its last cost. */
export function partCost(r: PartRow): string {
  if (!r.item || r.qty === '') return '0';
  const factor = partUnits(r.item).find((u) => u.value === r.unit)?.factor ?? '1';
  return dec(r.qty).times(dec(factor)).times(dec(r.waste || '0').plus(100)).div(100).times(dec(r.item.last_cost || '0')).toString();
}

/** Process formulas (X9): one thing that also comes out of a batch. */
export interface ByRow extends LineRow {
  item: ItemRef | null;
  qty: string;
}

export const blankBy = (): ByRow => ({ _id: newRowId(), item: null, qty: '' });

/** A kit is made and kept in stock (assembly recipe); a combo is only a bundle sold together (virtual recipe). */
export function recipeKind(itemType: string): 'assembly' | 'virtual' | null {
  if (itemType === 'kit') return 'assembly';
  if (itemType === 'combo') return 'virtual';
  return null;
}

/** The POST /mfg/boms body: the parts of `makes` units of the item (one, unless said). Labor is a kit cost only: a combo is not made. */
export function recipeBody(
  itemId: string,
  itemType: string,
  rows: PartRow[],
  laborPerUnit: string,
  make: { makes?: string; routingId?: string | null; qc?: boolean; byproducts?: ByRow[]; method?: ByproductMethod } = {},
): BomRequest {
  const kind = recipeKind(itemType) ?? 'assembly';
  const labor = kind === 'assembly' && dec(laborPerUnit).gt(0) ? toFixed(laborPerUnit, 4) : '';
  // By-products and strengths belong to a made item's formula, never to a combo.
  const by = kind === 'assembly' ? (make.byproducts ?? []).filter((b) => b.item && dec(b.qty || '0').gt(0)) : [];
  return {
    item_id: itemId,
    kind,
    output_qty: dec(make.makes || '0').gt(0) ? make.makes! : '1',
    lines: [
      ...rows
        .filter((r) => r.item && r.qty !== '')
        .map((r) => ({
          item_id: r.item!.id,
          qty: r.qty,
          uom: r.unit || r.item!.base_uom_code || undefined,
          scrap_pct: dec(r.waste || '0').gt(0) ? r.waste : undefined,
          is_packing: r.packing === 'yes' || undefined,
          potency_pct: kind === 'assembly' && dec(r.strength || '0').gt(0) ? r.strength : undefined,
        })),
      ...by.map((b) => ({ item_id: b.item!.id, qty: b.qty, uom: b.item!.base_uom_code || undefined, is_byproduct: true })),
    ],
    byproduct_method: by.length ? (make.method ?? 'none') : undefined,
    charges: labor ? [{ type: 'labor', description: 'Labor', amount_per_unit: labor }] : undefined,
    routing_id: kind === 'assembly' && make.routingId ? make.routingId : undefined,
    qc_required: kind === 'assembly' && make.qc ? true : undefined,
  };
}

/** Estimated cost of one unit from the parts' last cost, and the margin at the sale price. */
export function recipeCost(rows: PartRow[], laborPerUnit: string, salePrice: string, makes = '1'): { parts: string; total: string; margin: string; marginPct: string } {
  const parts = sum(rows.map(partCost)).div(dec(makes || '0').gt(0) ? dec(makes) : 1);
  const total = parts.plus(dec(laborPerUnit || '0'));
  const price = dec(salePrice || '0');
  const margin = price.minus(total);
  return {
    parts: toFixed(parts, 2),
    total: toFixed(total, 2),
    margin: toFixed(margin, 2),
    marginPct: price.gt(0) ? toFixed(margin.div(price).times(100), 1) : '',
  };
}

/** The labor per unit of a recipe (all labor charges added up). */
export function laborOf(bom: Bom | null): string {
  const list = (bom?.charges ?? []).filter((c) => c.type === 'labor');
  return list.length ? toFixed(sum(list.map((c) => c.amount_per_unit)), 2) : '';
}

@Injectable({ providedIn: 'root' })
export class RecipeApi {
  private readonly api = inject(ApiClient);

  /** The item's default recipe with its lines, or null when it has none. */
  current(itemId: string): Observable<Bom | null> {
    return this.api.list<Bom>('/mfg/boms', { item_id: itemId, limit: 50 }, { silent: true }).pipe(
      map((p) => p.data.find((b) => b.is_default && b.is_active) ?? p.data.find((b) => b.is_default) ?? null),
      switchMap((b) => (b ? this.api.get<Bom>(`/mfg/boms/${b.id}`, undefined, { silent: true }) : of(null))),
    );
  }

  /** What a dish costs at today's stock cost: a dish has no stock cost of its own. */
  dishCost(itemId: string): Observable<string> {
    return this.api.get<{ unit_cost: string }>(`/mfg/items/${itemId}/costing-card`, undefined, { silent: true }).pipe(map((c) => c.unit_cost));
  }

  save(body: BomRequest): Observable<Bom> {
    return this.api.post<Bom>('/mfg/boms', body, { silent: true });
  }
}
