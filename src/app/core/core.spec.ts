import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { fieldErrors, isProblem, toProblem } from './errors/problem';
import { toPage } from './http/api-client';
import { searchNav } from './layout/command-palette';
import { NAV, NavItem, visibleNav } from './layout/nav';
import { ToastService } from './notify/toast.service';
import { ShortcutService, comboOf } from './shortcuts/shortcut.service';

describe('problem mapping', () => {
  it('keeps the fields of an RFC 7807 body', () => {
    const p = toProblem(
      new HttpErrorResponse({
        status: 422,
        error: { title: 'Over the credit limit', status: 422, code: 'credit_limit_exceeded', detail: 'Limit is 20,000.', fix: 'Take a payment first.', request_id: 'r-9' },
      }),
    );
    expect(p).toEqual(jasmine.objectContaining({ title: 'Over the credit limit', status: 422, code: 'credit_limit_exceeded', fix: 'Take a payment first.', request_id: 'r-9' }));
  });

  it('fills a title when the body has none', () => {
    const p = toProblem(new HttpErrorResponse({ status: 409, error: { code: 'version_conflict' } }));
    expect(p.title).toBe('This was changed by someone else');
    expect(p.code).toBe('version_conflict');
  });

  it('maps a non-JSON server error to a generic problem with a fix', () => {
    const p = toProblem(new HttpErrorResponse({ status: 500, error: '<html>Bad gateway</html>' }));
    expect(p.code).toBe('http_error');
    expect(p.title).toBe('Something went wrong on the server');
    expect(p.fix).toContain('request id');
  });

  it('maps a dropped connection', () => {
    const p = toProblem(new HttpErrorResponse({ status: 0, error: new ProgressEvent('error') }));
    expect(p.code).toBe('network_error');
    expect(p.detail).toBeUndefined();
  });

  it('passes an existing problem through and wraps anything else', () => {
    const existing = { title: 'T', status: 400, code: 'c' };
    expect(toProblem(existing)).toBe(existing);
    expect(toProblem(new Error('boom'))).toEqual(jasmine.objectContaining({ code: 'client_error', detail: 'boom' }));
    expect(isProblem('nope')).toBeFalse();
  });

  it('keys field errors by field path for inline validation', () => {
    const errors = fieldErrors({
      title: 'Invalid',
      status: 422,
      code: 'validation_failed',
      errors: [
        { field: 'lines[0].entered_qty', code: 'required', message: 'Enter a quantity.' },
        { field: 'customer_id', code: 'required', message: 'Choose a customer.' },
      ],
    });
    expect(errors).toEqual({ 'lines[0].entered_qty': 'Enter a quantity.', customer_id: 'Choose a customer.' });
    expect(fieldErrors(null)).toEqual({});
  });

  it('reads the API fields map (application/problem+json)', () => {
    const p = toProblem(
      new HttpErrorResponse({
        status: 422,
        error: { type: 'https://erp.local/problems/unknown_field', title: 'Validation failed', status: 422, code: 'unknown_field', detail: 'Field "colour" is not recognised.', fields: { colour: 'unknown field' } },
      }),
    );
    expect(p.code).toBe('unknown_field');
    expect(fieldErrors(p)).toEqual({ colour: 'unknown field' });
  });
});

describe('list envelope', () => {
  it('reads { items, next_cursor }', () => {
    expect(toPage({ items: [1, 2], next_cursor: 'c2' })).toEqual({ data: [1, 2], next_cursor: 'c2' });
  });

  it('treats a missing or empty next_cursor as the last page', () => {
    expect(toPage({ items: [1] })).toEqual({ data: [1], next_cursor: null });
    expect(toPage({ items: [1], next_cursor: '' })).toEqual({ data: [1], next_cursor: null });
  });

  it('copes with a null body or null items', () => {
    expect(toPage(null)).toEqual({ data: [], next_cursor: null });
    expect(toPage({ items: null })).toEqual({ data: [], next_cursor: null });
  });
});

describe('ToastService', () => {
  let toast: ToastService;

  beforeEach(() => {
    jasmine.clock().install();
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    toast = TestBed.inject(ToastService);
  });
  afterEach(() => jasmine.clock().uninstall());

  it('shows and dismisses a toast', () => {
    const id = toast.success('Saved', 'Sale SI-1');
    expect(toast.toasts()).toEqual([jasmine.objectContaining({ id, kind: 'success', title: 'Saved', detail: 'Sale SI-1' })]);
    toast.dismiss(id);
    expect(toast.toasts()).toEqual([]);
  });

  it('removes a success toast after 4 seconds and an error after 10', () => {
    toast.success('ok');
    toast.error('bad');
    jasmine.clock().tick(4_001);
    expect(toast.toasts().map((t) => t.kind)).toEqual(['error']);
    jasmine.clock().tick(6_000);
    expect(toast.toasts()).toEqual([]);
  });

  it('keeps at most five toasts', () => {
    for (let i = 0; i < 8; i++) toast.info(`t${i}`);
    expect(toast.toasts().map((t) => t.title)).toEqual(['t3', 't4', 't5', 't6', 't7']);
  });

  it('shows a problem with its fix and request id', () => {
    toast.problem({ title: 'Not enough stock', status: 422, code: 'insufficient_stock', fix: 'Receive stock first.', request_id: 'r-1' });
    expect(toast.toasts()[0]).toEqual(jasmine.objectContaining({ kind: 'error', fix: 'Receive stock first.', requestId: 'r-1' }));
  });
});

describe('ShortcutService', () => {
  let shortcuts: ShortcutService;
  const press = (init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(e);
    return e;
  };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    shortcuts = TestBed.inject(ShortcutService);
  });

  it('normalises key events to combos', () => {
    expect(comboOf(new KeyboardEvent('keydown', { key: 'K', ctrlKey: true }))).toBe('ctrl+k');
    expect(comboOf(new KeyboardEvent('keydown', { key: 'k', metaKey: true }))).toBe('ctrl+k');
    expect(comboOf(new KeyboardEvent('keydown', { key: 'n', altKey: true }))).toBe('alt+n');
    expect(comboOf(new KeyboardEvent('keydown', { key: 'S', ctrlKey: true, shiftKey: true }))).toBe('ctrl+shift+s');
    expect(comboOf(new KeyboardEvent('keydown', { key: 'F2' }))).toBe('f2');
    expect(comboOf(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }))).toBe('ctrl');
  });

  it('runs the handler and prevents the browser default (Ctrl+S)', () => {
    const handler = jasmine.createSpy('save');
    const remove = shortcuts.register({ combo: 'Ctrl+S', description: 'Save', handler });
    const e = press({ key: 's', ctrlKey: true });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBeTrue();
    remove();
  });

  it('stops firing after it is removed', () => {
    const handler = jasmine.createSpy('new');
    const remove = shortcuts.register({ combo: 'alt+n', description: 'New', handler });
    remove();
    press({ key: 'n', altKey: true });
    expect(handler).not.toHaveBeenCalled();
    expect(shortcuts.registered().length).toBe(0);
  });

  it('lets the most recent registration win (a screen overrides the shell)', () => {
    const shell = jasmine.createSpy('shell');
    const screen = jasmine.createSpy('screen');
    const r1 = shortcuts.register({ combo: 'alt+n', description: 'Shell', handler: shell });
    const r2 = shortcuts.register({ combo: 'alt+n', description: 'Screen', handler: screen });
    press({ key: 'n', altKey: true });
    expect(screen).toHaveBeenCalledTimes(1);
    expect(shell).not.toHaveBeenCalled();
    r2();
    press({ key: 'n', altKey: true });
    expect(shell).toHaveBeenCalledTimes(1);
    r1();
  });

  it('fires modifier combos and F-keys while typing, but not plain keys', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    const f2 = jasmine.createSpy('f2');
    const slash = jasmine.createSpy('slash');
    const r1 = shortcuts.register({ combo: 'f2', description: 'Edit', handler: f2 });
    const r2 = shortcuts.register({ combo: '/', description: 'Search', handler: slash });
    press({ key: 'F2' }, input);
    press({ key: '/' }, input);
    expect(f2).toHaveBeenCalledTimes(1);
    expect(slash).not.toHaveBeenCalled();
    press({ key: '/' });
    expect(slash).toHaveBeenCalledTimes(1);
    r1();
    r2();
    input.remove();
  });

  it('ignores an event something else already handled', () => {
    const handler = jasmine.createSpy('k');
    const remove = shortcuts.register({ combo: 'ctrl+k', description: 'Palette', handler });
    const stop = (e: Event): void => e.preventDefault();
    document.body.addEventListener('keydown', stop);
    press({ key: 'k', ctrlKey: true });
    document.body.removeEventListener('keydown', stop);
    expect(handler).not.toHaveBeenCalled();
    remove();
  });
});

describe('navigation', () => {
  const items: NavItem[] = NAV.flatMap((g) => g.items);

  it('shows only the entries the user may open', () => {
    const groups = visibleNav((p) => p === 'sales.quick_sale.post');
    const routes = groups.flatMap((g) => g.items.map((i) => i.route));
    expect(routes).toContain('/home');
    expect(routes).toContain('/sales/quick');
    expect(routes).not.toContain('/purchase/quick');
    expect(groups.every((g) => g.items.length > 0)).toBeTrue();
  });

  it('shows everything to an owner', () => {
    expect(visibleNav(() => true).flatMap((g) => g.items).length).toBe(items.length);
  });

  it('hides the areas of modules switched off for the company, even from the owner', () => {
    // /auth/me denies every permission of POS, WMS, assembly, manufacturing, HR and payroll.
    const off = ['pos.', 'wms.', 'mfg.', 'hr.', 'payroll.', 'reports.pos.', 'reports.wms.', 'reports.mfg.', 'reports.hr.'];
    const groups = visibleNav((p) => !off.some((prefix) => p.startsWith(prefix)));
    const labels = groups.map((g) => g.label);
    for (const gone of ['Make', 'Warehouse', 'People', 'Payroll']) expect(labels).not.toContain(gone);
    const routes = groups.flatMap((g) => g.items.map((i) => i.route));
    for (const gone of ['/pos', '/m', '/make/assembly', '/make/work-orders', '/warehouse/tasks', '/people/employees', '/payroll/runs']) {
      expect(routes).not.toContain(gone);
    }
    // The always-on areas stay: quick flows, stock (with transfers), settings, reports.
    for (const kept of ['/sales/quick', '/purchase/quick', '/credit/receive', '/items', '/warehouse/transfers', '/settings/companies', '/reports']) {
      expect(routes).toContain(kept);
    }
  });

  it('returns every entry for an empty palette query', () => {
    expect(searchNav(items, '  ').length).toBe(items.length);
  });

  it('ranks label prefix matches before other matches', () => {
    const list: NavItem[] = [
      { label: 'Receive Payment', route: '/a', icon: '' },
      { label: 'Quick Sale', route: '/b', icon: '', keywords: 'pay cash' },
      { label: 'Pay vendor', route: '/c', icon: '' },
    ];
    expect(searchNav(list, 'pay').map((i) => i.route)).toEqual(['/c', '/a', '/b']);
  });

  it('matches without regard to case and returns nothing for no match', () => {
    expect(searchNav(items, 'QUICK S')[0].route).toBe('/sales/quick');
    expect(searchNav(items, 'zzzz')).toEqual([]);
  });
});
