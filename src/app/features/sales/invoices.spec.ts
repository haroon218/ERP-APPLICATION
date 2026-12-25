import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import Aura from '@primeuix/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { provideI18nTesting } from '../../core/i18n/i18n.testing';
import { ToastService } from '../../core/notify/toast.service';
import { InvoiceDetailPage, returnable } from './invoice-detail.page';
import { InvoiceListPage, invoicePayState, profitAfterReturns } from './invoice-list.page';
import { ReturnPage, hasCustomer, lineReturnValue, returnBody, returnProblem, returnSavedText } from './return.page';
import { Invoice, InvoiceLine, InvoiceRow, ReturnResult } from './sales.api';

const ZERO = '00000000-0000-0000-0000-000000000000';

// Scenario 1 (docs/23): Ali bought 6 Bridal Gift Sets at 3,500 on account; cost 2,300 each.
const GIFT_LINE: InvoiceLine = {
  id: 'l1',
  line_no: 1,
  item_id: 'gift',
  item_name: 'Bridal Gift Set',
  lot_id: ZERO,
  entered_qty: '6',
  entered_uom_id: 'u1',
  uom_code: 'set',
  qty: '6',
  base_uom_code: 'set',
  unit_price: '3500',
  discount: '0',
  line_total: '21000',
  tax_amount: '0',
  unit_cost: '2300',
  cost_total: '13800',
  profit: '7200',
  is_free: false,
  returned_qty: '0',
  returned_amount: '0',
  returned_cost: '0',
};
const ALI_SALE: Invoice = {
  id: 'inv1',
  doc_no: 'INV-000001',
  doc_date: '2026-12-01',
  kind: 'invoice',
  status: 'posted',
  customer_id: 'ali',
  customer_name: 'Ali',
  warehouse_id: 'w1',
  warehouse_name: 'Main Store',
  subtotal: '21000',
  discount_total: '0',
  rounding: '0',
  tax_total: '0',
  total: '21000',
  paid_amount: '0',
  credit_amount: '21000',
  open_amount: '6000',
  cost_total: '13800',
  profit: '7200',
  due_date: null,
  lines: [GIFT_LINE],
};
const ALI_ROW: InvoiceRow = {
  id: 'inv1',
  doc_no: 'INV-000001',
  doc_date: '2026-12-01',
  kind: 'invoice',
  status: 'posted',
  customer_id: 'ali',
  customer_name: 'Ali',
  tax_total: '0',
  total: '21000',
  paid_amount: '0',
  credit_amount: '21000',
  open_amount: '6000',
  profit: '7200',
  due_date: null,
  returned_amount: '0',
  returned_profit: '0',
};
const WALK_IN_ROW: InvoiceRow = { ...ALI_ROW, id: 'inv2', doc_no: 'INV-000002', kind: 'quick', customer_id: ZERO, customer_name: '', total: '400', paid_amount: '400', credit_amount: '0', open_amount: '0', profit: '100' };

describe('Sales invoices and returns (helpers)', () => {
  it('invoicePayState reads what is still owed', () => {
    expect(invoicePayState({ status: 'cancelled', total: '100', credit_amount: '100', open_amount: '100' }).label).toBe('Cancelled');
    expect(invoicePayState({ status: 'posted', total: '100', credit_amount: '0', open_amount: '0' }).label).toBe('Paid');
    expect(invoicePayState({ status: 'posted', total: '21000', credit_amount: '21000', open_amount: '6000' }).label).toBe('Part paid');
    expect(invoicePayState({ status: 'posted', total: '100', credit_amount: '100', open_amount: '100' }).label).toBe('Unpaid');
    // Without open_amount it falls back to what went on account.
    expect(invoicePayState({ status: 'posted', total: '100', credit_amount: '0' }).label).toBe('Paid');
  });

  it('returnable, value, problems and body for 1 of 6 gift sets (Scenario 1 step 10)', () => {
    expect(returnable(GIFT_LINE)).toBe('6');
    expect(returnable({ qty: '6', returned_qty: '6' })).toBe('0');
    expect(lineReturnValue(GIFT_LINE, '1')).toBe('3500.00');
    expect(lineReturnValue(GIFT_LINE, '')).toBe('0.00');
    expect(returnProblem(ALI_SALE, {})).toBe('Enter how many of at least one item came back.');
    expect(returnProblem(ALI_SALE, { l1: '7' })).toBe('Only 6 of Bridal Gift Set can still come back.');
    expect(returnProblem(ALI_SALE, { l1: '1' })).toBeNull();
    expect(returnBody(ALI_SALE, { l1: '1.000' }, { date: '2026-12-25', toState: 'available', refund: 'credit_account', reason: ' ' })).toEqual({
      invoice_id: 'inv1',
      date: '2026-12-25',
      lines: [{ invoice_line_id: 'l1', qty: '1' }],
      refund_method: 'credit_account',
      to_state: 'available',
      reason: undefined,
    });
    expect(hasCustomer(ALI_SALE)).toBeTrue();
    expect(hasCustomer({ customer_id: ZERO })).toBeFalse();
  });

  it('profitAfterReturns: 7,200 less the 1,200 the returned set had made = 6,000 (Scenario 1)', () => {
    expect(profitAfterReturns({ profit: '7200', returned_profit: '1200' })).toBe('6000.00');
    expect(profitAfterReturns({ profit: '7200', returned_profit: '0' })).toBe('7200.00');
  });

  it('returnSavedText says where the money went', () => {
    const r = { doc_no: 'SR-000001', invoice_reduced: '3500', credit_kept: '0', refunded: '0' } as ReturnResult;
    expect(returnSavedText(r, 'Ali')).toContain('Return SR-000001 saved.');
    expect(returnSavedText(r, 'Ali')).toContain('3,500');
    expect(returnSavedText(r, 'Ali')).toContain('taken off what Ali owes');
    expect(returnSavedText({ ...r, invoice_reduced: '0', refunded: '400' }, 'Walk-in customer')).toContain('paid back');
  });
});

describe('Sales invoices and returns (pages)', () => {
  let ctrl: HttpTestingController;
  let perms: Set<string>;
  let navigate: jasmine.Spy;
  let toastOk: jasmine.Spy;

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
        { provide: ContextStore, useValue: { company: signal({ id: 'c1', name: 'Main Traders' }), companyId: signal('c1'), branchId: signal('b1') } },
      ],
    });
    ctrl = TestBed.inject(HttpTestingController);
    perms = new Set(['sales.invoice.view', 'sales.invoice.cancel', 'sales.return.view', 'sales.return.post', 'sales.profit.view', 'sales.quick_sale.post']);
    spyOn(TestBed.inject(AuthStore), 'can').and.callFake((p: string) => perms.has(p));
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    toastOk = spyOn(TestBed.inject(ToastService), 'success');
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
  const flush = (url: string, body: object): void => gets(url).forEach((r) => r.flush(body));
  const call = (f: ComponentFixture<unknown>, name: string, ...args: unknown[]): unknown =>
    (f.componentInstance as Record<string, (...a: unknown[]) => unknown>)[name](...args);

  it('Invoices: lists sales with what is still owed and the profit; walk-in shown as such', async () => {
    const f = await render(InvoiceListPage);
    flush('/api/v1/sales/invoices', { items: [ALI_ROW, WALK_IN_ROW] });
    await f.whenStable();
    const t = text(f);
    expect(t).toContain('INV-000001');
    expect(t).toContain('Walk-in');
    expect(t).toContain('Part paid');
    expect(t).toContain('Sales in these dates');
    expect(t).toContain('Still owed');
    expect(t).toContain('Profit after returns');
    expect(t).toContain('Returns');
  });

  it('Invoices: no profit without sales.profit.view', async () => {
    perms.delete('sales.profit.view');
    const f = await render(InvoiceListPage);
    flush('/api/v1/sales/invoices', { items: [ALI_ROW] });
    await f.whenStable();
    expect(text(f)).not.toContain('profit');
    expect(text(f)).not.toContain('Profit');
  });

  it('Invoice: facts, items, Return goods and cancel', async () => {
    const f = await render(InvoiceDetailPage, { id: 'inv1' });
    flush('/api/v1/sales/invoices/inv1', ALI_SALE);
    await f.whenStable();
    const t = text(f);
    expect(t).toContain('Invoice INV-000001');
    expect(t).toContain('Ali');
    expect(t).toContain('Bridal Gift Set');
    expect(t).toContain('Still owed');
    expect(t).toContain('Return goods');
    expect(t).toContain('Cancel invoice');

    (f.componentInstance as unknown as { reason: { set: (v: string) => void } }).reason.set('Entered twice');
    call(f, 'cancel');
    const req = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/sales/invoices/inv1/cancel');
    expect(req.request.body).toEqual(jasmine.objectContaining({ reason: 'Entered twice' }));
    req.flush({ id: 'inv1', status: 'cancelled' });
    await f.whenStable();
    expect(toastOk).toHaveBeenCalledWith('Invoice cancelled');
    flush('/api/v1/sales/invoices/inv1', { ...ALI_SALE, status: 'cancelled' });
    await f.whenStable();
    expect(text(f)).toContain('This invoice was cancelled');
    expect(text(f)).not.toContain('Return goods');
  });

  it('Invoice: after 1 set came back, shows Returned 3,500 and profit 6,000 (Scenario 1)', async () => {
    const f = await render(InvoiceDetailPage, { id: 'inv1' });
    flush('/api/v1/sales/invoices/inv1', { ...ALI_SALE, open_amount: '2500', lines: [{ ...GIFT_LINE, returned_qty: '1', returned_amount: '3500', returned_cost: '2300' }] });
    await f.whenStable();
    const facts = (f.nativeElement as HTMLElement).textContent ?? '';
    const strip = (f.nativeElement as HTMLElement).querySelector('.kpis')?.textContent ?? '';
    expect(facts).toContain('Returned');
    expect(strip).toContain('3,500');
    expect(strip).toContain('6,000');
    expect(facts).toContain('11,500'); // cost of the 5 kept
    expect(strip).toContain('2,500'); // still owed
    expect(strip).not.toContain('7,200');
  });

  it('Return goods: 1 of 6 gift sets back on Ali\'s account (Scenario 1 step 10)', async () => {
    const f = await render(ReturnPage, { invoice: 'inv1' });
    flush('/api/v1/sales/invoices/inv1', ALI_SALE);
    await f.whenStable();
    expect(text(f)).toContain('Sale INV-000001');
    expect(text(f)).toContain('Keep on their account');

    call(f, 'save');
    await f.whenStable();
    expect(text(f)).toContain('Enter how many of at least one item came back.');
    expect(ctrl.match((r) => r.method === 'POST').length).toBe(0);

    call(f, 'setQty', 'l1', '1');
    await f.whenStable();
    expect(text(f)).toContain('3,500');
    call(f, 'save');
    const req = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/sales/returns');
    expect(req.request.body).toEqual(jasmine.objectContaining({ invoice_id: 'inv1', lines: [{ invoice_line_id: 'l1', qty: '1' }], refund_method: 'credit_account', to_state: 'available' }));
    expect(req.request.headers.get('Idempotency-Key')).toBeTruthy();
    req.flush({ id: 'r1', doc_no: 'SR-000001', tax_total: '0', total: '3500', cost_total: '2300', refunded: '0', credit_kept: '0', invoice_reduced: '3500', journal_id: 'j', party_balance: '2500' }, { status: 201, statusText: 'Created' });
    await f.whenStable();
    expect(toastOk).toHaveBeenCalledWith(jasmine.stringContaining('taken off what Ali owes'));
    expect(navigate).toHaveBeenCalledWith(['/sales/invoices', 'inv1']);
  });

  it('Return goods: without an invoice, lists posted sales to pick from; a walk-in sale is paid back', async () => {
    const f = await render(ReturnPage);
    flush('/api/v1/sales/invoices', { items: [ALI_ROW, WALK_IN_ROW, { ...ALI_ROW, id: 'inv3', doc_no: 'INV-000003', status: 'cancelled' }] });
    await f.whenStable();
    expect(text(f)).toContain('Find the sale the goods came from');
    expect(text(f)).toContain('INV-000002');
    expect(text(f)).not.toContain('INV-000003');
    call(f, 'pick', WALK_IN_ROW);
    expect(navigate).toHaveBeenCalledWith([], { queryParams: { invoice: 'inv2' } });

    f.componentRef.setInput('invoice', 'inv2');
    await new Promise((r) => setTimeout(r, 50));
    flush('/api/v1/sales/invoices/inv2', { ...ALI_SALE, id: 'inv2', doc_no: 'INV-000002', customer_id: ZERO, customer_name: '' });
    await f.whenStable();
    expect(text(f)).toContain('Walk-in customer');
    expect(text(f)).not.toContain('Keep on their account');
    expect(text(f)).toContain('Pay back in cash');
  });
});
