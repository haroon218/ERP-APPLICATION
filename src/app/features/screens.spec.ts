import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import Aura from '@primeuix/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { AssemblyPage } from './assembly/assembly.page';
import { BreakBulkPage } from './assembly/break-bulk.page';
import { LoginPage } from './auth/login.page';
import { KhataPage } from './credit/khata.page';
import { ReceivePaymentPage } from './credit/receive-payment.page';
import { DashboardPage } from './dashboard/dashboard.page';
import { ItemFormPage } from './items/item-form.page';
import { ItemListPage } from './items/item-list.page';
import { StockPage } from './items/stock.page';
import { PartyListPage } from './parties/party-list.page';
import { QuickPurchasePage } from './purchase/quick-purchase.page';
import { QuickSalePage } from './sales/quick-sale.page';

/** List body as the API sends it: { items, next_cursor? } with next_cursor left out on the last page. */
const page = <T>(items: T[]): { items: T[] } => ({ items });
const WAREHOUSES = page([{ id: 'w1', company_id: 'c1', branch_id: 'b1', code: 'MAIN', name: 'Main Store', kind: 'store', bin_depth: 0, is_active: true, version: 1 }]);
const ACCOUNTS = page([
  { id: 'cash', account_id: 'a1', name: 'Cash in hand', kind: 'cash' },
  { id: 'bank', account_id: 'a2', name: 'Bank', kind: 'bank' },
]);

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
    (el.querySelector('button[type=submit], button') as HTMLButtonElement).click();
    await f.whenStable();
    expect(el.querySelector('[role=alert]')).not.toBeNull();
    ctrl.verify();
  });

  it('Dashboard: skeleton, then error state with retry', async () => {
    const f = await render(DashboardPage);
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

  it('Item form: a new item shows only the six simple fields', async () => {
    const f = await render(ItemFormPage);
    flush('/api/v1/inventory/uoms', page([{ id: 'pcs', code: 'pcs', name: 'Piece', precision: 0 }]));
    flush('/api/v1/inventory/categories', page([]));
    await f.whenStable();
    const labels = Array.from((f.nativeElement as HTMLElement).querySelectorAll('erp-form-field .label')).map((e) => e.textContent?.replace('*', '').trim());
    expect(labels).toEqual(['Name', 'Barcode', 'Unit', 'Cost price', 'Sale price', 'Category']);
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
    expect(text(f)).toContain('Batches (lots)');
    expect(text(f)).toContain('Advanced options');
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Barcode"]')?.disabled).toBeTrue();
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Cost price"]')?.disabled).toBeTrue();
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Name"]')?.disabled).toBeFalse();
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Name"]')?.value).toBe('Fan');
  });

  it('Stock on hand: shows the server unit breakdown', async () => {
    const f = await render(StockPage);
    flush(
      '/api/v1/inventory/stock',
      page([{ item_id: 'r', code: 'RICE', name: 'Rice', warehouse_name: 'Main', base_uom_code: 'kg', qty: '240.500000', qty_display: '9 Bag + 15.5 kg', avg_cost: '200.0000', value: '48100.0000', below_reorder: true }]),
    );
    await f.whenStable();
    expect(text(f)).toContain('9 Bag + 15.5 kg');
    expect(text(f)).toContain('Low');
  });

  it('Customers: lists a customer over the limit', async () => {
    const f = await render(PartyListPage, { kind: 'customer' });
    flush(
      '/api/v1/core/parties',
      page([{ id: 'p1', code: 'C-1', name: 'Ali Traders', is_customer: true, is_vendor: false, balance: '26000.0000', credit_limit: '20000.0000', credit_days: 30, status: 'active', version: 1 }]),
    );
    await f.whenStable();
    expect(text(f)).toContain('Ali Traders');
    expect(text(f)).toContain('Over limit');
  });

  it('Quick Purchase: ready with a line grid', async () => {
    const f = await render(QuickPurchasePage);
    expect(f.nativeElement.querySelector('erp-skeleton')).not.toBeNull();
    flush('/api/v1/warehouses', WAREHOUSES);
    flush('/api/v1/acct/bank-accounts', ACCOUNTS);
    await settle(f);
    expect(f.nativeElement.querySelector('erp-line-grid')).not.toBeNull();
    expect(text(f)).toContain('You will owe the vendor');
  });

  it('Quick Sale: asks for a customer when part of the sale is on credit', async () => {
    const f = await render(QuickSalePage);
    flush('/api/v1/warehouses', WAREHOUSES);
    flush('/api/v1/acct/bank-accounts', ACCOUNTS);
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
    flush('/api/v1/acct/bank-accounts', ACCOUNTS);
    await f.whenStable();
    expect(f.nativeElement.querySelector('erp-error-state')).not.toBeNull();
  });

  it('Receive Payment: previews the oldest-first allocation', async () => {
    const f = await render(ReceivePaymentPage);
    flush('/api/v1/acct/bank-accounts', ACCOUNTS);
    expect(text(f)).toContain('Choose a customer');
    const c = f.componentInstance;
    c['customer'].set({ id: 'p1', code: 'C-1', name: 'Ali Traders', is_customer: true, is_vendor: false });
    await f.whenStable();
    flush(
      '/api/v1/acct/parties/p1/open-items',
      page([
        { id: 'b', doc_no: 'SI-2', doc_date: '2026-02-01', due_date: '2026-03-03', amount: '8000.0000', open_amount: '8000.0000' },
        { id: 'a', doc_no: 'SI-1', doc_date: '2026-01-01', due_date: '2026-01-31', amount: '11000.0000', open_amount: '11000.0000' },
      ]),
    );
    c['amount'].set('15000');
    await settle(f);
    const rows = Array.from((f.nativeElement as HTMLElement).querySelectorAll('tbody tr')).map((tr) => tr.textContent ?? '');
    expect(rows[0]).toContain('SI-1');
    expect(rows[0]).toContain('11,000.00');
    expect(rows[1]).toContain('SI-2');
    expect(rows[1]).toContain('4,000.00');
    expect(c['remaining']()).toBe('4000.00');
  });

  it('Khata: tiles, open bills and the ledger', async () => {
    const f = await render(KhataPage, { id: 'p1' });
    flush('/api/v1/core/parties/p1', { id: 'p1', code: 'C-1', name: 'Ali Traders', is_customer: true, is_vendor: false });
    flush('/api/v1/sales/customers/p1/credit', { customer_id: 'p1', balance: '11000.0000', credit_limit: '20000.0000', credit_days: 30, overdue_amount: '0.0000', on_hold: false });
    flush('/api/v1/acct/parties/p1/open-items', page([{ id: 'a', doc_no: 'SI-1', doc_date: '2026-01-01', due_date: '2026-01-31', amount: '21000.0000', open_amount: '11000.0000' }]));
    flush('/api/v1/acct/parties/p1/ledger', page([{ id: 'l1', date: '2026-01-01', doc_type: 'invoice', doc_no: 'SI-1', description: 'Sale', debit: '11000.0000', credit: '0.0000', balance: '11000.0000' }]));
    await settle(f);
    expect(text(f)).toContain('Ali Traders');
    expect(text(f)).toContain('11,000.00');
    expect(text(f)).toContain('Unpaid bills');
  });

  it('Assembly: fills parts from the recipe, scaled', async () => {
    const f = await render(AssemblyPage);
    flush('/api/v1/warehouses', WAREHOUSES);
    await settle(f);
    const part = { id: 'motor', code: 'MOT', name: 'Motor', item_type: 'stock', base_uom_id: 'pcs', base_uom_code: 'pcs', base_uom_precision: 0, sale_price: '0', last_cost: '1500.0000', tracking: 'none' as const, track_mode: 'qty_only' as const, uoms: [] };
    const c = f.componentInstance;
    c['qty'].set('10');
    c['output'].set({ ...part, id: 'fan', code: 'FAN', name: 'Fan' });
    await f.whenStable();
    flush('/api/v1/mfg/boms', page([{ id: 'bom1', code: 'B1', name: 'Fan recipe', output_item_id: 'fan', output_qty: '1', lines: [{ item: part, qty: '1', uom_id: 'pcs' }] }]));
    await settle(f);
    expect(c['rows']()[0].qty).toBe('10');
    expect(c['rows']()[0].amount).toBe('15000.00');
    expect(c['estimate']()).toEqual({ total: '15000.00', perUnit: '1500.0000' });
    expect(text(f)).toContain('Fan recipe');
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
    c['rows'].set([{ _id: 1, item: { ...base, id: 'loose', code: 'RICE-L', name: 'Loose rice', uoms: [] }, qty: '49.5', waste: 'no' }]);
    await f.whenStable();
    expect(c['difference']()).toEqual({ sign: 1, text: '0.5' });
    expect(text(f)).toContain('0.5 kg is not accounted for');
  });
});
