import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import Aura from '@primeuix/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { EMPTY } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { provideI18nTesting } from '../../core/i18n/i18n.testing';
import { UserFormPage } from './user-form.page';
import { UserListPage } from './user-list.page';
import { Role, RoleAssignment, UserRow } from './users.api';

const page = <T>(items: T[], next_cursor?: string): { items: T[]; next_cursor?: string } => ({ items, next_cursor });

const CASHIER: Role = { id: 'r1', code: 'cashier', name: 'Cashier', is_system: true, permissions: ['pos.sale.create'], require_mfa: false, version: 1 };
const MANAGER: Role = { id: 'r2', code: 'manager', name: 'Manager', is_system: true, permissions: ['*'], require_mfa: false, version: 1 };

const AT_MAIN: RoleAssignment = { id: 'a1', role_id: 'r1', role_code: 'cashier', role_name: 'Cashier', company_id: 'c1', branch_id: null, warehouse_id: null };

const SANA: UserRow = {
  id: 'u1',
  email: 'sana@shop.pk',
  full_name: 'Sana Khan',
  phone: '0300-1',
  locale: 'ur',
  is_active: true,
  last_login_at: '2026-12-01T09:30:00Z',
  version: 4,
  created_at: '2026-01-01T00:00:00Z',
  roles: [AT_MAIN],
};
const OLD: UserRow = { ...SANA, id: 'u2', email: 'old@shop.pk', full_name: 'Old Staff', is_active: false, roles: [] };

/** Every user permission; a test takes some away. */
const ALL = ['core.user.view', 'core.user.create', 'core.user.edit', 'core.user.reset_password', 'core.role.view'];

/** Settings → Users: list and form against a fake API. */
describe('settings users pages', () => {
  let ctrl: HttpTestingController;
  let perms: Set<string>;
  let navigateByUrl: jasmine.Spy;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        providePrimeNG({ theme: { preset: Aura } }),
        provideI18nTesting(),
        // The role scope offers the companies of the admin and the branches of the company in use.
        {
          provide: ContextStore,
          useValue: {
            company: signal({ id: 'c1', name: 'Main Traders' }),
            companyId: signal('c1'),
            companies: signal([
              { id: 'c1', name: 'Main Traders' },
              { id: 'c2', name: 'Side Business' },
            ]),
            branches: signal([{ id: 'b1', name: 'Head Office' }]),
            branchId: signal('b1'),
          },
        },
      ],
    });
    ctrl = TestBed.inject(HttpTestingController);
    perms = new Set(ALL);
    const auth = TestBed.inject(AuthStore);
    spyOn(auth, 'can').and.callFake((p: string) => perms.has(p));
    spyOn(auth, 'loadMe').and.returnValue(EMPTY);
    const router = TestBed.inject(Router);
    navigateByUrl = spyOn(router, 'navigateByUrl').and.resolveTo(true);
    spyOn(router, 'navigate').and.resolveTo(true);
  });

  async function render<T>(type: Type<T>, inputs: Record<string, unknown> = {}): Promise<ComponentFixture<T>> {
    const fixture = TestBed.createComponent(type);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    await settle(fixture);
    return fixture;
  }

  async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
    await new Promise((r) => setTimeout(r, 260));
    await fixture.whenStable();
  }

  const text = (f: ComponentFixture<unknown>): string => (f.nativeElement as HTMLElement).textContent ?? '';
  const gets = (url: string): TestRequest[] => ctrl.match((r) => r.method === 'GET' && r.url === url);
  const flush = (url: string, body: object | null): void => gets(url).forEach((r) => r.flush(body));
  /** Calls a protected method of the page. */
  const call = (f: ComponentFixture<unknown>, name: string, ...args: unknown[]): unknown =>
    (f.componentInstance as Record<string, (...a: unknown[]) => unknown>)[name](...args);
  /** A protected signal of the page. */
  const sig = <T>(f: ComponentFixture<unknown>, name: string): { (): T; set(v: T): void } =>
    (f.componentInstance as unknown as Record<string, { (): T; set(v: T): void }>)[name];

  // ---- list ----

  it('Users: rows with roles and status; search asks the API; more pages load by cursor', async () => {
    const f = await render(UserListPage);
    const first = gets('/api/v1/users');
    expect(first.length).toBe(1);
    expect(first[0].request.params.get('limit')).toBe('50');
    first[0].flush(page([SANA, OLD], 'next-1'));
    await f.whenStable();
    expect(text(f)).toContain('Sana Khan');
    expect(text(f)).toContain('sana@shop.pk');
    expect(text(f)).toContain('Cashier');
    expect(text(f)).toContain('No roles');
    expect(text(f)).toContain('Inactive');
    expect(text(f)).toContain('New user');
    expect(text(f)).toContain('Load more');

    (f.componentInstance as unknown as { list: { more(): void } }).list.more();
    const more = gets('/api/v1/users');
    expect(more[0].request.params.get('cursor')).toBe('next-1');
    more[0].flush(page([]));

    (f.componentInstance as unknown as { typed: { next(v: string): void } }).typed.next(' sana ');
    await settle(f);
    const searched = gets('/api/v1/users');
    expect(searched.length).toBe(1);
    expect(searched[0].request.params.get('q')).toBe('sana');
    searched[0].flush(page([]));
    await f.whenStable();
    expect(text(f)).toContain('No user matches your search');
  });

  it('Users: no "New user" without core.user.create', async () => {
    perms.delete('core.user.create');
    const f = await render(UserListPage);
    flush('/api/v1/users', page([SANA]));
    await f.whenStable();
    expect(text(f)).not.toContain('New user');
  });

  // ---- new user ----

  it('New user: checks the form, collects roles for the company in use, then posts them with the user', async () => {
    const f = await render(UserFormPage);
    flush('/api/v1/roles', page([CASHIER, MANAGER]));
    await f.whenStable();
    expect(sig<string>(f, 'newScope')()).toBe('c:c1');

    call(f, 'save');
    await f.whenStable();
    expect(ctrl.match((r) => r.method === 'POST').length).toBe(0);
    expect(text(f)).toContain('Required.');
    expect(text(f)).toContain('Give the user at least one role.');

    call(f, 'set', 'email', 'Ali@Shop.PK');
    call(f, 'set', 'full_name', 'Ali Raza');
    call(f, 'set', 'password', 'short');
    sig<string | null>(f, 'newRole').set('r1');
    call(f, 'addRole');
    // The same role and scope twice is kept once; a branch scope is a second assignment.
    sig<string | null>(f, 'newRole').set('r1');
    call(f, 'addRole');
    sig<string | null>(f, 'newRole').set('r2');
    sig<string>(f, 'newScope').set('b:c1:b1');
    call(f, 'addRole');
    await f.whenStable();
    expect(text(f)).toContain('Cashier');
    expect(text(f)).toContain('Main Traders · Head Office');

    call(f, 'save');
    await f.whenStable();
    expect(ctrl.match((r) => r.method === 'POST').length).toBe(0);
    expect(text(f)).toContain('10 to 200 characters.');

    call(f, 'set', 'password', 'a-long-password');
    call(f, 'save');
    let req = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/users');
    expect(req.request.body).toEqual({
      email: 'ali@shop.pk',
      full_name: 'Ali Raza',
      phone: undefined,
      password: 'a-long-password',
      roles: [
        { role_id: 'r1', company_id: 'c1', branch_id: null },
        { role_id: 'r2', company_id: 'c1', branch_id: 'b1' },
      ],
    });
    // The server's field message shows under the field.
    req.flush({ code: 'duplicate', title: 'Conflict', detail: 'A user with the email "ali@shop.pk" already exists.', fields: { email: 'already used' } }, { status: 409, statusText: 'Conflict' });
    await f.whenStable();
    expect(text(f)).toContain('already used');
    expect(navigateByUrl).not.toHaveBeenCalled();

    call(f, 'set', 'email', 'ali2@shop.pk');
    call(f, 'save');
    req = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/users');
    req.flush({ ...SANA, id: 'u9', email: 'ali2@shop.pk', full_name: 'Ali Raza' });
    await f.whenStable();
    expect(navigateByUrl).toHaveBeenCalledWith('/settings/users');
  });

  it('New user: without core.role.view the role picker says why', async () => {
    const f = await render(UserFormPage);
    gets('/api/v1/roles').forEach((r) => r.flush({ code: 'forbidden', title: 'You are not allowed to do this' }, { status: 403, statusText: 'Forbidden' }));
    await f.whenStable();
    expect(text(f)).toContain('You are not allowed to do this');
  });

  // ---- edit user ----

  it('Edit user: puts name, phone, active, the stored locale and the version', async () => {
    const f = await render(UserFormPage, { id: 'u1' });
    expect(f.nativeElement.querySelector('erp-skeleton')).not.toBeNull();
    flush('/api/v1/users/u1', SANA);
    flush('/api/v1/users/u1/roles', page([AT_MAIN]));
    flush('/api/v1/roles', page([CASHIER, MANAGER]));
    await f.whenStable();
    expect(text(f)).toContain('sana@shop.pk');
    expect(text(f)).toContain('Cashier');
    expect(text(f)).toContain('Main Traders');
    expect(text(f)).toContain('Reset password');

    call(f, 'set', 'full_name', 'Sana K.');
    call(f, 'set', 'is_active', false);
    call(f, 'save');
    const req = ctrl.expectOne((r) => r.method === 'PUT' && r.url === '/api/v1/users/u1');
    expect(req.request.body).toEqual({ email: 'sana@shop.pk', full_name: 'Sana K.', phone: '0300-1', locale: 'ur', is_active: false, version: 4 });
    req.flush({ ...SANA, full_name: 'Sana K.', is_active: false, version: 5 });
    await f.whenStable();
    expect(navigateByUrl).toHaveBeenCalledWith('/settings/users');
  });

  it('Edit user: gives and takes away roles at once; a refusal is shown in the roles card', async () => {
    const f = await render(UserFormPage, { id: 'u1' });
    flush('/api/v1/users/u1', SANA);
    flush('/api/v1/users/u1/roles', page([AT_MAIN]));
    flush('/api/v1/roles', page([CASHIER, MANAGER]));
    await f.whenStable();

    sig<string | null>(f, 'newRole').set('r2');
    sig<string>(f, 'newScope').set('');
    call(f, 'addRole');
    const add = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/users/u1/roles');
    expect(add.request.body).toEqual({ role_id: 'r2', company_id: null, branch_id: null });
    add.flush({ id: 'a2', role_id: 'r2', role_code: 'manager', role_name: 'Manager', company_id: null, branch_id: null, warehouse_id: null });
    await f.whenStable();
    expect(text(f)).toContain('Manager');
    expect(text(f)).toContain('Every company');

    call(f, 'removeRole', 'a2');
    const refused = ctrl.expectOne((r) => r.method === 'DELETE' && r.url === '/api/v1/users/u1/roles/a2');
    refused.flush({ code: 'last_owner', title: 'This is the only active owner.' }, { status: 409, statusText: 'Conflict' });
    await f.whenStable();
    expect(f.nativeElement.querySelector('[role=alert]')?.textContent).toContain('This is the only active owner.');
    expect(text(f)).toContain('Manager');

    call(f, 'removeRole', 'a1');
    ctrl.expectOne((r) => r.method === 'DELETE' && r.url === '/api/v1/users/u1/roles/a1').flush(null);
    await f.whenStable();
    expect((sig<RoleAssignment[]>(f, 'assignments')()).map((a) => a.id)).toEqual(['a2']);
  });

  it('Edit user: password reset checks the length first; two-factor and PIN resets call their endpoints', async () => {
    const f = await render(UserFormPage, { id: 'u1' });
    flush('/api/v1/users/u1', SANA);
    flush('/api/v1/users/u1/roles', page([AT_MAIN]));
    flush('/api/v1/roles', page([CASHIER]));
    await f.whenStable();

    call(f, 'openPassword');
    sig<string>(f, 'newPassword').set('short');
    call(f, 'resetPassword');
    expect(ctrl.match((r) => r.method === 'POST').length).toBe(0);
    expect(sig<string>(f, 'passwordError')()).toBe('10 to 200 characters.');

    sig<string>(f, 'newPassword').set('another-long-one');
    call(f, 'resetPassword');
    const pw = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/users/u1/reset-password');
    expect(pw.request.body).toEqual({ password: 'another-long-one' });
    pw.flush(null);
    await f.whenStable();
    expect(sig<boolean>(f, 'passwordOpen')()).toBeFalse();

    sig<string | null>(f, 'confirm').set('mfa');
    call(f, 'resetFactor');
    ctrl.expectOne((r) => r.method === 'DELETE' && r.url === '/api/v1/users/u1/mfa').flush(null);
    sig<string | null>(f, 'confirm').set('pin');
    call(f, 'resetFactor');
    const pin = ctrl.expectOne((r) => r.method === 'DELETE' && r.url === '/api/v1/users/u1/pin');
    pin.flush({ code: 'self_reset', title: 'Use your own security settings' }, { status: 409, statusText: 'Conflict' });
    await f.whenStable();
    expect(text(f)).toContain('Use your own security settings');
  });

  it('Edit user: view only without core.user.edit, no resets without core.user.reset_password', async () => {
    perms.delete('core.user.edit');
    perms.delete('core.user.reset_password');
    const f = await render(UserFormPage, { id: 'u1' });
    flush('/api/v1/users/u1', SANA);
    flush('/api/v1/users/u1/roles', page([AT_MAIN]));
    await f.whenStable();
    // Without the right to change roles the role list is not even asked for.
    expect(gets('/api/v1/roles').length).toBe(0);
    expect(text(f)).toContain('You can view this but not change it.');
    expect(text(f)).not.toContain('Reset password');
    expect(text(f)).not.toContain('Add role');
    call(f, 'save');
    expect(ctrl.match((r) => r.method === 'PUT').length).toBe(0);
  });

  it('Edit user: load error with retry', async () => {
    const f = await render(UserFormPage, { id: 'u1' });
    gets('/api/v1/users/u1').forEach((r) => r.flush({ code: 'not_found', title: 'The user was not found' }, { status: 404, statusText: 'Not Found' }));
    await f.whenStable();
    expect(f.nativeElement.querySelector('erp-error-state')).not.toBeNull();
  });
});
