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
import { PosTerminalPickComponent } from '../../pos/pos-setup';
import { RegisterFormPage } from './register-form.page';
import { RegisterListPage } from './register-list.page';
import { RegisterForm, RegisterRow } from './registers.api';
import { Branch, WarehouseRow } from './settings.api';

const page = <T>(items: T[]): { items: T[] } => ({ items });

const HQ: Branch = { id: 'b1', company_id: 'c1', code: 'HQ', name: 'Head Office', address: {}, settings: {}, is_active: true, version: 1 };
const GULBERG: Branch = { ...HQ, id: 'b2', code: 'GLB', name: 'Gulberg' };

const wh = (id: string, branch: string, name: string, extra: Partial<WarehouseRow> = {}): WarehouseRow => ({
  id,
  company_id: 'c1',
  branch_id: branch,
  code: id.toUpperCase(),
  name,
  kind: 'normal',
  bin_depth: 0,
  is_active: true,
  version: 1,
  ...extra,
});
const HQ_TRANSIT = wh('w0', 'b1', 'HQ Transit', { kind: 'transit' });
const HQ_MAIN = wh('w1', 'b1', 'Main Store');
const GLB_SHOP = wh('w2', 'b2', 'Gulberg Shop');

const TILL: RegisterRow = {
  id: 't1',
  company_id: 'c1',
  branch_id: 'b1',
  warehouse_id: 'w1',
  code: 'TILL-1',
  name: 'Front counter',
  printer: { agent_url: 'http://localhost:9100' },
  max_line_discount_pct: '10.0000',
  variance_threshold: '500.0000',
  is_active: true,
  open_shift_id: 's1',
  version: 3,
};
const BACK: RegisterRow = { ...TILL, id: 't2', code: 'TILL-2', name: 'Back counter', max_line_discount_pct: null, open_shift_id: null, is_active: false };

/** Settings → POS registers, and the POS's "no registers" message. */
describe('settings POS register pages', () => {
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
        {
          provide: ContextStore,
          useValue: {
            company: signal({ id: 'c1', name: 'Main Traders' }),
            companyId: signal('c1'),
            branchId: signal('b1'),
            currency: signal('PKR'),
          },
        },
      ],
    });
    ctrl = TestBed.inject(HttpTestingController);
    perms = new Set(['pos.register.manage']);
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
    await new Promise((r) => setTimeout(r, 260));
    await fixture.whenStable();
    return fixture;
  }

  const text = (f: ComponentFixture<unknown>): string => (f.nativeElement as HTMLElement).textContent ?? '';
  const gets = (url: string): TestRequest[] => ctrl.match((r) => r.method === 'GET' && r.url === url);
  const flush = (url: string, body: object | null): void => gets(url).forEach((r) => r.flush(body));
  const call = (f: ComponentFixture<unknown>, name: string, ...args: unknown[]): unknown =>
    (f.componentInstance as Record<string, (...a: unknown[]) => unknown>)[name](...args);
  const form = (f: ComponentFixture<unknown>): RegisterForm => (f.componentInstance as unknown as { v(): RegisterForm }).v();

  it('Registers: rows with branch, warehouse, discount limit, shift and status; empty state', async () => {
    const f = await render(RegisterListPage);
    flush('/api/v1/pos/terminals', page([TILL, BACK]));
    flush('/api/v1/branches', page([HQ]));
    flush('/api/v1/warehouses', page([HQ_MAIN]));
    await f.whenStable();
    expect(text(f)).toContain('Front counter');
    expect(text(f)).toContain('Head Office');
    expect(text(f)).toContain('Main Store');
    expect(text(f)).toContain('10.00%');
    expect(text(f)).toContain('No limit');
    expect(text(f)).toContain('Open');
    expect(text(f)).toContain('Not in use');

    call(f, 'load');
    flush('/api/v1/pos/terminals', page([]));
    await f.whenStable();
    expect(text(f)).toContain('No registers yet');
  });

  it('Registers: the names stay empty when branches cannot be read; the rows still show', async () => {
    const f = await render(RegisterListPage);
    flush('/api/v1/pos/terminals', page([TILL]));
    gets('/api/v1/branches').forEach((r) => r.flush({ code: 'forbidden', title: 'Forbidden' }, { status: 403, statusText: 'Forbidden' }));
    flush('/api/v1/warehouses', page([HQ_MAIN]));
    await f.whenStable();
    expect(text(f)).toContain('Front counter');
    expect(f.nativeElement.querySelector('erp-error-state')).toBeNull();
  });

  it('New register: starts on the branch in use and its first normal warehouse; another branch takes its own warehouse', async () => {
    const f = await render(RegisterFormPage);
    flush('/api/v1/branches', page([HQ, GULBERG]));
    flush('/api/v1/warehouses', page([HQ_TRANSIT, HQ_MAIN, GLB_SHOP]));
    await f.whenStable();
    expect(form(f).branch_id).toBe('b1');
    expect(form(f).warehouse_id).toBe('w1');

    call(f, 'pickBranch', 'b2');
    expect(form(f).warehouse_id).toBe('w2');

    call(f, 'save');
    await f.whenStable();
    expect(ctrl.match((r) => r.method === 'POST').length).toBe(0);
    expect(text(f)).toContain('Required.');

    call(f, 'set', 'code', 'till-3');
    call(f, 'set', 'name', 'Gulberg till');
    call(f, 'set', 'max_line_discount_pct', '15');
    call(f, 'set', 'paper', 'thermal58');
    call(f, 'save');
    const req = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/pos/terminals');
    expect(req.request.body).toEqual({
      code: 'TILL-3',
      name: 'Gulberg till',
      branch_id: 'b2',
      warehouse_id: 'w2',
      printer: { paper: 'thermal58' },
      max_line_discount_pct: '15',
      variance_threshold: '0',
      service_charge_pct: '0',
    });
    req.flush({ ...TILL, id: 't3', code: 'TILL-3', name: 'Gulberg till' });
    await f.whenStable();
    expect(navigateByUrl).toHaveBeenCalledWith('/settings/pos-registers');
  });

  it('New register: says so when the company has no warehouse in use', async () => {
    const f = await render(RegisterFormPage);
    flush('/api/v1/branches', page([HQ]));
    flush('/api/v1/warehouses', page([wh('w9', 'b1', 'Closed', { is_active: false })]));
    await f.whenStable();
    expect(text(f)).toContain('This company has no warehouse in use.');
    expect(form(f).warehouse_id).toBe('');
  });

  it('Edit register: puts the version and the printer settings back; a taken code points at the code field', async () => {
    const f = await render(RegisterFormPage, { id: 't1' });
    flush('/api/v1/branches', page([HQ, GULBERG]));
    flush('/api/v1/warehouses', page([HQ_MAIN, GLB_SHOP]));
    flush('/api/v1/pos/terminals/t1', TILL);
    await f.whenStable();
    expect(text(f)).toContain('A shift is open on this register.');
    expect(form(f).max_line_discount_pct).toBe('10.0000');

    call(f, 'set', 'code', 'TILL-2');
    call(f, 'set', 'is_active', false);
    call(f, 'save');
    const req = ctrl.expectOne((r) => r.method === 'PUT' && r.url === '/api/v1/pos/terminals/t1');
    expect(req.request.body).toEqual({
      code: 'TILL-2',
      name: 'Front counter',
      branch_id: 'b1',
      warehouse_id: 'w1',
      printer: { agent_url: 'http://localhost:9100' },
      max_line_discount_pct: '10.0000',
      variance_threshold: '500.0000',
      service_charge_pct: '0',
      is_active: false,
      version: 3,
    });
    req.flush({ code: 'terminal_code_taken', title: 'Another register already uses this code.' }, { status: 409, statusText: 'Conflict' });
    await f.whenStable();
    expect((f.componentInstance as unknown as { errors(): Record<string, string> }).errors()['code']).toBe('Another register already uses this code.');
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('Edit register: load error with retry', async () => {
    const f = await render(RegisterFormPage, { id: 't1' });
    flush('/api/v1/branches', page([HQ]));
    flush('/api/v1/warehouses', page([HQ_MAIN]));
    gets('/api/v1/pos/terminals/t1').forEach((r) => r.flush({ code: 'not_found', title: 'Not found' }, { status: 404, statusText: 'Not Found' }));
    await f.whenStable();
    expect(f.nativeElement.querySelector('erp-error-state')).not.toBeNull();
  });

  it('POS: with no registers, a user who may add them gets a link to POS registers', async () => {
    const f = await render(PosTerminalPickComponent, { terminals: [] });
    expect(text(f)).toContain('No registers are set up for this company.');
    const link = (f.nativeElement as HTMLElement).querySelector('a');
    expect(link?.getAttribute('href')).toBe('/settings/pos-registers');
    expect(link?.textContent).toContain('Set up registers');

    perms.delete('pos.register.manage');
    const g = await render(PosTerminalPickComponent, { terminals: [] });
    expect(text(g)).toContain('No registers are set up for this company.');
    expect((g.nativeElement as HTMLElement).querySelector('a')).toBeNull();
  });
});
