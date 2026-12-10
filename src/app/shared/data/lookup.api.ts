import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, shareReplay, throwError } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { ApiClient, Page } from '../../core/http/api-client';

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
  track_mode: 'qty_only' | 'dual';
  secondary_uom_code?: string | null;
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
  /** Current balance on the trade account; positive = they owe us (customer) or we owe them (vendor). */
  balance?: string;
  credit_limit?: string;
  credit_days?: number;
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

/** Cash, bank and wallet accounts money can be paid from or received into. */
export interface MoneyAccount {
  id: string;
  account_id: string;
  name: string;
  kind: 'cash' | 'bank' | 'wallet';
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
  private accounts$?: Observable<MoneyAccount[]>;
  private categories$?: Observable<Category[]>;

  searchItems = (q: string, extra: Record<string, string | boolean> = {}): Observable<ItemRef[]> =>
    this.api
      .list<ItemRow>('/inventory/items', { q, limit: 20, status: 'active', expand: 'uoms', ...extra }, { silent: true })
      .pipe(map((p) => p.data.map(toItemRef)));

  searchCustomers = (q: string): Observable<PartyRef[]> => this.searchParties(q, 'customer');
  searchVendors = (q: string): Observable<PartyRef[]> => this.searchParties(q, 'vendor');

  searchParties(q: string, kind: 'customer' | 'vendor'): Observable<PartyRef[]> {
    const filter = kind === 'customer' ? { is_customer: true } : { is_vendor: true };
    return this.api
      .list<PartyRef>('/core/parties', { q, limit: 20, ...filter }, { silent: true })
      .pipe(map((p: Page<PartyRef>) => p.data));
  }

  uoms(): Observable<Uom[]> {
    this.checkCompany();
    return (this.uoms$ ??= this.cached<Uom>('/inventory/uoms'));
  }

  warehouses(): Observable<Warehouse[]> {
    this.checkCompany();
    return (this.warehouses$ ??= this.cached<Warehouse>('/warehouses').pipe(map((list) => list.filter((w) => w.is_active !== false))));
  }

  moneyAccounts(): Observable<MoneyAccount[]> {
    this.checkCompany();
    return (this.accounts$ ??= this.cached<MoneyAccount>('/acct/bank-accounts'));
  }

  categories(): Observable<Category[]> {
    this.checkCompany();
    return (this.categories$ ??= this.cached<Category>('/inventory/categories'));
  }

  /** Drops cached masters, e.g. after switching company. */
  reset(): void {
    this.uoms$ = this.warehouses$ = this.accounts$ = this.categories$ = undefined;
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
