import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthStore, Me } from '../auth/auth.store';
import { ContextStore } from '../context/context.store';
import { ProblemDetails } from '../errors/problem';
import { ToastService } from '../notify/toast.service';
import { ApiClient, SILENT_ERRORS } from './api-client';
import {
  authInterceptor,
  contextInterceptor,
  idempotencyInterceptor,
  newIdempotencyKey,
  problemInterceptor,
} from './interceptors';

const ME: Me = {
  user: { id: 'u1', email: 'owner@example.test', full_name: 'Owner', locale: 'en' },
  tenant: { id: 't1', name: 'Demo', slug: 'demo' },
  companies: [{ id: 'c1', code: 'C1', name: 'Company One', base_currency: 'PKR' }],
  permissions: ['*'],
  scope: { all_branches: true, all_warehouses: true },
};

describe('HTTP interceptors', () => {
  let http: HttpClient;
  let api: ApiClient;
  let ctrl: HttpTestingController;
  let auth: AuthStore;
  let toast: ToastService;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(withInterceptors([problemInterceptor, authInterceptor, contextInterceptor, idempotencyInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    api = TestBed.inject(ApiClient);
    ctrl = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthStore);
    toast = TestBed.inject(ToastService);
  });

  afterEach(() => ctrl.verify());

  /** Signs in through the store so a token and the user's companies are present. */
  function signIn(token = 'tok-1'): void {
    auth.login({ tenant: 'demo', email: 'owner@example.test', password: 'x' }).subscribe();
    ctrl.expectOne('/api/v1/auth/login').flush({ access_token: token, refresh_token: 'r-' + token, token_type: 'Bearer', expires_in: 900 });
    ctrl.expectOne('/api/v1/auth/me').flush(ME);
    // Once the companies are known, /auth/me is asked again for the active company.
    const forCompany = ctrl.expectOne('/api/v1/auth/me');
    expect(forCompany.request.headers.get('X-Company-Id')).toBe('c1');
    forCompany.flush({ ...ME, company_id: 'c1' });
  }

  it('sends no Authorization header before sign-in', () => {
    http.get('/api/v1/inventory/items').subscribe();
    const req = ctrl.expectOne('/api/v1/inventory/items');
    expect(req.request.headers.has('Authorization')).toBeFalse();
    req.flush({ items: [] });
  });

  it('adds the bearer token after sign-in', () => {
    signIn();
    http.get('/api/v1/inventory/items').subscribe();
    const req = ctrl.expectOne('/api/v1/inventory/items');
    expect(req.request.headers.get('Authorization')).toBe('Bearer tok-1');
    req.flush({ items: [] });
  });

  it('does not attach the token to the login request', () => {
    signIn();
    auth.login({ tenant: 'demo', email: 'a@example.test', password: 'x' }).subscribe({ error: () => undefined });
    const req = ctrl.expectOne('/api/v1/auth/login');
    expect(req.request.headers.has('Authorization')).toBeFalse();
    expect(req.request.headers.has('X-Company-Id')).toBeFalse();
    req.flush({ code: 'invalid_credentials', title: 'Wrong email or password' }, { status: 401, statusText: 'Unauthorized' });
  });

  it('leaves requests to other origins alone', () => {
    signIn();
    http.post('https://elsewhere.example.test/hook', {}).subscribe();
    const req = ctrl.expectOne('https://elsewhere.example.test/hook');
    expect(req.request.headers.has('Authorization')).toBeFalse();
    expect(req.request.headers.has('X-Company-Id')).toBeFalse();
    expect(req.request.headers.has('Idempotency-Key')).toBeFalse();
    req.flush({});
  });

  it('adds X-Company-Id from the context, and X-Branch-Id once branches are known', () => {
    signIn();
    http.get('/api/v1/inventory/stock').subscribe();
    const first = ctrl.expectOne('/api/v1/inventory/stock');
    expect(first.request.headers.get('X-Company-Id')).toBe('c1');
    expect(first.request.headers.has('X-Branch-Id')).toBeFalse();
    first.flush({ items: [] });

    TestBed.inject(ContextStore).loadBranches();
    const branches = ctrl.expectOne('/api/v1/branches?limit=200');
    expect(branches.request.headers.get('X-Company-Id')).toBe('c1');
    branches.flush({ items: [{ id: 'b1', company_id: 'c1', code: 'B1', name: 'Main', is_active: true, version: 1 }] });

    http.get('/api/v1/inventory/stock').subscribe();
    const second = ctrl.expectOne('/api/v1/inventory/stock');
    expect(second.request.headers.get('X-Branch-Id')).toBe('b1');
    second.flush({ items: [] });
  });

  it('sends no X-Company-Id on /auth/me before a company is known', () => {
    signIn();
    auth.clear();
    auth.loadMe().subscribe();
    const me = ctrl.expectOne('/api/v1/auth/me');
    expect(me.request.headers.has('X-Company-Id')).toBeFalse();
    me.flush(ME);
    // The answer names the companies: the second call carries the active one.
    const again = ctrl.expectOne('/api/v1/auth/me');
    expect(again.request.headers.get('X-Company-Id')).toBe('c1');
    again.flush({ ...ME, company_id: 'c1' });
  });

  it('converts the { items, next_cursor } list envelope', () => {
    let got: unknown;
    api.list('/inventory/items').subscribe((p) => (got = p));
    ctrl.expectOne('/api/v1/inventory/items').flush({ items: [{ id: 'i1' }], next_cursor: 'abc' });
    expect(got).toEqual({ data: [{ id: 'i1' }], next_cursor: 'abc' });
    api.list('/inventory/items').subscribe((p) => (got = p));
    ctrl.expectOne('/api/v1/inventory/items').flush({ items: [] });
    expect(got).toEqual({ data: [], next_cursor: null });
  });

  it('adds an Idempotency-Key to a POST', () => {
    http.post('/api/v1/sales/quick-sales', {}).subscribe();
    const req = ctrl.expectOne('/api/v1/sales/quick-sales');
    expect(req.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    req.flush({});
  });

  it('does not add an Idempotency-Key to GET or PATCH', () => {
    http.get('/api/v1/core/parties').subscribe();
    http.patch('/api/v1/core/parties/p1', {}).subscribe();
    const get = ctrl.expectOne((r) => r.method === 'GET');
    const patch = ctrl.expectOne((r) => r.method === 'PATCH');
    expect(get.request.headers.has('Idempotency-Key')).toBeFalse();
    expect(patch.request.headers.has('Idempotency-Key')).toBeFalse();
    get.flush({ items: [] });
    patch.flush({});
  });

  it('keeps the key a screen supplies so a retry is recognised', () => {
    const key = newIdempotencyKey();
    api.post('/sales/quick-sales', {}, { idempotencyKey: key }).subscribe({ error: () => undefined });
    ctrl.expectOne('/api/v1/sales/quick-sales').flush(null, { status: 503, statusText: 'Unavailable' });
    api.post('/sales/quick-sales', {}, { idempotencyKey: key }).subscribe();
    const retry = ctrl.expectOne('/api/v1/sales/quick-sales');
    expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
    retry.flush({});
  });

  it('gives every unkeyed POST a different key', () => {
    http.post('/api/v1/acct/receipts', {}).subscribe();
    http.post('/api/v1/acct/receipts', {}).subscribe();
    const [a, b] = ctrl.match('/api/v1/acct/receipts');
    expect(a.request.headers.get('Idempotency-Key')).not.toBe(b.request.headers.get('Idempotency-Key'));
    a.flush({});
    b.flush({});
  });

  it('refreshes once on 401 and repeats the request with the new token', () => {
    signIn('old');
    let result: unknown;
    http.get('/api/v1/dashboards/owner').subscribe((r) => (result = r));
    ctrl.expectOne('/api/v1/dashboards/owner').flush({ code: 'token_expired', title: 'Expired' }, { status: 401, statusText: 'Unauthorized' });
    ctrl.expectOne('/api/v1/auth/refresh').flush({ access_token: 'new', refresh_token: 'r-new', token_type: 'Bearer', expires_in: 900 });
    const retry = ctrl.expectOne('/api/v1/dashboards/owner');
    expect(retry.request.headers.get('Authorization')).toBe('Bearer new');
    retry.flush({ sales: '1.0000' });
    expect(result).toEqual({ sales: '1.0000' });
    expect(auth.accessToken()).toBe('new');
  });

  it('shares one refresh between requests that fail together', () => {
    signIn('old');
    http.get('/api/v1/a').subscribe();
    http.get('/api/v1/b').subscribe();
    ctrl.expectOne('/api/v1/a').flush(null, { status: 401, statusText: 'Unauthorized' });
    ctrl.expectOne('/api/v1/b').flush(null, { status: 401, statusText: 'Unauthorized' });
    ctrl.expectOne('/api/v1/auth/refresh').flush({ access_token: 'new', refresh_token: 'r-new', token_type: 'Bearer', expires_in: 900 });
    ctrl.expectOne('/api/v1/a').flush({});
    ctrl.expectOne('/api/v1/b').flush({});
    expect(auth.accessToken()).toBe('new');
  });

  it('clears the session and goes to /login when the refresh fails', () => {
    signIn('old');
    const router = TestBed.inject(Router);
    const nav = spyOn(router, 'navigate').and.resolveTo(true);
    let failed = false;
    http.get('/api/v1/dashboards/owner').subscribe({ error: () => (failed = true) });
    ctrl.expectOne('/api/v1/dashboards/owner').flush(null, { status: 401, statusText: 'Unauthorized' });
    ctrl.expectOne('/api/v1/auth/refresh').flush({ code: 'refresh_invalid', title: 'Session ended' }, { status: 401, statusText: 'Unauthorized' });
    expect(failed).toBeTrue();
    expect(auth.isAuthenticated()).toBeFalse();
    expect(nav).toHaveBeenCalledWith(['/login'], jasmine.objectContaining({ queryParams: jasmine.anything() }));
    expect(toast.toasts().length).toBe(0);
  });

  it('turns an RFC 7807 body into a problem and shows a toast', () => {
    let problem: ProblemDetails | undefined;
    http.post('/api/v1/sales/quick-sales', {}).subscribe({ error: (e: ProblemDetails) => (problem = e) });
    ctrl.expectOne('/api/v1/sales/quick-sales').flush(
      {
        type: 'https://erp.local/problems/insufficient_stock',
        title: 'Not enough stock',
        status: 422,
        code: 'insufficient_stock',
        detail: 'Only 3 Fan in Main Store.',
        instance: '/api/v1/sales/quick-sales',
        request_id: 'req-1',
        fields: { 'lines[0].entered_qty': 'Only 3 available.' },
      },
      { status: 422, statusText: 'Unprocessable' },
    );
    expect(problem?.code).toBe('insufficient_stock');
    expect(problem?.fields).toEqual({ 'lines[0].entered_qty': 'Only 3 available.' });
    const shown = toast.toasts();
    expect(shown.length).toBe(1);
    expect(shown[0]).toEqual(
      jasmine.objectContaining({ kind: 'error', title: 'Not enough stock', detail: 'Only 3 Fan in Main Store.', requestId: 'req-1' }),
    );
  });

  it('shows no toast for a silent request but still rethrows the problem', () => {
    let problem: ProblemDetails | undefined;
    http
      .get('/api/v1/inventory/items', { context: new HttpContext().set(SILENT_ERRORS, true) })
      .subscribe({ error: (e: ProblemDetails) => (problem = e) });
    ctrl.expectOne('/api/v1/inventory/items').flush({ code: 'forbidden', title: 'Not allowed' }, { status: 403, statusText: 'Forbidden' });
    expect(problem?.status).toBe(403);
    expect(toast.toasts().length).toBe(0);
  });

  it('reports a network failure as a problem with a fix', () => {
    let problem: ProblemDetails | undefined;
    http.get('/api/v1/inventory/items').subscribe({ error: (e: ProblemDetails) => (problem = e) });
    ctrl.expectOne('/api/v1/inventory/items').error(new ProgressEvent('error'));
    expect(problem?.code).toBe('network_error');
    expect(problem?.title).toBe('Cannot reach the server');
    expect(toast.toasts()[0].fix).toContain('connection');
  });
});
