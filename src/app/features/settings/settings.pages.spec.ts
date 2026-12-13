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
import { BranchFormPage } from './branch-form.page';
import { BranchListPage } from './branch-list.page';
import { CompanyFormPage } from './company-form.page';
import { CompanyListPage } from './company-list.page';
import { Branch, Company, WarehouseRow } from './settings.api';
import { WarehouseFormPage } from './warehouse-form.page';
import { WarehouseListPage } from './warehouse-list.page';

const page = <T>(items: T[]): { items: T[] } => ({ items });

const COMPANY: Company = {
  id: 'c1',
  code: 'MAIN',
  name: 'Main Traders',
  base_currency: 'PKR',
  timezone: 'Asia/Karachi',
  industry_template: 'retail',
  fiscal_year_start_month: 7,
  settings: { pos: { round_to: '5' } },
  version: 3,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};
const OTHER: Company = { ...COMPANY, id: 'c2', code: 'SIDE', name: 'Side Business', industry_template: undefined, version: 1 };

const HQ: Branch = {
  id: 'b1',
  company_id: 'c1',
  code: 'HQ',
  name: 'Head Office',
  address: { line1: 'Mall Road', city: 'Lahore' },
  phone: '042-111',
  settings: {},
  is_active: true,
  version: 2,
};
const CLOSED: Branch = { ...HQ, id: 'b2', code: 'OLD', name: 'Old Shop', is_active: false, version: 5 };

const MAIN_STORE: WarehouseRow = {
  id: 'w1',
  company_id: 'c1',
  branch_id: 'b1',
  code: 'MAIN',
  name: 'Main Store',
  kind: 'normal',
  bin_depth: 2,
  is_active: true,
  version: 1,
};

/** Every setup permission; a test takes some away. */
const ALL = [
  'core.company.view',
  'core.company.create',
  'core.company.edit',
  'core.branch.view',
  'core.branch.create',
  'core.branch.edit',
  'core.branch.delete',
  'core.warehouse.view',
  'core.warehouse.create',
  'core.warehouse.edit',
];

/** Settings → companies, branches, warehouses: list and form pages against a fake API. */
describe('settings pages', () => {
  let ctrl: HttpTestingController;
  let perms: Set<string>;
  let navigateByUrl: jasmine.Spy;
  let reloadBranches: jasmine.Spy;

  beforeEach(() => {
    localStorage.clear();
    reloadBranches = jasmine.createSpy('reloadBranches');
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        providePrimeNG({ theme: { preset: Aura } }),
        provideI18nTesting(),
        // The pages read the active company and branch, and ask for the branch list to reload.
        {
          provide: ContextStore,
          useValue: {
            company: signal({ id: 'c1', name: 'Main Traders' }),
            companyId: signal('c1'),
            branchId: signal('b1'),
            reloadBranches,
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
  const fail = (url: string): void =>
    gets(url).forEach((r) => r.flush({ code: 'server_error', title: 'Server failed' }, { status: 500, statusText: 'Error' }));
  /** Calls a protected method or reads a protected member of the page. */
  const call = (f: ComponentFixture<unknown>, name: string, ...args: unknown[]): unknown =>
    (f.componentInstance as Record<string, (...a: unknown[]) => unknown>)[name](...args);
  const saveButton = (f: ComponentFixture<unknown>): HTMLButtonElement | undefined =>
    [...(f.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent?.includes('Save'));

  // ---- companies ----

  it('Companies: lists the companies and marks the one in use; error state with retry', async () => {
    const f = await render(CompanyListPage);
    flush('/api/v1/companies', page([COMPANY, OTHER]));
    await f.whenStable();
    expect(text(f)).toContain('Main Traders · working in now');
    expect(text(f)).toContain('Side Business');
    expect(text(f)).not.toContain('Side Business · working in now');
    expect(text(f)).toContain('New company');

    call(f, 'load');
    fail('/api/v1/companies');
    await f.whenStable();
    expect(f.nativeElement.querySelector('erp-error-state')).not.toBeNull();
  });

  it('Companies: no "New company" without core.company.create', async () => {
    perms.delete('core.company.create');
    const f = await render(CompanyListPage);
    flush('/api/v1/companies', page([COMPANY]));
    await f.whenStable();
    expect(text(f)).not.toContain('New company');
  });

  it('New company: offers the industry templates, checks the form, then posts and goes back to the list', async () => {
    const f = await render(CompanyFormPage);
    flush(
      '/api/v1/industry-templates',
      page([{ code: 'pharmacy', name: 'Pharmacy', description: 'Lots and expiry on every medicine.', modules: ['pos'], item_features: ['lot', 'expiry'] }]),
    );
    await f.whenStable();
    expect(text(f)).toContain('A Head Office branch, a Main warehouse');
    expect(text(f)).toContain('Industry template');

    // Empty code and name: nothing is sent, both fields say what is wrong.
    call(f, 'save');
    await f.whenStable();
    expect(ctrl.match((r) => r.method === 'POST').length).toBe(0);
    expect(text(f)).toContain('Required.');

    call(f, 'set', 'code', 'main');
    call(f, 'set', 'name', 'Main Traders');
    call(f, 'set', 'brand_color', 'blue');
    call(f, 'save');
    await f.whenStable();
    expect(ctrl.match((r) => r.method === 'POST').length).toBe(0);
    expect(text(f)).toContain('Use the form #RRGGBB.');

    call(f, 'set', 'brand_color', '');
    call(f, 'set', 'industry_template', 'pharmacy');
    await f.whenStable();
    expect(text(f)).toContain('Lots and expiry on every medicine.');

    call(f, 'save');
    const req = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/companies');
    expect(req.request.body).toEqual(
      jasmine.objectContaining({ code: 'MAIN', name: 'Main Traders', base_currency: 'PKR', industry_template: 'pharmacy', timezone: 'Asia/Karachi' }),
    );
    expect(req.request.body.version).toBeUndefined();
    req.flush({ ...COMPANY, id: 'c9', industry_template: 'pharmacy' });
    await f.whenStable();
    expect(navigateByUrl).toHaveBeenCalledWith('/settings/companies');
    ctrl.verify();
  });

  it('Edit company: view only without core.company.edit', async () => {
    perms.delete('core.company.edit');
    const f = await render(CompanyFormPage, { id: 'c1' });
    expect(f.nativeElement.querySelector('erp-skeleton')).not.toBeNull();
    flush('/api/v1/companies/c1', COMPANY);
    await f.whenStable();
    expect(text(f)).toContain('You can view this but not change it.');
    expect(text(f)).toContain('retail'); // the template it was made with, read only
    expect(saveButton(f)).toBeUndefined();
    call(f, 'save');
    expect(ctrl.match((r) => r.method === 'PUT').length).toBe(0);
  });

  it('Edit company: puts the version and the stored settings back; a conflict is shown on the form', async () => {
    const f = await render(CompanyFormPage, { id: 'c1' });
    flush('/api/v1/companies/c1', COMPANY);
    await f.whenStable();
    expect(saveButton(f)).toBeDefined();
    expect(text(f)).toContain('MAIN'); // code and currency are read only once the company exists

    call(f, 'set', 'name', 'Main Traders Ltd');
    call(f, 'save');
    const req = ctrl.expectOne((r) => r.method === 'PUT' && r.url === '/api/v1/companies/c1');
    expect(req.request.body).toEqual(jasmine.objectContaining({ name: 'Main Traders Ltd', version: 3, settings: { pos: { round_to: '5' } } }));
    expect(req.request.body.code).toBeUndefined();
    expect(req.request.body.base_currency).toBeUndefined();
    req.flush({ code: 'version_conflict', title: 'Someone else changed this company' }, { status: 409, statusText: 'Conflict' });
    await f.whenStable();
    expect(f.nativeElement.querySelector('[role=alert]')?.textContent).toContain('Someone else changed this company');
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('Edit company: a valuation refused because stock is held is shown on the field (ADR-0034)', async () => {
    const f = await render(CompanyFormPage, { id: 'c1' });
    flush('/api/v1/companies/c1', COMPANY);
    await f.whenStable();

    call(f, 'set', 'valuation', 'fifo');
    call(f, 'save');
    const req = ctrl.expectOne((r) => r.method === 'PUT' && r.url === '/api/v1/companies/c1');
    expect(req.request.body.settings).toEqual({ pos: { round_to: '5' }, valuation_method: 'fifo' });
    req.flush({ code: 'has_stock', title: 'Conflict', detail: 'the stock valuation cannot change' }, { status: 409, statusText: 'Conflict' });
    await f.whenStable();
    expect(f.nativeElement.querySelector('.note-danger')).toBeNull(); // no banner: the error sits on the field
    expect(text(f)).toContain('Items already hold stock valued this way.');
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('Edit company: load error with retry', async () => {
    const f = await render(CompanyFormPage, { id: 'c1' });
    fail('/api/v1/companies/c1');
    await f.whenStable();
    expect(f.nativeElement.querySelector('erp-error-state')).not.toBeNull();
  });

  // ---- branches ----

  it('Branches: rows with city and status; empty state', async () => {
    const f = await render(BranchListPage);
    flush('/api/v1/branches', page([HQ, CLOSED]));
    await f.whenStable();
    expect(text(f)).toContain('Head Office');
    expect(text(f)).toContain('Lahore');
    expect(text(f)).toContain('Open');
    expect(text(f)).toContain('Closed');

    call(f, 'load');
    flush('/api/v1/branches', page([]));
    await f.whenStable();
    expect(text(f)).toContain('No branches yet');
  });

  it('Branch form: an unknown id says it was not found', async () => {
    const f = await render(BranchFormPage, { id: 'nope' });
    flush('/api/v1/branches', page([HQ]));
    await f.whenStable();
    expect(f.nativeElement.querySelector('erp-error-state')).not.toBeNull();
    expect(text(f)).toContain('This branch was not found');
  });

  it('New branch: posts, reloads the branch switcher and goes back to the list', async () => {
    const f = await render(BranchFormPage);
    call(f, 'set', 'code', 'lhr-2');
    call(f, 'set', 'name', 'Gulberg');
    call(f, 'set', 'city', 'Lahore');
    call(f, 'save');
    const req = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/branches');
    expect(req.request.body).toEqual(jasmine.objectContaining({ code: 'LHR-2', name: 'Gulberg' }));
    req.flush({ ...HQ, id: 'b3', code: 'LHR-2', name: 'Gulberg' });
    await f.whenStable();
    expect(reloadBranches).toHaveBeenCalled();
    expect(navigateByUrl).toHaveBeenCalledWith('/settings/branches');
  });

  it('Edit branch: delete sends the version; a refusal keeps the user on the form', async () => {
    const f = await render(BranchFormPage, { id: 'b1' });
    flush('/api/v1/branches', page([HQ, CLOSED]));
    await f.whenStable();
    expect(text(f)).toContain('Delete branch');

    call(f, 'remove');
    const refused = ctrl.expectOne((r) => r.method === 'DELETE');
    expect(refused.request.urlWithParams).toBe('/api/v1/branches/b1?version=2');
    refused.flush({ code: 'branch_has_warehouses', title: 'The branch still has warehouses' }, { status: 409, statusText: 'Conflict' });
    await f.whenStable();
    expect(f.nativeElement.querySelector('[role=alert]')?.textContent).toContain('The branch still has warehouses');
    expect(navigateByUrl).not.toHaveBeenCalled();

    call(f, 'remove');
    ctrl.expectOne((r) => r.method === 'DELETE').flush(null);
    await f.whenStable();
    expect(reloadBranches).toHaveBeenCalled();
    expect(navigateByUrl).toHaveBeenCalledWith('/settings/branches');
  });

  it('Edit branch: no delete without core.branch.delete, view only without core.branch.edit', async () => {
    perms.delete('core.branch.delete');
    perms.delete('core.branch.edit');
    const f = await render(BranchFormPage, { id: 'b1' });
    flush('/api/v1/branches', page([HQ]));
    await f.whenStable();
    expect(text(f)).not.toContain('Delete branch');
    expect(text(f)).toContain('You can view this but not change it.');
    expect(saveButton(f)).toBeUndefined();
  });

  // ---- warehouses ----

  it('Warehouses: rows with branch, type and bin levels; filtering by branch asks the API for that branch', async () => {
    const f = await render(WarehouseListPage);
    flush('/api/v1/branches', page([HQ, CLOSED]));
    flush('/api/v1/warehouses', page([MAIN_STORE]));
    await f.whenStable();
    expect(text(f)).toContain('Main Store');
    expect(text(f)).toContain('Head Office');
    expect(text(f)).toContain('Normal');
    expect(text(f)).toContain('Open');

    (f.componentInstance as unknown as { branchId: { set(v: string): void } }).branchId.set('b2');
    await f.whenStable();
    const filtered = gets('/api/v1/warehouses');
    expect(filtered.length).toBe(1);
    expect(filtered[0].request.params.get('branch_id')).toBe('b2');
    filtered[0].flush(page([]));
    await f.whenStable();
    expect(text(f)).toContain('No warehouses yet');
  });

  it('New warehouse: starts on the current branch, checks the form, then posts', async () => {
    const f = await render(WarehouseFormPage);
    flush('/api/v1/branches', page([HQ, CLOSED]));
    await f.whenStable();
    const form = () => (f.componentInstance as unknown as { v(): { branch_id: string; kind: string; bin_depth: number } }).v();
    expect(form().branch_id).toBe('b1');
    expect(form().kind).toBe('normal');

    call(f, 'set', 'code', 'cold room');
    call(f, 'set', 'name', 'Cold Room');
    call(f, 'save');
    await f.whenStable();
    expect(ctrl.match((r) => r.method === 'POST').length).toBe(0);
    expect(text(f)).toContain('1–20 letters, digits, hyphen or underscore');

    call(f, 'set', 'code', 'cold-1');
    call(f, 'set', 'bin_depth', 2);
    call(f, 'save');
    const req = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/warehouses');
    expect(req.request.body).toEqual({ branch_id: 'b1', code: 'COLD-1', name: 'Cold Room', kind: 'normal', bin_depth: 2 });
    req.flush({ ...MAIN_STORE, id: 'w2', code: 'COLD-1', name: 'Cold Room' });
    await f.whenStable();
    expect(navigateByUrl).toHaveBeenCalledWith('/settings/warehouses');
  });

  it('Edit warehouse: puts the version; an unknown id says it was not found', async () => {
    const f = await render(WarehouseFormPage, { id: 'w1' });
    flush('/api/v1/branches', page([HQ]));
    flush('/api/v1/warehouses', page([MAIN_STORE]));
    await f.whenStable();
    call(f, 'set', 'name', 'Main Store (front)');
    call(f, 'save');
    const req = ctrl.expectOne((r) => r.method === 'PUT' && r.url === '/api/v1/warehouses/w1');
    expect(req.request.body).toEqual(jasmine.objectContaining({ name: 'Main Store (front)', version: 1, is_active: true, bin_depth: 2 }));
    req.flush({ ...MAIN_STORE, name: 'Main Store (front)', version: 2 });
    await f.whenStable();
    expect(navigateByUrl).toHaveBeenCalledWith('/settings/warehouses');

    const g = await render(WarehouseFormPage, { id: 'gone' });
    flush('/api/v1/branches', page([HQ]));
    flush('/api/v1/warehouses', page([MAIN_STORE]));
    await g.whenStable();
    expect(text(g)).toContain('This warehouse was not found');
  });
});
