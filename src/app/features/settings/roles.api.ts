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

/** The actions every record type can have, in the order the editor shows them; the rest are special ones. */
export const BASE_ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'post', 'cancel', 'print', 'export'] as const;

export type AccessLevel = 'none' | 'view' | 'some' | 'all';

/** One record type of a module: its everyday actions by column, and the actions only it has. */
export interface AccessRow {
  resource: string;
  label: string;
  base: Partial<Record<string, string>>;
  special: { code: string; label: string }[];
}

export interface AccessModule {
  module: string;
  permissions: string[];
  rows: AccessRow[];
  /** Menu entries that open with a permission of this module. */
  screens: ScreenChoice[];
}

const words = (s: string): string => s.replace(/_/g, ' ');
const sentence = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/** Order of the modules in the editor, the same as the menu; an unknown one comes last. */
const MODULE_ORDER = ['sales', 'pos', 'inventory', 'purchase', 'wms', 'mfg', 'projects', 'acct', 'hr', 'payroll', 'reports', 'core', 'audit'];
const orderOf = (m: string): number => (MODULE_ORDER.indexOf(m) + 1 || 99);

/** Permissions that only let someone look: every report too, but not saving or sending one. */
export function isView(code: string): boolean {
  return code.split('.')[2] === 'view';
}

export function accessLevel(permissions: readonly string[], held: ReadonlySet<string>): AccessLevel {
  const on = permissions.filter((p) => held.has(p));
  if (!on.length) return 'none';
  if (on.length === permissions.length) return 'all';
  const views = permissions.filter(isView);
  return on.length === views.length && on.every(isView) ? 'view' : 'some';
}

/** Gives a module one level: other modules keep what they have. */
export function setLevel(perms: readonly string[], module: readonly string[], level: 'none' | 'view' | 'all'): string[] {
  const out = new Set(perms);
  for (const p of module) {
    if (level === 'all' || (level === 'view' && isView(p))) out.add(p);
    else out.delete(p);
  }
  return [...out].sort();
}

/**
 * What the role editor lists. A module switched off for the company (all its permissions denied) is
 * left out, unless the role already holds something of it, so nothing stays hidden.
 */
export function accessModules(grantable: readonly string[], held: readonly string[], denied: ReadonlySet<string>, nav: NavGroup[] = NAV): AccessModule[] {
  const heldSet = new Set(held);
  const all = [...new Set([...grantable, ...held.filter((p) => p !== '*')])];
  const screens = screenSections(new Set(all), nav).flatMap((s) => s.screens);
  return byModule(all)
    .filter((m) => m.permissions.some((p) => heldSet.has(p) || !denied.has(p)))
    .sort((a, b) => orderOf(a.module) - orderOf(b.module))
    .map(({ module, permissions }) => {
      const rows = new Map<string, AccessRow>();
      for (const code of permissions) {
        const [, resource = '', action = ''] = code.split('.');
        const row = rows.get(resource) ?? { resource, label: sentence(words(resource)), base: {}, special: [] };
        if ((BASE_ACTIONS as readonly string[]).includes(action)) row.base[action] = code;
        else row.special.push({ code, label: sentence(words(action || resource)) });
        rows.set(resource, row);
      }
      return { module, permissions, rows: [...rows.values()], screens: screens.filter((s) => s.permissions.some((p) => p.startsWith(`${module}.`))) };
    });
}

/** The modules with only the rows that match the words typed; the whole module when its name matches. */
export function findAccess(modules: AccessModule[], text: string, nameOf: (module: string) => string): AccessModule[] {
  const q = text.trim().toLowerCase();
  if (!q) return modules;
  return modules
    .map((m) =>
      nameOf(m.module).toLowerCase().includes(q)
        ? m
        : { ...m, rows: m.rows.filter((r) => r.label.toLowerCase().includes(q) || r.special.some((x) => x.label.toLowerCase().includes(q))) },
    )
    .filter((m) => m.rows.length > 0);
}

/** A screen is shown to the role when it holds any one of the screen's permissions. */
export function screenOn(s: ScreenChoice, held: ReadonlySet<string>): boolean {
  return s.permissions.some((p) => held.has(p));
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
