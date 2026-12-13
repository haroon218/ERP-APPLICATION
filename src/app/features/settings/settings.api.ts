import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';

/** GET /companies item (core.Company in backend/internal/modules/core/companies.go). */
export interface Company {
  id: string;
  code: string;
  name: string;
  legal_name?: string;
  base_currency: string;
  tax_id?: string;
  country?: string;
  timezone: string;
  industry_template?: string;
  fiscal_year_start_month: number;
  settings: Record<string, unknown>;
  brand_color?: string;
  version: number;
  created_at: string;
  updated_at: string;
}

/** POST /companies and PUT /companies/{id} body (core.CompanyInput). Code and currency are fixed after creation. */
export interface CompanyBody {
  code?: string;
  name: string;
  legal_name?: string;
  base_currency?: string;
  tax_id?: string;
  country?: string;
  timezone: string;
  industry_template?: string;
  fiscal_year_start_month: number;
  /** Sent back unchanged on update: the server replaces the whole object. */
  settings?: Record<string, unknown>;
  brand_color?: string;
  version?: number;
}

/** GET /industry-templates item. */
export interface IndustryTemplate {
  code: string;
  name: string;
  description: string;
  modules: string[];
  item_features: string[];
}

/** GET /branches item (core.Branch). */
export interface Branch {
  id: string;
  company_id: string;
  code: string;
  name: string;
  address: Record<string, unknown>;
  phone?: string;
  settings: Record<string, unknown>;
  is_active: boolean;
  version: number;
}

/** POST /branches and PUT /branches/{id} body (core.BranchInput). */
export interface BranchBody {
  code: string;
  name: string;
  address: Record<string, unknown>;
  phone?: string;
  settings?: Record<string, unknown>;
  is_active?: boolean;
  version?: number;
}

export type WarehouseKind = 'normal' | 'transit' | 'virtual';
export const WAREHOUSE_KINDS: WarehouseKind[] = ['normal', 'transit', 'virtual'];

/** GET /warehouses item (core.Warehouse). */
export interface WarehouseRow {
  id: string;
  company_id: string;
  branch_id: string;
  code: string;
  name: string;
  kind: WarehouseKind;
  bin_depth: number;
  is_active: boolean;
  version: number;
}

/** POST /warehouses and PUT /warehouses/{id} body (core.WarehouseInput). */
export interface WarehouseBody {
  branch_id: string;
  code: string;
  name: string;
  kind: WarehouseKind;
  bin_depth: number;
  is_active?: boolean;
  version?: number;
}

// ---------- forms ----------

/** What the company form edits. */
export interface CompanyForm {
  code: string;
  name: string;
  legal_name: string;
  base_currency: string;
  tax_id: string;
  country: string;
  timezone: string;
  industry_template: string;
  fiscal_year_start_month: number;
  brand_color: string;
  /** Stock valuation (settings.valuation_method): wavg, fifo or fefo. Locked once stock is held (ADR-0034). */
  valuation: string;
}

export const VALUATION_METHODS = ['wavg', 'fifo', 'fefo'] as const;

export interface BranchForm {
  code: string;
  name: string;
  line1: string;
  line2: string;
  city: string;
  phone: string;
  is_active: boolean;
}

export interface WarehouseForm {
  branch_id: string;
  code: string;
  name: string;
  kind: WarehouseKind;
  bin_depth: number;
  is_active: boolean;
}

/**
 * Field problems as codes; the screen shows `settings.err.<code>`. The rules are the server's
 * (normalise in companies.go), so most mistakes are caught before the request.
 */
export type FieldProblems = Record<string, 'required' | 'code' | 'currency' | 'country' | 'month' | 'color' | 'depth'>;

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** Trims, and leaves out empty optional text. */
function opt(s: string): string | undefined {
  const t = s.trim();
  return t === '' ? undefined : t;
}

export function blankCompany(): CompanyForm {
  return {
    code: '',
    name: '',
    legal_name: '',
    base_currency: 'PKR',
    tax_id: '',
    country: 'PK',
    timezone: 'Asia/Karachi',
    industry_template: '',
    fiscal_year_start_month: 7,
    brand_color: '',
    valuation: 'wavg',
  };
}

export function companyToForm(c: Company): CompanyForm {
  return {
    code: c.code,
    name: c.name,
    legal_name: c.legal_name ?? '',
    base_currency: c.base_currency,
    tax_id: c.tax_id ?? '',
    country: c.country ?? '',
    timezone: c.timezone,
    industry_template: c.industry_template ?? '',
    fiscal_year_start_month: c.fiscal_year_start_month,
    brand_color: c.brand_color ?? '',
    valuation: companyValuation(c),
  };
}

/** The company's stock valuation; none stored means weighted average (as the server). */
export function companyValuation(c: Pick<Company, 'settings'>): string {
  const v = c.settings?.['valuation_method'];
  return typeof v === 'string' && v ? v : 'wavg';
}

export function validateCompany(f: CompanyForm, create: boolean): FieldProblems {
  const e: FieldProblems = {};
  if (!f.name.trim()) e['name'] = 'required';
  if (create) {
    if (!CODE_RE.test(f.code.trim())) e['code'] = f.code.trim() ? 'code' : 'required';
    if (!CURRENCY_RE.test(f.base_currency.trim().toUpperCase())) e['base_currency'] = 'currency';
  }
  const country = f.country.trim();
  if (country && !/^[A-Za-z]{2}$/.test(country)) e['country'] = 'country';
  if (!f.timezone) e['timezone'] = 'required';
  if (!(f.fiscal_year_start_month >= 1 && f.fiscal_year_start_month <= 12)) e['fiscal_year_start_month'] = 'month';
  if (f.brand_color.trim() && !COLOR_RE.test(f.brand_color.trim())) e['brand_color'] = 'color';
  return e;
}

/**
 * The body to send. On create the code, currency and industry template go too; on update they
 * cannot change, and the stored settings go back unchanged (the server replaces the object) apart from
 * the stock valuation when it was changed.
 */
export function companyBody(f: CompanyForm, before: Company | null): CompanyBody {
  const common = {
    name: f.name.trim(),
    legal_name: opt(f.legal_name),
    tax_id: opt(f.tax_id),
    country: opt(f.country)?.toUpperCase(),
    timezone: f.timezone,
    fiscal_year_start_month: f.fiscal_year_start_month,
    brand_color: opt(f.brand_color),
  };
  if (!before) {
    return {
      code: f.code.trim().toUpperCase(),
      base_currency: f.base_currency.trim().toUpperCase(),
      industry_template: opt(f.industry_template),
      ...common,
    };
  }
  const settings = f.valuation && f.valuation !== companyValuation(before) ? { ...(before.settings ?? {}), valuation_method: f.valuation } : (before.settings ?? {});
  return { ...common, settings, version: before.version };
}

export function blankBranch(): BranchForm {
  return { code: '', name: '', line1: '', line2: '', city: '', phone: '', is_active: true };
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** The print templates read address.text, else line1, line2 and city (templates/service.go). */
export function branchToForm(b: Branch): BranchForm {
  const a = b.address ?? {};
  return {
    code: b.code,
    name: b.name,
    line1: str(a['line1']) || str(a['text']),
    line2: str(a['line2']),
    city: str(a['city']),
    phone: b.phone ?? '',
    is_active: b.is_active,
  };
}

export function validateBranch(f: BranchForm): FieldProblems {
  const e: FieldProblems = {};
  if (!CODE_RE.test(f.code.trim())) e['code'] = f.code.trim() ? 'code' : 'required';
  if (!f.name.trim()) e['name'] = 'required';
  return e;
}

/**
 * Keeps address keys this form does not edit. A free-text `text` address is replaced by the
 * lines (it would otherwise win on printouts and hide the edit).
 */
export function branchBody(f: BranchForm, before: Branch | null): BranchBody {
  const { text: _text, ...kept } = before?.address ?? {};
  const address: Record<string, unknown> = { ...kept };
  for (const key of ['line1', 'line2', 'city'] as const) {
    const v = f[key].trim();
    if (v) address[key] = v;
    else delete address[key];
  }
  const body: BranchBody = {
    code: f.code.trim().toUpperCase(),
    name: f.name.trim(),
    address,
    phone: opt(f.phone),
  };
  if (before) {
    body.settings = before.settings ?? {};
    body.is_active = f.is_active;
    body.version = before.version;
  }
  return body;
}

export function blankWarehouse(branchId: string | null): WarehouseForm {
  return { branch_id: branchId ?? '', code: '', name: '', kind: 'normal', bin_depth: 0, is_active: true };
}

export function warehouseToForm(w: WarehouseRow): WarehouseForm {
  return { branch_id: w.branch_id, code: w.code, name: w.name, kind: w.kind, bin_depth: w.bin_depth, is_active: w.is_active };
}

export function validateWarehouse(f: WarehouseForm): FieldProblems {
  const e: FieldProblems = {};
  if (!f.branch_id) e['branch_id'] = 'required';
  if (!CODE_RE.test(f.code.trim())) e['code'] = f.code.trim() ? 'code' : 'required';
  if (!f.name.trim()) e['name'] = 'required';
  if (!(Number.isInteger(f.bin_depth) && f.bin_depth >= 0 && f.bin_depth <= 5)) e['bin_depth'] = 'depth';
  return e;
}

export function warehouseBody(f: WarehouseForm, before: WarehouseRow | null): WarehouseBody {
  const body: WarehouseBody = {
    branch_id: f.branch_id,
    code: f.code.trim().toUpperCase(),
    name: f.name.trim(),
    kind: f.kind,
    bin_depth: f.bin_depth,
  };
  if (before) {
    body.is_active = f.is_active;
    body.version = before.version;
  }
  return body;
}

/** IANA time zones the browser knows, with the given zone kept even if it is not among them. */
export function timeZones(current: string): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  const list = intl.supportedValuesOf?.('timeZone') ?? ['Asia/Karachi', 'Asia/Dubai', 'Asia/Riyadh', 'Europe/London', 'UTC'];
  return current && !list.includes(current) ? [current, ...list] : list;
}

/** Month names 1–12 in the given locale. */
export function monthNames(locale: string): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, i) => fmt.format(new Date(Date.UTC(2024, i, 1))));
}

/** Core setup endpoints (backend/internal/modules/core/http.go). Lists are small and come whole. */
@Injectable({ providedIn: 'root' })
export class SettingsApi {
  private readonly api = inject(ApiClient);

  companies(): Observable<Company[]> {
    return this.api.list<Company>('/companies').pipe(map((p) => p.data));
  }
  company(id: string): Observable<Company> {
    return this.api.get<Company>(`/companies/${id}`);
  }
  createCompany(body: CompanyBody): Observable<Company> {
    return this.api.post<Company>('/companies', body, { silent: true });
  }
  updateCompany(id: string, body: CompanyBody): Observable<Company> {
    return this.api.put<Company>(`/companies/${id}`, body, { silent: true });
  }
  industryTemplates(): Observable<IndustryTemplate[]> {
    return this.api.list<IndustryTemplate>('/industry-templates', undefined, { silent: true }).pipe(map((p) => p.data));
  }

  branches(): Observable<Branch[]> {
    return this.api.list<Branch>('/branches').pipe(map((p) => p.data));
  }
  createBranch(body: BranchBody): Observable<Branch> {
    return this.api.post<Branch>('/branches', body, { silent: true });
  }
  updateBranch(id: string, body: BranchBody): Observable<Branch> {
    return this.api.put<Branch>(`/branches/${id}`, body, { silent: true });
  }
  /** Soft delete; refused while the branch has warehouses. */
  deleteBranch(id: string, version: number): Observable<void> {
    return this.api.delete<void>(`/branches/${id}?version=${version}`, { silent: true });
  }

  warehouses(branchId?: string): Observable<WarehouseRow[]> {
    return this.api.list<WarehouseRow>('/warehouses', branchId ? { branch_id: branchId } : undefined).pipe(map((p) => p.data));
  }
  createWarehouse(body: WarehouseBody): Observable<WarehouseRow> {
    return this.api.post<WarehouseRow>('/warehouses', body, { silent: true });
  }
  updateWarehouse(id: string, body: WarehouseBody): Observable<WarehouseRow> {
    return this.api.put<WarehouseRow>(`/warehouses/${id}`, body, { silent: true });
  }
}
