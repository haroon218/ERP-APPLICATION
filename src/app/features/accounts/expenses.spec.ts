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
import { Account, ExpenseDetail, ExpenseRow, expenseBody, expenseHeads, expenseProblem, expenseTotal, postedTotal } from './accounts.api';
import { ExpenseDetailPage } from './expense-detail.page';
import { ExpenseFormPage, paidFromOptions } from './expense-form.page';
import { ExpenseListPage } from './expense-list.page';

// Scenario 9 (docs/23) steps C and D: Rent 2,000 and Electricity 500, paid in cash.
const acc = (id: string, code: string, name: string, type = 'expense', extra: Partial<Account> = {}): Account => ({
  id, code, name, type, subtype: '', is_group: false, is_control: false, is_active: true, roles: [], ...extra,
});
const CHART = [acc('rent', '6200', 'Rent'), acc('power', '6210', 'Utilities'), acc('grp', '6000', 'Operating expenses', 'expense', { is_group: true }), acc('cash', '1110', 'Cash', 'asset')];
const MONEY = [
  { id: 'b1', account_id: 'bank-gl', code: 'HBL', name: 'Current account', kind: 'bank', is_active: true, bank_name: 'HBL' },
  { id: 'c1', account_id: 'cash-gl', code: 'CASH', name: 'Cash in hand', kind: 'cash', is_active: true },
];
const RENT: ExpenseRow = {
  id: 'e1', doc_no: 'EXP-000001', doc_date: '2027-01-28', paid_from_account_id: 'cash-gl', paid_from_code: '1110', paid_from: 'Cash in hand',
  party_id: null, party_name: null, total: '2000.0000', status: 'posted', notes: 'Rent', accounts: 'Rent', created_at: '2027-01-28T10:00:00Z',
};
const POWER: ExpenseRow = { ...RENT, id: 'e2', doc_no: 'EXP-000002', doc_date: '2027-01-29', total: '500.0000', notes: 'Electricity', accounts: 'Utilities' };

describe('Expenses (helpers)', () => {
  const line = (account_id: string | null, amount: string, memo = '') => ({ key: 1, account_id, amount, memo });

  it('offers active posting expense accounts only', () => {
    expect(expenseHeads(CHART)).toEqual([
      { value: 'rent', label: 'Rent (6200)' },
      { value: 'power', label: 'Utilities (6210)' },
    ]);
  });

  it('puts cash first, then banks with their bank name', () => {
    expect(paidFromOptions(MONEY as never)).toEqual([
      { value: 'cash-gl', label: 'Cash in hand' },
      { value: 'bank-gl', label: 'Current account · HBL' },
    ]);
  });

  it('says what is missing before saving', () => {
    const ok = { date: '2027-01-28', paidFrom: 'cash-gl', lines: [line('rent', '2000')] };
    expect(expenseProblem(ok)).toBeNull();
    expect(expenseProblem({ ...ok, date: '' })).toBe('Choose the date.');
    expect(expenseProblem({ ...ok, paidFrom: null })).toContain('paid from');
    expect(expenseProblem({ ...ok, lines: [line(null, '')] })).toContain('Add what');
    expect(expenseProblem({ ...ok, lines: [line(null, '500')] })).toContain('expense head');
    expect(expenseProblem({ ...ok, lines: [line('rent', '0')] })).toContain('above zero');
  });

  it('builds the body without empty lines or text, and totals the lines', () => {
    const lines = [line('rent', '2000', ' January '), line(null, ''), line('power', '500')];
    expect(expenseBody({ date: '2027-01-28', paidFrom: 'cash-gl', partyId: null, notes: ' ', lines })).toEqual({
      doc_date: '2027-01-28',
      account_id: 'cash-gl',
      lines: [
        { account_id: 'rent', amount: '2000', memo: 'January' },
        { account_id: 'power', amount: '500' },
      ],
    });
    expect(expenseTotal(lines)).toBe('2500.00');
    expect(postedTotal([RENT, POWER, { ...POWER, id: 'e3', status: 'cancelled' }])).toBe('2500.00');
  });
});

describe('Expenses (pages)', () => {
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
        { provide: ContextStore, useValue: { company: signal({ id: 'c1', name: 'Main Traders' }), companyId: signal('c1'), branchId: signal('b1') } },
      ],
    });
    ctrl = TestBed.inject(HttpTestingController);
    perms = new Set(['acct.expense.view', 'acct.expense.create', 'acct.expense.cancel']);
    spyOn(TestBed.inject(AuthStore), 'can').and.callFake((p: string) => perms.has(p));
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
  });

  async function render<T>(type: Type<T>, inputs: Record<string, unknown> = {}): Promise<ComponentFixture<T>> {
    const fixture = TestBed.createComponent(type);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    await new Promise((r) => setTimeout(r, 260));
    await fixture.whenStable();
    return fixture;
  }
  const text = (f: ComponentFixture<unknown>): string => (f.nativeElement as HTMLElement).textContent ?? '';
  const flush = (url: string, body: object): void => ctrl.match((r) => r.method === 'GET' && r.url === url).forEach((r) => r.flush(body));

  it('List: this month, newest first, with the total spent', async () => {
    const f = await render(ExpenseListPage);
    flush('/api/v1/acct/accounts', { items: CHART });
    const req = ctrl.expectOne((r) => r.url === '/api/v1/acct/expenses');
    expect(req.request.params.get('from')).toMatch(/-01$/);
    req.flush({ items: [POWER, RENT] });
    await f.whenStable();
    const t = text(f);
    expect(t).toContain('EXP-000002');
    expect(t).toContain('Utilities');
    expect(t).toContain('Cash in hand');
    expect(t).toContain('2 expenses');
    expect(t).toContain('2,500.00');
    expect(t).toContain('Record expense');
  });

  it('Form: Rent 2,000 from cash posts one expense line and opens it', async () => {
    const f = await render(ExpenseFormPage);
    flush('/api/v1/acct/accounts', { items: CHART });
    flush('/api/v1/acct/bank-accounts', { items: MONEY });
    await f.whenStable();
    const page = f.componentInstance as unknown as Record<string, unknown>;
    expect((page['from'] as () => string)()).toBe('cash-gl');
    (page['setRows'] as (r: object[]) => void)([{ _id: 1, head: CHART.find((a) => a.id === 'rent'), amount: '2000', memo: 'January rent' }]);
    await f.whenStable();
    expect(text(f)).toContain('2,000.00');
    (page['save'] as () => void)();
    const post = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/acct/expenses');
    expect(post.request.body.account_id).toBe('cash-gl');
    expect(post.request.body.lines).toEqual([{ account_id: 'rent', amount: '2000', memo: 'January rent' }]);
    expect(post.request.headers.get('Idempotency-Key')).toBeTruthy();
    post.flush({ id: 'e1', doc_no: 'EXP-000001', total: '2000', journal_id: 'j1' });
    await f.whenStable();
    expect(navigate).toHaveBeenCalledWith(['/accounts/expenses', 'e1']);
  });

  it('Form: says what is missing instead of posting', async () => {
    const f = await render(ExpenseFormPage);
    flush('/api/v1/acct/accounts', { items: CHART });
    flush('/api/v1/acct/bank-accounts', { items: MONEY });
    await f.whenStable();
    (f.componentInstance as unknown as { save: () => void }).save();
    await f.whenStable();
    expect(text(f)).toContain('Add what the money was spent on');
    ctrl.expectNone((r) => r.method === 'POST');
  });

  it('Detail: cancel with a reason; a cancelled expense says so', async () => {
    const detail: ExpenseDetail = {
      ...POWER, journal_id: 'j2', reversal_journal_id: null, cancelled_at: null, cancel_reason: null,
      lines: [{ line_no: 1, account_id: 'power', account_code: '6210', account_name: 'Utilities', amount: '500.0000', memo: 'Electricity' }],
    };
    const f = await render(ExpenseDetailPage, { id: 'e2' });
    flush('/api/v1/acct/expenses/e2', detail);
    await f.whenStable();
    expect(text(f)).toContain('Expense EXP-000002');
    expect(text(f)).toContain('6210');
    expect(text(f)).toContain('Cancel expense');
    const page = f.componentInstance as unknown as { reason: { set: (v: string) => void }; cancel: () => void };
    page.reason.set('Entered twice');
    page.cancel();
    const post = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/acct/expenses/e2/cancel');
    expect(post.request.body).toEqual({ reason: 'Entered twice' });
    post.flush({ ...detail, status: 'cancelled', cancel_reason: 'Entered twice', cancelled_at: '2027-01-30T09:00:00Z', reversal_journal_id: 'j3' });
    flush('/api/v1/acct/expenses/e2', { ...detail, status: 'cancelled', cancel_reason: 'Entered twice', cancelled_at: '2027-01-30T09:00:00Z', reversal_journal_id: 'j3' });
    await f.whenStable();
    expect(text(f)).toContain('Cancelled: Entered twice');
    expect(text(f)).not.toContain('Cancel expense');
  });

  it('Detail: no cancel button without acct.expense.cancel', async () => {
    perms.delete('acct.expense.cancel');
    const f = await render(ExpenseDetailPage, { id: 'e1' });
    flush('/api/v1/acct/expenses/e1', { ...RENT, journal_id: 'j1', reversal_journal_id: null, cancelled_at: null, cancel_reason: null, lines: [] });
    await f.whenStable();
    expect(text(f)).not.toContain('Cancel expense');
  });
});
