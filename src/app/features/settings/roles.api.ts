import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { NAV, NavGroup, NavItem } from '../../core/layout/nav';
import { Role } from './users.api';

/**
 * Roles and what each may see: backend/internal/modules/core/http.go `/roles` and `/permissions`
 * (core/users.go RoleInput). A role's permissions are its menu: the sidebar shows a screen when the
 * user holds its permission (core/layout/nav.ts). Users and roles are managed by the platform super
 * admin (ADR-0032); built-in roles change only in super admin mode, the owner role never.
 */

/** POST /roles and PUT /roles/{id} (core.RoleInput). */
export interface RoleBody {
  code: string;
  name: string;
  permissions: string[];
  version?: number;
}

export interface RoleForm {
  code: string;
  name: string;
  permissions: string[];
}

export type RoleProblems = Record<string, 'required' | 'code'>;

/** The server's code rule (core codeRe): 1–20 letters, digits, hyphen or underscore. */
const CODE_RE = /^[a-z0-9][a-z0-9_-]{0,19}$/;

export function blankRole(): RoleForm {
  return { code: '', name: '', permissions: [] };
}

export function roleToForm(r: Role): RoleForm {
  return { code: r.code, name: r.name, permissions: [...r.permissions].sort() };
}

export function validateRole(f: RoleForm, create: boolean): RoleProblems {
  const e: RoleProblems = {};
  if (create) {
    const code = f.code.trim().toLowerCase();
    if (!code) e['code'] = 'required';
    else if (!CODE_RE.test(code)) e['code'] = 'code';
  }
  if (!f.name.trim()) e['name'] = 'required';
  return e;
}

export function roleBody(f: RoleForm, before: Role | null): RoleBody {
  return {
    code: before ? before.code : f.code.trim().toLowerCase(),
    name: f.name.trim(),
    permissions: [...new Set(f.permissions)].sort(),
    ...(before ? { version: before.version } : {}),
  };
}

/** The permissions a sidebar entry stands for, limited to the ones a role may carry. */
export function screenPermissions(item: Pick<NavItem, 'permission'>, grantable: ReadonlySet<string>): string[] {
  const list = item.permission ? (Array.isArray(item.permission) ? item.permission : [item.permission]) : [];
  return list.filter((p) => grantable.has(p));
}

/** A screen the role editor can switch: the sidebar entry and the permissions behind it. */
export interface ScreenChoice {
  route: string;
  label: string;
  permissions: string[];
}

export interface ScreenSection {
  label: string;
  screens: ScreenChoice[];
}

/**
 * The sidebar as the role editor shows it: every section and screen that has at least one
 * permission a role can carry. Entries without a permission (Dashboard) are open to everyone.
 */
export function screenSections(grantable: ReadonlySet<string>, nav: NavGroup[] = NAV): ScreenSection[] {
  return nav
    .map((g) => ({
      label: g.label,
      screens: g.items
        .map((i) => ({ route: i.route, label: i.label, permissions: screenPermissions(i, grantable) }))
        .filter((s) => s.permissions.length > 0),
    }))
    .filter((s) => s.screens.length > 0);
}

/** A screen is shown to the role when it holds any one of the screen's permissions. */
export function screenOn(s: ScreenChoice, held: ReadonlySet<string>): boolean {
  return s.permissions.some((p) => held.has(p));
}

/** Switches a screen: on adds every permission behind it, off removes them all. */
export function toggleScreen(perms: string[], s: ScreenChoice, on: boolean): string[] {
  const set = new Set(perms);
  for (const p of s.permissions) {
    if (on) set.add(p);
    else set.delete(p);
  }
  return [...set].sort();
}

/** Permission codes grouped by module ("sales.order.post" → "sales"), modules and codes sorted. */
export function byModule(perms: readonly string[]): { module: string; permissions: string[] }[] {
  const groups = new Map<string, string[]>();
  for (const p of perms) {
    const m = p.split('.')[0];
    if (!groups.has(m)) groups.set(m, []);
    groups.get(m)!.push(p);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([module, list]) => ({ module, permissions: list.sort() }));
}

/** "sales.quick_sale.post" → "Quick sale · post". */
export function permissionLabel(code: string): string {
  const [, resource = '', action = ''] = code.split('.');
  const words = (s: string): string => s.replace(/_/g, ' ');
  const r = words(resource);
  return `${r.charAt(0).toUpperCase()}${r.slice(1)} · ${words(action)}`;
}

/** Who may change a role. */
export function roleEditable(r: Role | null, opts: { canEdit: boolean; operator: boolean }): boolean {
  if (!opts.canEdit) return false;
  if (!r) return true;
  if (r.code === 'owner') return false;
  return !r.is_system || opts.operator;
}

@Injectable({ providedIn: 'root' })
export class RolesApi {
  private readonly api = inject(ApiClient);

  roles(): Observable<Role[]> {
    return this.api.list<Role>('/roles').pipe(map((p) => p.data));
  }
  /** Permissions a role may carry (core.GrantablePermissions). */
  permissions(): Observable<string[]> {
    return this.api.get<{ items: string[] }>('/permissions').pipe(map((r) => r.items ?? []));
  }
  create(body: RoleBody): Observable<Role> {
    return this.api.post<Role>('/roles', body, { silent: true });
  }
  update(id: string, body: RoleBody): Observable<Role> {
    return this.api.put<Role>(`/roles/${id}`, body, { silent: true });
  }
  remove(id: string): Observable<void> {
    return this.api.delete<void>(`/roles/${id}`, { silent: true });
  }
}
