import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import Aura from '@primeuix/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { AuthStore } from '../core/auth/auth.store';
import { provideI18nTesting } from '../core/i18n/i18n.testing';
import { AssemblyPage } from './assembly/assembly.page';
import { BreakBulkPage } from './assembly/break-bulk.page';
import { LoginPage } from './auth/login.page';
import { ReceivePaymentPage } from './credit/receive-payment.page';
import { OwnerViewComponent } from './dashboard/owner-view';
import { ItemFormPage } from './items/item-form.page';
import { ItemListPage } from './items/item-list.page';
import { ItemStoryPage } from './items/item-story.page';
import { StockPage } from './items/stock.page';
import { ReportsPage } from './reports/reports.page';
import { PartyAccountPage } from './parties/party-account.page';
import { PartyListPage } from './parties/party-list.page';
import { QuickPurchasePage } from './purchase/quick-purchase.page';
import { QuickSalePage } from './sales/quick-sale.page';
import { ApprovalPage } from './sales/approval.page';

/** List body as the API sends it: { items, next_cursor? } with next_cursor left out on the last page. */
const page = <T>(items: T[]): { items: T[] } => ({ items });
const WAREHOUSES = page([{ id: 'w1', company_id: 'c1', branch_id: 'b1', code: 'MAIN', name: 'Main Store', kind: 'store', bin_depth: 0, is_active: true, version: 1 }]);

/** GET /sales/customers/{id}/outstanding without open items. */
const OUTSTANDING = { party_id: 'p1', balance: '11000.0000', loan_balance: '0.0000', overdue: '0.0000', unused_credit: '0.0000', credit_limit: '20000.0000', available_credit: '9000.0000' };
/** GET /mfg/items/{id}/costing-card of a fan made from one motor. */
const COSTING_CARD = {
  item_id: 'fan', name: 'Fan', bom_id: 'bom1', charges: null, material_cost: '1500.0000', charge_cost: '0.0000', unit_cost: '1500.0000',
  net_weight_g: '0', cost_per_kg: '0', sale_price: '3500.0000', margin: '2000.0000', margin_pct: '57.14', sale_price_per_kg: '0', margin_per_kg: '0',
  margin_pct_per_kg: '0', current_avg_cost: '0', qty_on_hand: '0', value_on_hand: '0', recipe_output_qty: '1',
};

/** Rendering smoke tests: each screen shows its loading, error, empty and ready states without throwing. */
describe('screens render', () => {
  let ctrl: HttpTestingController;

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
      ],
    });
    ctrl = TestBed.inject(HttpTestingController);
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
  const flush = (url: string, body: object | null): void => ctrl.match((r) => r.url === url).forEach((r) => r.flush(body));
  const fail = (url: string): void =>
    ctrl.match((r) => r.url === url).forEach((r) => r.flush({ code: 'server_error', title: 'Server failed' }, { status: 500, statusText: 'Error' }));

  it('Login: shows the form and inline validation', async () => {
    const f = await render(LoginPage);
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelectorAll('input').length).toBeGreaterThanOrEqual(3);
    (el.querySelector('button[type=submit]') as HTMLButtonElement).click();
    await f.whenStable();
    expect(el.querySelector('[role=alert]')).not.toBeNull();
    ctrl.verify();
  });

  it('Dashboard: skeleton, then error state with retry', async () => {
    const f = await render(OwnerViewComponent, { from: '2026-12-01', to: '2026-12-31' });
    expect(f.nativeElement.querySelector('erp-skeleton')).not.toBeNull();
    fail('/api/v1/dashboards/owner');
    await f.whenStable();
    expect(f.nativeElement.querySelector('erp-error-state')).not.toBeNull();
  });

  it('Items list: empty state, then rows', async () => {
    const f = await render(ItemListPage);
    flush('/api/v1/inventory/items', page([]));
    await f.whenStable();
    expect(text(f)).toContain('No items yet');
    f.componentInstance['list'].reload();
    flush(
      '/api/v1/inventory/items',
      page([{ id: 'i1', code: 'FAN', name: 'Ceiling Fan', item_type: 'stock', base_uom_id: 'u1', base_uom: 'pcs', sale_price: '3500.0000', last_cost: '2800.0000', features: {}, status: 'active', version: 1 }]),
    );
    await f.whenStable();
    expect(text(f)).toContain('Ceiling Fan');
    expect(text(f)).toContain('3,500.00');
    expect(text(f)).toContain('2,800.00');
  });

  it('Items list: error state', async () => {
    const f = await render(ItemListPage);
    fail('/api/v1/inventory/items');
    await f.whenStable();
    expect(f.nativeElement.querySelector('erp-error-state')).not.toBeNull();
  });

  it('Item form: a new item shows only the Scenario 0 fields', async () => {
    const f = await render(ItemFormPage);
    flush('/api/v1/inventory/uoms', page([{ id: 'pcs', code: 'pcs', name: 'Piece', precision: 0 }]));
    flush('/api/v1/inventory/categories', page([]));
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    const labelsIn = (root: Element | null) => Array.from(root?.querySelectorAll('erp-form-field .label') ?? []).map((e) => e.textContent?.replace('*', '').trim());
    // The kind of item is already answered "Stock item"; the code is optional and folded away.
    expect(labelsIn(el)).toEqual(['Name', 'Barcode', 'Category', 'Unit', 'Cost price', 'Sale price', 'This item is a', 'Reorder level', 'Code']);
    expect(labelsIn(el.querySelector('details.more'))).toEqual(['Code']);
    expect(el.querySelector('details.more')?.hasAttribute('open')).toBeFalse();
    // Tabs and figures are for a saved item.
    expect(el.querySelector('erp-tabs')).toBeNull();
    expect(text(f)).toContain('Stock item');
    expect(text(f)).not.toContain('Advanced options');
    ctrl.verify();
  });

  it('Item form: an existing item follows the server sections and locks create-only fields', async () => {
    const f = await render(ItemFormPage, { id: 'i1' });
    flush('/api/v1/inventory/uoms', page([{ id: 'u1', code: 'pcs', name: 'Piece', precision: 0 }]));
    flush('/api/v1/inventory/categories', page([]));
    await f.whenStable();
    flush('/api/v1/inventory/items/i1', { id: 'i1', code: 'FAN', name: 'Fan', item_type: 'stock', base_uom_id: 'u1', base_uom: 'pcs', last_cost: '2800.0000', sale_price: '3500.0000', features: { lot: true }, status: 'active', version: 3 });
    await f.whenStable();
    flush('/api/v1/inventory/items/i1/form-schema', { sections: [{ key: 'basic', fields: ['name', 'barcode', 'unit', 'cost_price', 'sale_price', 'category'] }, { key: 'lot', fields: ['lot_tracking', 'cost_by_lot'] }] });
    await settle(f);
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('erp-tabs')).not.toBeNull();
    expect(el.querySelector('[data-item-kpis]')?.textContent).toContain('3,500.00');
    // The cost and the barcodes cannot be changed here: the cost is a figure above, barcodes have their own tab.
    expect(el.querySelector('input[aria-label="Barcode"]')).toBeNull();
    expect(el.querySelector('input[aria-label="Cost price"]')).toBeNull();
    expect(el.querySelector('[data-item-kpis]')?.textContent).toContain('2,800.00');
    expect(el.querySelector('p-select.p-disabled [aria-label="Unit"]')).not.toBeNull();
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Name"]')?.disabled).toBeFalse();
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Name"]')?.value).toBe('Fan');
    // The advanced options have their own tab.
    f.componentRef.setInput('tab', 'options');
    await settle(f);
    expect(text(f)).toContain('Advanced options');
    const lots = Array.from(el.querySelectorAll<HTMLInputElement>('.features input[type=checkbox]')).find((b) => b.closest('label')?.textContent?.includes('Batches (lots)'));
    expect(lots?.checked).toBeTrue();
  });

  it('Item form: more than one unit lists Bag = 25 kg and adds a unit (Scenario 2)', async () => {
    spyOn(TestBed.inject(AuthStore), 'can').and.returnValue(true);
    const f = await render(ItemFormPage, { id: 'r1', tab: 'units' });
    const units = [
      { id: 'uk', code: 'kg', name: 'Kilogram', precision: 3 },
      { id: 'ub', code: 'bag', name: 'Bag', precision: 0 },
      { id: 'uc', code: 'carton', name: 'Carton', precision: 0 },
    ];
    flush('/api/v1/inventory/uoms', page(units));
    flush('/api/v1/inventory/categories', page([]));
    await f.whenStable();
    const rice = { id: 'r1', code: 'RICE', name: 'Basmati Rice', item_type: 'stockable', base_uom_id: 'uk', base_uom: 'kg', last_cost: '0', sale_price: '260.0000', features: { multi_unit: true }, status: 'active', version: 2 };
    flush('/api/v1/inventory/items/r1', rice);
    await f.whenStable();
    flush('/api/v1/inventory/items/r1/form-schema', { sections: [{ key: 'basic', fields: ['name', 'barcode', 'unit', 'cost_price', 'sale_price', 'category'] }, { key: 'multi_unit', fields: ['alternate_units', 'purchase_unit', 'sales_unit'] }] });
    await settle(f);
    const bag = { id: 'x1', uom_id: 'ub', uom: 'bag', factor: '25.000000', purchase_default: true, sales_default: false, sale_price: null };
    flush('/api/v1/inventory/items/r1/uoms', { items: [bag] });
    await settle(f);
    expect(text(f)).toContain('1 bag = 25 kg');
    expect(text(f)).toContain('Yes, by default');
    expect(text(f)).toContain('6,500.00 (from kg price)');

    // Add a carton of 50 kg.
    const card = f.debugElement.query((d) => d.name === 'erp-item-units').componentInstance;
    card['uom'].set('carton');
    card['factor'].set('50');
    await f.whenStable();
    const add = Array.from((f.nativeElement as HTMLElement).querySelectorAll('button')).find((b) => b.textContent?.includes('Add unit')) as HTMLButtonElement;
    add.click();
    const put = ctrl.expectOne((r) => r.method === 'PUT' && r.url === '/api/v1/inventory/items/r1/uoms');
    expect(put.request.body).toEqual({ uom: 'carton', factor: '50', purchase_default: false, sales_default: false });
    put.flush({ items: [{ ...bag, id: 'x2', uom: 'carton', uom_id: 'uc', factor: '50.000000', purchase_default: false }, bag] });
    flush('/api/v1/inventory/items/r1', { ...rice, version: 3 });
    await settle(f);
    expect(text(f)).toContain('1 carton = 50 kg');
    // The form saves on top of the new version.
    expect(f.componentInstance['version']).toBe(3);
  });

  it('Item form: count and weight asks for the second unit before switching on', async () => {
    spyOn(TestBed.inject(AuthStore), 'can').and.returnValue(true);
    const f = await render(ItemFormPage, { id: 'p1', tab: 'options' });
    flush('/api/v1/inventory/uoms', page([{ id: 'up', code: 'pcs', name: 'Piece', precision: 0 }, { id: 'uk', code: 'kg', name: 'Kilogram', precision: 3 }]));
    flush('/api/v1/inventory/categories', page([]));
    await f.whenStable();
    const fish = { id: 'p1', code: 'FISH', name: 'Pomfret', item_type: 'stockable', base_uom_id: 'up', base_uom: 'pcs', last_cost: '0', sale_price: '900.0000', features: {}, status: 'active', version: 1 };
    flush('/api/v1/inventory/items/p1', fish);
    await f.whenStable();
    flush('/api/v1/inventory/items/p1/form-schema', { sections: [{ key: 'basic', fields: ['name', 'barcode', 'unit', 'cost_price', 'sale_price', 'category'] }] });
    await settle(f);
    const el = f.nativeElement as HTMLElement;
    const box = Array.from(el.querySelectorAll<HTMLInputElement>('.features input[type=checkbox]')).find((b) => b.closest('label')?.textContent?.includes('Count and weight'))!;
    box.click();
    await settle(f);
    // No call yet: the card asks first.
    ctrl.expectNone((r) => r.url.includes('/features/dual_unit'));
    expect(box.checked).toBeFalse();
    const card = f.debugElement.query((d) => d.name === 'erp-dual-unit').componentInstance;
    card['second'].set('kg');
    card['std'].set('0.8');
    await f.whenStable();
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Switch on count and weight')) as HTMLButtonElement).click();
    const put = ctrl.expectOne((r) => r.url === '/api/v1/inventory/items/p1/features/dual_unit');
    expect(put.request.body).toEqual({ on: true, secondary_uom: 'kg', std_qty2_per_qty: '0.8' });
    put.flush({ ...fish, track_mode: 'dual', secondary_uom_id: 'uk', std_qty2_per_qty: '0.800000', features: { dual_unit: true }, version: 2 });
    await settle(f);
    flush('/api/v1/inventory/items/p1/form-schema', { sections: [{ key: 'basic', fields: ['name'] }, { key: 'dual_unit', fields: ['secondary_unit', 'standard_conversion', 'count_method'] }] });
    f.componentRef.setInput('tab', 'units');
    await settle(f);
    expect(text(f)).toContain('usually 1 pcs ≈ 0.8 kg');
    expect(f.componentInstance['version']).toBe(2);
  });

  it('Stock on hand: the stock report with the unit breakdown; hidden cost shows a dash', async () => {
    const f = await render(StockPage);
    const row = {
      item_id: 'r', code: 'RICE', name: 'Rice', warehouse_id: 'w1', warehouse_code: 'MAIN', warehouse_name: 'Main Store', lot_id: null, lot_no: null, expiry_date: null,
      base_uom_code: 'kg', secondary_uom_code: null, qty: '240.500000', qty2: '0', reserved: '0', qty_display: '9 Bag + 15.5 kg', avg_cost: null, value: null,
      reorder_level: '250.000000', available: '240.500000', below_reorder: true,
    };
    const req = ctrl.expectOne((r) => r.url === '/api/v1/reports/stock');
    expect(req.request.params.get('show_zero')).toBeNull();
    req.flush({ items: [row], totals: { rows: 1, value: null } });
    await f.whenStable();
    expect(text(f)).toContain('9 Bag + 15.5 kg');
    expect(text(f)).toContain('Main Store');
    expect(text(f)).toContain('Low');
    expect((f.nativeElement as HTMLElement).querySelector('.kpis')?.textContent).toContain('—Stock value1Line');
    expect(text(f)).not.toContain('0.00');
  });

  it('Item story: tiles, sections and dashes for figures the role may not see', async () => {
    spyOn(TestBed.inject(AuthStore), 'can').and.callFake((p: string) => p !== 'sales.profit.view');
    const f = await render(ItemStoryPage, { id: 'i1' });
    flush('/api/v1/inventory/items/i1', { id: 'i1', code: 'FAN', name: 'Ceiling Fan', item_type: 'stock', base_uom_id: 'u1', base_uom: 'pcs', features: {}, status: 'active', version: 1 });
    flush('/api/v1/inventory/stock/i1', page([]));
    const line = { date: '2026-11-02', doc_type: 'purchase.bill', doc_id: 'b1', doc_no: 'PB-1', party_name: 'Vendor A', description: 'Bill', qty: '10', uom: 'pcs', unit_price: '2800.0000', amount: '28000.0000' };
    const zero = '0.0000';
    flush('/api/v1/reports/items/i1/story', {
      item: { id: 'i1', code: 'FAN', name: 'Ceiling Fan', base_uom_code: 'pcs' },
      bought: [line], made: [], used_in: null, returned: [], adjusted: [], components_bought: [],
      sold: [{ ...line, doc_type: 'sales.invoice', doc_no: 'SI-9', party_name: 'Ali Traders', qty: '6', unit_price: '3500.0000', amount: '21000.0000', cost: '16800.0000', profit: null }],
      totals: { bought_qty: '10', bought_value: '28000.0000', made_qty: '0', made_value: zero, sold_qty: '6', revenue: '21000.0000', cost_of_sales: '16800.0000', profit: zero, left_qty: '4', left_value: '11200.0000', qty_in: '10', qty_out: '6', on_hand: '4', value: '11200.0000', avg_cost: '2800.0000', cogs: '16800.0000' },
    });
    await settle(f);
    const t = text(f);
    expect(t).toContain('Ceiling Fan');
    expect(t).toContain('PB-1');
    expect(t).toContain('SI-9');
    expect(t).toContain('Where it came from');
    expect(t).toContain('16,800.00');
    const profitTile = Array.from((f.nativeElement as HTMLElement).querySelectorAll('.tiles erp-card')).find((c) => c.textContent?.includes('Profit'));
    expect(profitTile?.textContent).toContain('—');
    expect(t).not.toContain('Used to make other items');
  });

  it('Reports: lists the catalog and runs a report with totals', async () => {
    const f = await render(ReportsPage);
    flush('/api/v1/reports/catalog', [
      { id: 'stock.valuation', title: 'Stock valuation', permission: 'reports.inventory.view', columns: ['Item code', 'Item', 'Qty', 'Avg cost', 'Value'] },
      { id: 'sales.by_item', title: 'Sales by item', permission: 'reports.sales.view', columns: ['Item'] },
    ]);
    await f.whenStable();
    expect(text(f)).toContain('Choose a report');
    expect(text(f)).toContain('Sales by item');
    f.componentInstance['selected'].set('stock.valuation');
    await settle(f);
    flush('/api/v1/reports/stock.valuation/views', { items: [] });
    await settle(f);
    ctrl
      .expectOne((r) => r.url === '/api/v1/reports/run/stock.valuation')
      .flush({ items: [{ item_id: 'x', code: 'RICE', name: 'Rice', qty: '10.000000', avg_cost: null, value: null }], totals: { rows: 1, value: null } });
    await f.whenStable();
    const t = text(f);
    expect(t).toContain('Rice');
    expect(t).toContain('Avg cost');
    expect(t).not.toContain('Item id');
    expect(t).toContain('—');
  });

  it('Customers: shows what each one owes, from the aging report', async () => {
    spyOn(TestBed.inject(AuthStore), 'can').and.returnValue(true);
    const f = await render(PartyListPage, { kind: 'customer' });
    const age = { credits: '0', d1_30: '20000.0000', d31_60: '0', d61_90: '0', d90_plus: '0', total: '26000.0000' };
    flush('/api/v1/acct/reports/ar-aging', { totals: age, items: [{ party_id: 'p1', ...age }] });
    // The list itself carries no balance and no credit terms.
    flush('/api/v1/core/parties', page([{ id: 'p1', code: 'C-1', name: 'Ali Traders', is_customer: true, is_vendor: false, version: 1 }]));
    await settle(f);
    expect(text(f)).toContain('Ali Traders');
    expect(text(f)).toContain('26,000.00');
    expect(text(f)).toContain('With a balance');
  });

  it('Quick Purchase: ready with a line grid', async () => {
    const f = await render(QuickPurchasePage);
    expect(f.nativeElement.querySelector('erp-skeleton')).not.toBeNull();
    flush('/api/v1/warehouses', WAREHOUSES);
    await settle(f);
    expect(f.nativeElement.querySelector('erp-line-grid')).not.toBeNull();
    expect(text(f)).toContain('You will owe the vendor');
  });

  it('Quick Sale: asks for a customer when part of the sale is on credit', async () => {
    const f = await render(QuickSalePage);
    flush('/api/v1/warehouses', WAREHOUSES);
    await settle(f);
    const fan = { id: 'fan', code: 'FAN', name: 'Fan', item_type: 'stock', base_uom_id: 'pcs', base_uom_code: 'pcs', base_uom_precision: 0, sale_price: '3500.0000', last_cost: '2800.0000', tracking: 'none' as const, track_mode: 'qty_only' as const, uoms: [] };
    const c = f.componentInstance;
    c['setRows']([{ ...c['rows']()[0], item: fan, uom_id: 'pcs', price: '3500', qty: '6' }]);
    c['setPayment'](0, { amount: '10000' });
    await f.whenStable();
    expect(c['totals']().total).toBe('21000.00');
    expect(c['totals']().onCredit).toBe('11000.00');
    expect(text(f)).toContain('Choose a customer to sell on credit');
    c['payFull']();
    await f.whenStable();
    expect(c['totals']().status).toBe('paid');
    expect(text(f)).not.toContain('Choose a customer to sell on credit');
  });

  it('Quick Sale: masters error state', async () => {
    const f = await render(QuickSalePage);
    fail('/api/v1/warehouses');
    await f.whenStable();
    expect(f.nativeElement.querySelector('erp-error-state')).not.toBeNull();
  });

  it('Receive Payment: previews the oldest-first allocation', async () => {
    const f = await render(ReceivePaymentPage);
    expect(text(f)).toContain('Choose a customer');
    const c = f.componentInstance;
    c['customer'].set({ id: 'p1', code: 'C-1', name: 'Ali Traders', is_customer: true, is_vendor: false });
    await f.whenStable();
    flush('/api/v1/sales/customers/p1/outstanding', {
      ...OUTSTANDING,
      balance: '19000.0000',
      open_items: [
        { id: 'b', doc_no: 'SI-2', doc_date: '2026-02-01T00:00:00Z', due_date: '2026-03-03T00:00:00Z', amount: '8000.0000', open_amount: '8000.0000' },
        { id: 'a', doc_no: 'SI-1', doc_date: '2026-01-01T00:00:00Z', due_date: '2026-01-31T00:00:00Z', amount: '11000.0000', open_amount: '11000.0000' },
      ],
    });
    c['amount'].set('15000');
    await settle(f);
    const rows = Array.from((f.nativeElement as HTMLElement).querySelectorAll('tbody tr')).map((tr) => tr.textContent ?? '');
    expect(rows[0]).toContain('SI-1');
    expect(rows[0]).toContain('11,000.00');
    expect(rows[1]).toContain('SI-2');
    expect(rows[1]).toContain('4,000.00');
    expect(c['remaining']()).toBe('4000.00');
  });

  it('Receive Payment: a customer who owes only a loan repays an installment (Scenario 7)', async () => {
    const f = await render(ReceivePaymentPage);
    const c = f.componentInstance;
    c['customer'].set({ id: 'p1', code: 'C-2', name: 'Bilal', is_customer: true, is_vendor: false });
    await f.whenStable();
    flush('/api/v1/sales/customers/p1/outstanding', {
      ...OUTSTANDING,
      balance: '0.0000',
      loan_balance: '5000.0000',
      open_items: [],
      loan_items: [
        { id: 'i3', doc_no: 'LN-000001', doc_date: '2026-12-01T00:00:00Z', due_date: '2027-03-31T00:00:00Z', amount: '2500.0000', open_amount: '2500.0000', installment_no: 3 },
        { id: 'i4', doc_no: 'LN-000001', doc_date: '2026-12-01T00:00:00Z', due_date: '2027-04-30T00:00:00Z', amount: '2500.0000', open_amount: '2500.0000', installment_no: 4 },
      ],
    });
    c['amount'].set('2500');
    await settle(f);
    expect(c['purpose']()).toBe('loan');
    expect(text(f)).toContain('Loan installments');
    const rows = Array.from((f.nativeElement as HTMLElement).querySelectorAll('tbody tr')).map((tr) => tr.textContent ?? '');
    expect(rows[0]).toContain('LN-000001 · 3');
    expect(c['remaining']()).toBe('2500.00');
    c['save']();
    const req = ctrl.expectOne('/api/v1/sales/loan-repayments');
    expect(req.request.body).toEqual({ party_id: 'p1', date: c['docDate'](), method: 'cash', amount: '2500.0000' });
    req.flush({ id: 'r1', doc_no: 'RCT-000009', journal_id: 'j', allocations: [], unallocated_amount: '0', party_balance: '2500.0000' });
    await settle(f);
    expect(c['customer']()).toBeNull();
  });

  it('Customer account: what is owed and the unpaid invoices', async () => {
    const f = await render(PartyAccountPage, { id: 'p1', kind: 'customer' });
    flush('/api/v1/core/parties/p1', { id: 'p1', code: 'C-1', name: 'Ali Traders', is_customer: true, is_vendor: false, version: 1 });
    await settle(f);
    flush('/api/v1/sales/customers/p1/outstanding', { ...OUTSTANDING, open_items: [{ id: 'a', doc_no: 'SI-1', doc_date: '2026-01-01T00:00:00Z', due_date: '2026-01-31T00:00:00Z', amount: '21000.0000', open_amount: '11000.0000', source_type: 'sales.invoice', source_id: 'inv1' }] });
    await settle(f);
    expect(text(f)).toContain('Ali Traders');
    expect(text(f)).toContain('11,000.00');
    expect(text(f)).toContain('Unpaid invoices');
    expect(f.nativeElement.querySelector('a[href="/sales/invoices/inv1"]')?.textContent).toContain('SI-1');
  });

  it('Assembly: fills parts from the recipe, scaled', async () => {
    const f = await render(AssemblyPage);
    flush('/api/v1/warehouses', WAREHOUSES);
    await settle(f);
    const fan = { id: 'fan', code: 'FAN', name: 'Fan', item_type: 'stock', base_uom_id: 'pcs', base_uom_code: 'pcs', base_uom_precision: 0, sale_price: '0', last_cost: '0', tracking: 'none' as const, track_mode: 'qty_only' as const, uoms: [] };
    const c = f.componentInstance;
    c['qty'].set('10');
    c['output'].set(fan);
    await f.whenStable();
    flush('/api/v1/mfg/items/fan/costing-card', {
      ...COSTING_CARD,
      lines: [{ item_id: 'motor', name: 'Motor', qty: '1', uom: 'pcs', base_qty: '1', unit_cost: '1500.0000', cost: '1500.0000', weight_g: '0', is_packing: false, count_in_net_weight: true }],
    });
    await settle(f);
    expect(c['recipeParts']()).toEqual([{ name: 'Motor', qty: '10', uom: 'pcs', cost: '15000.00' }]);
    expect(c['estimate']()).toEqual({ total: '15000.00', perUnit: '1500.0000' });
    expect(text(f)).toContain('Motor');
    expect(text(f)).toContain("Parts come from the item's recipe");
  });

  it('Break Bulk: reports what is not accounted for', async () => {
    const f = await render(BreakBulkPage);
    flush('/api/v1/warehouses', WAREHOUSES);
    await settle(f);
    const base = { item_type: 'stock', base_uom_id: 'kg', base_uom_code: 'kg', base_uom_precision: 3, sale_price: '0', last_cost: '0', tracking: 'none' as const, track_mode: 'qty_only' as const };
    const c = f.componentInstance;
    c['setSource']({ ...base, id: 'bulk', code: 'RICE-BAG', name: 'Rice', uoms: [{ uom_id: 'bag', code: 'Bag', factor: '50', precision: 0 }] });
    expect(c['uomId']()).toBe('bag');
    expect(c['sourceBase']()).toBe('50');
    // A gram item bought by the kilo opens in kg, not in the biggest weight unit.
    const gUoms = [{ uom_id: 'ton', code: 'ton', factor: '1000000', precision: 3 }, { uom_id: 'kg', code: 'kg', factor: '1000', precision: 3, is_purchase_default: true }];
    c['setSource']({ ...base, id: 'mj', code: 'MJ', name: 'Mixed Jewelry', base_uom_id: 'g', base_uom_code: 'g', uoms: gUoms });
    expect(c['uomId']()).toBe('kg');
    c['setSource']({ ...base, id: 'bulk', code: 'RICE-BAG', name: 'Rice', uoms: [{ uom_id: 'bag', code: 'Bag', factor: '50', precision: 0 }] });
    c['rows'].set([{ _id: 1, item: { ...base, id: 'loose', code: 'RICE-L', name: 'Loose rice', uoms: [] }, qty: '49.5', waste: 'no' }]);
    await f.whenStable();
    expect(c['difference']()).toEqual({ sign: 1, text: '0.5' });
    expect(text(f)).toContain('0.5 kg is not accounted for');
  });

  it('On Approval: lists goods out and settles kept 1, returned 2 (Scenario 6)', async () => {
    spyOn(TestBed.inject(AuthStore), 'can').and.returnValue(true);
    const f = await render(ApprovalPage);
    flush('/api/v1/warehouses', WAREHOUSES);
    await settle(f);
    flush('/api/v1/sales/on-approval', page([
      { approval_note_id: 'n1', doc_no: 'APR-000001', doc_date: '2026-03-01T00:00:00Z', return_by: '2026-03-08T00:00:00Z', customer_id: 'sara', customer_name: 'Sara', item_id: 'nk', item_name: 'Necklace', qty: '3.000000', sale_value: '5400.00' },
    ]));
    await settle(f);
    expect(text(f)).toContain('Give on approval');
    expect(text(f)).toContain('Necklace');
    expect(text(f)).toContain('5,400.00');
    expect(text(f)).toContain('Late');
    const c = f.componentInstance;
    c['open'](c['out']()[0]);
    flush('/api/v1/sales/approval-notes/n1', { id: 'n1', doc_no: 'APR-000001', status: 'issued', customer_id: 'sara', lines: [{ id: 'l1', item_id: 'nk', lot_id: '', qty: '3', qty_kept: '0', qty_returned: '0', unit_price: '1800' }] });
    await settle(f);
    expect(text(f)).toContain('APR-000001');
    c['setSettle'](0, { kept: '1', returned: '2' });
    await f.whenStable();
    expect(c['kept']()).toBe('1800.00');
    expect(c['onAccount']()).toBe('1800.00');
    c['settle']();
    const req = ctrl.expectOne('/api/v1/sales/approval-notes/n1/settle');
    expect(req.request.body.lines).toEqual([{ line_id: 'l1', kept: '1', returned: '2' }]);
    req.flush({ id: 'n1', doc_no: 'APR-000001', status: 'closed', customer_id: 'sara', lines: [], invoice: { doc_no: 'INV-000002', total: '1800', paid_amount: '0' } });
    await settle(f);
    expect(c['settling']()).toBeNull();
    flush('/api/v1/sales/on-approval', page([]));
    await settle(f);
    expect(text(f)).toContain('Nothing is out on approval');
  });
});
