import { Employee, LeaveRequestRow, NIL_UUID, RosterEntryBody, RosterRow, Shift } from './hr.api';
import { rfc3339 } from '../../shared/util/dates';

/**
 * Roster planner logic (pure). A cell is one employee on one date. Its value is a shift id, OFF for
 * a day off, or '' for "not planned" (attendance then uses the employee's default shift and
 * weekly offs).
 */
export const OFF = 'off';
export type CellValue = string;
export type Cells = ReadonlyMap<string, CellValue>;
export type Conflict = 'leave' | 'overlap';

export const cellKey = (employeeId: string, date: string): string => `${employeeId}|${date}`;

/** YYYY-MM-DD plus n days (calendar arithmetic in UTC, so no time-zone drift). */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Day of week, 0 = Sunday (as Employee.weekly_off). */
export function weekday(date: string): number {
  return new Date(`${date.slice(0, 10)}T00:00:00Z`).getUTCDay();
}

/** Monday of the week of a date. */
export function weekStart(date: string): string {
  return addDays(date, -((weekday(date) + 6) % 7));
}

/** The seven dates of the week that starts on `start`. */
export function weekDates(start: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

const isNilId = (id: string | null | undefined): boolean => !id || id === NIL_UUID;

/** Saved roster rows as cells. */
export function rosterCells(rows: RosterRow[]): Map<string, CellValue> {
  const out = new Map<string, CellValue>();
  for (const r of rows) {
    out.set(cellKey(r.employee_id, r.work_date.slice(0, 10)), r.is_off || isNilId(r.shift_id) ? OFF : r.shift_id!);
  }
  return out;
}

/**
 * Copies the planned days of the previous week onto this week, day by day (Monday to Monday).
 * Days not planned last week leave this week's cell as it is.
 */
export function copyWeek(prev: Cells, prevDates: string[], dates: string[], employeeIds: string[], into: Cells): Map<string, CellValue> {
  const out = new Map(into);
  for (const emp of employeeIds) {
    dates.forEach((d, i) => {
      const v = prev.get(cellKey(emp, prevDates[i]));
      if (v) out.set(cellKey(emp, d), v);
    });
  }
  return out;
}

const minutes = (hm: string): number => {
  const [h, m] = hm.split(':').map((x) => +x);
  return (h || 0) * 60 + (m || 0);
};

/** Shift start and end in minutes from the start of its work date; a night shift ends after 1440. */
export function shiftSpan(s: Pick<Shift, 'start_time' | 'end_time'>): [number, number] {
  const start = minutes(s.start_time);
  let end = minutes(s.end_time);
  if (end <= start) end += 1440;
  return [start, end];
}

/** Leave that blocks a day: submitted or approved, covering the date. */
export function onLeave(leave: LeaveRequestRow[], employeeId: string, date: string): LeaveRequestRow | null {
  return (
    leave.find(
      (l) => l.employee_id === employeeId && (l.status === 'approved' || l.status === 'submitted') && l.from_date.slice(0, 10) <= date && date <= l.to_date.slice(0, 10),
    ) ?? null
  );
}

/**
 * Conflicts of a cell that holds a shift:
 * - 'leave': the employee has leave that day;
 * - 'overlap': a double shift, i.e. the shift runs into the next day's shift or yesterday's
 *   (night) shift runs into this one.
 */
export function cellConflicts(employeeId: string, date: string, cells: Cells, shifts: ReadonlyMap<string, Shift>, leave: LeaveRequestRow[]): Conflict[] {
  const shift = shifts.get(cells.get(cellKey(employeeId, date)) ?? '');
  if (!shift) return [];
  const out: Conflict[] = [];
  if (onLeave(leave, employeeId, date)) out.push('leave');
  const [start, end] = shiftSpan(shift);
  const prev = shifts.get(cells.get(cellKey(employeeId, addDays(date, -1))) ?? '');
  const next = shifts.get(cells.get(cellKey(employeeId, addDays(date, 1))) ?? '');
  if ((prev && shiftSpan(prev)[1] - 1440 > start) || (next && end > 1440 + shiftSpan(next)[0])) out.push('overlap');
  return out;
}

/** What an unplanned cell falls back to: the weekly off, else the default shift id ('' if none). */
export function defaultFor(e: Pick<Employee, 'weekly_off' | 'default_shift_id'>, date: string): CellValue {
  if ((e.weekly_off ?? []).includes(weekday(date))) return OFF;
  return isNilId(e.default_shift_id) ? '' : e.default_shift_id;
}

/**
 * The POST /hr/rosters entries for the cells that changed. A saved day cannot be cleared through the
 * API (there is no delete), so a cell set back to '' is not sent; `cleared` counts those.
 */
export function rosterChanges(cells: Cells, saved: Cells): { entries: RosterEntryBody[]; cleared: number } {
  const entries: RosterEntryBody[] = [];
  let cleared = 0;
  const keys = new Set([...cells.keys(), ...saved.keys()]);
  for (const key of [...keys].sort()) {
    const now = cells.get(key) ?? '';
    const was = saved.get(key) ?? '';
    if (now === was) continue;
    if (!now) {
      cleared++;
      continue;
    }
    const [employee_id, date] = key.split('|');
    entries.push({ employee_id, work_date: rfc3339(date), shift_id: now === OFF ? NIL_UUID : now, is_off: now === OFF });
  }
  return { entries, cleared };
}

/** One step of a rotation: the same shift (or OFF) for some days in a row. */
export interface RotationStep {
  shift: string;
  days: number;
}

/** The repeating days of a rotation as POST /hr/rosters/rotation takes them; the nil UUID is a day off. */
export function rotationPattern(steps: RotationStep[]): string[] {
  return steps.flatMap((s) => Array.from({ length: Math.max(0, Math.trunc(s.days) || 0) }, () => (s.shift === OFF ? NIL_UUID : s.shift)));
}
