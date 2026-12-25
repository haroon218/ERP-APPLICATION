import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { OperatorSession } from '../../core/auth/auth.store';
import { PlatformTokens } from '../../core/auth/platform-session.store';
import { ApiClient, Page } from '../../core/http/api-client';
import type { Tone } from '../../shared/ui';

// Operator console API (backend: internal/platform/auth/platform_admin.go for sign-in,
// internal/modules/core/platform_accounts.go and provision.go for accounts). Every call is marked
// `platform`, so it carries the operator's token and never the company sign-in.

/** POST /platform/auth/login response (auth.LoginResult): operators always need a second factor. */
export interface PlatformLoginResult {
  mfa_required: boolean;
  mfa_token?: string;
  mfa_expires_in?: number;
  /** First sign-in: set up an authenticator (POST /platform/auth/mfa/setup), then verify a code. */
  enrollment_required?: boolean;
  /** "totp", and "recovery_code" once enrolled. */
  methods?: string[];
}

/** POST /platform/auth/mfa/setup response (auth.Enrollment). Shown once. */
export interface Enrollment {
  secret: string;
  otpauth_uri: string;
  issuer: string;
  account: string;
  digits: number;
  period: number;
  recovery_codes: string[];
}

/** GET /platform/tenants item (core.TenantSummary). */
export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  status: 'trial' | 'active' | 'suspended' | 'cancelled' | 'purged';
  created_at: string;
}

export const STATUS_TONE: Record<TenantSummary['status'], Tone> = {
  trial: 'info',
  active: 'success',
  suspended: 'warning',
  cancelled: 'neutral',
  purged: 'neutral',
};

/** GET /platform/tenants/{id} (core.TenantDetail). */
export interface TenantDetail extends TenantSummary {
  owner_emails: string[];
  /** The subscription plan (S2, ADR-0045); null: no plan, no limits. */
  plan: Plan | null;
  /** What the account has of each limited thing. */
  usage: Partial<Record<string, number>>;
  status_reason: string | null;
}

/** GET /platform/plans item (plans.Plan). */
export interface Plan {
  id: string;
  code: string;
  name: string;
  description: string;
  /** users, branches, registers, companies; a missing key has no limit. */
  limits: Record<string, number>;
  /** Modules the plan allows; empty: every module. */
  modules: string[];
}

/** The limited things, in display order. */
export const LIMIT_KINDS = ['users', 'branches', 'registers', 'companies'] as const;

/** The switchable modules a plan allows (all without a plan or with an open plan). */
export function planModules(plan: Plan | null | undefined, modules: readonly string[]): string[] {
  return !plan || !plan.modules.length ? [...modules] : modules.filter((m) => plan.modules.includes(m));
}

/** GET /platform/tenants/{id}/companies item (core.PlatformCompany). */
export interface PlatformCompany {
  id: string;
  code: string;
  name: string;
  base_currency: string;
  timezone: string;
  industry_template?: string;
  /** Module keys switched on, quick_flows included. */
  modules: string[];
  version: number;
  created_at: string;
  /** Job roles that switching modules on just added (S3, ADR-0046); only in the answer to a change. */
  added_roles?: string[];
}

/** GET /platform/industry-templates item. */
export interface IndustryTemplate {
  code: string;
  name: string;
  description: string;
  /** shops, food, trade, making or services. */
  group?: string;
  modules: string[];
  item_features: string[];
}

/** POST /platform/tenants body (core.ProvisionInput). */
export interface ProvisionBody {
  tenant_name: string;
  slug: string;
  company_name: string;
  base_currency: string;
  timezone: string;
  industry_template?: string;
  owner_name: string;
  owner_email: string;
  owner_password: string;
  modules: string[];
  plan?: string;
}

/** POST /platform/tenants response (core.ProvisionResult). */
export interface ProvisionResult {
  tenant_id: string;
  slug: string;
  company_id: string;
  branch_id: string;
  warehouse_id: string;
  owner_user_id: string;
}

/** POST /platform/tenants/{id}/companies body (core.PlatformCompanyInput). */
export interface AddCompanyBody {
  code: string;
  name: string;
  base_currency: string;
  timezone: string;
  industry_template?: string;
  modules: string[];
}

// ---------- modules ----------

/** Every module key, in the order of core.ModuleKeys (backend/internal/modules/core/industry.go). */
export const MODULE_KEYS = [
  'quick_flows',
  'purchase_advanced',
  'sales_advanced',
  'pos',
  'restaurant',
  'wms',
  'assembly',
  'manufacturing',
  'credit',
  'hr',
  'payroll',
  'projects',
  'fixed_assets',
  'multi_currency',
] as const;

/** The modules an operator can switch, in the order the form shows them. Quick flows are always on; multi_currency has
 * no functions yet, so it is not offered. */
export const PICKABLE_MODULES: string[] = [
  'pos',
  'restaurant',
  'wms',
  'assembly',
  'manufacturing',
  'credit',
  'hr',
  'payroll',
  'purchase_advanced',
  'sales_advanced',
  'projects',
  'fixed_assets',
];

/** The switchable modules that are on, in the form's order. */
export function pickable(keys: readonly string[]): string[] {
  return PICKABLE_MODULES.filter((k) => keys.includes(k));
}

/** The type of a business that fits none of the ready ones: the operator picks its modules. */
export const CUSTOM_TYPE = 'custom';

/** The ticks for a business type: its modules; without one, nothing until the operator picks. */
export function modulesFor(template: IndustryTemplate | null | undefined): string[] {
  return template ? pickable(template.modules) : [];
}

// ---------- forms ----------

/** Field problem codes; the screen shows `platform.err.<code>`. Rules mirror the server's (provision.go). */
export type FieldProblems = Record<string, 'required' | 'slug' | 'email' | 'password' | 'currency' | 'code' | 'mfaCode' | 'type'>;

export interface AccountForm {
  slug: string;
  company_name: string;
  base_currency: string;
  timezone: string;
  industry_template: string;
  modules: string[];
  plan: string;
  owner_name: string;
  owner_email: string;
  owner_password: string;
}

export interface CompanyForm {
  code: string;
  name: string;
  base_currency: string;
  timezone: string;
  industry_template: string;
  modules: string[];
}

export function blankAccount(): AccountForm {
  return {
    slug: '',
    company_name: '',
    base_currency: 'PKR',
    timezone: 'Asia/Karachi',
    industry_template: '',
    modules: [],
    plan: '',
    owner_name: '',
    owner_email: '',
    owner_password: '',
  };
}

export function blankCompany(): CompanyForm {
  return { code: '', name: '', base_currency: 'PKR', timezone: 'Asia/Karachi', industry_template: '', modules: [] };
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;
const CURRENCY = /^[A-Z]{3}$/;
const CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/;
const EMAIL = /^\S+@\S+\.\S+$/;
/** auth.MinPasswordLen */
export const MIN_PASSWORD = 10;

export function validateAccount(f: AccountForm): FieldProblems {
  const p: FieldProblems = {};
  if (!f.slug.trim()) p['slug'] = 'required';
  else if (!SLUG.test(f.slug.trim().toLowerCase())) p['slug'] = 'slug';
  if (!f.company_name.trim()) p['company_name'] = 'required';
  if (!CURRENCY.test(f.base_currency.trim().toUpperCase())) p['base_currency'] = 'currency';
  if (!f.timezone) p['timezone'] = 'required';
  if (!f.industry_template) p['industry_template'] = 'type';
  if (!f.owner_name.trim()) p['owner_name'] = 'required';
  if (!EMAIL.test(f.owner_email.trim())) p['owner_email'] = 'email';
  if (f.owner_password.length < MIN_PASSWORD) p['owner_password'] = 'password';
  return p;
}

export function accountBody(f: AccountForm): ProvisionBody {
  const name = f.company_name.trim();
  return {
    tenant_name: name,
    slug: f.slug.trim().toLowerCase(),
    company_name: name,
    base_currency: f.base_currency.trim().toUpperCase(),
    timezone: f.timezone,
    industry_template: f.industry_template === CUSTOM_TYPE ? undefined : f.industry_template,
    owner_name: f.owner_name.trim(),
    owner_email: f.owner_email.trim().toLowerCase(),
    owner_password: f.owner_password,
    modules: pickable(f.modules),
    ...(f.plan ? { plan: f.plan } : {}),
  };
}

export function validateCompany(f: CompanyForm): FieldProblems {
  const p: FieldProblems = {};
  if (!f.code.trim()) p['code'] = 'required';
  else if (!CODE.test(f.code.trim())) p['code'] = 'code';
  if (!f.name.trim()) p['name'] = 'required';
  if (!CURRENCY.test(f.base_currency.trim().toUpperCase())) p['base_currency'] = 'currency';
  if (!f.timezone) p['timezone'] = 'required';
  if (!f.industry_template) p['industry_template'] = 'type';
  return p;
}

export function companyBody(f: CompanyForm): AddCompanyBody {
  return {
    code: f.code.trim().toUpperCase(),
    name: f.name.trim(),
    base_currency: f.base_currency.trim().toUpperCase(),
    timezone: f.timezone,
    industry_template: f.industry_template === CUSTOM_TYPE ? undefined : f.industry_template,
    modules: pickable(f.modules),
  };
}

/** A base32 setup key in groups of four, as authenticator apps show it for typing in. */
export function groupSecret(secret: string): string {
  return (secret.replace(/\s+/g, '').match(/.{1,4}/g) ?? []).join(' ');
}

/** The second-factor code as typed: spaces dropped. */
export function cleanCode(code: string): string {
  return code.replace(/\s+/g, '');
}

/** Time zones for the pickers. */
export function timeZones(current: string): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  const list = intl.supportedValuesOf?.('timeZone') ?? ['Asia/Karachi', 'Asia/Dubai', 'Asia/Riyadh', 'Europe/London', 'UTC'];
  return current && !list.includes(current) ? [current, ...list] : list;
}

// ---------- API ----------

@Injectable({ providedIn: 'root' })
export class PlatformApi {
  private readonly api = inject(ApiClient);

  login(email: string, password: string): Observable<PlatformLoginResult> {
    return this.api.post<PlatformLoginResult>('/platform/auth/login', { email, password }, { platform: true, silent: true });
  }
  setup(mfaToken: string): Observable<Enrollment> {
    return this.api.post<Enrollment>('/platform/auth/mfa/setup', { mfa_token: mfaToken }, { platform: true, silent: true });
  }
  verify(mfaToken: string, code: string): Observable<PlatformTokens> {
    return this.api.post<PlatformTokens>('/platform/auth/mfa/verify', { mfa_token: mfaToken, code }, { platform: true, silent: true });
  }

  tenants(q: string, cursor: string | null): Observable<Page<TenantSummary>> {
    return this.api.list<TenantSummary>('/platform/tenants', { q, cursor, limit: 50 }, { platform: true });
  }
  tenant(id: string): Observable<TenantDetail> {
    return this.api.get<TenantDetail>(`/platform/tenants/${id}`, undefined, { platform: true, silent: true });
  }
  companies(tenantId: string): Observable<PlatformCompany[]> {
    return this.api.list<PlatformCompany>(`/platform/tenants/${tenantId}/companies`, undefined, { platform: true, silent: true }).pipe(map((p) => p.data));
  }
  industryTemplates(): Observable<IndustryTemplate[]> {
    return this.api.list<IndustryTemplate>('/platform/industry-templates', undefined, { platform: true, silent: true }).pipe(map((p) => p.data));
  }
  provision(body: ProvisionBody): Observable<ProvisionResult> {
    return this.api.post<ProvisionResult>('/platform/tenants', body, { platform: true, silent: true });
  }
  addCompany(tenantId: string, body: AddCompanyBody): Observable<PlatformCompany> {
    return this.api.post<PlatformCompany>(`/platform/tenants/${tenantId}/companies`, body, { platform: true, silent: true });
  }
  setModules(tenantId: string, companyId: string, modules: string[], version: number): Observable<PlatformCompany> {
    return this.api.put<PlatformCompany>(
      `/platform/tenants/${tenantId}/companies/${companyId}/modules`,
      { modules: pickable(modules), version },
      { platform: true, silent: true },
    );
  }

  plans(): Observable<Plan[]> {
    return this.api.list<Plan>('/platform/plans', undefined, { platform: true, silent: true }).pipe(map((p) => p.data));
  }
  setPlan(tenantId: string, plan: string): Observable<TenantDetail> {
    return this.api.put<TenantDetail>(`/platform/tenants/${tenantId}/plan`, { plan }, { platform: true, silent: true });
  }
  setStatus(tenantId: string, status: 'active' | 'suspended', reason: string): Observable<TenantDetail> {
    return this.api.put<TenantDetail>(`/platform/tenants/${tenantId}/status`, { status, reason }, { platform: true, silent: true });
  }

  /** "Manage account": a tenant session for the account's super admin user (ADR-0032). */
  addOperator(body: { full_name: string; email: string; password: string }): Observable<{ id: string; email: string; full_name: string }> {
    return this.api.post('/platform/admins', body, { platform: true, silent: true });
  }

  startSession(tenantId: string): Observable<OperatorSession> {
    return this.api.post<OperatorSession>(`/platform/tenants/${tenantId}/session`, { reason: 'manage account' }, { platform: true, silent: true });
  }
}
