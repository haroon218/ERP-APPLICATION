import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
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
  bank?: unknown;
  status: string;
  version: number;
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
  bank?: unknown;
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
}

/**
 * POST/PUT /employees body. On update the ids the form does not edit (department, grade, manager,
 * pay group, shift, login, bank) are sent back as loaded so they are kept.
 */
export function employeeBody(f: EmployeeForm, before: Employee | null): EmployeeRequest {
  const t = (s: string): string | undefined => s.trim() || undefined;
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
    department_id: idOrNone(before?.department_id),
    designation_id: idOrNone(before?.designation_id),
    grade_id: idOrNone(before?.grade_id),
    manager_id: idOrNone(before?.manager_id),
    pay_group_id: idOrNone(before?.pay_group_id),
    default_shift_id: idOrNone(before?.default_shift_id),
    user_id: idOrNone(before?.user_id),
    bank: before?.bank ?? undefined,
    version: before?.version,
  };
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
  version: number;
}

export const LEAVE_STATUSES = [
  { value: '', label: 'Any status' },
  { value: 'submitted', label: 'Waiting for approval' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'cancelled', label: 'Cancelled' },
];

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

  employees(search: string, cursor: string | null): Observable<Page<Employee>> {
    return this.api.list<Employee>('/hr/employees', { search, cursor, limit: 50 }, { silent: true });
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
   * ASSUMED ROUTE: GET /hr/rosters?from=&to= answering {items: RosterRow[]} — the backend has only
   * POST /hr/rosters today.
   */
  roster(from: string, to: string): Observable<RosterRow[]> {
    return this.api.list<RosterRow>('/hr/rosters', { from, to, limit: 20000 }, { silent: true }).pipe(map((p) => p.data));
  }

  /** Upserts roster days (POST /hr/rosters {entries}). At most 20,000 rows at a time. */
  saveRoster(entries: RosterEntryBody[], idempotencyKey: string): Observable<void> {
    return this.api.post<void>('/hr/rosters', { entries }, { silent: true, idempotencyKey });
  }

  /** Leave requests that overlap the range (any status; the planner keeps submitted and approved). */
  leave(from: string, to: string): Observable<LeaveRequestRow[]> {
    return this.api.list<LeaveRequestRow>('/hr/leave/requests', { from, to, limit: 200 }, { silent: true }).pipe(map((p) => p.data));
  }

  holidays(from: string, to: string): Observable<Holiday[]> {
    return this.api.list<Holiday>('/hr/holidays', { from, to, limit: 500 }, { silent: true }).pipe(map((p) => p.data));
  }
}
