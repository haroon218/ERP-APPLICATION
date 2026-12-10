import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';

/**
 * Item as GET /inventory/items and GET /inventory/items/{id} return it (backend `ItemDetail`).
 * Money and quantity are strings.
 */
export interface ItemDetail {
  id: string;
  code: string;
  name: string;
  item_type: string;
  category_id?: string | null;
  base_uom_id: string;
  base_uom: string;
  tracking?: string;
  has_expiry?: boolean;
  last_cost: string;
  sale_price: string;
  reorder_level?: string | null;
  /** Advanced sections switched on for this item, e.g. { "lot": true }. */
  features?: Record<string, boolean> | null;
  status: string;
  version: number;
  /** Not in the item record today; shown when a stock-aware list sends it. */
  on_hand?: string;
}

export type ItemRow = ItemDetail;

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
  unit: string;
  sale_price: string;
  barcode?: string;
  cost_price?: string;
  category_id?: string;
}

/** PATCH /inventory/items/{id} — the fields the simple form can change. */
export interface ItemPatch {
  version: number;
  name?: string;
  sale_price?: string;
  category_id?: string | null;
}

export interface StockRow {
  item_id: string;
  code: string;
  name: string;
  warehouse_name: string;
  lot_no?: string | null;
  base_uom_code: string;
  qty: string;
  qty2?: string | null;
  secondary_uom_code?: string | null;
  /** "9 Bag + 15.5 kg" style text built by the server from the item's units. */
  qty_display?: string | null;
  avg_cost: string;
  value: string;
  reorder_level?: string | null;
  below_reorder: boolean;
}

export interface StoryLine {
  date: string;
  doc_no: string;
  party_name?: string | null;
  description: string;
  qty: string;
  uom: string;
  unit_price?: string | null;
  amount: string;
}

/** GET /inventory/items/{id}/story — bought → made → sold → profit → left. */
export interface ItemStory {
  item: { id: string; code: string; name: string; base_uom_code: string };
  bought: StoryLine[];
  made: StoryLine[];
  used_in: StoryLine[];
  sold: StoryLine[];
  returned: StoryLine[];
  totals: {
    bought_qty: string;
    bought_value: string;
    sold_qty: string;
    revenue: string;
    cost_of_sales: string;
    profit: string;
    left_qty: string;
    left_value: string;
  };
}

@Injectable({ providedIn: 'root' })
export class ItemsApi {
  private readonly api = inject(ApiClient);

  /** Items in name order (the API's only order). */
  list(q: string, cursor: string | null): Observable<Page<ItemRow>> {
    return this.api.list<ItemRow>('/inventory/items', { q, cursor, limit: 50 }, { silent: true });
  }

  get(id: string): Observable<ItemDetail> {
    return this.api.get<ItemDetail>(`/inventory/items/${id}`, undefined, { silent: true });
  }

  formSchema(id: string): Observable<WireFormSchema> {
    return this.api.get<WireFormSchema>(`/inventory/items/${id}/form-schema`, undefined, { silent: true });
  }

  setFeature(id: string, feature: string, on: boolean): Observable<ItemDetail> {
    return this.api.put<ItemDetail>(`/inventory/items/${id}/features/${feature}`, { on }, { silent: true });
  }

  create(body: CreateItemRequest): Observable<ItemDetail> {
    return this.api.post<ItemDetail>('/inventory/items', body, { silent: true });
  }

  update(id: string, patch: ItemPatch): Observable<ItemDetail> {
    return this.api.patch<ItemDetail>(`/inventory/items/${id}`, patch, { silent: true });
  }

  story(id: string): Observable<ItemStory> {
    return this.api.get<ItemStory>(`/inventory/items/${id}/story`, undefined, { silent: true });
  }

  stock(q: string, belowReorder: boolean, cursor: string | null): Observable<Page<StockRow>> {
    return this.api.list<StockRow>('/inventory/stock', { q, below_reorder: belowReorder || null, cursor, limit: 100 }, { silent: true });
  }
}

type Options = { value: string; label: string }[];

/** The six simple fields (spec Scenario 0). Keys are the API's field keys. */
function basicFields(units: Options, categories: Options): Record<string, FormField> {
  return {
    name: { key: 'name', label: 'Name', type: 'text', required: true },
    barcode: { key: 'barcode', label: 'Barcode', type: 'text', hint: 'Scan or type. Leave empty if the item has none.', createOnly: true },
    unit: { key: 'unit', label: 'Unit', type: 'select', required: true, options: units, createOnly: true },
    cost_price: { key: 'cost_price', label: 'Cost price', type: 'decimal', precision: 2, createOnly: true, hint: 'Later purchases update the cost.' },
    sale_price: { key: 'sale_price', label: 'Sale price', type: 'decimal', precision: 2, required: true },
    category: { key: 'category_id', label: 'Category', type: 'select', options: categories },
  };
}

/** Advanced sections the API can switch on per item, in the order the form shows them. */
export const ITEM_FEATURES: Omit<FeatureOption, 'enabled'>[] = [
  { key: 'multi_unit', label: 'More than one unit', description: 'Buy in bags or cartons, sell in kg or pieces.' },
  { key: 'lot', label: 'Batches (lots)', description: 'Track each batch, optionally with its own cost.' },
  { key: 'expiry', label: 'Expiry dates', description: 'Warn before stock expires; sell oldest first.' },
  { key: 'serial', label: 'Serial numbers', description: 'One number per piece, e.g. phones and machines.' },
  { key: 'dual_unit', label: 'Count and weight', description: 'Keep both, e.g. pieces and kg of fish.' },
  { key: 'recipe', label: 'Made from other items', description: 'A recipe for assembly and its costing.' },
  { key: 'variants', label: 'Sizes and colours', description: 'One item with variants.' },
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

/** The simple form for a new item: name, barcode, unit, cost price, sale price, category. */
export function simpleItemSchema(units: Options, categories: Options): ItemFormSchema {
  const f = basicFields(units, categories);
  return {
    sections: [{ id: 'basic', title: 'Item', fields: [f['name'], f['barcode'], f['unit'], f['cost_price'], f['sale_price'], f['category']] }],
    available_features: [],
  };
}

/** Builds the form from the server's section and field keys. Unknown basic keys are shown as text. */
export function toFormSchema(
  wire: WireFormSchema,
  units: Options,
  categories: Options,
  features: Record<string, boolean> | null | undefined,
): ItemFormSchema {
  const basic = basicFields(units, categories);
  const titles = new Map(ITEM_FEATURES.map((x) => [x.key, x.label]));
  const sections: FormSection[] = wire.sections.map((s) => {
    if (s.key === 'basic') {
      return {
        id: 'basic',
        title: 'Item',
        fields: s.fields.map((k) => basic[k] ?? { key: k, label: k.replace(/_/g, ' '), type: 'text' }),
      };
    }
    return {
      id: s.key,
      title: titles.get(s.key) ?? s.key,
      fields: [],
      note: `Covers ${s.fields.map((k) => FIELD_LABELS[k] ?? k.replace(/_/g, ' ')).join(', ')}.`,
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
  };
}

const str = (v: string | boolean | null | undefined): string => (typeof v === 'string' ? v.trim() : '');

/** POST body for a new item; empty optional values are left out (the API rejects "" for numbers and ids). */
export function createRequest(v: ItemValues): CreateItemRequest {
  const body: CreateItemRequest = { name: str(v['name']), unit: str(v['unit']), sale_price: str(v['sale_price']) };
  if (str(v['barcode'])) body.barcode = str(v['barcode']);
  if (str(v['cost_price'])) body.cost_price = str(v['cost_price']);
  if (str(v['category_id'])) body.category_id = str(v['category_id']);
  return body;
}

/** PATCH body: only what the simple form can change on an existing item. */
export function patchRequest(version: number, v: ItemValues): ItemPatch {
  return {
    version,
    name: str(v['name']),
    sale_price: str(v['sale_price']),
    category_id: str(v['category_id']) || null,
  };
}
