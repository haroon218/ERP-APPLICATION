import { NavGroup } from '../../core/layout/nav';
import { activeGroup } from '../../core/layout/shell';
import {
  blankRole,
  byModule,
  permissionLabel,
  roleBody,
  roleEditable,
  screenOn,
  screenSections,
  toggleScreen,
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

  it('switches a whole screen on and off', () => {
    const pos = screenSections(grantable, NAV_FIXTURE)[0].screens[0];
    let perms = toggleScreen(['sales.quick_sale.post'], pos, true);
    expect(perms).toEqual(['pos.sale.create', 'pos.shift.open', 'sales.quick_sale.post']);
    expect(screenOn(pos, new Set(perms))).toBeTrue();
    perms = toggleScreen(perms, pos, false);
    expect(perms).toEqual(['sales.quick_sale.post']);
    // One of the screen's permissions is enough for the menu to show it.
    expect(screenOn(pos, new Set(['pos.shift.open']))).toBeTrue();
  });

  it('groups permissions by module and names them', () => {
    expect(byModule(['sales.quick_sale.post', 'core.user.view', 'core.branch.view'])).toEqual([
      { module: 'core', permissions: ['core.branch.view', 'core.user.view'] },
      { module: 'sales', permissions: ['sales.quick_sale.post'] },
    ]);
    expect(permissionLabel('sales.quick_sale.post')).toBe('Quick sale · post');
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
