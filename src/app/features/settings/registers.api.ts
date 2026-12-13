import { Injectable, inject } from '@angular/core';
import { Observable, map, of, switchMap } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { dec, isValidDecimal } from '../../shared/util/decimal';
import { Branch, WarehouseRow } from './settings.api';

/**
 * POS registers (terminals) of the active company: backend/internal/modules/pos/http.go
 * `/pos/terminals`, types in pos/pos.go. Money and percentages are decimal strings.
 */

/** GET /pos/terminals item (pos.Terminal). */
export interface RegisterRow {
  id: string;
  company_id: string;
  branch_id: string | null;
  warehouse_id: string;
  code: string;
  name: string;
  /** Printer settings: paper (thermal58, thermal80, a4), template_id, copies, open_drawer, agent_url. */
  printer: Record<string, unknown> | null;
  /** The largest line discount a cashier gives without a supervisor; null = no register limit. */
  max_line_discount_pct: string | null;
  /** A cash difference above this at shift close needs approval; 0 = any difference is allowed. */
  variance_threshold: string;
  /** Added to a table order's bill (restaurant); "0" = none. */
  service_charge_pct?: string;
  is_active: boolean;
  open_shift_id: string | null;
  version: number;
}

/** POST /pos/terminals and PUT /pos/terminals/{id} body (pos.TerminalInput). */
export interface RegisterBody {
  code: string;
  name: string;
  /** Left out: the server takes the warehouse's branch. */
  branch_id?: string;
  warehouse_id: string;
  /** Replaced whole by the server: the stored settings go back with only `paper` changed. */
  printer: Record<string, unknown>;
  max_line_discount_pct: string | null;
  variance_threshold: string;
  service_charge_pct: string;
  is_active?: boolean;
  version?: number;
}

/** The service item a table's service charge is billed as (the till looks it up by this code). */
export const SERVICE_CHARGE_CODE = 'SERVICE-CHARGE';

/** pos.Table: a dining table and its open order, if any. */
export interface TableRow {
  id: string;
  code: string;
  area: string;
  seats: number;
  is_active: boolean;
  held_cart_id: string | null;
  open_since: string | null;
}

/** POST /pos/tables, PUT /pos/tables/{id} (pos.TableInput). */
export interface TableBody {
  code: string;
  area: string;
  seats: number;
  is_active: boolean;
}

/** Receipt paper the POS prints on ('' = each PC chooses, 80 mm unless changed there). */
export type RegisterPaper = '' | 'thermal80' | 'thermal58';
export const REGISTER_PAPERS: RegisterPaper[] = ['', 'thermal80', 'thermal58'];

/** What the register form edits. */
export interface RegisterForm {
  code: string;
  name: string;
  branch_id: string;
  warehouse_id: string;
  paper: RegisterPaper;
  /** '' = no limit. */
  max_line_discount_pct: string;
  variance_threshold: string;
  service_charge_pct: string;
  is_active: boolean;
}

/** Field problems as codes; the screen shows `settings.err.<code>`. */
export type RegisterProblems = Record<string, 'required' | 'code' | 'percent' | 'amount'>;

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/;

export function blankRegister(branchId: string, warehouseId: string): RegisterForm {
  return { code: '', name: '', branch_id: branchId, warehouse_id: warehouseId, paper: '', max_line_discount_pct: '', variance_threshold: '0', service_charge_pct: '0', is_active: true };
}

function paperOf(printer: Record<string, unknown> | null): RegisterPaper {
  const p = printer?.['paper'];
  return p === 'thermal80' || p === 'thermal58' ? p : '';
}

export function registerToForm(r: RegisterRow): RegisterForm {
  return {
    code: r.code,
    name: r.name,
    branch_id: r.branch_id ?? '',
    warehouse_id: r.warehouse_id,
    paper: paperOf(r.printer),
    max_line_discount_pct: r.max_line_discount_pct ?? '',
    variance_threshold: r.variance_threshold,
    service_charge_pct: r.service_charge_pct ?? '0',
    is_active: r.is_active,
  };
}

export function validateRegister(f: RegisterForm): RegisterProblems {
  const e: RegisterProblems = {};
  if (!CODE_RE.test(f.code.trim())) e['code'] = f.code.trim() ? 'code' : 'required';
  if (!f.name.trim()) e['name'] = 'required';
  if (!f.warehouse_id) e['warehouse_id'] = 'required';
  const pct = f.max_line_discount_pct.trim();
  if (pct && (!isValidDecimal(pct, 4) || dec(pct).gt(100))) e['max_line_discount_pct'] = 'percent';
  const v = f.variance_threshold.trim();
  if (v && !isValidDecimal(v, 4)) e['variance_threshold'] = 'amount';
  const sc = f.service_charge_pct.trim();
  if (sc && (!isValidDecimal(sc, 4) || dec(sc).gt(100))) e['service_charge_pct'] = 'percent';
  return e;
}

/**
 * The body to send. The printer settings this form does not edit are kept (the server replaces the
 * object); on update the active flag and version go too.
 */
export function registerBody(f: RegisterForm, before: RegisterRow | null): RegisterBody {
  const printer: Record<string, unknown> = { ...(before?.printer ?? {}) };
  if (f.paper) printer['paper'] = f.paper;
  else delete printer['paper'];
  const pct = f.max_line_discount_pct.trim();
  const body: RegisterBody = {
    code: f.code.trim().toUpperCase(),
    name: f.name.trim(),
    branch_id: f.branch_id || undefined,
    warehouse_id: f.warehouse_id,
    printer,
    max_line_discount_pct: pct === '' ? null : pct,
    variance_threshold: f.variance_threshold.trim() || '0',
    service_charge_pct: f.service_charge_pct.trim() || '0',
  };
  if (before) {
    body.is_active = f.is_active;
    body.version = before.version;
  }
  return body;
}

/** POS terminal endpoints. A company has a handful of registers: the list comes whole. */
@Injectable({ providedIn: 'root' })
export class RegistersApi {
  private readonly api = inject(ApiClient);

  registers(): Observable<RegisterRow[]> {
    return this.api.list<RegisterRow>('/pos/terminals').pipe(map((p) => p.data));
  }
  register(id: string): Observable<RegisterRow> {
    return this.api.get<RegisterRow>(`/pos/terminals/${id}`);
  }
  createRegister(body: RegisterBody): Observable<RegisterRow> {
    return this.api.post<RegisterRow>('/pos/terminals', body, { silent: true });
  }
  updateRegister(id: string, body: RegisterBody): Observable<RegisterRow> {
    return this.api.put<RegisterRow>(`/pos/terminals/${id}`, body, { silent: true });
  }

  /**
   * The service item a table's service charge is billed as (code SERVICE-CHARGE): made when missing.
   * Emits true when it was made now.
   */
  ensureServiceItem(): Observable<boolean> {
    return this.api.list<{ code: string }>('/inventory/items', { q: SERVICE_CHARGE_CODE, limit: 5 }, { silent: true }).pipe(
      switchMap((p) =>
        p.data.some((i) => i.code === SERVICE_CHARGE_CODE)
          ? of(false)
          : this.api
              .post('/inventory/items', { code: SERVICE_CHARGE_CODE, name: 'Service charge', item_type: 'service', unit: 'pcs', sale_price: '0' }, { silent: true })
              .pipe(map(() => true)),
      ),
    );
  }

  /** Dining tables (Settings → Tables), all of them, in use or not. */
  tables(): Observable<TableRow[]> {
    return this.api.list<TableRow>('/pos/tables', { all: true }).pipe(map((p) => p.data));
  }
  saveTable(id: string, body: TableBody): Observable<TableRow> {
    return id ? this.api.put<TableRow>(`/pos/tables/${id}`, body, { silent: true }) : this.api.post<TableRow>('/pos/tables', body, { silent: true });
  }

  /** Branches and warehouses for the selects and the list's names. Silent: the screens decide what a failure means. */
  branches(): Observable<Branch[]> {
    return this.api.list<Branch>('/branches', undefined, { silent: true }).pipe(map((p) => p.data));
  }
  warehouses(): Observable<WarehouseRow[]> {
    return this.api.list<WarehouseRow>('/warehouses', undefined, { silent: true }).pipe(map((p) => p.data));
  }
}
