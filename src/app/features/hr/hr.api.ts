import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, expand, map, reduce } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { Tone } from '../../shared/ui/basics';
import { clean } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';

/**
 * HR API (backend/internal/modules/hr/http.go, mounted at /api/v1/hr).
 * Dates in bodies are RFC 3339 (Go time.Time); list filters `from`/`to` are YYYY-MM-DD.
 */

export const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** A UUID from the API, or undefined when it is empty or the nil UUID (Go zero value). */
export function idOrNone(v: string | null | undefined): string | undefined {
  return v && v !== NIL_UUID ? v : undefined;
}

export const CONTRACT_TYPES = [
  { value: 'permanent', label: 'Permanent' },
  { value: 'contract', label: 'Contract' },
  { value: 'probation', label: 'Probation' },
  { value: 'intern', label: 'Intern' },
  { value: 'daily', label: 'Daily wage' },
];

export const PAY_TYPES = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Every two weeks' },
  { value: 'semi_monthly', label: 'Twice a month' },
  { value: 'daily', label: 'Daily' },
  { value: 'hourly', label: 'Hourly' },
  { value: 'piece_rate', label: 'Piece rate' },
  { value: 'commission', label: 'Commission' },
  { value: 'contract', label: 'Contract' },
];

export const WEEK_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const DAY_STATUSES = [
  { value: 'present', label: 'Present' },
  { value: 'absent', label: 'Absent' },
  { value: 'half_day', label: 'Half day' },
  { value: 'leave', label: 'Leave' },
  { value: 'unpaid_leave', label: 'Unpaid leave' },
  { value: 'holiday', label: 'Holiday' },
  { value: 'weekly_off', label: 'Weekly off' },
];

export interface Employee {
  id: string;
  company_id: string;
  party_id: string;
  employee_no: string;
  name: string;
  phone: string;
  email?: string;
  /** Null without hr.employee.view_sensitive. */
  national_id?: string | null;
  department_id: string;
  designation_id: string;
  grade_id: string;
  branch_id: string;
  manager_id: string;
  join_date: string;
  exit_date: string | null;
  contract_type: string;
  pay_type: string;
  pay_group_id: string;
  default_shift_id: string;
  weekly_off: number[] | null;
  device_user_id: string;
  user_id: string;
  /** Only sent to users with hr.employee.view_sensitive. */
  bank?: EmployeeBank | null;
  status: string;
  version: number;
}

/** Where salaries are sent. The bank payment file reads these three keys; any other key is kept. */
export interface EmployeeBank {
  bank_name?: string;
  account_no?: string;
  iban?: string;
  [key: string]: unknown;
}

/** EmployeeInput. company_id is set by the server. */
export interface EmployeeRequest {
  employee_no?: string;
  name: string;
  phone?: string;
  email?: string;
  national_id?: string;
  department_id?: string;
  designation_id?: string;
  grade_id?: string;
  branch_id?: string;
  manager_id?: string;
  join_date: string;
  contract_type: string;
  pay_type: string;
  pay_group_id?: string;
  default_shift_id?: string;
  weekly_off: number[];
  device_user_id?: string;
  user_id?: string;
  bank?: EmployeeBank;
  version?: number;
}

export interface EmployeeForm {
  employeeNo: string;
  name: string;
  phone: string;
  email: string;
  nationalId: string;
  branchId: string | null;
  joinDate: string;
  contractType: string;
  payType: string;
  weeklyOff: number[];
  deviceUserId: string;
  /** Org and pay fields the form edits; left undefined, the loaded value is kept. */
  departmentId?: string | null;
  designationId?: string | null;
  gradeId?: string | null;
  payGroupId?: string | null;
  shiftId?: string | null;
  managerId?: string | null;
  userId?: string | null;
  bankName?: string;
  accountNo?: string;
  iban?: string;
}

/**
 * POST/PUT /employees body. The server replaces the whole record, so on update every field the form
 * leaves undefined is sent back as loaded.
 */
export function employeeBody(f: EmployeeForm, before: Employee | null): EmployeeRequest {
  const t = (s: string): string | undefined => s.trim() || undefined;
  const pick = (v: string | null | undefined, kept: string | undefined): string | undefined => idOrNone(v === undefined ? kept : v);
  return {
    employee_no: t(f.employeeNo),
    name: f.name.trim(),
    phone: t(f.phone),
    email: t(f.email),
    national_id: t(f.nationalId),
    branch_id: idOrNone(f.branchId),
    join_date: rfc3339(f.joinDate),
    contract_type: f.contractType,
    pay_type: f.payType,
    weekly_off: [...f.weeklyOff].sort((a, b) => a - b),
    device_user_id: t(f.deviceUserId),
    department_id: pick(f.departmentId, before?.department_id),
    designation_id: pick(f.designationId, before?.designation_id),
    grade_id: pick(f.gradeId, before?.grade_id),
    manager_id: pick(f.managerId, before?.manager_id),
    pay_group_id: pick(f.payGroupId, before?.pay_group_id),
    default_shift_id: pick(f.shiftId, before?.default_shift_id),
    user_id: pick(f.userId, before?.user_id),
    bank: bankOf(f, before?.bank),
    version: before?.version,
  };
}

/** Bank details of the body: the loaded ones with what the form changed; undefined when there are none. */
function bankOf(f: EmployeeForm, before: EmployeeBank | null | undefined): EmployeeBank | undefined {
  const out: EmployeeBank = { ...(before ?? {}) };
  const put = (key: 'bank_name' | 'account_no' | 'iban', v: string | undefined): void => {
    if (v === undefined) return;
    if (v.trim()) out[key] = v.trim();
    else delete out[key];
  };
  put('bank_name', f.bankName);
  put('account_no', f.accountNo);
  put('iban', f.iban?.replace(/\s+/g, '').toUpperCase());
  return Object.keys(out).length ? out : undefined;
}

export interface AttendanceDay {
  employee_id: string;
  work_date: string;
  first_in: string | null;
  last_out: string | null;
  worked_minutes: number;
  late_minutes: number;
  early_minutes: number;
  ot_minutes: number;
  status: string;
  flags: string[] | null;
  locked: boolean;
}

export interface PunchRequest {
  employee_id: string;
  punched_at: string;
  direction?: 'in' | 'out';
  source: 'manual' | 'web';
  reason?: string;
}

export interface PunchResult {
  id: string;
  needs_approval: boolean;
  flags: string[] | null;
  duplicate: boolean;
}

export interface OverrideRequest {
  employee_id: string;
  work_date: string;
  status: string;
  worked_minutes: number;
  ot_minutes: number;
  reason: string;
}

export interface LeaveBalance {
  leave_type_id: string;
  code: string;
  year: number;
  opening: string;
  accrued: string;
  taken: string;
  encashed: string;
  lapsed: string;
  balance: string;
}

export interface LeaveRequestBody {
  employee_id: string;
  leave_type_id: string;
  from_date: string;
  to_date: string;
  half_day: boolean;
  reason?: string;
}

export interface LeaveRequest {
  id: string;
  employee_id: string;
  leave_type_id: string;
  from_date: string;
  to_date: string;
  days: string;
  half_day: boolean;
  status: string;
}

/** GET /hr/leave/requests row (LeaveRequestRow), newest first. */
export interface LeaveRequestRow extends LeaveRequest {
  employee_no: string;
  employee_name: string;
  leave_type_code: string;
  reason?: string;
  approved_by?: string;
  decided_at?: string;
  created_at: string;
}

export interface LeaveRequestFilter {
  status?: string | null;
  employee_id?: string | null;
  from?: string | null;
  to?: string | null;
}

/** GET /hr/leave/types row. */
export interface LeaveType {
  id: string;
  code: string;
  name: string;
  is_paid: boolean;
  is_active: boolean;
  policy?: LeavePolicy | null;
  version: number;
}

export const LEAVE_STATUSES = [
  { value: '', label: 'Any status' },
  { value: 'submitted', label: 'Waiting' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'cancelled', label: 'Cancelled' },
];

/** "Ali Raza" and "EMP-000001" for employee pickers. */
export const employeeName = (e: unknown): string => (e ? (e as Employee).name : '');
export const employeeNumber = (e: unknown): string => (e ? (e as Employee).employee_no : '');

export function employeeTone(status: string): Tone {
  return status === 'active' ? 'success' : status === 'on_notice' ? 'warning' : 'neutral';
}

/** Minutes as "7h 30m". */
export function hoursMinutes(minutes: number | null | undefined): string {
  const m = Math.max(0, Math.round(minutes ?? 0));
  if (!m) return '';
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`;
}

/** A local date and time ("2026-12-10T09:05") as RFC 3339 in UTC. */
export function localToRfc3339(local: string): string {
  if (!local) return '';
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

@Injectable({ providedIn: 'root' })
export class HrApi {
  private readonly api = inject(ApiClient);

  /** Every employee matching the search, for names, counts and filters (up to 2,000). */
  allEmployees(search = ''): Observable<Employee[]> {
    const page = (cursor: string | null) => this.api.list<Employee>('/hr/employees', { search, cursor, limit: 200 }, { silent: true });
    return page(null).pipe(
      expand((p, i) => (p.next_cursor && i < 9 ? page(p.next_cursor) : EMPTY)),
      reduce((all, p) => [...all, ...p.data], [] as Employee[]),
    );
  }

  searchEmployees = (q: string): Observable<Employee[]> =>
    this.api.list<Employee>('/hr/employees', { search: q, limit: 20 }, { silent: true }).pipe(map((p) => p.data));

  employee(id: string): Observable<Employee> {
    return this.api.get<Employee>(`/hr/employees/${id}`, undefined, { silent: true });
  }

  createEmployee(body: EmployeeRequest, idempotencyKey: string): Observable<Employee> {
    return this.api.post<Employee>('/hr/employees', clean(body), { silent: true, idempotencyKey });
  }

  updateEmployee(id: string, body: EmployeeRequest): Observable<Employee> {
    return this.api.put<Employee>(`/hr/employees/${id}`, clean(body), { silent: true });
  }

  deleteEmployee(id: string): Observable<void> {
    return this.api.delete<void>(`/hr/employees/${id}`, { silent: true });
  }

  exitEmployee(id: string, exitDate: string): Observable<void> {
    return this.api.post<void>(`/hr/employees/${id}/exit`, { exit_date: rfc3339(exitDate) }, { silent: true });
  }

  days(from: string, to: string, employeeId: string | null, cursor: string | null): Observable<Page<AttendanceDay>> {
    return this.api.list<AttendanceDay>('/hr/attendance/days', { from, to, employee_id: employeeId, cursor, limit: 500 }, { silent: true });
  }

  compute(from: string, to: string, employeeIds: string[]): Observable<{ days: number }> {
    return this.api.post<{ days: number }>('/hr/attendance/compute', clean({ from: rfc3339(from), to: rfc3339(to), employee_ids: employeeIds.length ? employeeIds : undefined }), { silent: true });
  }

  punch(body: PunchRequest, idempotencyKey: string): Observable<PunchResult> {
    return this.api.post<PunchResult>('/hr/attendance/punches', clean(body), { silent: true, idempotencyKey });
  }

  override(body: OverrideRequest): Observable<void> {
    return this.api.post<void>('/hr/attendance/override', body, { silent: true });
  }

  balances(employeeId: string, year: number): Observable<LeaveBalance[]> {
    return this.api.list<LeaveBalance>('/hr/leave/balances', { employee_id: employeeId, year }, { silent: true }).pipe(map((p) => p.data));
  }

  leaveTypes(): Observable<LeaveType[]> {
    return this.api.list<LeaveType>('/hr/leave/types', { limit: 500 }, { silent: true }).pipe(map((p) => p.data));
  }

  /** Needs hr.leave_request.view, or the caller's own employee_id. Dates are YYYY-MM-DD. */
  leaveRequests(f: LeaveRequestFilter, cursor: string | null): Observable<Page<LeaveRequestRow>> {
    return this.api.list<LeaveRequestRow>('/hr/leave/requests', { status: f.status || null, employee_id: f.employee_id || null, from: f.from || null, to: f.to || null, cursor, limit: 50 }, { silent: true });
  }

  requestLeave(body: LeaveRequestBody, idempotencyKey: string): Observable<LeaveRequest> {
    return this.api.post<LeaveRequest>('/hr/leave/requests', clean(body), { silent: true, idempotencyKey });
  }

  decideLeave(id: string, action: 'approve' | 'reject' | 'cancel'): Observable<void> {
    return this.api.post<void>(`/hr/leave/requests/${id}/${action}`, null, { silent: true });
  }
}

// ---- Shifts and roster -----------------------------------------------------------------------

/** GET /hr/shifts row (ShiftRow). Times are "HH:MM"; end <= start is a night shift. */
export interface Shift {
  id: string;
  code: string;
  name: string;
  start_time: string;
  end_time: string;
  grace_minutes: number;
  break_minutes: number;
  half_day_minutes?: number;
  is_night: boolean;
  ot_rules?: OtRules | null;
  version: number;
}

/** A saved roster day. shift_id is the nil UUID (or empty) on a day off. */
export interface RosterRow {
  employee_id: string;
  work_date: string;
  shift_id: string | null;
  is_off: boolean;
}

/** POST /hr/rosters entry (RosterEntry). work_date is RFC 3339. */
export interface RosterEntryBody {
  employee_id: string;
  work_date: string;
  shift_id: string;
  is_off: boolean;
}

/** GET /hr/holidays row. */
export interface Holiday {
  id: string;
  branch_id?: string | null;
  holiday_date: string;
  name: string;
  pay_multiplier?: string;
  version: number;
}

@Injectable({ providedIn: 'root' })
export class RosterApi {
  private readonly api = inject(ApiClient);

  shifts(): Observable<Shift[]> {
    return this.api.list<Shift>('/hr/shifts', { limit: 500 }, { silent: true }).pipe(map((p) => p.data));
  }

  /** Active employees for the grid (first 200 by employee number, or those matching the search). */
  employees(search: string): Observable<Employee[]> {
    return this.api.list<Employee>('/hr/employees', { search, limit: 200 }, { silent: true }).pipe(map((p) => p.data));
  }

  /**
   * Saved roster days in a date range (YYYY-MM-DD, inclusive).
   */
  roster(from: string, to: string): Observable<RosterRow[]> {
    return this.api.list<RosterRow>('/hr/rosters', { from, to, limit: 20000 }, { silent: true }).pipe(map((p) => p.data));
  }

  /** Upserts roster days (POST /hr/rosters {entries}). At most 20,000 rows at a time. */
  saveRoster(entries: RosterEntryBody[], idempotencyKey: string): Observable<void> {
    return this.api.post<void>('/hr/rosters', { entries }, { silent: true, idempotencyKey });
  }

  /** Plans a repeating pattern of shifts; the nil UUID in it is a day off. Overwrites planned days. */
  rotation(employeeIds: string[], from: string, to: string, pattern: string[]): Observable<{ written: number }> {
    return this.api.post<{ written: number }>('/hr/rosters/rotation', { employee_ids: employeeIds, from: rfc3339(from), to: rfc3339(to), pattern }, { silent: true });
  }

  /** Leave requests that overlap the range (any status; the planner keeps submitted and approved). */
  leave(from: string, to: string): Observable<LeaveRequestRow[]> {
    return this.api.list<LeaveRequestRow>('/hr/leave/requests', { from, to, limit: 200 }, { silent: true }).pipe(map((p) => p.data));
  }

  holidays(from: string, to: string): Observable<Holiday[]> {
    return this.api.list<Holiday>('/hr/holidays', { from, to, limit: 500 }, { silent: true }).pipe(map((p) => p.data));
  }
}

// ---- Setup: departments, designations, grades, shifts, leave types, holidays; punch review and import ----

export type OrgKind = 'departments' | 'designations' | 'grades';

/** GET /hr/{departments,designations,grades} row. */
/** The HR lists under /hr that are added to, changed and deleted the same way. */
export type SetupList = OrgKind | 'shifts' | 'leave/types' | 'holidays';

/** The record a change was started from. */
export interface Saved {
  id: string;
  version: number;
}

export interface OrgUnit {
  id: string;
  code: string;
  name: string;
  parent_id?: string | null;
  version: number;
}

/** POST /hr/shifts body (ShiftInput). Times are "HH:MM"; an end before the start is a night shift. */
export interface ShiftBody {
  code: string;
  name: string;
  start_time: string;
  end_time: string;
  grace_minutes: number;
  break_minutes: number;
  half_day_minutes?: number;
  ot_rules: OtRules;
}

/** Overtime of a shift. Rates are multiples of the hourly pay. */
export interface OtRules {
  allowed: boolean;
  min_minutes?: number;
  round_to?: number;
  max_per_day_minutes?: number;
  rate_normal?: string;
  rate_weekly_off?: string;
  rate_holiday?: string;
}

export const DEVICE_KINDS = [
  { value: 'biometric', label: 'Fingerprint or face machine' },
  { value: 'kiosk', label: 'Tablet at the door' },
];

/** POST /hr/devices body. Saving the same device id again changes it. */
export interface DeviceBody {
  branch_id: string;
  device_id: string;
  kind: string;
  name: string;
}

export const ACCRUALS = [
  { value: 'yearly_upfront', label: 'All days on 1 January' },
  { value: 'monthly', label: 'A twelfth each month' },
  { value: 'per_days_worked', label: 'One day per days worked' },
  { value: 'none', label: 'No balance kept' },
];

export interface LeavePolicy {
  accrual: string;
  days_per_year: string;
  per_days_worked?: number;
  carry_forward_max: string;
  encashable: boolean;
  max_consecutive?: number;
}

/** POST /hr/leave/types body. */
export interface LeaveTypeBody {
  code: string;
  name: string;
  is_paid: boolean;
  policy: LeavePolicy;
  is_active?: boolean;
}

/** GET /hr/attendance/punches/pending row. */
export interface PendingPunch {
  id: string;
  employee_id: string;
  employee_no: string;
  employee_name: string;
  punched_at: string;
  direction: string;
  source: string;
  flags: string[] | null;
  reason: string;
  created_at: string;
}

export interface BiometricRow {
  device_user_id: string;
  punched_at: string;
  direction?: string;
}

export interface ImportResult {
  imported: number;
  duplicates: number;
  unknown_users: string[] | null;
}

/**
 * A machine export (CSV, tab or semicolon separated): device user id, date and time, and optionally
 * in/out (or 0/1 as ZKTeco writes it). A header line is skipped; other lines that cannot be read are
 * returned by number.
 */
export function parsePunchCsv(text: string): { rows: BiometricRow[]; bad: number[] } {
  const rows: BiometricRow[] = [];
  const bad: number[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const [user = '', at = '', dir = ''] = line.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ''));
    const when = localToRfc3339(at.replace(' ', 'T'));
    if (!user || !when) {
      if (i > 0 || /\d{4}-\d{2}-\d{2}/.test(at)) bad.push(i + 1);
      return;
    }
    const d = dir.toLowerCase();
    const direction = d === 'in' || d === '0' || d === 'check in' ? 'in' : d === 'out' || d === '1' || d === 'check out' ? 'out' : undefined;
    rows.push({ device_user_id: user, punched_at: when, direction });
  });
  return { rows, bad };
}

@Injectable({ providedIn: 'root' })
export class HrSetupApi {
  private readonly api = inject(ApiClient);

  orgUnits(kind: OrgKind): Observable<OrgUnit[]> {
    return this.api.list<OrgUnit>(`/hr/${kind}`, { limit: 500 }, { silent: true }).pipe(map((p) => p.data));
  }

  /** Every leave type, those switched off too. */
  allLeaveTypes(): Observable<LeaveType[]> {
    return this.api.list<LeaveType>('/hr/leave/types', { limit: 500, include_inactive: true }, { silent: true }).pipe(map((p) => p.data));
  }

  saveOrgUnit(kind: OrgKind, body: { code: string; name: string; parent_id?: string }, was?: Saved | null): Observable<unknown> {
    return this.save(kind, body, was);
  }

  saveShift(body: ShiftBody, was?: Saved | null): Observable<unknown> {
    return this.save('shifts', body, was);
  }

  saveLeaveType(body: LeaveTypeBody, was?: Saved | null): Observable<unknown> {
    return this.save('leave/types', body, was);
  }

  /** Without a branch the holiday is for the whole company. */
  saveHoliday(date: string, name: string, payMultiplier: string, branchId?: string | null, was?: Saved | null): Observable<unknown> {
    return this.save('holidays', { holiday_date: rfc3339(date), name, pay_multiplier: payMultiplier || undefined, branch_id: branchId ?? undefined }, was);
  }

  /** The server refuses to delete what is in use and says why. */
  remove(list: SetupList, id: string): Observable<void> {
    return this.api.delete<void>(`/hr/${list}/${id}`, { silent: true });
  }

  /** Adds, or changes the record that was opened. */
  private save(list: SetupList, body: object, was?: Saved | null): Observable<unknown> {
    return was
      ? this.api.put(`/hr/${list}/${was.id}`, clean({ ...body, version: was.version }), { silent: true })
      : this.api.post(`/hr/${list}`, clean(body), { silent: true });
  }

  /** month is YYYY-MM. */
  accrueLeave(month: string): Observable<{ balances: number }> {
    return this.api.post<{ balances: number }>('/hr/leave/accrue', { month: rfc3339(`${month}-01`) }, { silent: true });
  }

  leaveYearEnd(year: number): Observable<void> {
    return this.api.post<void>('/hr/leave/year-end', { year }, { silent: true });
  }

  pendingPunches(cursor: string | null): Observable<Page<PendingPunch>> {
    return this.api.list<PendingPunch>('/hr/attendance/punches/pending', { cursor, limit: 100 }, { silent: true });
  }

  reviewPunch(id: string, approve: boolean, comment: string): Observable<void> {
    return this.api.post<void>(`/hr/attendance/punches/${id}/review`, { approve, comment }, { silent: true });
  }

  saveDevice(body: DeviceBody): Observable<void> {
    return this.api.post<void>('/hr/devices', body, { silent: true });
  }

  importPunches(deviceId: string, rows: BiometricRow[]): Observable<ImportResult> {
    return this.api.post<ImportResult>('/hr/attendance/import', { device_id: deviceId, rows }, { silent: true });
  }
}
