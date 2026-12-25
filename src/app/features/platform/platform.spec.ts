import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import Aura from '@primeuix/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { AuthStore } from '../../core/auth/auth.store';
import { PlatformSessionStore } from '../../core/auth/platform-session.store';
import { ContextStore } from '../../core/context/context.store';
import { ApiClient } from '../../core/http/api-client';
import { authInterceptor, contextInterceptor, idempotencyInterceptor, platformInterceptor, problemInterceptor } from '../../core/http/interceptors';
import { provideI18nTesting } from '../../core/i18n/i18n.testing';
import { PlatformAccountFormPage } from './account-form.page';
import { PlatformAccountPage } from './account.page';
import { PlatformAccountsPage } from './accounts.page';
import { PlatformSignInPage } from './platform-sign-in.page';
import {
  PICKABLE_MODULES,
  Plan,
  PlatformCompany,
  TenantDetail,
  accountBody,
  blankAccount,
  groupSecret,
  CUSTOM_TYPE,
  modulesFor,
  validateAccount,
} from './platform.api';
import { platformGuard } from './platform.routes';

const page = <T>(items: T[], next_cursor?: string): { items: T[]; next_cursor?: string } => ({ items, next_cursor });

const TEMPLATES = [
  { code: 'pharmacy', name: 'Pharmacy', description: 'Lots and expiry on every medicine.', modules: ['quick_flows', 'pos', 'credit'], item_features: ['lot'] },
];
const DETAIL: TenantDetail = {
  id: 't1',
  name: 'Acme Traders',
  slug: 'acme',
  status: 'active',
  created_at: '2026-12-01T10:00:00Z',
  owner_emails: ['owner@acme.test'],
  plan: null,
  usage: { users: 1, branches: 1, registers: 0, companies: 1 },
  status_reason: null,
};
const STARTER: Plan = {
  id: 'p1',
  code: 'starter',
  name: 'Starter',
  description: '',
  limits: { users: 5, branches: 1, registers: 2, companies: 1 },
  modules: ['quick_flows', 'pos', 'restaurant', 'credit', 'assembly'],
};
const MAIN: PlatformCompany = {
  id: 'c1',
  code: 'MAIN',
  name: 'Acme Traders',
  base_currency: 'PKR',
  timezone: 'Asia/Karachi',
  industry_template: 'pharmacy',
  modules: ['quick_flows', 'pos', 'credit'],
  version: 4,
  created_at: '2026-12-01T10:00:00Z',
};

describe('platform console helpers', () => {
  it('groups the setup key in fours for typing into an authenticator', () => {
    expect(groupSecret('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP');
    expect(groupSecret('abc de')).toBe('abcd e');
  });

  it('ticks the template modules, or all modules without a template; quick flows are not a choice', () => {
    expect(modulesFor(TEMPLATES[0])).toEqual(['pos', 'credit']);
    expect(modulesFor(null)).toEqual([]); // nothing the operator did not choose
    expect(PICKABLE_MODULES).not.toContain('quick_flows');
    expect(PICKABLE_MODULES.length).toBe(12);
    expect(PICKABLE_MODULES).not.toContain('multi_currency'); // it has no functions yet
  });

  it('checks a new account like the server and builds the provisioning body', () => {
    const f = { ...blankAccount(), slug: 'Bad Slug', owner_email: 'nope', owner_password: 'short' };
    expect(validateAccount(f)).toEqual({ slug: 'slug', company_name: 'required', industry_template: 'type', owner_name: 'required', owner_email: 'email', owner_password: 'password' });
    const ok = {
      ...blankAccount(),
      slug: ' Acme-Traders ',
      company_name: 'Acme Traders',
      base_currency: 'usd',
      industry_template: CUSTOM_TYPE,
      owner_name: 'Ayesha',
      owner_email: 'Ayesha@Acme.test',
      owner_password: 'a-long-password',
      modules: ['credit', 'pos', 'quick_flows'],
    };
    expect(validateAccount(ok)).toEqual({});
    expect(accountBody(ok)).toEqual({
      tenant_name: 'Acme Traders',
      slug: 'acme-traders',
      company_name: 'Acme Traders',
      base_currency: 'USD',
      timezone: 'Asia/Karachi',
      industry_template: undefined,
      owner_name: 'Ayesha',
      owner_email: 'ayesha@acme.test',
      owner_password: 'a-long-password',
      modules: ['pos', 'credit'],
    });
  });
});

/** The operator console against a fake API, with the app's real interceptors. */
describe('platform console', () => {
  let ctrl: HttpTestingController;
  let session: PlatformSessionStore;
  let navigateByUrl: jasmine.Spy;
  let navigate: jasmine.Spy;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(withInterceptors([problemInterceptor, platformInterceptor, authInterceptor, contextInterceptor, idempotencyInterceptor])),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        providePrimeNG({ theme: { preset: Aura } }),
        provideI18nTesting(),
      ],
    });
    ctrl = TestBed.inject(HttpTestingController);
    session = TestBed.inject(PlatformSessionStore);
    const router = TestBed.inject(Router);
    navigateByUrl = spyOn(router, 'navigateByUrl').and.resolveTo(true);
    navigate = spyOn(router, 'navigate').and.resolveTo(true);
  });

  afterEach(() => sessionStorage.clear());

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
  const call = (f: ComponentFixture<unknown>, name: string, ...args: unknown[]): unknown =>
    (f.componentInstance as Record<string, (...a: unknown[]) => unknown>)[name](...args);
  const setSignal = (f: ComponentFixture<unknown>, name: string, value: unknown): void =>
    (f.componentInstance as Record<string, { set(v: unknown): void }>)[name].set(value);
  const one = (method: string, url: string): TestRequest => ctrl.expectOne((r) => r.method === method && r.url === url);
  const signInOperator = (): void => session.start({ access_token: 'plat-tok', token_type: 'Bearer', expires_in: 900 }, 'ops@platform.test');

  // ---- session and interceptors ----

  it('platform calls carry the operator token, never the company token or X-Company-Id; a 401 ends the session', () => {
    const auth = TestBed.inject(AuthStore);
    spyOn(auth, 'accessToken').and.returnValue('company-tok');
    const ctx = TestBed.inject(ContextStore);
    spyOn(ctx, 'companyId').and.returnValue('c1');
    const api = TestBed.inject(ApiClient);
    signInOperator();

    api.get('/platform/tenants', undefined, { platform: true }).subscribe({ error: () => undefined });
    let req = one('GET', '/api/v1/platform/tenants');
    expect(req.request.headers.get('Authorization')).toBe('Bearer plat-tok');
    expect(req.request.headers.has('X-Company-Id')).toBeFalse();
    req.flush({ items: [] });

    // A company call in the same tab still uses the company sign-in.
    TestBed.inject(HttpClient).get('/api/v1/branches').subscribe();
    req = one('GET', '/api/v1/branches');
    expect(req.request.headers.get('Authorization')).toBe('Bearer company-tok');
    expect(req.request.headers.get('X-Company-Id')).toBe('c1');
    req.flush({ items: [] });

    api.get('/platform/tenants', undefined, { platform: true, silent: true }).subscribe({ error: () => undefined });
    one('GET', '/api/v1/platform/tenants').flush({ code: 'unauthorized', title: 'Sign in required' }, { status: 401, statusText: 'Unauthorized' });
    expect(session.token()).toBeNull();
    expect(session.ended()).toBeTrue();
    expect(sessionStorage.getItem('erp.platform.session')).toBeNull();
    ctrl.verify();
  });

  it('the console guard needs an operator session, kept in sessionStorage under its own key', () => {
    const run = (): unknown => TestBed.runInInjectionContext(() => platformGuard({} as never, {} as never));
    expect(run()).not.toBeTrue();
    signInOperator();
    expect(run()).toBeTrue();
    expect(JSON.parse(sessionStorage.getItem('erp.platform.session') ?? '{}').email).toBe('ops@platform.test');
    expect(localStorage.length).toBe(0);
    session.signOut();
    expect(run()).not.toBeTrue();
  });

  // ---- sign-in ----

  it('Sign-in, first time: password, then the setup key in groups, recovery codes and a 6-digit code', async () => {
    const f = await render(PlatformSignInPage);
    expect(text(f)).toContain('Platform admin sign-in');

    call(f, 'submit');
    await f.whenStable();
    expect(text(f)).toContain('Enter a valid email address.');
    expect(ctrl.match(() => true).length).toBe(0);

    setSignal(f, 'email', 'ops@platform.test');
    setSignal(f, 'password', 'a-strong-password-1');
    call(f, 'submit');
    const login = one('POST', '/api/v1/platform/auth/login');
    expect(login.request.body).toEqual({ email: 'ops@platform.test', password: 'a-strong-password-1' });
    expect(login.request.headers.has('Authorization')).toBeFalse();
    login.flush({ mfa_required: true, mfa_token: 'mfa-1', mfa_expires_in: 300, enrollment_required: true, methods: ['totp'] });
    const setup = one('POST', '/api/v1/platform/auth/mfa/setup');
    expect(setup.request.body).toEqual({ mfa_token: 'mfa-1' });
    setup.flush({
      secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      otpauth_uri: 'otpauth://totp/ERP%20(platform):ops@platform.test?secret=JBSWY3DPEHPK3PXP',
      issuer: 'ERP (platform)',
      account: 'ops@platform.test',
      digits: 6,
      period: 30,
      recovery_codes: ['aaaa-bbbb', 'cccc-dddd'],
    });
    await f.whenStable();
    expect(text(f)).toContain('Set up two-factor sign-in');
    expect(f.nativeElement.querySelector('[data-secret]').textContent).toBe('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP');
    expect(f.nativeElement.querySelector('a[href^="otpauth://"]')).not.toBeNull();
    expect(text(f)).toContain('cccc-dddd');

    setSignal(f, 'code', '12 34');
    call(f, 'submit');
    await f.whenStable();
    expect(text(f)).toContain('Enter the 6-digit code.');

    setSignal(f, 'code', '123 456');
    call(f, 'submit');
    let verify = one('POST', '/api/v1/platform/auth/mfa/verify');
    expect(verify.request.body).toEqual({ mfa_token: 'mfa-1', code: '123456' });
    verify.flush({ code: 'mfa_code_invalid', title: 'Wrong code' }, { status: 401, statusText: 'Unauthorized' });
    await f.whenStable();
    expect(f.nativeElement.querySelector('[role=alert]').textContent).toContain('That code is not correct');
    expect(session.token()).toBeNull();

    setSignal(f, 'code', '654321');
    call(f, 'submit');
    verify = one('POST', '/api/v1/platform/auth/mfa/verify');
    verify.flush({ access_token: 'plat-tok', token_type: 'Bearer', expires_in: 900 });
    await f.whenStable();
    expect(session.token()).toBe('plat-tok');
    expect(session.email()).toBe('ops@platform.test');
    expect(navigateByUrl).toHaveBeenCalledWith('/platform');
    ctrl.verify();
  });

  it('Sign-in: an operator who is already signed in goes straight to the console', async () => {
    signInOperator();
    await render(PlatformSignInPage);
    expect(navigateByUrl).toHaveBeenCalledWith('/platform');
  });

  it('Sign-in, enrolled: asks only for the code; a wrong password says so', async () => {
    const f = await render(PlatformSignInPage);
    setSignal(f, 'email', 'ops@platform.test');
    setSignal(f, 'password', 'nope-nope-nope');
    call(f, 'submit');
    one('POST', '/api/v1/platform/auth/login').flush({ code: 'unauthorized', title: 'Sign in required' }, { status: 401, statusText: 'Unauthorized' });
    await f.whenStable();
    expect(f.nativeElement.querySelector('[role=alert]').textContent).toContain('Email or password is not correct');

    setSignal(f, 'password', 'a-strong-password-1');
    call(f, 'submit');
    one('POST', '/api/v1/platform/auth/login').flush({ mfa_required: true, mfa_token: 'mfa-2', enrollment_required: false, methods: ['totp', 'recovery_code'] });
    await f.whenStable();
    expect(ctrl.match((r) => r.url.endsWith('/mfa/setup')).length).toBe(0);
    expect(text(f)).toContain('Enter your code');
    expect(text(f)).toContain('or one of your recovery codes');

    setSignal(f, 'code', 'aaaa-bbbb'); // a recovery code is accepted once enrolled
    call(f, 'submit');
    one('POST', '/api/v1/platform/auth/mfa/verify').flush({ access_token: 'plat-2', expires_in: 900 });
    await f.whenStable();
    expect(session.token()).toBe('plat-2');
    ctrl.verify();
  });

  // ---- accounts ----

  it('Company accounts: newest first with status, search, and opening an account', async () => {
    signInOperator();
    const f = await render(PlatformAccountsPage);
    let req = one('GET', '/api/v1/platform/tenants');
    expect(req.request.headers.get('Authorization')).toBe('Bearer plat-tok');
    req.flush(
      page(
        [
          { id: 't2', name: 'Beta Foods', slug: 'beta', status: 'suspended', created_at: '2026-12-02T00:00:00Z' },
          { id: 't1', name: 'Acme Traders', slug: 'acme', status: 'active', created_at: '2026-12-01T00:00:00Z' },
        ],
        'cur-1',
      ),
    );
    await f.whenStable();
    expect(text(f)).toContain('Beta Foods');
    expect(text(f)).toContain('Suspended');
    expect(text(f)).toContain('New company account');
    expect(text(f)).toContain('Load more');

    call(f, 'search', 'acme');
    expect(ctrl.match((r) => r.url === '/api/v1/platform/tenants').length).toBe(0); // waits for typing to stop
    await new Promise((r) => setTimeout(r, 350));
    req = one('GET', '/api/v1/platform/tenants');
    expect(req.request.params.get('q')).toBe('acme');
    req.flush(page([{ id: 't1', name: 'Acme Traders', slug: 'acme', status: 'active', created_at: '2026-12-01T00:00:00Z' }]));
    await f.whenStable();
    expect(text(f)).not.toContain('Beta Foods');

    call(f, 'open', { id: 't1' });
    expect(navigate).toHaveBeenCalledWith(['/platform/accounts', 't1']);
  });

  it('New company account: a template ticks its modules, the form is checked, then the summary names the owner and /login', async () => {
    signInOperator();
    const f = await render(PlatformAccountFormPage);
    one('GET', '/api/v1/platform/industry-templates').flush(page(TEMPLATES));
    one('GET', '/api/v1/platform/plans').flush(page([STARTER]));
    await f.whenStable();
    expect(text(f)).toContain('It cannot be changed later.');
    const ticked = (): string[] =>
      [...(f.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('input[data-module]')].filter((i) => i.checked).map((i) => i.dataset['module']!);
    expect(ticked()).toEqual([]); // nothing until a type is chosen

    call(f, 'save');
    await f.whenStable();
    expect(ctrl.match((r) => r.method === 'POST').length).toBe(0);
    expect(text(f)).toContain('Required.');

    expect(text(f)).toContain('Choose the type of business.');
    expect(text(f)).toContain('Lots and expiry on every medicine.');

    const tile = (code: string): HTMLButtonElement => f.nativeElement.querySelector(`button[data-type="${code}"]`);
    tile('custom').click();
    await f.whenStable();
    expect(ticked()).toEqual([]);
    tile('pharmacy').click();
    await f.whenStable();
    expect(tile('pharmacy').getAttribute('aria-checked')).toBe('true');
    expect(text(f)).not.toContain('Choose the type of business.');
    expect(ticked()).toEqual(['pos', 'credit']);
    // A module brings what it cannot work without, and takes along what needs it.
    const click = async (key: string): Promise<void> => {
      (f.nativeElement.querySelector(`input[data-module="${key}"]`) as HTMLInputElement).click();
      await f.whenStable();
    };
    await click('payroll');
    expect(ticked()).toEqual(['pos', 'credit', 'hr', 'payroll']);
    await click('hr');
    expect(ticked()).toEqual(['pos', 'credit']);
    // The operator changes the template's choice: HR on, credit off.
    (f.nativeElement.querySelector('input[data-module="hr"]') as HTMLInputElement).click();
    (f.nativeElement.querySelector('input[data-module="credit"]') as HTMLInputElement).click();
    await f.whenStable();
    expect(ticked()).toEqual(['pos', 'hr']);

    call(f, 'set', 'slug', 'acme');
    call(f, 'set', 'company_name', 'Acme Traders');
    call(f, 'set', 'owner_name', 'Ayesha');
    call(f, 'set', 'owner_email', 'ayesha@acme.test');
    call(f, 'set', 'owner_password', 'short');
    call(f, 'save');
    await f.whenStable();
    expect((call(f, 'errors') as Record<string, string>)['owner_password']).toBe('At least 10 characters.');
    expect(ctrl.match((r) => r.method === 'POST').length).toBe(0);

    call(f, 'set', 'owner_password', 'a-strong-password-1');
    call(f, 'save');
    let req = one('POST', '/api/v1/platform/tenants');
    expect(req.request.headers.get('Authorization')).toBe('Bearer plat-tok');
    expect(req.request.body).toEqual(
      jasmine.objectContaining({ slug: 'acme', tenant_name: 'Acme Traders', base_currency: 'PKR', industry_template: 'pharmacy', modules: ['pos', 'hr'] }),
    );
    req.flush({ code: 'slug_taken', title: 'Conflict', detail: 'The address "acme" is already used.', fields: { slug: 'already taken' } }, { status: 409, statusText: 'Conflict' });
    await f.whenStable();
    expect(text(f)).toContain('already taken');

    call(f, 'set', 'slug', 'acme-2');
    call(f, 'save');
    req = one('POST', '/api/v1/platform/tenants');
    req.flush({ tenant_id: 't9', slug: 'acme-2', company_id: 'c9', branch_id: 'b9', warehouse_id: 'w9', owner_user_id: 'u9' });
    await f.whenStable();
    expect(text(f)).toContain('Company account acme-2 — owner ayesha@acme.test can sign in at /login');
    ctrl.verify();
  });

  it('Account: owners, companies with modules, switch modules with the version, add a company', async () => {
    signInOperator();
    const f = await render(PlatformAccountPage, { id: 't1' });
    one('GET', '/api/v1/platform/plans').flush(page([STARTER]));
    one('GET', '/api/v1/platform/tenants/t1').flush(DETAIL);
    one('GET', '/api/v1/platform/tenants/t1/companies').flush(page([MAIN]));
    await f.whenStable();
    expect(text(f)).toContain('owner@acme.test');
    expect(text(f)).toContain('No plan (no limits)');
    expect(text(f)).toContain('MAIN · Acme Traders');
    expect(text(f)).toContain('Point of Sale');
    expect(text(f)).toContain('Customer credit (khata)');

    const box = (k: string): HTMLInputElement => f.nativeElement.querySelector(`input[data-module="${k}"]`);
    const url = '/api/v1/platform/tenants/t1/companies/c1/modules';
    expect([box('pos').checked, box('credit').checked, box('payroll').checked]).toEqual([true, true, false]);
    // On saves at once, with the version.
    box('payroll').click();
    let put = one('PUT', url);
    expect([...put.request.body.modules].sort()).toEqual(['credit', 'hr', 'payroll', 'pos']); // payroll brings HR
    expect(put.request.body.version).toBe(4);
    put.flush({ ...MAIN, modules: ['quick_flows', 'pos', 'credit', 'hr', 'payroll'], version: 5 });
    await f.whenStable();
    expect(box('payroll').checked).toBeTrue();
    // Off asks first; "Cancel" puts the switch back.
    box('pos').click();
    await f.whenStable();
    expect(ctrl.match((r) => r.method === 'PUT').length).toBe(0);
    call(f, 'cancelOff');
    await f.whenStable();
    expect(box('pos').checked).toBeTrue();
    box('pos').click();
    await f.whenStable();
    call(f, 'confirmOff');
    put = one('PUT', url);
    expect(put.request.body).toEqual({ modules: ['credit', 'hr', 'payroll'], version: 5 });
    put.flush({ ...MAIN, modules: ['quick_flows', 'credit', 'hr', 'payroll'], version: 6 });
    await f.whenStable();
    expect(box('pos').checked).toBeFalse();

    call(f, 'startAdd');
    one('GET', '/api/v1/platform/industry-templates').flush(page(TEMPLATES));
    await f.whenStable();
    call(f, 'addCompany');
    await f.whenStable();
    expect(ctrl.match((r) => r.method === 'POST').length).toBe(0);
    call(f, 'setField', 'code', 'sis');
    call(f, 'setField', 'name', 'Sister Co');
    call(f, 'pickTemplate', 'pharmacy');
    call(f, 'addCompany');
    const post = one('POST', '/api/v1/platform/tenants/t1/companies');
    expect(post.request.body).toEqual(
      jasmine.objectContaining({ code: 'SIS', name: 'Sister Co', base_currency: 'PKR', industry_template: 'pharmacy', modules: ['pos', 'credit'] }),
    );
    post.flush({ ...MAIN, id: 'c2', code: 'SIS', name: 'Sister Co', version: 1 });
    await f.whenStable();
    expect(text(f)).toContain('SIS · Sister Co');
    ctrl.verify();
  });

  it('Account: plan with usage against limits, then suspend with a reason and reactivate', async () => {
    signInOperator();
    const f = await render(PlatformAccountPage, { id: 't1' });
    one('GET', '/api/v1/platform/plans').flush(page([STARTER]));
    one('GET', '/api/v1/platform/tenants/t1').flush(DETAIL);
    one('GET', '/api/v1/platform/tenants/t1/companies').flush(page([MAIN]));
    await f.whenStable();
    setSignal(f, 'planDraft', 'starter');
    call(f, 'savePlan');
    const put = one('PUT', '/api/v1/platform/tenants/t1/plan');
    expect(put.request.body).toEqual({ plan: 'starter' });
    put.flush({ ...DETAIL, plan: STARTER });
    await f.whenStable();
    expect(text(f)).toContain('Starter');
    expect(text(f)).toContain('1 / 1'); // one company of one: at the limit
    setSignal(f, 'reason', '  Unpaid invoice  ');
    call(f, 'setStatus', 'suspended');
    const sus = one('PUT', '/api/v1/platform/tenants/t1/status');
    expect(sus.request.body).toEqual({ status: 'suspended', reason: 'Unpaid invoice' });
    sus.flush({ ...DETAIL, plan: STARTER, status: 'suspended', status_reason: 'Unpaid invoice' });
    await f.whenStable();
    expect(text(f)).toContain('Unpaid invoice');
    expect(text(f)).toContain('Reactivate account');
    call(f, 'setStatus', 'active');
    one('PUT', '/api/v1/platform/tenants/t1/status').flush({ ...DETAIL, plan: STARTER });
    await f.whenStable();
    expect(text(f)).toContain('Suspend account');
    ctrl.verify();
  });

  it('Account: an unknown account shows the error state', async () => {
    signInOperator();
    const f = await render(PlatformAccountPage, { id: 'nope' });
    one('GET', '/api/v1/platform/tenants/nope').flush({ code: 'not_found', title: 'Not found' }, { status: 404, statusText: 'Not Found' });
    await f.whenStable();
    expect(f.nativeElement.querySelector('erp-error-state')).not.toBeNull();
  });
});
