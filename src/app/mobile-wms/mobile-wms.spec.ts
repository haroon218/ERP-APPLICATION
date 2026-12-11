import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';
import { AuthStore } from '../core/auth/auth.store';
import { provideI18nTesting } from '../core/i18n/i18n.testing';
import { CountSheetLine, WmsTask } from '../features/wms/wms.api';
import { MobileCountPage, countProgress, linesForItem, linesInBin } from './count.page';
import { MobileLookupPage, nameLines } from './lookup.page';
import { MobileShellComponent, MobileTasks } from './mobile-shell';
import { NIL_ID, WedgeBuffer, binCheck, expectedBin, qtyLeft, sameCode, taskSteps } from './scanner';
import { MobileTaskPage } from './task.page';
import { MobileTasksPage } from './tasks.page';

const page = <T>(items: T[]): { items: T[] } => ({ items });
const WAREHOUSES = page([{ id: 'w1', company_id: 'c1', branch_id: 'b1', code: 'MAIN', name: 'Main Store', kind: 'store', bin_depth: 2, is_active: true, version: 1 }]);

function task(over: Partial<WmsTask> = {}): WmsTask {
  return {
    id: 't1', warehouse_id: 'w1', task_type: 'pick', status: 'assigned', priority: 5, assigned_to: 'u1', item_id: 'fan', lot_id: NIL_ID, state: 'available',
    from_bin_id: 'b-a', to_bin_id: 'b-stage', suggested_bin_id: NIL_ID, qty: '10.000000', qty_done: '4.000000', qty2: '0', wave_id: NIL_ID, tote: '',
    cross_dock: false, source_type: 'sales.order', source_id: 'so1', source_line_id: 'sl1',
    item_code: 'FAN', item_name: 'Ceiling Fan', lot_no: '', from_bin_code: 'A-01-01', to_bin_code: 'STAGE', pick_sequence: 3,
    ...over,
  };
}

function line(over: Partial<CountSheetLine> = {}): CountSheetLine {
  return {
    line_id: 'l1', bin_id: 'b-a', bin_code: 'A-01-01', item_id: 'fan', item_code: 'FAN', item_name: 'Ceiling Fan', lot_id: NIL_ID, lot_no: '',
    system_qty: '5.000000', counted_qty: null, status: 'open', ...over,
  };
}

describe('scanner helpers', () => {
  it('WedgeBuffer returns a fast burst ended by Enter', () => {
    const w = new WedgeBuffer(60, 3);
    let t = 1000;
    for (const k of 'A-01-01') expect(w.feed(k, (t += 10))).toBeNull();
    expect(w.feed('Enter', (t += 10))).toBe('A-01-01');
  });

  it('WedgeBuffer ignores slow typing and too-short codes', () => {
    const w = new WedgeBuffer(60, 3);
    expect(w.feed('A', 0)).toBeNull();
    expect(w.feed('B', 500)).toBeNull();
    expect(w.feed('Enter', 1000)).toBeNull();
    expect(w.feed('X', 2000)).toBeNull();
    expect(w.feed('Y', 2010)).toBeNull();
    expect(w.feed('Enter', 2020)).toBeNull();
  });

  it('WedgeBuffer skips modifier keys', () => {
    const w = new WedgeBuffer();
    ['Shift', 'F', 'A', 'N', 'Shift', '1'].forEach((k, i) => w.feed(k, i * 5));
    expect(w.feed('Enter', 40)).toBe('FAN1');
  });

  it('compares labels without case or spaces', () => {
    expect(sameCode(' a-01-01 ', 'A-01-01')).toBeTrue();
    expect(sameCode('A-01-02', 'A-01-01')).toBeFalse();
  });

  it('a pick scans the bin first, a putaway the item first', () => {
    expect(taskSteps({ task_type: 'pick' })).toEqual(['bin', 'item', 'qty']);
    expect(taskSteps({ task_type: 'putaway' })).toEqual(['item', 'bin', 'qty']);
    expect(taskSteps({ task_type: 'replenish' })).toEqual(['item', 'bin', 'qty']);
  });

  it('a pick must be from its bin; a putaway may go to another bin', () => {
    const pick = task();
    expect(expectedBin(pick)).toBe('A-01-01');
    expect(binCheck(pick, 'a-01-01')).toBe('ok');
    expect(binCheck(pick, 'B-02-02')).toBe('wrong');
    const put = task({ task_type: 'putaway', from_bin_code: 'DOCK', to_bin_code: 'C-03-01' });
    expect(expectedBin(put)).toBe('C-03-01');
    expect(binCheck(put, 'C-03-01')).toBe('ok');
    expect(binCheck(put, 'C-03-02')).toBe('other');
    expect(binCheck(task({ task_type: 'putaway', to_bin_code: '' }), 'ANY')).toBe('ok');
  });

  it('quantity left never goes below zero', () => {
    expect(qtyLeft({ qty: '10.000000', qty_done: '4.000000' })).toBe('6');
    expect(qtyLeft({ qty: '1.5', qty_done: '2' })).toBe('0');
  });

  it('names stock lines and hides the nil lot', () => {
    const named = nameLines(
      [
        { bin_id: 'b', bin_code: 'A', item_id: 'fan', lot_id: NIL_ID, state: 'available', qty: '2', qty2: '0' },
        { bin_id: 'b', bin_code: 'A', item_id: 'fan', lot_id: 'lot1', state: 'available', qty: '3', qty2: '0' },
      ],
      new Map([['fan', { code: 'FAN', name: 'Ceiling Fan' }]]),
      new Map([['lot1', 'L-001']]),
    );
    expect(named.map((l) => [l.item_name, l.lot_no])).toEqual([
      ['Ceiling Fan', ''],
      ['Ceiling Fan', 'L-001'],
    ]);
  });

  it('count sheet: lines of a bin, of an item in a bin, and progress', () => {
    const lines = [line(), line({ line_id: 'l2', lot_id: 'lot1', lot_no: 'L-1', counted_qty: '3' }), line({ line_id: 'l3', bin_code: 'B-01-01', item_id: 'pump' })];
    expect(linesInBin(lines, 'a-01-01').length).toBe(2);
    expect(linesForItem(lines, 'A-01-01', 'fan').map((l) => l.line_id)).toEqual(['l1', 'l2']);
    expect(linesForItem(lines, 'A-01-01', 'pump')).toEqual([]);
    expect(countProgress(lines)).toEqual({ counted: 1, total: 3 });
  });
});

/** The /m screens render in their loading, empty, error and ready states. */
describe('scanner screens', () => {
  let ctrl: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('erp.wms.warehouse', 'w1');
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideI18nTesting(),
        provideTranslocoScope('scanner'),
      ],
    });
    ctrl = TestBed.inject(HttpTestingController);
    spyOn(TestBed.inject(AuthStore), 'can').and.returnValue(true);
  });

  afterEach(() => localStorage.clear());

  async function render<T>(type: Type<T>, inputs: Record<string, unknown> = {}): Promise<ComponentFixture<T>> {
    const fixture = TestBed.createComponent(type);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    await settle(fixture);
    return fixture;
  }

  async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
    await new Promise((r) => setTimeout(r, 50));
    await fixture.whenStable();
  }

  const text = (f: ComponentFixture<unknown>): string => (f.nativeElement as HTMLElement).textContent ?? '';
  const flush = (url: string, body: object | null): void => ctrl.match((r) => r.url === url).forEach((r) => r.flush(body));
  const fail = (url: string, status = 500): void =>
    ctrl.match((r) => r.url === url).forEach((r) => r.flush({ code: 'x', title: status === 404 ? 'Not found' : 'Server failed' }, { status, statusText: 'Error' }));

  async function scan(f: ComponentFixture<unknown>, code: string): Promise<void> {
    const input = (f.nativeElement as HTMLElement).querySelector('erp-scan-input input') as HTMLInputElement;
    input.value = code;
    input.dispatchEvent(new Event('input'));
    await f.whenStable();
    (f.nativeElement as HTMLElement).querySelector('erp-scan-input form')!.dispatchEvent(new Event('submit'));
    await settle(f);
  }

  it('shell: warehouse picker and the three big tabs', async () => {
    const f = await render(MobileShellComponent);
    flush('/api/v1/warehouses', WAREHOUSES);
    await f.whenStable();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('select.m-select option')?.textContent).toContain('Main Store');
    expect(el.querySelectorAll('.m-nav a').length).toBe(3);
    expect(text(f)).toContain('Tasks');
    expect(text(f)).toContain('Lookup');
    expect(text(f)).toContain('Count');
  });

  it('my tasks: empty list, then a task in walking order', async () => {
    const f = await render(MobileTasksPage);
    flush('/api/v1/wms/tasks/mine', page([]));
    await f.whenStable();
    expect(text(f)).toContain('No tasks for you');
    expect(text(f)).toContain('Next task');

    TestBed.inject(MobileTasks).list.set([task()]);
    await f.whenStable();
    expect(text(f)).toContain('Ceiling Fan');
    expect(text(f)).toContain('A-01-01');
    expect(text(f)).toContain('6');
  });

  it('my tasks: error with retry', async () => {
    const f = await render(MobileTasksPage);
    fail('/api/v1/wms/tasks/mine');
    await f.whenStable();
    expect(f.nativeElement.querySelector('[role=alert]')).not.toBeNull();
  });

  it('next task: says so when there is no free task', async () => {
    const f = await render(MobileTasksPage);
    flush('/api/v1/wms/tasks/mine', page([]));
    await f.whenStable();
    (f.nativeElement.querySelector('button.m-btn.primary') as HTMLButtonElement).click();
    const req = ctrl.expectOne('/api/v1/wms/tasks/next');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ warehouse_id: 'w1' });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await f.whenStable();
    expect(text(f)).toContain('No free task right now');
  });

  it('lookup: an item barcode shows the item and where it is', async () => {
    const f = await render(MobileLookupPage);
    expect(text(f)).toContain('Scan with the scanner');
    await scan(f, '8961234567890');
    flush('/api/v1/wms/scan/item', { item_id: 'fan', code: 'FAN', name: 'Ceiling Fan', uom: 'pcs', locations: [{ bin_id: 'b-a', bin_code: 'A-01-01', item_id: 'fan', lot_id: NIL_ID, state: 'available', qty: '7.000000', qty2: '0' }] });
    fail('/api/v1/wms/scan/bin', 404);
    await settle(f);
    flush('/api/v1/inventory/stock/fan', page([]));
    await settle(f);
    expect(text(f)).toContain('Ceiling Fan');
    expect(text(f)).toContain('A-01-01');
    expect(text(f)).toContain('Where it is');
  });

  it('lookup: nothing found', async () => {
    const f = await render(MobileLookupPage);
    await scan(f, 'ZZZ');
    fail('/api/v1/wms/scan/item', 404);
    fail('/api/v1/wms/scan/bin', 404);
    await settle(f);
    expect(text(f)).toContain('Nothing found for ZZZ');
  });

  it('task: a pick blocks a wrong bin, then walks bin → item → quantity and confirms', async () => {
    TestBed.inject(MobileTasks).list.set([task()]);
    const f = await render(MobileTaskPage, { id: 't1' });
    ctrl.expectOne('/api/v1/wms/tasks/t1/start').flush(task({ status: 'in_progress' }));
    await f.whenStable();
    expect(text(f)).toContain('Scan bin A-01-01');

    await scan(f, 'B-09-09');
    expect(text(f)).toContain('Wrong bin');

    await scan(f, 'a-01-01');
    expect(text(f)).toContain('Scan the item');

    await scan(f, '8961234567890');
    flush('/api/v1/wms/scan/item', { item_id: 'fan', code: 'FAN', name: 'Ceiling Fan', uom: 'pcs', locations: [] });
    await settle(f);
    expect(text(f)).toContain('How many did you move?');

    (f.nativeElement.querySelector('button.m-btn.primary') as HTMLButtonElement).click();
    const req = ctrl.expectOne('/api/v1/wms/tasks/t1/confirm');
    expect(req.request.body).toEqual({ qty: '6', bin_code: 'a-01-01', barcode: '8961234567890' });
    req.flush(task({ status: 'done', qty_done: '10.000000' }));
    await f.whenStable();
    expect(text(f)).toContain('Task confirmed');
  });

  it('task: a wrong item is caught before confirming', async () => {
    TestBed.inject(MobileTasks).list.set([task({ task_type: 'putaway', status: 'in_progress', from_bin_code: 'DOCK', to_bin_code: 'C-03-01' })]);
    const f = await render(MobileTaskPage, { id: 't1' });
    expect(text(f)).toContain('Scan the item');
    await scan(f, '111');
    flush('/api/v1/wms/scan/item', { item_id: 'pump', code: 'PUMP', name: 'Water Pump', uom: 'pcs', locations: [] });
    await settle(f);
    expect(text(f)).toContain('Wrong item');
  });

  it('task: not on the list any more', async () => {
    const f = await render(MobileTaskPage, { id: 'gone' });
    flush('/api/v1/wms/tasks/mine', page([]));
    await f.whenStable();
    expect(text(f)).toContain('not on your list');
  });

  it('count: lists running counts, then counts a bin and an item', async () => {
    const f = await render(MobileCountPage);
    flush('/api/v1/wms/counts', page([{ id: 'c1', doc_no: 'CC-1', doc_date: '2026-12-11T00:00:00Z', warehouse_id: 'w1', kind: 'cycle', status: 'counting', frozen: true, scheduled_date: null, lines: 2 }]));
    await f.whenStable();
    expect(text(f)).toContain('CC-1');

    (f.nativeElement.querySelector('button.m-card') as HTMLButtonElement).click();
    flush('/api/v1/wms/counts/c1/sheet', page([line(), line({ line_id: 'l2', bin_code: 'B-01-01', item_id: 'pump', item_name: 'Water Pump' })]));
    await settle(f);
    expect(text(f)).toContain('0 / 2 counted');

    await scan(f, 'X-99');
    expect(text(f)).toContain('not on this count');
    await scan(f, 'A-01-01');
    await scan(f, 'FAN');
    flush('/api/v1/wms/scan/item', { item_id: 'fan', code: 'FAN', name: 'Ceiling Fan', uom: 'pcs', locations: [] });
    await settle(f);
    expect(text(f)).toContain('How many are there?');
    expect(text(f)).toContain('System');
  });

  it('count: none running', async () => {
    const f = await render(MobileCountPage);
    flush('/api/v1/wms/counts', page([]));
    await f.whenStable();
    expect(text(f)).toContain('No count is running');
  });
});
