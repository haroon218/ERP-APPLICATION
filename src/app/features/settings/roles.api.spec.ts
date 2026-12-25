import { NavGroup } from '../../core/layout/nav';
import { activeGroup } from '../../core/layout/shell';
import {
  accessLevel,
  accessModules,
  blankRole,
  byModule,
  findAccess,
  roleBody,
  roleEditable,
  screenOn,
  screenSections,
  setLevel,
  validateRole,
} from './roles.api';
import { Role } from './users.api';

const NAV_FIXTURE: NavGroup[] = [
  { label: 'Home', items: [{ label: 'Dashboard', route: '/home' }] },
  {
    label: 'Sell',
    items: [
      { label: 'Point of Sale', route: '/pos', permission: ['pos.sale.create', 'pos.shift.open'] },
      { label: 'Quick Sale', route: '/sales/quick', permission: 'sales.quick_sale.post' },
    ],
  },
  { label: 'Settings', items: [{ label: 'Companies', route: '/settings/companies', permission: ['core.company.view', 'core.company.create'] }] },
];

function role(over: Partial<Role> = {}): Role {
  return { id: 'r1', code: 'clerk', name: 'Clerk', is_system: false, permissions: [], require_mfa: false, version: 3, ...over };
}

describe('role editor helpers', () => {
  const grantable = new Set(['pos.sale.create', 'pos.shift.open', 'sales.quick_sale.post', 'core.company.view']);

  it('lists the sidebar screens a role can be given, leaving out open and platform-only entries', () => {
    const sections = screenSections(grantable, NAV_FIXTURE);
    expect(sections.map((s) => s.label)).toEqual(['Sell', 'Settings']);
    expect(sections[0].screens.map((s) => s.permissions)).toEqual([['pos.sale.create', 'pos.shift.open'], ['sales.quick_sale.post']]);
    // core.company.create is platform-only: the server never offers it, so the screen carries view only.
    expect(sections[1].screens[0].permissions).toEqual(['core.company.view']);
  });

  it('gives a module one level and tells which one it has', () => {
    const sales = ['sales.order.create', 'sales.order.view', 'sales.quotation.view'];
    expect(accessLevel(sales, new Set())).toBe('none');
    const view = setLevel(['core.party.view'], sales, 'view');
    expect(view).toEqual(['core.party.view', 'sales.order.view', 'sales.quotation.view']);
    expect(accessLevel(sales, new Set(view))).toBe('view');
    expect(accessLevel(sales, new Set(['sales.order.view']))).toBe('some');
    const all = setLevel(view, sales, 'all');
    expect(accessLevel(sales, new Set(all))).toBe('all');
    expect(setLevel(all, sales, 'none')).toEqual(['core.party.view']);
  });

  it('lists only the modules the company has, and any other the role already holds', () => {
    const codes = ['hr.shift.view', 'mfg.bom.view', 'pos.sale.create', 'pos.shift.open'];
    const denied = new Set(['hr.shift.view', 'mfg.bom.view']);
    expect(accessModules(codes, [], denied, NAV_FIXTURE).map((m) => m.module)).toEqual(['pos']);
    const list = accessModules(codes, ['hr.shift.view'], denied, NAV_FIXTURE);
    expect(list.map((m) => m.module)).toEqual(['pos', 'hr']);
    expect(list[0].screens.map((x) => x.label)).toEqual(['Point of Sale']);
    expect(list[0].rows[0]).toEqual({ resource: 'sale', label: 'Sale', base: { create: 'pos.sale.create' }, special: [] });
    expect(list[0].rows[1].special).toEqual([{ code: 'pos.shift.open', label: 'Open' }]);
  });

  it('finds a record type or a whole module by name', () => {
    const list = accessModules(['pos.sale.create', 'pos.shift.open', 'sales.order.view'], [], new Set(), NAV_FIXTURE);
    const name = (m: string) => (m === 'sales' ? 'Selling' : 'Till');
    expect(findAccess(list, 'shift', name).map((m) => m.rows.map((r) => r.resource))).toEqual([['shift']]);
    expect(findAccess(list, 'sell', name).map((m) => m.module)).toEqual(['sales']);
    expect(findAccess(list, ' ', name).length).toBe(2);
  });

  it('groups permissions by module', () => {
    expect(byModule(['sales.quick_sale.post', 'core.user.view', 'core.branch.view'])).toEqual([
      { module: 'core', permissions: ['core.branch.view', 'core.user.view'] },
      { module: 'sales', permissions: ['sales.quick_sale.post'] },
    ]);
  });

  it('validates code and name like the server and builds the body', () => {
    expect(validateRole(blankRole(), true)).toEqual({ code: 'required', name: 'required' });
    expect(validateRole({ code: 'Bad Code!', name: 'x', permissions: [] }, true)).toEqual({ code: 'code' });
    expect(validateRole({ code: '', name: 'Renamed', permissions: [] }, false)).toEqual({});
    expect(roleBody({ code: ' Stock_Clerk ', name: ' Stock clerk ', permissions: ['b.x.y', 'a.x.y', 'b.x.y'] }, null)).toEqual({
      code: 'stock_clerk',
      name: 'Stock clerk',
      permissions: ['a.x.y', 'b.x.y'],
    });
    expect(roleBody({ code: 'ignored', name: 'Clerk', permissions: [] }, role())).toEqual({ code: 'clerk', name: 'Clerk', permissions: [], version: 3 });
  });

  it('lets only the super admin change built-in roles, and nobody the owner role', () => {
    const custom = role();
    const builtIn = role({ code: 'cashier', is_system: true });
    const owner = role({ code: 'owner', is_system: true, permissions: ['*'] });
    expect(roleEditable(custom, { canEdit: true, operator: false })).toBeTrue();
    expect(roleEditable(custom, { canEdit: false, operator: true })).toBeFalse();
    expect(roleEditable(builtIn, { canEdit: true, operator: false })).toBeFalse();
    expect(roleEditable(builtIn, { canEdit: true, operator: true })).toBeTrue();
    expect(roleEditable(owner, { canEdit: true, operator: true })).toBeFalse();
    expect(roleEditable(null, { canEdit: true, operator: false })).toBeTrue();
  });
});

describe('sidebar section of the page on screen', () => {
  it('picks the section of the longest matching route', () => {
    expect(activeGroup(NAV_FIXTURE, '/sales/quick?x=1')).toBe('Sell');
    expect(activeGroup(NAV_FIXTURE, '/settings/companies/abc')).toBe('Settings');
    expect(activeGroup(NAV_FIXTURE, '/home')).toBe('Home');
    expect(activeGroup(NAV_FIXTURE, '/posx')).toBeNull();
  });
});
