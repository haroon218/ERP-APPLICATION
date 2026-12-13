import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, shareReplay, throwError } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { ApiClient, Page } from '../../core/http/api-client';
import { dec, toFixed } from '../util/decimal';

/** Item as returned by item search and lists. Money and quantity are strings. */
export interface ItemRef {
  id: string;
  code: string;
  name: string;
  item_type: string;
  base_uom_id: string;
  base_uom_code: string;
  /** Decimals allowed for the base unit. */
  base_uom_precision: number;
  sale_price: string;
  last_cost: string;
  tracking: 'none' | 'lot' | 'serial';
  /** Lot items only: each lot carries an expiry date, so a receipt must give one. */
  has_expiry?: boolean;
  track_mode: 'qty_only' | 'dual';
  secondary_uom_code?: string | null;
  /** Dual items: second units in one base unit (0.1 pcs per g = 10 g a piece). */
  std_qty2_per_qty?: string | null;
  /** Units the item can be bought or sold in: 1 unit = factor × base unit. */
  uoms: ItemUom[];
  on_hand?: string;
}

/** Item row as GET /inventory/items sends it: the base unit is `base_uom`; units and precision may be missing. */
export type ItemRow = Partial<ItemRef> & { id: string; code: string; name: string; base_uom?: string };

/** Fills the fields pickers rely on, so a plain item record works as a picker option. */
export function toItemRef(row: ItemRow): ItemRef {
  return {
    ...row,
    item_type: row.item_type ?? 'stock',
    base_uom_id: row.base_uom_id ?? '',
    base_uom_code: row.base_uom_code ?? row.base_uom ?? '',
    base_uom_precision: row.base_uom_precision ?? 3,
    sale_price: row.sale_price ?? '0',
    last_cost: row.last_cost ?? '0',
    tracking: row.tracking ?? 'none',
    track_mode: row.track_mode ?? 'qty_only',
    uoms: row.uoms ?? [],
  };
}

export interface ItemUom {
  uom_id: string;
  code: string;
  factor: string;
  precision: number;
  sale_price?: string | null;
  is_purchase_default?: boolean;
  is_sales_default?: boolean;
}

export interface PartyRef {
  id: string;
  code: string;
  name: string;
  phone?: string | null;
  is_customer: boolean;
  is_vendor: boolean;
  /** Customer side of the party (GET /core/parties): credit terms. */
  customer?: { credit_limit: string; credit_days: number; credit_policy?: string } | null;
  vendor?: { credit_days: number; lead_time_days?: number } | null;
}

export interface Uom {
  id: string;
  code: string;
  name: string;
  precision: number;
}

/** GET /warehouses (company-scoped). */
export interface Warehouse {
  id: string;
  code: string;
  name: string;
  branch_id: string;
  kind?: string;
  is_active?: boolean;
}

export interface Category {
  id: string;
  code: string;
  name: string;
  parent_id?: string | null;
}

/** A lot of an item with what is on hand (from GET /inventory/stock/{item_id}). */
export interface LotRef {
  lot_id: string;
  lot_no: string;
  expiry_date: string | null;
  qty: string;
}

/** Stock detail rows grouped by lot: one entry per lot with the quantity summed over warehouses. */
export function lotsFromStock(rows: { lot_id?: string | null; lot_no?: string | null; expiry_date?: string | null; qty: string }[]): LotRef[] {
  const byLot = new Map<string, LotRef>();
  for (const r of rows) {
    if (!r.lot_id) continue;
    const seen = byLot.get(r.lot_id);
    if (seen) {
      seen.qty = toFixed(dec(seen.qty).plus(dec(r.qty)), 6);
    } else {
      byLot.set(r.lot_id, { lot_id: r.lot_id, lot_no: r.lot_no ?? '', expiry_date: r.expiry_date ? r.expiry_date.slice(0, 10) : null, qty: toFixed(dec(r.qty), 6) });
    }
  }
  return [...byLot.values()].sort((a, b) => a.lot_no.localeCompare(b.lot_no));
}

/** How money moves (purchase PaymentInput, sales Tender, receipts, vendor payments). The server picks the account. */
export type PaymentMethod = 'cash' | 'bank' | 'card' | 'cheque' | 'wallet';

export const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank', label: 'Bank transfer' },
  { value: 'card', label: 'Card' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'wallet', label: 'Mobile wallet' },
];

/** Warehouse options of the current branch (all warehouses when the branch has none). */
export function warehouseOptionsFor(list: Warehouse[], branchId: string | null): { value: string; label: string }[] {
  const mine = list.filter((w) => !branchId || w.branch_id === branchId);
  return (mine.length ? mine : list).map((w) => ({ value: w.id, label: w.name }));
}

/** Lookups shared by several features (pickers live in shared, features never import each other). */
@Injectable({ providedIn: 'root' })
export class LookupApi {
  private readonly api = inject(ApiClient);
  private readonly ctx = inject(ContextStore);
  /** Company the cached masters belong to: they are dropped when the user switches company. */
  private cacheCompany: string | null = null;
  private uoms$?: Observable<Uom[]>;
  private warehouses$?: Observable<Warehouse[]>;
  private categories$?: Observable<Category[]>;

  searchItems = (q: string, extra: Record<string, string | boolean> = {}): Observable<ItemRef[]> =>
    this.api
      .list<ItemRow>('/inventory/items', { q, limit: 20, status: 'active', ...extra }, { silent: true })
      .pipe(map((p) => p.data.map(toItemRef)));

  searchCustomers = (q: string): Observable<PartyRef[]> => this.searchParties(q, 'customer');
  searchVendors = (q: string): Observable<PartyRef[]> => this.searchParties(q, 'vendor');

  searchParties(q: string, kind: 'customer' | 'vendor'): Observable<PartyRef[]> {
    const filter = kind === 'customer' ? { is_customer: true } : { is_vendor: true };
    return this.api
      .list<PartyRef>('/core/parties', { q, limit: 20, ...filter }, { silent: true })
      .pipe(map((p: Page<PartyRef>) => p.data));
  }

  /** One party (customer or vendor) by id, e.g. to preselect it from a query parameter. */
  party(id: string): Observable<PartyRef> {
    return this.api.get<PartyRef>(`/core/parties/${id}`, undefined, { silent: true });
  }

  /** One item by id, as a picker option. */
  item(id: string): Observable<ItemRef> {
    return this.api.get<ItemRow>(`/inventory/items/${id}`, undefined, { silent: true }).pipe(map(toItemRef));
  }

  /** Lots of an item that have stock now; with a warehouse, only what is available to sell there. */
  itemLots(itemId: string, warehouseId?: string): Observable<LotRef[]> {
    type Row = { lot_id?: string | null; lot_no?: string | null; expiry_date?: string | null; qty: string; warehouse_id?: string; state?: string };
    return this.api
      .list<Row>(`/inventory/stock/${itemId}`, undefined, { silent: true })
      .pipe(map((p) => lotsFromStock(warehouseId ? p.data.filter((r) => r.warehouse_id === warehouseId && (r.state ?? 'available') === 'available') : p.data)));
  }

  uoms(): Observable<Uom[]> {
    this.checkCompany();
    return (this.uoms$ ??= this.cached<Uom>('/inventory/uoms'));
  }

  warehouses(): Observable<Warehouse[]> {
    this.checkCompany();
    return (this.warehouses$ ??= this.cached<Warehouse>('/warehouses').pipe(map((list) => list.filter((w) => w.is_active !== false))));
  }

  categories(): Observable<Category[]> {
    this.checkCompany();
    return (this.categories$ ??= this.cached<Category>('/inventory/categories'));
  }

  /** Drops cached masters, e.g. after switching company. */
  reset(): void {
    this.uoms$ = this.warehouses$ = this.categories$ = undefined;
  }

  private checkCompany(): void {
    const company = this.ctx.companyId();
    if (company !== this.cacheCompany) {
      this.reset();
      this.cacheCompany = company;
    }
  }

  private cached<T>(path: string): Observable<T[]> {
    const source = this.api.list<T>(path, { limit: 200 }, { silent: true }).pipe(
      map((p) => p.data),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    // A failed load is not cached: the next call tries again.
    return source.pipe(
      catchError((e: unknown) => {
        this.reset();
        return throwError(() => e);
      }),
    );
  }
}

/** Label helpers for pickers. */
export const itemLabel = (i: unknown): string => {
  const item = i as ItemRef;
  return item ? `${item.name}` : '';
};
export const itemDetail = (i: unknown): string => {
  const item = i as ItemRef;
  return item ? `${item.code} · ${item.base_uom_code}` : '';
};
export const partyLabel = (p: unknown): string => (p ? (p as PartyRef).name : '');
export const partyDetail = (p: unknown): string => {
  const party = p as PartyRef;
  return party ? [party.code, party.phone].filter(Boolean).join(' · ') : '';
};
