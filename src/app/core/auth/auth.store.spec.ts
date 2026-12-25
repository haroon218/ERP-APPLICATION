import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Observable } from 'rxjs';
import { Router, UrlTree, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ContextStore } from '../context/context.store';
import { CanDirective } from '../permissions/can.directive';
import { authGuard, permissionGuard } from './auth.guard';
import { AuthStore, Me } from './auth.store';

/** GET /auth/me as the API sends it: companies without branches, permissions and scope. */
const ME: Me = {
  user: { id: 'u1', email: 'cashier@example.test', full_name: 'Cashier', locale: 'en' },
  tenant: { id: 't1', name: 'Demo', slug: 'demo' },
  companies: [
    { id: 'c1', code: 'C1', name: 'Company One', base_currency: 'PKR' },
    { id: 'c2', code: 'C2', name: 'Company Two', base_currency: 'USD' },
  ],
  permissions: ['inventory.item.view', 'sales.quick_sale.create'],
  scope: { all_branches: true, all_warehouses: true },
};

const TOKENS = { access_token: 'tok', refresh_token: 'r0', token_type: 'Bearer', expires_in: 900 };

@Component({ template: 'home' })
class HomeStub {}
@Component({ template: 'login' })
class LoginStub {}
@Component({ template: 'secret' })
class SecretStub {}

@Component({
  imports: [CanDirective],
  template: `<button *erpCan="'sales.quick_sale.create'" id="yes">Sell</button><button *erpCan="'acct.journal.post_manual'" id="no">Post</button>`,
})
class CanHost {}

describe('AuthStore, guards and context', () => {
  let auth: AuthStore;
  let ctrl: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          { path: 'login', component: LoginStub },
          { path: 'home', component: HomeStub },
          { path: 'secret', component: SecretStub, canActivate: [authGuard, permissionGuard('acct.journal.post_manual')] },
          { path: 'sell', component: SecretStub, canActivate: [authGuard, permissionGuard('sales.quick_sale.create')] },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    auth = TestBed.inject(AuthStore);
    ctrl = TestBed.inject(HttpTestingController);
  });

  afterEach(() => ctrl.verify());

  /**
   * Answers GET /auth/me: first the tenant-level answer (no company yet), then, when the user has
   * companies, the second call for the active company.
   */
  function flushMe(me: Me, forCompany: Me = { ...me, company_id: me.companies[0]?.id }): void {
    ctrl.expectOne('/api/v1/auth/me').flush(me);
    if (!me.company_id && me.companies.length) ctrl.expectOne('/api/v1/auth/me').flush(forCompany);
  }

  function signIn(me: Me = ME, body: object = TOKENS, forCompany?: Me): Me | undefined {
    let got: Me | undefined;
    auth.login({ tenant: 'demo', email: me.user.email, password: 'pw' }).subscribe((m) => (got = m as Me));
    const login = ctrl.expectOne('/api/v1/auth/login');
    expect(login.request.method).toBe('POST');
    expect(login.request.body).toEqual({ tenant: 'demo', email: me.user.email, password: 'pw' });
    login.flush(body);
    flushMe(me, forCompany);
    return got;
  }

  it('starts signed out', () => {
    expect(auth.isAuthenticated()).toBeFalse();
    expect(auth.accessToken()).toBeNull();
    expect(auth.can('sales.quick_sale.create')).toBeFalse();
  });

  it('logs in, keeps the access token in memory and the refresh token in the tab session', () => {
    const me = signIn();
    expect(me?.user.full_name).toBe('Cashier');
    expect(auth.isAuthenticated()).toBeTrue();
    expect(auth.accessToken()).toBe('tok');
    expect(sessionStorage.getItem('erp.refresh')).toBe('r0');
    expect(localStorage.length).toBe(0);
  });

  it('never writes the access token to storage', () => {
    signIn(ME, { ...TOKENS, access_token: 'secret-access' });
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(stored).not.toContain('secret-access');
  });

  it('passes a failed login to the caller and stays signed out', () => {
    let status = 0;
    auth.login({ tenant: 'demo', email: 'x@example.test', password: 'bad' }).subscribe({ error: (e) => (status = e.status) });
    ctrl
      .expectOne('/api/v1/auth/login')
      .flush({ type: 'https://erp.local/problems/invalid_credentials', title: 'Sign-in failed', status: 401, code: 'invalid_credentials' }, { status: 401, statusText: 'Unauthorized' });
    expect(status).toBe(401);
    expect(auth.isAuthenticated()).toBeFalse();
  });

  it('checks permissions, with * meaning everything', () => {
    signIn();
    expect(auth.can('sales.quick_sale.create')).toBeTrue();
    expect(auth.can('acct.journal.post_manual')).toBeFalse();
    auth.clear();
    signIn({ ...ME, permissions: ['*'] });
    expect(auth.can('acct.journal.post_manual')).toBeTrue();
  });

  it('denies what the API denies, even to * (modules switched off, creating companies)', () => {
    signIn({ ...ME, permissions: ['*'], denied_permissions: ['pos.sale.create', 'core.company.create'] });
    expect(auth.can('pos.sale.create')).toBeFalse();
    expect(auth.can('core.company.create')).toBeFalse();
    expect(auth.can('sales.quick_sale.post')).toBeTrue();
  });

  it('asks /auth/me again for the active company and keeps that answer', () => {
    const tenantWide: Me = { ...ME, permissions: ['*'] };
    let got: Me | undefined;
    auth.login({ tenant: 'demo', email: ME.user.email, password: 'pw' }).subscribe((m) => (got = m as Me));
    ctrl.expectOne('/api/v1/auth/login').flush(TOKENS);
    ctrl.expectOne('/api/v1/auth/me').flush(tenantWide);
    expect(got).toBeUndefined(); // sign-in finishes with the company's permissions, not the tenant's
    ctrl.expectOne('/api/v1/auth/me').flush({ ...tenantWide, company_id: 'c1', denied_permissions: ['pos.sale.create'] });
    expect(got?.company_id).toBe('c1');
    expect(auth.can('pos.sale.create')).toBeFalse();
    expect(auth.can('inventory.item.view')).toBeTrue();
  });

  it('keeps the tenant-level answer when the company call fails', () => {
    let got: Me | undefined;
    auth.login({ tenant: 'demo', email: ME.user.email, password: 'pw' }).subscribe((m) => (got = m as Me));
    ctrl.expectOne('/api/v1/auth/login').flush(TOKENS);
    ctrl.expectOne('/api/v1/auth/me').flush(ME);
    ctrl.expectOne('/api/v1/auth/me').flush({ code: 'no_company_access', title: 'No access', status: 403 }, { status: 403, statusText: 'Forbidden' });
    expect(got?.user.id).toBe('u1');
    expect(auth.isAuthenticated()).toBeTrue();
    expect(auth.can('inventory.item.view')).toBeTrue();
  });

  it('refreshes with the stored refresh token, rotates it, and shares concurrent calls', () => {
    signIn();
    const got: string[] = [];
    auth.refresh().subscribe((t) => got.push(t));
    auth.refresh().subscribe((t) => got.push(t));
    const req = ctrl.expectOne('/api/v1/auth/refresh');
    expect(req.request.body).toEqual({ refresh_token: 'r0' });
    expect(req.request.headers.has('Authorization')).toBeFalse();
    req.flush({ ...TOKENS, access_token: 'a2', refresh_token: 'r2' });
    expect(got).toEqual(['a2', 'a2']);
    expect(auth.accessToken()).toBe('a2');
    expect(sessionStorage.getItem('erp.refresh')).toBe('r2');
  });

  it('does not call the server to refresh when there is no refresh token', () => {
    let failed = false;
    auth.refresh().subscribe({ error: () => (failed = true) });
    expect(failed).toBeTrue();
  });

  it('clears the session when the refresh is rejected', () => {
    signIn();
    auth.refresh().subscribe({ error: () => undefined });
    ctrl.expectOne('/api/v1/auth/refresh').flush({ code: 'invalid_token', title: 'Session ended', status: 401 }, { status: 401, statusText: 'Unauthorized' });
    expect(auth.isAuthenticated()).toBeFalse();
    expect(auth.accessToken()).toBeNull();
    expect(sessionStorage.getItem('erp.refresh')).toBeNull();
  });

  it('restores a session after a reload from the stored refresh token', () => {
    sessionStorage.setItem('erp.refresh', 'r1');
    let ok: boolean | undefined;
    auth.restore().subscribe((v) => (ok = v));
    const req = ctrl.expectOne('/api/v1/auth/refresh');
    expect(req.request.body).toEqual({ refresh_token: 'r1' });
    req.flush(TOKENS);
    flushMe(ME);
    expect(ok).toBeTrue();
    expect(auth.isAuthenticated()).toBeTrue();
  });

  it('reports false from restore when there is no session, without a request', () => {
    let ok: boolean | undefined;
    auth.restore().subscribe((v) => (ok = v));
    expect(ok).toBeFalse();
  });

  it('reports false from restore when the stored token is no longer valid', () => {
    sessionStorage.setItem('erp.refresh', 'stale');
    let ok: boolean | undefined;
    auth.restore().subscribe((v) => (ok = v));
    ctrl.expectOne('/api/v1/auth/refresh').flush({ code: 'invalid_token', title: 'Session ended', status: 401 }, { status: 401, statusText: 'Unauthorized' });
    expect(ok).toBeFalse();
  });

  it('logs out: revokes the refresh token, clears the session, goes to /login', () => {
    signIn();
    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    auth.logout();
    const req = ctrl.expectOne('/api/v1/auth/logout');
    expect(req.request.body).toEqual({ refresh_token: 'r0' });
    req.flush(null, { status: 204, statusText: 'No Content' });
    expect(auth.isAuthenticated()).toBeFalse();
    expect(sessionStorage.getItem('erp.refresh')).toBeNull();
    expect(nav).toHaveBeenCalledWith(['/login']);
  });

  it('still signs out locally when the logout call fails', () => {
    signIn();
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    auth.logout();
    ctrl.expectOne('/api/v1/auth/logout').error(new ProgressEvent('error'));
    expect(auth.isAuthenticated()).toBeFalse();
  });

  it('signs out without a server call when there is no refresh token', () => {
    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    auth.logout();
    expect(nav).toHaveBeenCalledWith(['/login']);
  });

  describe('super admin mode (ADR-0032)', () => {
    const SESSION = { access_token: 'op1', expires_in: 900, tenant: { id: 't9', name: 'City Pharmacy', slug: 'city' } };
    const OPERATOR_ME: Me = { ...ME, operator: true, permissions: ['*'] };

    it('takes the console token, drops any company sign-in and keeps no token in storage', () => {
      sessionStorage.setItem('erp.refresh', 'someone-else');
      let me: Me | undefined;
      auth.startOperator(SESSION).subscribe((m) => (me = m));
      flushMe(OPERATOR_ME);
      expect(me?.operator).toBeTrue();
      expect(auth.accessToken()).toBe('op1');
      expect(auth.can('core.user.create')).toBeTrue();
      expect(auth.operatorAccount()).toEqual({ tenant_id: 't9', name: 'City Pharmacy', slug: 'city' });
      expect(sessionStorage.getItem('erp.refresh')).toBeNull();
      expect(JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage })).not.toContain('op1');
    });

    it('asks the console for a new token instead of refreshing', () => {
      auth.startOperator(SESSION).subscribe();
      flushMe(OPERATOR_ME);
      let fresh = '';
      auth.refresh().subscribe((t) => (fresh = t));
      const req = ctrl.expectOne('/api/v1/platform/tenants/t9/session');
      expect(req.request.method).toBe('POST');
      req.flush({ ...SESSION, access_token: 'op2' });
      expect(fresh).toBe('op2');
      expect(auth.accessToken()).toBe('op2');
      ctrl.expectNone('/api/v1/auth/refresh');
    });

    it('ends when the console refuses a new token', () => {
      auth.startOperator(SESSION).subscribe();
      flushMe(OPERATOR_ME);
      let status = 0;
      auth.refresh().subscribe({ error: (e) => (status = e.status) });
      ctrl
        .expectOne('/api/v1/platform/tenants/t9/session')
        .flush({ title: 'Sign in again', status: 401, code: 'unauthorized' }, { status: 401, statusText: 'Unauthorized' });
      expect(status).toBe(401);
      expect(auth.operatorAccount()).toBeNull();
      expect(auth.isAuthenticated()).toBeFalse();
    });

    it('leaves to the account in the console, without a sign-out call', () => {
      auth.startOperator(SESSION).subscribe();
      flushMe(OPERATOR_ME);
      const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
      auth.logout();
      expect(nav).toHaveBeenCalledWith(['/platform/accounts', 't9']);
      expect(auth.operatorAccount()).toBeNull();
      expect(sessionStorage.getItem('erp.operator')).toBeNull();
      ctrl.expectNone('/api/v1/auth/logout');
    });
  });

  describe('guards', () => {
    it('sends a signed-out user to /login with the page they wanted', async () => {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/sell');
      expect(TestBed.inject(Router).url).toBe('/login?next=%2Fsell');
    });

    it('lets a signed-in user with the permission through', async () => {
      signIn();
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/sell');
      expect(TestBed.inject(Router).url).toBe('/sell');
    });

    it('sends a user without the permission to /home', async () => {
      signIn();
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/secret');
      expect(TestBed.inject(Router).url).toBe('/home?denied=acct.journal.post_manual');
    });

    it('keeps the owner out of a screen whose module is switched off', async () => {
      signIn({ ...ME, permissions: ['*'] }, TOKENS, { ...ME, permissions: ['*'], company_id: 'c1', denied_permissions: ['sales.quick_sale.create'] });
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/sell');
      expect(TestBed.inject(Router).url).toBe('/home?denied=sales.quick_sale.create');
      await harness.navigateByUrl('/secret');
      expect(TestBed.inject(Router).url).toBe('/secret');
    });

    it('returns a UrlTree from the permission guard when denied', () => {
      signIn();
      let result: unknown;
      const guard = TestBed.runInInjectionContext(() => permissionGuard('acct.journal.post_manual')({} as never, {} as never)) as Observable<unknown>;
      guard.subscribe((r) => (result = r));
      expect(result instanceof UrlTree).toBeTrue();
    });

    it('lets a reloaded session onto a guarded page: the permission guard waits for the restore', async () => {
      // A reload of /pos: the refresh token is in the tab, nothing is in memory yet.
      sessionStorage.setItem('erp.refresh', 'r0');
      const harness = await RouterTestingHarness.create();
      const done = harness.navigateByUrl('/sell');
      await new Promise((r) => setTimeout(r));
      const refresh = ctrl.expectOne('/api/v1/auth/refresh');
      refresh.flush({ ...TOKENS, refresh_token: 'r1' });
      flushMe(ME);
      await done;
      expect(TestBed.inject(Router).url).toBe('/sell');
      // Both guards shared one refresh.
      ctrl.expectNone('/api/v1/auth/refresh');
    });
  });

  describe('*erpCan', () => {
    it('renders only what the user may do', async () => {
      signIn();
      const fixture = TestBed.createComponent(CanHost);
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelector('#yes')).not.toBeNull();
      expect(el.querySelector('#no')).toBeNull();
    });

    it('removes the element when the session ends', async () => {
      signIn();
      const fixture = TestBed.createComponent(CanHost);
      await fixture.whenStable();
      auth.clear();
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('#yes')).toBeNull();
    });
  });

  describe('ContextStore', () => {
    const BRANCHES = {
      items: [
        { id: 'b1', company_id: 'c1', code: 'B1', name: 'Main', is_active: true, version: 1 },
        { id: 'b2', company_id: 'c1', code: 'B2', name: 'Branch Two', is_active: true, version: 1 },
        { id: 'b3', company_id: 'c1', code: 'B3', name: 'Closed', is_active: false, version: 1 },
      ],
    };

    function loadBranches(ctx: ContextStore, body: object = BRANCHES): void {
      ctx.loadBranches();
      const req = ctrl.expectOne('/api/v1/branches?limit=200');
      req.flush(body);
    }

    it('has no company before sign-in', () => {
      const ctx = TestBed.inject(ContextStore);
      expect(ctx.companyId()).toBeNull();
      expect(ctx.branchId()).toBeNull();
      expect(ctx.currency()).toBe('PKR');
    });

    it('defaults to the first company', () => {
      signIn();
      const ctx = TestBed.inject(ContextStore);
      expect(ctx.companyId()).toBe('c1');
      expect(ctx.currency()).toBe('PKR');
      expect(ctx.branchId()).toBeNull();
    });

    it('loads active branches from GET /branches once per company', () => {
      signIn();
      const ctx = TestBed.inject(ContextStore);
      loadBranches(ctx);
      expect(ctx.branches().map((b) => b.id)).toEqual(['b1', 'b2']);
      expect(ctx.branchId()).toBe('b1');
      ctx.loadBranches();
      ctrl.expectNone('/api/v1/branches?limit=200');
    });

    it('limits branches to the user scope', () => {
      signIn({ ...ME, scope: { all_branches: false, branch_ids: ['b2'], all_warehouses: true } });
      const ctx = TestBed.inject(ContextStore);
      loadBranches(ctx);
      expect(ctx.branches().map((b) => b.id)).toEqual(['b2']);
      expect(ctx.branchId()).toBe('b2');
    });

    it('keeps working without branches when the user may not list them', () => {
      signIn();
      const ctx = TestBed.inject(ContextStore);
      ctx.loadBranches();
      ctrl.expectOne('/api/v1/branches?limit=200').flush({ code: 'forbidden', title: 'Not allowed', status: 403 }, { status: 403, statusText: 'Forbidden' });
      expect(ctx.branches()).toEqual([]);
      expect(ctx.branchId()).toBeNull();
    });

    it('switches branch, and switching company resets the branch', () => {
      signIn();
      const ctx = TestBed.inject(ContextStore);
      loadBranches(ctx);
      ctx.setBranch('b2');
      expect(ctx.branchId()).toBe('b2');
      ctx.setCompany('c2');
      ctrl.expectOne('/api/v1/auth/me').flush({ ...ME, company_id: 'c2' });
      expect(ctx.companyId()).toBe('c2');
      expect(ctx.currency()).toBe('USD');
      expect(ctx.branchId()).toBeNull();
      loadBranches(ctx, { items: [{ id: 'b9', company_id: 'c2', code: 'HQ', name: 'HQ', is_active: true, version: 1 }] });
      expect(ctx.branchId()).toBe('b9');
    });

    it('ignores a company or branch the user cannot use', () => {
      signIn();
      const ctx = TestBed.inject(ContextStore);
      loadBranches(ctx);
      ctx.setCompany('nope');
      ctx.setBranch('b3');
      expect(ctx.companyId()).toBe('c1');
      expect(ctx.branchId()).toBe('b1');
    });

    it('uses branches sent with the company when present', () => {
      signIn({ ...ME, companies: [{ id: 'c1', code: 'C1', name: 'One', base_currency: 'PKR', branches: [{ id: 'bx', code: 'X', name: 'X' }] }] });
      const ctx = TestBed.inject(ContextStore);
      ctx.loadBranches();
      ctrl.expectNone('/api/v1/branches?limit=200');
      expect(ctx.branchId()).toBe('bx');
    });

    it('remembers the choice across reloads', () => {
      localStorage.setItem('erp.company', 'c2');
      signIn();
      expect(TestBed.inject(ContextStore).companyId()).toBe('c2');
    });

    it('falls back when the remembered company is no longer allowed', () => {
      localStorage.setItem('erp.company', 'gone');
      signIn();
      expect(TestBed.inject(ContextStore).companyId()).toBe('c1');
    });

    it('loads the permissions again when the company changes', () => {
      signIn({ ...ME, permissions: ['*'] });
      const ctx = TestBed.inject(ContextStore);
      expect(auth.can('pos.sale.create')).toBeTrue();
      ctx.setCompany('c2');
      ctrl.expectOne('/api/v1/auth/me').flush({ ...ME, permissions: ['*'], company_id: 'c2', denied_permissions: ['pos.sale.create'] });
      expect(auth.can('pos.sale.create')).toBeFalse();
      ctx.setCompany('c2'); // the same company again: nothing to load
      ctrl.expectNone('/api/v1/auth/me');
    });

    it('saves the current company and branch', () => {
      signIn();
      const ctx = TestBed.inject(ContextStore);
      ctx.setCompany('c2');
      ctrl.expectOne('/api/v1/auth/me').flush({ ...ME, company_id: 'c2' });
      loadBranches(ctx, { items: [{ id: 'b9', company_id: 'c2', code: 'HQ', name: 'HQ', is_active: true, version: 1 }] });
      TestBed.tick();
      expect(localStorage.getItem('erp.company')).toBe('c2');
      expect(localStorage.getItem('erp.branch')).toBe('b9');
    });
  });
});
