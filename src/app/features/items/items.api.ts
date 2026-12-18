import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Page, ReportPage } from '../../core/http/api-client';
import { dec } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';

/**
 * Item as GET /inventory/items and GET /inventory/items/{id} return it (backend `ItemDetail`).
 * Money and quantity are strings.
 */
export interface ItemDetail {
  /** The company's own fields (Settings → Extra Fields). */
  custom?: Record<string, unknown> | null;
  id: string;
  code: string;
  name: string;
  item_type: string;
  category_id?: string | null;
  brand_id?: string | null;
  base_uom_id: string;
  base_uom: string;
  tracking?: string;
  has_expiry?: boolean;
  /** Each batch keeps its own cost (lot items, Scenario 3c). */
  cost_by_lot?: boolean;
  /** The item's own cost method; null or empty = the company setting. */
  valuation_method?: string | null;
  last_cost: string;
  sale_price: string;
  reorder_level?: string | null;
  /** qty_only, or dual when count and weight are both kept. */
  track_mode?: string;
  /** Dual-unit items: the second unit and how much of it one base unit usually is. */
  secondary_uom_id?: string | null;
  std_qty2_per_qty?: string | null;
  /** Advanced sections switched on for this item, e.g. { "lot": true }. */
  features?: Record<string, boolean> | null;
  /** Set on a size/colour variant: the item it was made from. */
  template_id?: string | null;
  /** Apparel (X6): a variant takes its style's. */
  season?: string | null;
  collection?: string | null;
  /** Bakery (X4): days a batch sells, the day it is made included; null = none. */
  shelf_life_days?: number | null;
  status: string;
  version: number;
  /** Not in the item record today; shown when a stock-aware list sends it. */
  on_hand?: string;
}

export type ItemRow = ItemDetail;

/** POST /inventory/items/{id}/variants. Overrides are keyed by the combination, e.g. "M/Black". */
export interface VariantInput {
  axes: { attribute: string; values: string[] }[];
  overrides: Record<string, { code?: string; barcode?: string; sale_price?: string }>;
}

/** One field the item form can show. `key` is the property sent to the API. */
export interface FormField {
  key: string;
  label: string;
  type: 'text' | 'decimal' | 'select' | 'bool';
  required?: boolean;
  precision?: number;
  hint?: string;
  options?: { value: string; label: string }[];
  /** Fixed once the item exists (unit, opening cost, barcode go through their own flows). */
  createOnly?: boolean;
}

export interface FormSection {
  id: string;
  title: string;
  fields: FormField[];
  /** Advanced sections are set up through their own options; the form lists what they cover. */
  note?: string;
}

export interface FeatureOption {
  key: string;
  label: string;
  description: string;
  enabled: boolean;
}

/** What the item form shows: progressive disclosure, driven by the server. */
export interface ItemFormSchema {
  sections: FormSection[];
  /** Advanced options that can be switched on for an existing item. */
  available_features: FeatureOption[];
}

/** GET /inventory/items/{id}/form-schema: section keys and the field keys in each. */
export interface WireFormSchema {
  sections: { key: string; fields: string[] }[];
}

export type ItemValues = Record<string, string | boolean | null>;

/** POST /inventory/items — the simple form. Empty values are left out. */
export interface CreateItemRequest {
  name: string;
  /** stockable (default), kit, combo or service. */
  item_type?: string;
  unit: string;
  sale_price: string;
  barcode?: string;
  cost_price?: string;
  category_id?: string;
  reorder_level?: string;
}

/** GET/PUT /inventory/items/{id}/pharma (ADR-0048). */
export interface ItemPharma {
  item_id?: string;
  generic_name: string;
  strength: string;
  dosage_form: string;
  schedule: 'otc' | 'prescription' | 'controlled' | string;
  drap_reg_no: string;
  /** Printed retail price per base unit; null = no cap. */
  mrp: string | null;
}

/** Why the drug details cannot be saved, or '' when they can. */
export function pharmaProblem(p: ItemPharma): string {
  if (p.mrp && !(Number(p.mrp) > 0)) return 'MRP must be more than zero.';
  return '';
}

/** GET /inventory/items/{id}/uoms row: 1 uom = factor base units. */
export interface ItemUomRow {
  id: string;
  uom_id: string;
  uom: string;
  factor: string;
  purchase_default: boolean;
  sales_default: boolean;
  sale_price: string | null;
}

/** PUT /inventory/items/{id}/uoms: adds a unit or changes it (the factor is fixed once the item has moved). */
export interface ItemUomInput {
  uom: string;
  factor: string;
  purchase_default: boolean;
  sales_default: boolean;
  /** Empty or zero = the base price times the factor. */
  sale_price?: string;
}

/** Options of the dual-unit feature (count and weight). */
export interface DualUnitInput {
  secondary_uom: string;
  std_qty2_per_qty: string;
}

/** PATCH /inventory/items/{id} — the fields the simple form can change. */
export interface ItemPatch {
  version: number;
  brand_id?: string;
  name?: string;
  sale_price?: string;
  category_id?: string | null;
  /** The reorder report lists the item when stock falls to this level. */
  reorder_level?: string;
  /** '' = back to the company setting. Refused while the item holds stock. */
  valuation_method?: string;
  /** '' clears; a style's change goes to its variants (X6). */
  season?: string;
  collection?: string;
  /** Bakery (X4): days a batch sells; 0 clears. */
  shelf_life_days?: number;
}

/** GET /inventory/items/{id}/variant-grid (X6): sizes × colours with stock. */
/** An item suggested with another at the till (inventory.Accessory). */
export interface Accessory {
  id: string;
  code: string;
  name: string;
  sale_price: string;
}

export interface VariantGrid {
  row_axis: string;
  col_axis: string;
  rows: string[];
  cols: string[];
  cells: { item_id: string; code: string; barcode: string; sale_price: string; on_hand: string; row: string; col: string }[];
  row_totals: string[] | null;
  col_totals: string[] | null;
  total: string;
}

/**
 * GET /reports/stock row (reports StockRow): one item in one warehouse and lot.
 * avg_cost and value are null without inventory.cost.view.
 */
export interface StockRow {
  item_id: string;
  code: string;
  name: string;
  warehouse_id: string;
  warehouse_code: string;
  warehouse_name: string;
  lot_id: string | null;
  lot_no: string | null;
  expiry_date: string | null;
  base_uom_code: string;
  secondary_uom_code: string | null;
  qty: string;
  qty2: string;
  reserved: string;
  /** "9 Bag + 15.5 kg" style text built by the server from the item's units. */
  qty_display: string;
  avg_cost: string | null;
  value: string | null;
  reorder_level: string | null;
  /** Item level, all warehouses. */
  available: string;
  below_reorder: boolean;
}

/** Grand totals of the stock report (first page only). value is null without inventory.cost.view. */
export interface StockTotals {
  rows: number;
  value: string | null;
}

/** Filters of GET /reports/stock. */
export interface StockFilter {
  q: string;
  warehouse_id: string | null;
  category_id: string | null;
  below_reorder: boolean;
  show_zero: boolean;
}

/** Query of the stock report: empty filters left out. */
export function stockQuery(f: StockFilter): Record<string, string | boolean | null> {
  return {
    q: f.q.trim() || null,
    warehouse_id: f.warehouse_id || null,
    category_id: f.category_id || null,
    below_reorder: f.below_reorder || null,
    show_zero: f.show_zero || null,
  };
}

/** Level badge of a stock row: Low at or below the reorder level, OK above it, nothing without a level. */
export function reorderState(r: Pick<StockRow, 'below_reorder' | 'reorder_level'>): {
  label: string;
  tone: 'warning' | 'success' | 'neutral';
} {
  if (r.below_reorder) return { label: 'Low', tone: 'warning' };
  return r.reorder_level !== null && r.reorder_level !== undefined && dec(r.reorder_level).gt(0)
    ? { label: 'OK', tone: 'success' }
    : { label: '', tone: 'neutral' };
}

/** One line of the item story (reports StoryLine). */
export interface StoryLine {
  date: string;
  doc_type: string;
  doc_id: string;
  doc_no: string;
  party_name: string | null;
  description: string;
  lot_no?: string | null;
  qty: string;
  uom: string;
  /** null without inventory.cost.view on cost sections. */
  unit_price: string | null;
  amount: string;
  /** Sold and returned lines: null (or left out) without inventory.cost.view. */
  cost?: string | null;
  /** Sold and returned lines: null (or left out) without sales.profit.view. */
  profit?: string | null;
}

/** Totals of the item story. Cost figures are sent as 0 when the caller may not see them. */
export interface StoryTotals {
  bought_qty: string;
  bought_value: string;
  made_qty: string;
  made_value: string;
  sold_qty: string;
  revenue: string;
  cost_of_sales: string;
  profit: string;
  left_qty: string;
  left_value: string;
  qty_in: string;
  qty_out: string;
  on_hand: string;
  value: string;
  avg_cost: string;
  cogs: string;
}

/** GET /reports/items/{id}/story: where the item came from, what it was made of, where it went. */
export interface ItemStory {
  item: { id: string; code: string; name: string; base_uom_code: string };
  from?: string;
  to?: string;
  bought: StoryLine[] | null;
  made: StoryLine[] | null;
  used_in: StoryLine[] | null;
  sold: StoryLine[] | null;
  returned: StoryLine[] | null;
  adjusted: StoryLine[] | null;
  components_bought: StoryLine[] | null;
  totals: StoryTotals;
}

export type StorySectionKey =
  'bought' | 'made' | 'components_bought' | 'used_in' | 'sold' | 'returned' | 'adjusted';

/** Story sections in reading order: where it came from, then where it went. */
export const STORY_SECTIONS: { key: StorySectionKey; title: string; sale: boolean }[] = [
  { key: 'bought', title: 'Bought', sale: false },
  { key: 'made', title: 'Made here', sale: false },
  { key: 'components_bought', title: 'Where its parts were bought', sale: false },
  { key: 'used_in', title: 'Used to make other items', sale: false },
  { key: 'sold', title: 'Sold', sale: true },
  { key: 'returned', title: 'Returned by customers', sale: true },
  { key: 'adjusted', title: 'Adjustments, counts and write-offs', sale: false },
];

/** The sections of a story that have lines. */
export function storySections(
  st: ItemStory | null,
): { key: StorySectionKey; title: string; sale: boolean; lines: StoryLine[] }[] {
  if (!st) return [];
  return STORY_SECTIONS.map((s) => ({ ...s, lines: st[s.key] ?? [] })).filter(
    (s) => s.lines.length > 0,
  );
}

/** GET /inventory/stock/{item_id} row: stock of one item by warehouse, lot and state. */
export interface StockDetailRow {
  warehouse_id: string;
  warehouse: string;
  lot_id: string;
  lot_no: string | null;
  expiry_date: string | null;
  state: string;
  qty: string;
  qty2: string;
  reserved: string;
  value: string;
  display: string;
  in_unit: string;
}

/** GET /inventory/stock-moves row (the stock ledger, with running balance). */
export interface StockMove {
  seq: number;
  id: string;
  move_date: string;
  posted_at: string;
  move_type: string;
  source_type: string;
  source_id: string;
  warehouse_id: string;
  lot_id: string;
  state: string;
  qty: string;
  qty2: string;
  unit_cost: string;
  value: string;
  balance: string;
  balance_value: string;
}

@Injectable({ providedIn: 'root' })
export class ItemsApi {
  private readonly api = inject(ApiClient);

  /** A pharmacy item's drug details; an item without any comes back as empty OTC details. */
  pharma(id: string): Observable<ItemPharma> {
    return this.api.get<ItemPharma>(`/inventory/items/${id}/pharma`, undefined, { silent: true });
  }

  savePharma(id: string, p: ItemPharma): Observable<ItemPharma> {
    const body = {
      generic_name: p.generic_name,
      strength: p.strength,
      dosage_form: p.dosage_form,
      schedule: p.schedule,
      drap_reg_no: p.drap_reg_no,
      mrp: p.mrp || null,
    };
    return this.api.put<ItemPharma>(`/inventory/items/${id}/pharma`, body, { silent: true });
  }

  /** Items in name order (the API's only order). */
  list(q: string, cursor: string | null): Observable<Page<ItemRow>> {
    return this.api.list<ItemRow>('/inventory/items', { q, cursor, limit: 50 }, { silent: true });
  }

  get(id: string): Observable<ItemDetail> {
    return this.api.get<ItemDetail>(`/inventory/items/${id}`, undefined, { silent: true });
  }

  formSchema(id: string): Observable<WireFormSchema> {
    return this.api.get<WireFormSchema>(`/inventory/items/${id}/form-schema`, undefined, {
      silent: true,
    });
  }

  /** opts.cost_by_lot goes with the lot feature (each batch keeps its own cost). */
  setFeature(
    id: string,
    feature: string,
    on: boolean,
    opts: { cost_by_lot?: boolean } | DualUnitInput = {},
  ): Observable<ItemDetail> {
    return this.api.put<ItemDetail>(
      `/inventory/items/${id}/features/${feature}`,
      { on, ...opts },
      { silent: true },
    );
  }

  /** Sizes and colours made from this item. */
  variants(id: string): Observable<ItemDetail[]> {
    return this.api
      .get<{ items: ItemDetail[] | null }>(`/inventory/items/${id}/variants`, undefined, {
        silent: true,
      })
      .pipe(map((r) => r.items ?? []));
  }

  /** Makes the missing combinations; answers with all the variants. */
  /** Items the till suggests with this one (X7). */
  accessories(id: string): Observable<Accessory[]> {
    return this.api.get<{ items: Accessory[] | null }>(`/inventory/items/${id}/accessories`, undefined, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  setAccessories(id: string, accessoryIds: string[]): Observable<Accessory[]> {
    return this.api
      .put<{ items: Accessory[] | null }>(`/inventory/items/${id}/accessories`, { accessory_ids: accessoryIds }, { silent: true })
      .pipe(map((r) => r.items ?? []));
  }

  variantGrid(id: string): Observable<VariantGrid> {
    return this.api.get<VariantGrid>(`/inventory/items/${id}/variant-grid`, undefined, { silent: true });
  }

  makeVariants(id: string, body: VariantInput): Observable<ItemDetail[]> {
    return this.api
      .post<{ items: ItemDetail[] | null }>(`/inventory/items/${id}/variants`, body, {
        silent: true,
      })
      .pipe(map((r) => r.items ?? []));
  }

  /** The item's other units, largest first. */
  units(id: string): Observable<ItemUomRow[]> {
    return this.api
      .get<{ items: ItemUomRow[] | null }>(`/inventory/items/${id}/uoms`, undefined, {
        silent: true,
      })
      .pipe(map((r) => r.items ?? []));
  }

  /** Adds or changes a unit; answers with all the item's units. */
  setUnit(id: string, body: ItemUomInput): Observable<ItemUomRow[]> {
    return this.api
      .put<{ items: ItemUomRow[] | null }>(`/inventory/items/${id}/uoms`, body, { silent: true })
      .pipe(map((r) => r.items ?? []));
  }

  removeUnit(id: string, uom: string): Observable<void> {
    return this.api.delete<void>(`/inventory/items/${id}/uoms/${encodeURIComponent(uom)}`, {
      silent: true,
    });
  }

  create(body: CreateItemRequest): Observable<ItemDetail> {
    return this.api.post<ItemDetail>('/inventory/items', body, { silent: true });
  }

  update(id: string, patch: ItemPatch): Observable<ItemDetail> {
    return this.api.patch<ItemDetail>(`/inventory/items/${id}`, patch, { silent: true });
  }

  /** Stock on hand report (needs reports.inventory.view). Totals come with the first page. */
  stock(f: StockFilter, cursor: string | null): Observable<ReportPage<StockRow, StockTotals>> {
    return this.api.report<StockRow, StockTotals>(
      '/reports/stock',
      { ...stockQuery(f), cursor, limit: 100 },
      { silent: true },
    );
  }

  /** The whole stock report as CSV (needs reports.export too). */
  stockCsv(f: StockFilter): Observable<string> {
    return this.api.text('/reports/stock', { ...stockQuery(f), format: 'csv' });
  }

  /** Item story (needs reports.inventory.view). Dates are YYYY-MM-DD; empty means all time. */
  story(
    itemId: string,
    from: string,
    to: string,
    lotId: string | null = null,
  ): Observable<ItemStory> {
    return this.api.get<ItemStory>(
      `/reports/items/${itemId}/story`,
      { from: from || null, to: to || null, lot_id: lotId },
      { silent: true },
    );
  }

  stockDetail(itemId: string): Observable<StockDetailRow[]> {
    return this.api
      .list<StockDetailRow>(`/inventory/stock/${itemId}`, undefined, { silent: true })
      .pipe(map((p) => p.data));
  }

  moves(itemId: string, cursor: string | null): Observable<Page<StockMove>> {
    return this.api.list<StockMove>(
      '/inventory/stock-moves',
      { item_id: itemId, cursor, limit: 100 },
      { silent: true },
    );
  }
}

type Options = { value: string; label: string }[];

/** The six simple fields (spec Scenario 0). Keys are the API's field keys. */
/**
 * Kinds of item the New Item screen offers, outside the six simple fields (docs/22 §4: a simple item needs
 * only those). Stock item is preselected. Raw materials and finished goods come with manufacturing.
 */
export const ITEM_TYPES: Options = [
  { value: 'stockable', label: 'Stock item' },
  { value: 'kit', label: 'Kit (made from parts, kept in stock)' },
  { value: 'combo', label: 'Combo (parts sold together, no stock of its own)' },
  { value: 'service', label: 'Service (no stock)' },
];

function basicFields(units: Options, categories: Options): Record<string, FormField> {
  return {
    name: { key: 'name', label: 'Name', type: 'text', required: true },
    barcode: {
      key: 'barcode',
      label: 'Barcode',
      type: 'text',
      hint: 'Scan or type. Leave empty if the item has none.',
      createOnly: true,
    },
    unit: {
      key: 'unit',
      label: 'Unit',
      type: 'select',
      required: true,
      options: units,
      createOnly: true,
    },
    cost_price: {
      key: 'cost_price',
      label: 'Cost price',
      type: 'decimal',
      precision: 2,
      createOnly: true,
      hint: 'Later purchases update the cost.',
    },
    sale_price: {
      key: 'sale_price',
      label: 'Sale price',
      type: 'decimal',
      precision: 2,
      required: true,
    },
    category: { key: 'category_id', label: 'Category', type: 'select', options: categories },
    reorder_level: {
      key: 'reorder_level',
      label: 'Reorder level',
      type: 'decimal',
      precision: 3,
      hint: 'The reorder report lists the item when stock falls to this. Empty = no alert.',
    },
    shelf_life_days: {
      key: 'shelf_life_days',
      label: 'Shelf life (days)',
      type: 'decimal',
      precision: 0,
      hint: 'Days a batch can be sold, the day it is made included: 1 = sell the same day. Empty = keeps.',
    },
  };
}

/** Industries whose made items go stale, so the item screen shows the shelf life (X4). */
export const SHELF_LIFE_INDUSTRIES = ['bakery', 'restaurant'];

/** Advanced sections the API can switch on per item, in the order the form shows them. */
export const ITEM_FEATURES: Omit<FeatureOption, 'enabled'>[] = [
  {
    key: 'multi_unit',
    label: 'More than one unit',
    description: 'Buy in bags or cartons, sell in kg or pieces.',
  },
  {
    key: 'lot',
    label: 'Batches (lots)',
    description: 'Track each batch, optionally with its own cost.',
  },
  {
    key: 'expiry',
    label: 'Expiry dates',
    description: 'Warn before stock expires; sell oldest first.',
  },
  {
    key: 'serial',
    label: 'Serial numbers',
    description: 'One number per piece, e.g. phones and machines.',
  },
  {
    key: 'dual_unit',
    label: 'Count and weight',
    description: 'Keep both, e.g. pieces and kg of fish.',
  },
  {
    key: 'recipe',
    label: 'Made from other items',
    description: 'A recipe for assembly and its costing.',
  },
  {
    key: 'variants',
    label: 'Sizes and colours',
    description: 'Each size and colour gets its own code, barcode, price and stock.',
  },
  { key: 'bins', label: 'Shelf locations', description: 'A default bin in the warehouse.' },
];

const FIELD_LABELS: Record<string, string> = {
  alternate_units: 'other units',
  purchase_unit: 'purchase unit',
  sales_unit: 'sales unit',
  lot_tracking: 'batch tracking',
  cost_by_lot: 'cost by batch',
  expiry: 'expiry',
  shelf_life_days: 'shelf life',
  serial_tracking: 'serial numbers',
  secondary_unit: 'second unit',
  standard_conversion: 'standard conversion',
  count_method: 'count method',
  recipe: 'recipe',
  charges: 'charges',
  variant_attributes: 'variant attributes',
  default_bin: 'default bin',
};

/**
 * What an advanced section does, shown in its card. Sections with an editor of their own (other units,
 * count and weight) get one below the text; costing by batch lives in the Costing card.
 */
export const SECTION_TEXT: Record<string, string> = {
  multi_unit:
    'Units the item is bought or sold in besides its base unit. Stock is always kept in the base unit.',
  lot: 'Each purchase records a batch number. Sales and transfers take stock from a batch, and stock reports show each batch.',
  expiry:
    'Each batch has an expiry date, entered when it is bought. Stock reports show it next to the batch.',
  serial:
    'Each piece has its own serial number, entered when it is bought and picked when it is sold.',
  dual_unit:
    'Stock is kept in two units at once, e.g. pieces and kg of fish. Each purchase records both.',
};

/** Advanced sections the item form edits in place. */
export const SECTION_EDITORS = new Set(['multi_unit', 'dual_unit']);

/** The simple form for a new item: name, barcode, unit, cost price, sale price, category, reorder level (Scenario 0). */
export function simpleItemSchema(units: Options, categories: Options): ItemFormSchema {
  const f = basicFields(units, categories);
  return {
    sections: [
      {
        id: 'basic',
        title: 'Item',
        fields: [
          f['name'],
          f['barcode'],
          f['unit'],
          f['cost_price'],
          f['sale_price'],
          f['category'],
          f['reorder_level'],
        ],
      },
    ],
    available_features: [],
  };
}

/** Builds the form from the server's section and field keys. Unknown basic keys are shown as text. */
export function toFormSchema(
  wire: WireFormSchema,
  units: Options,
  categories: Options,
  features: Record<string, boolean> | null | undefined,
  extraBasic: string[] = [],
): ItemFormSchema {
  const basic = basicFields(units, categories);
  const titles = new Map(ITEM_FEATURES.map((x) => [x.key, x.label]));
  const sections: FormSection[] = wire.sections.map((s) => {
    if (s.key === 'basic') {
      const keys = s.fields.includes('reorder_level') ? [...s.fields] : [...s.fields, 'reorder_level'];
      for (const k of extraBasic) if (!keys.includes(k)) keys.push(k);
      return {
        id: 'basic',
        title: 'Item',
        fields: keys.map((k) => basic[k] ?? { key: k, label: k.replace(/_/g, ' '), type: 'text' }),
      };
    }
    return {
      id: s.key,
      title: titles.get(s.key) ?? s.key,
      fields: [],
      note:
        SECTION_TEXT[s.key] ??
        `Covers ${s.fields.map((k) => FIELD_LABELS[k] ?? k.replace(/_/g, ' ')).join(', ')}.`,
    };
  });
  return {
    sections,
    available_features: ITEM_FEATURES.map((x) => ({ ...x, enabled: !!features?.[x.key] })),
  };
}

/** Values of the simple form for an existing item. */
export function valuesOf(item: ItemDetail): ItemValues {
  return {
    name: item.name,
    unit: item.base_uom,
    cost_price: item.last_cost,
    sale_price: item.sale_price,
    category_id: item.category_id ?? null,
    reorder_level: item.reorder_level ? trimZeros(item.reorder_level) : '',
    // Only an item with a shelf life carries the key, so a save never clears one it did not show.
    ...(item.shelf_life_days ? { shelf_life_days: String(item.shelf_life_days) } : {}),
  };
}

/** The shelf life sent on save: whole days, 0 when emptied (clears it). */
export function shelfLifeDays(v: string | boolean | null | undefined): number {
  const n = Math.trunc(Number(typeof v === 'string' ? v.trim() || '0' : '0'));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const str = (v: string | boolean | null | undefined): string =>
  typeof v === 'string' ? v.trim() : '';

/** POST body for a new item; empty optional values are left out (the API rejects "" for numbers and ids). */
export function createRequest(v: ItemValues): CreateItemRequest {
  const body: CreateItemRequest = {
    name: str(v['name']),
    unit: str(v['unit']),
    sale_price: str(v['sale_price']),
  };
  if (str(v['item_type']) && str(v['item_type']) !== 'stockable')
    body.item_type = str(v['item_type']);
  if (str(v['barcode'])) body.barcode = str(v['barcode']);
  if (str(v['cost_price'])) body.cost_price = str(v['cost_price']);
  if (str(v['category_id'])) body.category_id = str(v['category_id']);
  if (str(v['reorder_level'])) body.reorder_level = str(v['reorder_level']);
  return body;
}

/** PATCH body: only what the simple form can change on an existing item. */
export function patchRequest(version: number, v: ItemValues): ItemPatch {
  return {
    version,
    name: str(v['name']),
    sale_price: str(v['sale_price']),
    category_id: str(v['category_id']) || null,
    ...(str(v['reorder_level']) ? { reorder_level: str(v['reorder_level']) } : {}),
    // Sent once the field was filled or emptied; untouched items keep theirs.
    ...('shelf_life_days' in v ? { shelf_life_days: shelfLifeDays(v['shelf_life_days']) } : {}),
  };
}
