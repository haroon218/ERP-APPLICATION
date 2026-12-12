import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { Translate } from '../../core/i18n/translator';

/**
 * Users (staff logins) and their roles: backend/internal/modules/core/http.go `/users` and `/roles`,
 * types in core/users.go. Users belong to the tenant; a role can be limited to a company or branch.
 */

/** A role given to a user (core.RoleAssignment). A null scope column means "all". */
export interface RoleAssignment {
  id: string;
  role_id: string;
  role_code?: string;
  role_name?: string;
  company_id: string | null;
  branch_id: string | null;
  warehouse_id: string | null;
}

/** GET /users item (core.User). The list sends each user's `roles`. */
export interface UserRow {
  id: string;
  email: string;
  full_name: string;
  phone?: string | null;
  locale: string;
  is_active: boolean;
  last_login_at?: string | null;
  version: number;
  created_at: string;
  roles?: RoleAssignment[];
}

/** GET /roles item (core.Role). */
export interface Role {
  id: string;
  code: string;
  name: string;
  is_system: boolean;
  permissions: string[];
  require_mfa: boolean;
  version: number;
}

/** A role to give and where it applies (POST /users `roles[]`, POST /users/{id}/roles). */
export interface RoleGrant {
  role_id: string;
  company_id: string | null;
  branch_id: string | null;
}

/** POST /users and PUT /users/{id} body (core.UserInput). Email and password are read on create only. */
export interface UserBody {
  email: string;
  full_name: string;
  phone?: string;
  locale?: string;
  password?: string;
  is_active?: boolean;
  roles?: RoleGrant[];
  version?: number;
}

/** What the user form edits. */
export interface UserForm {
  email: string;
  full_name: string;
  phone: string;
  password: string;
  is_active: boolean;
}

/** A role picked on the new-user form before the user exists: role id and scope key (see scopeKey). */
export interface PendingGrant {
  role_id: string;
  scope: string;
}

/** Field problems as codes; the screen shows `settings.err.<code>`. */
export type UserProblems = Record<string, 'required' | 'email' | 'password' | 'roles'>;

/** The server's rule (auth.ValidatePassword): 10 to 200 characters. */
export const MIN_PASSWORD = 10;
const MAX_PASSWORD = 200;

/** The server's check (core validEmail): something@something.something, no spaces. */
export function validEmail(s: string): boolean {
  const at = s.indexOf('@');
  return at > 0 && at < s.length - 3 && s.slice(at).includes('.') && !/\s/.test(s) && s.length <= 254;
}

export function passwordProblem(pw: string): 'password' | null {
  return pw.length < MIN_PASSWORD || pw.length > MAX_PASSWORD ? 'password' : null;
}

export function blankUser(): UserForm {
  return { email: '', full_name: '', phone: '', password: '', is_active: true };
}

export function userToForm(u: UserRow): UserForm {
  return { email: u.email, full_name: u.full_name, phone: u.phone ?? '', password: '', is_active: u.is_active };
}

/** On create: email, name, password and at least one role. On update only the name is required. */
export function validateUser(f: UserForm, create: boolean, roleCount: number): UserProblems {
  const e: UserProblems = {};
  if (!f.full_name.trim()) e['full_name'] = 'required';
  if (create) {
    const email = f.email.trim();
    if (!validEmail(email)) e['email'] = email ? 'email' : 'required';
    const pw = passwordProblem(f.password);
    if (pw) e['password'] = pw;
    if (roleCount === 0) e['roles'] = 'roles';
  }
  return e;
}

/**
 * The body to send. On create the email, password and roles go too. On update the server takes
 * name, phone, locale and active flag: the stored locale goes back unchanged (it would reset to en).
 */
export function userBody(f: UserForm, before: UserRow | null, grants: RoleGrant[] = []): UserBody {
  if (!before) {
    const phone = f.phone.trim();
    return {
      email: f.email.trim().toLowerCase(),
      full_name: f.full_name.trim(),
      phone: phone || undefined,
      password: f.password,
      roles: grants,
    };
  }
  return {
    email: before.email,
    full_name: f.full_name.trim(),
    phone: f.phone.trim(),
    locale: before.locale,
    is_active: f.is_active,
    version: before.version,
  };
}

// ---------- role scope ----------

/**
 * Scope of a role as one select value: '' everywhere, `c:<company>` one company,
 * `b:<company>:<branch>` one branch of a company.
 */
export function scopeKey(companyId: string | null, branchId: string | null): string {
  if (!companyId) return '';
  return branchId ? `b:${companyId}:${branchId}` : `c:${companyId}`;
}

export function grantOf(roleId: string, scope: string): RoleGrant {
  const [kind, company, branch] = scope.split(':');
  if (kind === 'b' && company && branch) return { role_id: roleId, company_id: company, branch_id: branch };
  if (kind === 'c' && company) return { role_id: roleId, company_id: company, branch_id: null };
  return { role_id: roleId, company_id: null, branch_id: null };
}

interface Named {
  id: string;
  name: string;
}

/**
 * Scope choices: every company, each company the admin works in, and each branch of the company
 * in use now.
 */
export function scopeOptions(companies: Named[], companyId: string | null, branches: Named[], t: Translate): { value: string; label: string }[] {
  const current = companies.find((c) => c.id === companyId);
  return [
    { value: '', label: t('settings.users.scopeAll') },
    ...companies.map((c) => ({ value: scopeKey(c.id, null), label: c.name })),
    ...(current ? branches.map((b) => ({ value: scopeKey(current.id, b.id), label: `${current.name} · ${b.name}` })) : []),
  ];
}

/** Where an assignment applies, in words. Companies and branches the admin cannot see are named generically. */
export function scopeLabel(
  ra: { company_id: string | null; branch_id: string | null; warehouse_id?: string | null },
  companies: Named[],
  branches: Named[],
  t: Translate,
): string {
  if (!ra.company_id) return t('settings.users.scopeAll');
  const parts = [companies.find((c) => c.id === ra.company_id)?.name ?? t('settings.users.otherCompany')];
  if (ra.branch_id) parts.push(branches.find((b) => b.id === ra.branch_id)?.name ?? t('settings.users.aBranch'));
  if (ra.warehouse_id) parts.push(t('settings.users.oneWarehouse'));
  return parts.join(' · ');
}

/** Role names of a user for the list, each once. */
export function roleNames(u: UserRow): string {
  return [...new Set((u.roles ?? []).map((r) => r.role_name || r.role_code || ''))].filter(Boolean).join(', ');
}

/** Core user endpoints. The user list is keyset-paged and searchable by name or email. */
@Injectable({ providedIn: 'root' })
export class UsersApi {
  private readonly api = inject(ApiClient);

  users(q: string, cursor: string | null): Observable<Page<UserRow>> {
    return this.api.list<UserRow>('/users', { q, cursor, limit: 50 });
  }
  user(id: string): Observable<UserRow> {
    return this.api.get<UserRow>(`/users/${id}`);
  }
  createUser(body: UserBody): Observable<UserRow> {
    return this.api.post<UserRow>('/users', body, { silent: true });
  }
  updateUser(id: string, body: UserBody): Observable<UserRow> {
    return this.api.put<UserRow>(`/users/${id}`, body, { silent: true });
  }
  /** Sets a new password and signs the user out everywhere. */
  resetPassword(id: string, password: string): Observable<void> {
    return this.api.post<void>(`/users/${id}/reset-password`, { password }, { silent: true });
  }
  /** Removes the user's two-factor sign-in; they set it up again at their next sign-in. */
  resetMfa(id: string): Observable<void> {
    return this.api.delete<void>(`/users/${id}/mfa`, { silent: true });
  }
  /** Removes the user's supervisor PIN and its lock. */
  resetPin(id: string): Observable<void> {
    return this.api.delete<void>(`/users/${id}/pin`, { silent: true });
  }

  userRoles(id: string): Observable<RoleAssignment[]> {
    return this.api.list<RoleAssignment>(`/users/${id}/roles`).pipe(map((p) => p.data));
  }
  assignRole(id: string, grant: RoleGrant): Observable<RoleAssignment> {
    return this.api.post<RoleAssignment>(`/users/${id}/roles`, grant, { silent: true });
  }
  removeRole(id: string, assignmentId: string): Observable<void> {
    return this.api.delete<void>(`/users/${id}/roles/${assignmentId}`, { silent: true });
  }

  /** Every role of the tenant (needs core.role.view). */
  roles(): Observable<Role[]> {
    return this.api.list<Role>('/roles', undefined, { silent: true }).pipe(map((p) => p.data));
  }
}
