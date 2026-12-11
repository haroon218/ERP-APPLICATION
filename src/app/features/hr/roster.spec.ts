import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';
import { AuthStore } from '../../core/auth/auth.store';
import { provideI18nTesting } from '../../core/i18n/i18n.testing';
import { Employee, LeaveRequestRow, NIL_UUID, Shift } from './hr.api';
import {
  OFF,
  addDays,
  cellConflicts,
  cellKey,
  copyWeek,
  defaultFor,
  rosterCells,
  rosterChanges,
  shiftSpan,
  weekDates,
  weekStart,
  weekday,
} from './roster';
import { RosterPage } from './roster.page';

const DAY: Shift = { id: 'day', code: 'D', name: 'Day', start_time: '09:00', end_time: '17:00', grace_minutes: 10, break_minutes: 60, is_night: false, version: 1 };
const NIGHT: Shift = { id: 'night', code: 'N', name: 'Night', start_time: '22:00', end_time: '10:00', grace_minutes: 10, break_minutes: 60, is_night: true, version: 1 };
const EARLY: Shift = { id: 'early', code: 'E', name: 'Early', start_time: '06:00', end_time: '14:00', grace_minutes: 10, break_minutes: 30, is_night: false, version: 1 };
const SHIFTS = new Map([DAY, NIGHT, EARLY].map((s) => [s.id, s]));

function emp(over: Partial<Employee> = {}): Employee {
  return {
    id: 'e1', company_id: 'c1', party_id: 'p1', employee_no: 'E-001', name: 'Asad Ali', phone: '', department_id: NIL_UUID, designation_id: NIL_UUID, grade_id: NIL_UUID,
    branch_id: 'b1', manager_id: NIL_UUID, join_date: '2025-01-01T00:00:00Z', exit_date: null, contract_type: 'permanent', pay_type: 'monthly', pay_group_id: NIL_UUID,
    default_shift_id: 'day', weekly_off: [0], device_user_id: '', user_id: NIL_UUID, status: 'active', version: 1, ...over,
  };
}

function leave(over: Partial<LeaveRequestRow> = {}): LeaveRequestRow {
  return {
    id: 'lr1', employee_id: 'e1', leave_type_id: 'lt1', from_date: '2026-12-08T00:00:00Z', to_date: '2026-12-09T00:00:00Z', days: '2', half_day: false, status: 'approved',
    employee_no: 'E-001', employee_name: 'Asad Ali', leave_type_code: 'AL', created_at: '2026-12-01T00:00:00Z', ...over,
  };
}

describe('roster planner logic', () => {
  it('weeks start on Monday and have seven dates', () => {
    expect(weekStart('2026-12-11')).toBe('2026-12-07'); // a Friday
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // a Sunday
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(weekDates('2026-12-28')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(weekday('2026-12-13')).toBe(0);
  });

  it('reads saved rows: a day off or a nil shift is OFF', () => {
    const cells = rosterCells([
      { employee_id: 'e1', work_date: '2026-12-07T00:00:00Z', shift_id: 'day', is_off: false },
      { employee_id: 'e1', work_date: '2026-12-08', shift_id: NIL_UUID, is_off: true },
      { employee_id: 'e1', work_date: '2026-12-09', shift_id: null, is_off: false },
    ]);
    expect(cells.get(cellKey('e1', '2026-12-07'))).toBe('day');
    expect(cells.get(cellKey('e1', '2026-12-08'))).toBe(OFF);
    expect(cells.get(cellKey('e1', '2026-12-09'))).toBe(OFF);
  });

  it('night shifts end on the next day', () => {
    expect(shiftSpan(DAY)).toEqual([540, 1020]);
    expect(shiftSpan(NIGHT)).toEqual([1320, 2040]);
  });

  it('flags a shift on a leave day', () => {
    const cells = new Map([[cellKey('e1', '2026-12-08'), 'day']]);
    expect(cellConflicts('e1', '2026-12-08', cells, SHIFTS, [leave()])).toEqual(['leave']);
    expect(cellConflicts('e1', '2026-12-08', cells, SHIFTS, [leave({ status: 'rejected' })])).toEqual([]);
    expect(cellConflicts('e1', '2026-12-08', cells, SHIFTS, [leave({ employee_id: 'e2' })])).toEqual([]);
    // A day off on a leave day is no conflict.
    expect(cellConflicts('e1', '2026-12-08', new Map([[cellKey('e1', '2026-12-08'), OFF]]), SHIFTS, [leave()])).toEqual([]);
  });

  it('flags a double shift: a night shift running into the next morning shift', () => {
    const cells = new Map([
      [cellKey('e1', '2026-12-07'), 'night'],
      [cellKey('e1', '2026-12-08'), 'early'],
    ]);
    expect(cellConflicts('e1', '2026-12-07', cells, SHIFTS, [])).toEqual(['overlap']);
    expect(cellConflicts('e1', '2026-12-08', cells, SHIFTS, [])).toEqual(['overlap']);
    const ok = new Map([
      [cellKey('e1', '2026-12-07'), 'night'],
      [cellKey('e1', '2026-12-08'), 'night'],
    ]);
    expect(cellConflicts('e1', '2026-12-07', ok, SHIFTS, [])).toEqual([]);
  });

  it('copies last week day by day, keeping days not planned last week', () => {
    const prevDates = weekDates('2026-11-30');
    const dates = weekDates('2026-12-07');
    const prev = new Map([
      [cellKey('e1', '2026-11-30'), 'day'],
      [cellKey('e1', '2026-12-06'), OFF],
    ]);
    const into = new Map([[cellKey('e1', '2026-12-08'), 'night']]);
    const out = copyWeek(prev, prevDates, dates, ['e1'], into);
    expect(out.get(cellKey('e1', '2026-12-07'))).toBe('day');
    expect(out.get(cellKey('e1', '2026-12-08'))).toBe('night');
    expect(out.get(cellKey('e1', '2026-12-13'))).toBe(OFF);
  });

  it('falls back to the weekly off, else the default shift', () => {
    expect(defaultFor(emp(), '2026-12-13')).toBe(OFF);
    expect(defaultFor(emp(), '2026-12-14')).toBe('day');
    expect(defaultFor(emp({ default_shift_id: NIL_UUID, weekly_off: null }), '2026-12-14')).toBe('');
  });

  it('sends only changed days, and cannot clear a saved day', () => {
    const saved = new Map([
      [cellKey('e1', '2026-12-07'), 'day'],
      [cellKey('e1', '2026-12-08'), 'day'],
    ]);
    const cells = new Map([
      [cellKey('e1', '2026-12-07'), 'day'],
      [cellKey('e1', '2026-12-08'), ''],
      [cellKey('e1', '2026-12-09'), 'night'],
      [cellKey('e1', '2026-12-13'), OFF],
    ]);
    const { entries, cleared } = rosterChanges(cells, saved);
    expect(cleared).toBe(1);
    expect(entries).toEqual([
      { employee_id: 'e1', work_date: '2026-12-09T00:00:00Z', shift_id: 'night', is_off: false },
      { employee_id: 'e1', work_date: '2026-12-13T00:00:00Z', shift_id: NIL_UUID, is_off: true },
    ]);
  });
});

/** The planner renders its loading, error, empty and ready states and saves through POST /hr/rosters. */
describe('roster planner screen', () => {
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
        provideI18nTesting(),
        provideTranslocoScope('roster'),
      ],
    });
    ctrl = TestBed.inject(HttpTestingController);
    spyOn(TestBed.inject(AuthStore), 'can').and.returnValue(true);
  });


  async function render(): Promise<ComponentFixture<RosterPage>> {
    const f = TestBed.createComponent(RosterPage);
    // A fixed week (Monday 7 December 2026), set before the first load runs.
    (f.componentInstance as unknown as { start: { set(v: string): void } }).start.set('2026-12-07');
    await f.whenStable();
    return f;
  }

  const text = (f: ComponentFixture<unknown>): string => (f.nativeElement as HTMLElement).textContent ?? '';
  // A failed request cancels the rest of the page's parallel load, so cancelled requests are skipped.
  const open = (url: string) => ctrl.match((r) => r.url === url).filter((r) => !r.cancelled);
  const flush = (url: string, body: object | null): void => open(url).forEach((r) => r.flush(body));
  const fail = (url: string): void => open(url).forEach((r) => r.flush({ code: 'x', title: 'Server failed' }, { status: 500, statusText: 'Error' }));

  async function ready(f: ComponentFixture<RosterPage>, roster: object[] = [], leaves: LeaveRequestRow[] = []): Promise<void> {
    flush('/api/v1/hr/employees', { items: [emp(), emp({ id: 'e2', employee_no: 'E-002', name: 'Bilal Khan', weekly_off: [5] })] });
    flush('/api/v1/hr/shifts', { items: [DAY, NIGHT, EARLY] });
    flush('/api/v1/hr/rosters', { items: roster });
    flush('/api/v1/hr/leave/requests', { items: leaves });
    flush('/api/v1/hr/holidays', { items: [{ id: 'h1', holiday_date: '2026-12-25T00:00:00Z', name: 'Quaid Day', pay_multiplier: '2' }] });
    await f.whenStable();
  }

  it('shows a skeleton, then the week grid of employees × days', async () => {
    const f = await render();
    expect(f.nativeElement.querySelector('erp-skeleton')).not.toBeNull();
    await ready(f);
    const el: HTMLElement = f.nativeElement;
    expect(text(f)).toContain('Asad Ali');
    expect(text(f)).toContain('Bilal Khan');
    expect(el.querySelectorAll('thead th').length).toBe(8);
    expect(el.querySelectorAll('tbody select.cell').length).toBe(14);
    expect(text(f)).toContain('12-07');
    expect(text(f)).toContain('— default D');
    expect(text(f)).toContain('— weekly off');
  });

  it('asks the API for the week Monday to Sunday', async () => {
    const f = await render();
    const req = ctrl.match((r) => r.url === '/api/v1/hr/rosters')[0];
    expect(req.request.params.get('from')).toBe('2026-12-07');
    expect(req.request.params.get('to')).toBe('2026-12-13');
    req.flush({ items: [] });
    await ready(f);
  });

  it('shows the error state when employees cannot be loaded', async () => {
    const f = await render();
    fail('/api/v1/hr/employees');
    flush('/api/v1/hr/shifts', { items: [] });
    await f.whenStable();
    expect(f.nativeElement.querySelector('erp-error-state')).not.toBeNull();
  });

  it('shows the empty state without employees', async () => {
    const f = await render();
    flush('/api/v1/hr/employees', { items: [] });
    flush('/api/v1/hr/shifts', { items: [] });
    await f.whenStable();
    expect(text(f)).toContain('No employees');
  });

  it('still plans when the saved roster cannot be read', async () => {
    const f = await render();
    flush('/api/v1/hr/employees', { items: [emp()] });
    flush('/api/v1/hr/shifts', { items: [DAY] });
    fail('/api/v1/hr/rosters');
    flush('/api/v1/hr/leave/requests', { items: [] });
    flush('/api/v1/hr/holidays', { items: [] });
    await f.whenStable();
    expect(text(f)).toContain('could not be loaded');
    expect(f.nativeElement.querySelectorAll('tbody select.cell').length).toBe(7);
  });

  it('highlights a shift on a leave day and a double shift', async () => {
    const f = await render();
    await ready(
      f,
      [
        { employee_id: 'e1', work_date: '2026-12-08T00:00:00Z', shift_id: 'day', is_off: false },
        { employee_id: 'e2', work_date: '2026-12-09T00:00:00Z', shift_id: 'night', is_off: false },
        { employee_id: 'e2', work_date: '2026-12-10T00:00:00Z', shift_id: 'early', is_off: false },
      ],
      [leave()],
    );
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelectorAll('td.leave').length).toBe(1);
    expect(el.querySelectorAll('td.overlap').length).toBe(2);
    expect(text(f)).toContain('3 conflicts');
  });

  it('saves only the changed cells', async () => {
    const f = await render();
    await ready(f);
    const select = f.nativeElement.querySelector('tbody select.cell') as HTMLSelectElement;
    select.value = 'night';
    select.dispatchEvent(new Event('change'));
    await f.whenStable();
    expect(f.nativeElement.querySelector('td.dirty')).not.toBeNull();
    expect(text(f)).toContain('Save (1)');

    const save = [...(f.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent?.includes('Save (1)'))!;
    save.click();
    const req = ctrl.expectOne((r) => r.method === 'POST' && r.url === '/api/v1/hr/rosters');
    expect(req.request.body).toEqual({ entries: [{ employee_id: 'e1', work_date: '2026-12-07T00:00:00Z', shift_id: 'night', is_off: false }] });
    expect(req.request.headers.get('Idempotency-Key')).toBeTruthy();
    req.flush(null, { status: 204, statusText: 'No Content' });
    await f.whenStable();
    expect(f.nativeElement.querySelector('td.dirty')).toBeNull();
  });

  it('copies the previous week into the grid', async () => {
    const f = await render();
    await ready(f);
    const copy = [...(f.nativeElement as HTMLElement).querySelectorAll('button')].find((b) => b.textContent?.includes('Copy previous week'))!;
    copy.click();
    const req = ctrl.expectOne((r) => r.url === '/api/v1/hr/rosters' && r.params.get('from') === '2026-11-30');
    req.flush({ items: [{ employee_id: 'e2', work_date: '2026-12-01T00:00:00Z', shift_id: 'early', is_off: false }] });
    await f.whenStable();
    expect(f.nativeElement.querySelectorAll('td.dirty').length).toBe(1);
    expect(text(f)).toContain('Save (1)');
  });
});
