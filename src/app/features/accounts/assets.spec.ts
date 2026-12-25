import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import Aura from '@primeuix/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { provideI18nTesting } from '../../core/i18n/i18n.testing';
import { AssetDetailPage } from './asset-detail.page';
import { AssetDisposalComponent } from './asset-disposal';
import { AssetFormComponent } from './asset-form';
import { AssetListPage } from './asset-list.page';
import { Asset, AssetForm, assetBody, assetProblem, descriptiveBody, gainText, lifeText, methodText, monthText, nextMonth, registerSheets } from './assets.api';
import { DepreciationPage } from './depreciation.page';
import { sheetCsv } from './sheet';

const BASE = '/api/v1/acct/fixed-assets';
const FORM: AssetForm = {
  name: ' Excavator ', category: 'cat', serial: '', tag: 'T-1', branch: null, warehouse: 'w1', custodian: '', project: null, notes: '', purchased: '2027-01-01', inService: '',
  cost: '36000', salvage: '', method: 'straight_line', life: '36', rate: '15', acquisition: 'paid', paidFrom: 'bank', vendor: 'v1', due: '2027-02-01', openingDate: '2027-01-01', openingAccumulated: '5',
};
const ASSET: Asset = {
  id: 'a1', code: 'FA-000001', name: 'Excavator', category_id: 'cat', category_name: 'Plant and machinery', status: 'active', serial_no: '', tag: 'T-1', branch_id: null, branch_name: '',
  warehouse_id: 'w1', warehouse_name: 'Site A', custodian: '', project_id: null, project_name: '', notes: '', purchase_date: '2027-01-01', in_service_date: '2027-01-01', cost: '36000', salvage: '0',
  method: 'straight_line', life_months: 36, yearly_rate: '0', accumulated: '1000', book_value: '35000', depreciated_to: '2027-01-01', acquisition: 'paid', paid_from_account_id: 'bank', paid_from: 'HBL',
  vendor_id: null, vendor_name: '', due_date: null, opening_date: null, opening_accumulated: '0', posted_on: '2027-01-01', journal_id: 'j1', disposal_kind: '', disposed_on: null, proceeds: '0', gain: '0',
  disposal_note: '', disposal_journal_id: null, cancel_reason: '', reversal_journal_id: null, version: 3,
  history: [
    { kind: 'acquired', date: '2027-01-01', month: null, amount: '36000', book_value: '36000', journal_id: 'j1', journal_no: 'JV-1', run_id: null, run_no: '' },
    { kind: 'depreciation', date: '2027-01-31', month: '2027-01-01', amount: '1000', book_value: '35000', journal_id: 'j2', journal_no: 'JV-2', run_id: 'r1', run_no: 'DEP-000001' },
  ],
};

describe('Fixed assets (helpers)', () => {
  it('says how something loses value in words', () => {
    expect(lifeText(60)).toBe('5 years');
    expect(lifeText(13)).toBe('1 year 1 month');
    expect(methodText(ASSET)).toBe('Straight line over 3 years');
    expect(methodText({ method: 'reducing_balance', life_months: 0, yearly_rate: '20.0000' })).toBe('Reducing balance, 20% a year');
    expect(methodText({ method: 'none', life_months: 0, yearly_rate: '0' })).toBe('Not depreciated');
    expect(monthText('2027-01-01')).toBe('January 2027');
    expect(nextMonth('2027-12')).toBe('2028-01');
    expect(nextMonth('2027-01')).toBe('2027-02');
    expect([gainText('500'), gainText('-4000.0000'), gainText('0')]).toEqual(['Gain of 500.00', 'Loss of 4,000.00', 'No gain or loss']);
  });

  it('says what is missing before saving', () => {
    expect(assetProblem(FORM)).toBeNull();
    expect(assetProblem({ ...FORM, category: null })).toContain('category');
    expect(assetProblem({ ...FORM, inService: '2026-12-31' })).toContain('before it was bought');
    expect(assetProblem({ ...FORM, cost: '0' })).toContain('cost');
    expect(assetProblem({ ...FORM, salvage: '36000' })).toContain('below the cost');
    expect(assetProblem({ ...FORM, life: '' })).toContain('whole months');
    expect(assetProblem({ ...FORM, method: 'reducing_balance', rate: '101' })).toContain('0 and 100');
    expect(assetProblem({ ...FORM, method: 'none', life: '' })).toBeNull();
    expect(assetProblem({ ...FORM, paidFrom: null })).toContain('paid from');
    expect(assetProblem({ ...FORM, acquisition: 'credit', vendor: null })).toContain('vendor');
    expect(assetProblem({ ...FORM, acquisition: 'opening', salvage: '1000', openingAccumulated: '35000.01' })).toContain('depreciation so far');
  });

  it('sends only the fields of the chosen method and of how it was got', () => {
    expect(assetBody(FORM)).toEqual({
      name: 'Excavator', tag: 'T-1', warehouse_id: 'w1', category_id: 'cat', purchase_date: '2027-01-01', cost: '36000', method: 'straight_line', life_months: 36, acquisition: 'paid', paid_from_account_id: 'bank',
    });
    const opening = assetBody({ ...FORM, method: 'reducing_balance', acquisition: 'opening' });
    expect(opening.yearly_rate).toBe('15');
    expect(opening.life_months).toBeUndefined();
    expect(opening.opening_accumulated).toBe('5');
    expect(opening.paid_from_account_id).toBeUndefined();
    expect(descriptiveBody(FORM)).toEqual({ name: 'Excavator', tag: 'T-1', warehouse_id: 'w1' });
  });

  it('lays the register out by category for the screen and the file', () => {
    const line = { id: 'a1', code: 'FA-1', name: 'Excavator', in_service_date: '2027-01-01', cost: '36000', accumulated: '1000', book_value: '35000' };
    const sheets = registerSheets({
      as_of: '2027-01-31', cost: '36000', accumulated: '1000', book_value: '35000', agrees: false,
      categories: [{ id: 'cat', name: 'Plant', cost: '36000', accumulated: '1000', book_value: '35000', assets: [line] }],
      accounts: [{ id: 'g', code: '1500', name: 'Fixed Assets', register: '36000', ledger: '37000', difference: '-1000' }],
    });
    expect(sheets[0].rows.map((r) => r.kind)).toEqual(['head', 'line', 'sub', 'total']);
    expect(sheets[0].rows[1].link).toEqual({ route: '/accounts/assets/a1' });
    expect(sheetCsv(sheets)).toContain('Excavator (FA-1),2027-01-01,36000,1000,35000');
    expect(sheetCsv(sheets)).toContain('Fixed Assets (1500),36000,37000,-1000');
  });
});

describe('Fixed assets (pages)', () => {
  let ctrl: HttpTestingController;
  let perms: Set<string>;
  let navigate: jasmine.Spy;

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
        { provide: ContextStore, useValue: { company: signal({ id: 'c1', name: 'Main Traders' }), companyId: signal('c1'), branchId: signal('b1'), branches: signal([{ id: 'b1', name: 'Main' }]) } },
      ],
    });
    ctrl = TestBed.inject(HttpTestingController);
    perms = new Set(['view', 'create', 'edit', 'post', 'cancel'].map((x) => `acct.fixed_asset.${x}`));
    spyOn(TestBed.inject(AuthStore), 'can').and.callFake((p: string) => perms.has(p));
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
  });

  async function render<T>(type: Type<T>, inputs: Record<string, unknown> = {}): Promise<ComponentFixture<T>> {
    const f = TestBed.createComponent(type);
    for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    await f.whenStable();
    return f;
  }
  const text = (f: ComponentFixture<unknown>): string => (f.nativeElement as HTMLElement).textContent ?? '';
  const flush = (url: string, body: object): void => ctrl.match((r) => r.method === 'GET' && r.url === url).forEach((r) => r.flush(body));
  type Loose = Record<string, { set(v: unknown): void } & (() => unknown)>;
  const inside = (f: ComponentFixture<unknown>): Loose => f.componentInstance as Loose;

  it('List: totals of today and the assets; a row opens its asset; no add button for a viewer', async () => {
    perms = new Set(['acct.fixed_asset.view']);
    const f = await render(AssetListPage);
    flush(BASE, { items: [ASSET] });
    flush(`${BASE}/categories`, { items: [] });
    flush(`${BASE}/register`, { as_of: '2027-01-31', cost: '36000', accumulated: '1000', book_value: '35000', agrees: false, categories: [{ assets: [{}] }], accounts: [] });
    await f.whenStable();
    expect(text(f)).toContain('FA-000001');
    expect(text(f)).toContain('35,000.00');
    expect(text(f)).toContain('does not agree with the ledger');
    expect(text(f)).not.toContain('Add asset');
    (f.componentInstance as unknown as { open(a: Asset): void }).open(ASSET);
    expect(navigate).toHaveBeenCalledWith(['/accounts/assets', 'a1']);
  });

  it('Form: a posted asset sends only what may still change, with its version', async () => {
    const f = await render(AssetFormComponent, { asset: ASSET, visible: true });
    flush('/api/v1/warehouses', { items: [] });
    inside(f)['custodian'].set('Bilal');
    (f.componentInstance as unknown as { save(d: boolean): void }).save(false);
    const put = ctrl.expectOne((r) => r.method === 'PUT' && r.url === `${BASE}/a1`);
    expect(put.request.body).toEqual({ name: 'Excavator', tag: 'T-1', warehouse_id: 'w1', custodian: 'Bilal', version: 3 });
    put.flush(ASSET);
  });

  it('Form: a category brings its method and life', async () => {
    const f = await render(AssetFormComponent, { visible: true });
    flush(`${BASE}/categories`, { items: [{ id: 'cat', name: 'Computers', method: 'straight_line', life_months: 36, yearly_rate: '0', is_active: true }] });
    (f.componentInstance as unknown as { setCategory(id: string): void }).setCategory('cat');
    expect(inside(f)['method']()).toBe('straight_line');
    expect(inside(f)['life']()).toBe('36');
  });

  it('Detail: figures, history with its month, and no cancel once it is depreciated', async () => {
    const f = await render(AssetDetailPage, { id: 'a1' });
    flush(`${BASE}/a1`, ASSET);
    await f.whenStable();
    const t = text(f);
    expect(t).toContain('Depreciation January 2027 · DEP-000001');
    expect(t).toContain('up to January 2027');
    expect(t).toContain('Straight line over 3 years');
    expect(t).toContain('Sell or scrap');
    expect(t).not.toContain('Cancel asset');
  });

  it('Disposal: the loss is shown before saving, and a sale needs money', async () => {
    const f = await render(AssetDisposalComponent, { asset: ASSET, visible: true });
    flush('/api/v1/acct/bank-accounts', { items: [{ id: 'b', account_id: 'bank', code: 'HBL', name: 'HBL', kind: 'bank', is_active: true }] });
    flush(`${BASE}/a1/disposal`, { date: '2027-02-28', cost: '36000', depreciation: '1000', accumulated: '2000', book_value: '34000', proceeds: '0', gain: '-34000' });
    await f.whenStable();
    const save = (): void => (f.componentInstance as unknown as { save(): void }).save();
    save();
    expect(inside(f)['problem']()).toContain('sold for');
    inside(f)['proceeds'].set('30000');
    expect(inside(f)['result']()).toEqual({ loss: true, amount: '4000.00', label: 'Loss' });
    inside(f)['date'].set('2027-02-28');
    save();
    const post = ctrl.expectOne((r) => r.method === 'POST' && r.url === `${BASE}/a1/dispose`);
    expect(post.request.body).toEqual({ kind: 'sale', date: '2027-02-28', proceeds: '30000', account_id: 'bank' });
    expect(post.request.headers.get('Idempotency-Key')).toBeTruthy();
  });

  it('Depreciation: shows each asset and the total; a locked month cannot be posted', async () => {
    const line = { asset_id: 'a1', code: 'FA-000001', name: 'Excavator', category_name: 'Plant', from_month: '2026-11-01', to_month: '2027-01-01', months: 3, cost: '36000', accumulated_before: '0', amount: '3000', book_value: '33000' };
    const f = await render(DepreciationPage);
    flush(`${BASE}/depreciation/runs`, { items: [] });
    flush(`${BASE}/depreciation/preview`, { month: '2027-01-01', post_on: '2027-01-31', total: '3000', lines: [line], last_month: null, locked: true });
    await f.whenStable();
    expect(text(f)).toContain('3 months, from November 2026');
    expect(text(f)).toContain('January 2027 is locked');
    const b = [...(f.nativeElement as HTMLElement).querySelectorAll('button')].find((x) => x.textContent?.includes('Post 3,000.00'));
    expect(b?.disabled).toBeTrue();
  });
});
