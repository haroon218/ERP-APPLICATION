import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { opt } from '../../shared/util/body';
import { addDays, dateOnly, monthRange, rfc3339 } from '../../shared/util/dates';
import { listState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { AttendanceDay, DAY_STATUSES, Employee, HrApi, employeeName, employeeNumber, hoursMinutes, localToRfc3339 } from './hr.api';

/** A day with its own key: several employees share a date. */
type DayRow = AttendanceDay & { key: string };

/** Totals of the days shown. */
export function dayStats(days: AttendanceDay[]): { present: number; absent: number; leave: number; late: number; overtime: number } {
  const n = (...st: string[]): number => days.filter((d) => st.includes(d.status)).length;
  return {
    present: n('present', 'half_day'),
    absent: n('absent'),
    leave: n('leave', 'unpaid_leave'),
    late: days.filter((d) => d.late_minutes > 0).length,
    overtime: days.reduce((m, d) => m + d.ot_minutes, 0),
  };
}

/** The server takes 1 to 63 days at a time. */
export function rangeProblem(from: string, to: string): string | null {
  if (!from || !to) return 'Choose the first and the last day.';
  if (to < from) return 'The last day is before the first.';
  return addDays(from, 62) < to ? 'Choose at most 63 days at a time.' : null;
}

/** Clock time (HH:MM, local) of an RFC 3339 instant. */
export function clock(v: string | null): string {
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Attendance: worked days by date range, manual punches, computing days and correcting a day. */
@Component({
  selector: 'erp-attendance-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    DataGridComponent,
  ],
  template: `
    <erp-page-header title="Attendance" subtitle="Days worked, late arrivals and overtime">
      @if (canReview) {
        <a erp-button routerLink="/people/attendance/review">Punch review</a>
      }
      @if (canPunch) {
        <button erp-button type="button" (click)="openPunch()">Add punch</button>
      }
      @if (canCompute) {
        <button erp-button variant="primary" type="button" [loading]="computing()" [disabled]="!!rangeError()" (click)="compute()">Work out days</button>
      }
    </erp-page-header>

    <erp-problem-note [problem]="actionError()" />
    <div class="kpis">
      <div class="good"><b>{{ stats().present }}</b><span>Days present</span></div>
      <div [class.bad]="stats().absent"><b>{{ stats().absent }}</b><span>Days absent</span></div>
      <div><b>{{ stats().leave }}</b><span>Days on leave</span></div>
      <div [class.warn]="stats().late"><b>{{ stats().late }}</b><span>Late arrivals</span></div>
      <div><b>{{ hours(stats().overtime) || '0h' }}</b><span>Overtime</span></div>
    </div>

    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-autocomplete class="search" [search]="api.searchEmployees" [display]="employeeName" [detail]="employeeNumber" [(selected)]="employee" placeholder="All employees" ariaLabel="Employee" />
        <erp-input class="filter" type="date" [(value)]="from" ariaLabel="From" />
        <erp-input class="filter" type="date" [(value)]="to" ariaLabel="To" />
        <erp-select class="filter" [options]="statuses" [(value)]="status" [clearable]="true" placeholder="Any status" ariaLabel="Status" />
      </div>
      @if (rangeError(); as msg) {
        <p class="pad muted" role="alert">{{ msg }}</p>
      } @else {
        <erp-data-grid
          [columns]="columns"
          [rows]="rows()"
          [loading]="days.loading()"
          [error]="days.error()"
          [hasMore]="days.hasMore()"
          dataKey="key"
          [emptyTitle]="status() && days.rows().length ? 'No day with this status' : 'No days worked out yet'"
          emptyMessage="Days are built from the punches. Choose the dates and use Work out days."
          (loadMore)="days.more()"
          (retry)="days.reload()"
          (rowClick)="openOverride($event)"
        >
          @if (canCompute && !days.rows().length) {
            <button grid-empty-action erp-button type="button" [loading]="computing()" (click)="compute()">Work out days</button>
          }
        </erp-data-grid>
      }
    </erp-card>

    <erp-dialog title="Add a punch" [side]="true" [(visible)]="punchOpen" width="440px">
      <div class="doc-stack">
        <p class="muted">For a missed punch. A supervisor approves it before it counts.</p>
        <erp-problem-note [problem]="punchSubmit.problem()" />
        <erp-form-field label="Employee" [required]="true" [error]="punchSubmit.errors()['employee_id']">
          <erp-autocomplete [search]="api.searchEmployees" [display]="employeeName" [detail]="employeeNumber" [(selected)]="punchEmployee" placeholder="Type a name" ariaLabel="Employee for punch" />
        </erp-form-field>
        <erp-form-field label="Date and time" [required]="true" [error]="punchSubmit.errors()['punched_at']">
          <erp-input type="datetime-local" [(value)]="punchAt" ariaLabel="Punch time" />
        </erp-form-field>
        <div class="seg" role="radiogroup" aria-label="In or out">
          <button type="button" role="radio" [attr.aria-checked]="direction() === 'in'" (click)="direction.set('in')">In</button>
          <button type="button" role="radio" [attr.aria-checked]="direction() === 'out'" (click)="direction.set('out')">Out</button>
        </div>
        <erp-form-field label="Reason" [required]="true" [error]="punchSubmit.errors()['reason']">
          <erp-input [(value)]="punchReason" placeholder="Forgot the card" ariaLabel="Reason" />
        </erp-form-field>
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="punchOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="punchSubmit.saving()" (click)="punch()">Save punch</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="editing() ? name(editing()!.employee_id) + ', ' + day(editing()!.work_date) : ''" [side]="true" [(visible)]="overrideOpen" width="440px">
      @if (editing(); as d) {
        <div class="doc-stack">
          <dl class="facts">
            <div><dt>First in</dt><dd>{{ time(d.first_in) || 'None' }}</dd></div>
            <div><dt>Last out</dt><dd>{{ time(d.last_out) || 'None' }}</dd></div>
            <div><dt>Late</dt><dd>{{ hours(d.late_minutes) || 'No' }}</dd></div>
            <div><dt>Left early</dt><dd>{{ hours(d.early_minutes) || 'No' }}</dd></div>
            <div><dt>Worked</dt><dd>{{ hours(d.worked_minutes) || '0h' }}</dd></div>
            <div><dt>Overtime</dt><dd>{{ hours(d.ot_minutes) || 'None' }}</dd></div>
          </dl>
          @if (d.flags?.length) {
            <div class="note note-warning">{{ flags(d) }}</div>
          }
          @if (d.locked) {
            <div class="note note-info">This day is used in a payroll run and cannot be changed.</div>
          } @else if (canOverride) {
            <erp-problem-note [problem]="overrideSubmit.problem()" />
            <erp-form-field label="Correct status">
              <erp-select [options]="statuses" [(value)]="oStatus" ariaLabel="Status" />
            </erp-form-field>
            <div class="doc-head two">
              <erp-form-field label="Minutes worked" [hint]="hours(+oWorked())">
                <erp-decimal-input [(value)]="oWorked" [precision]="0" ariaLabel="Minutes worked" />
              </erp-form-field>
              <erp-form-field label="Overtime minutes" [hint]="hours(+oOt())">
                <erp-decimal-input [(value)]="oOt" [precision]="0" ariaLabel="Overtime minutes" />
              </erp-form-field>
            </div>
            <erp-form-field label="Reason" [required]="true" [error]="overrideSubmit.errors()['reason']" hint="Kept in the audit log.">
              <erp-input [(value)]="oReason" ariaLabel="Reason for correction" />
            </erp-form-field>
          }
        </div>
      }
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="overrideOpen.set(false)">Close</button>
        @if (canOverride && !editing()?.locked) {
          <button erp-button variant="primary" type="button" [loading]="overrideSubmit.saving()" (click)="saveOverride()">Save correction</button>
        }
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .pad {
      margin: 0;
      padding: var(--sp-5) var(--sp-4);
    }
    .two {
      grid-template-columns: 1fr 1fr;
    }
  `,
})
export class AttendancePage {
  protected readonly api = inject(HrApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly employeeName = employeeName;
  protected readonly employeeNumber = employeeNumber;
  protected readonly hours = hoursMinutes;
  protected readonly time = clock;
  protected readonly day = dateOnly;

  protected readonly canCompute = this.auth.can('hr.attendance.edit');
  protected readonly canPunch = this.auth.can('hr.attendance.create');
  protected readonly canReview = this.auth.can('hr.attendance.approve') || this.canPunch;
  protected readonly canOverride = this.auth.can('hr.attendance.edit_manual');
  protected readonly statuses = DAY_STATUSES;
  protected readonly employee = signal<Employee | null>(null);
  protected readonly from = signal(monthRange(today()).from);
  protected readonly to = signal(today());
  /** Names of employees seen on this page (the days list carries only the id). */
  private readonly names = signal<Record<string, string>>({});
  protected readonly days = listState<AttendanceDay>((cursor) => this.api.days(this.from(), this.to(), this.employee()?.id ?? null, cursor));
  protected readonly status = signal<string | null>(null);
  protected readonly rows = computed<DayRow[]>(() =>
    this.days
      .rows()
      .filter((d) => !this.status() || d.status === this.status())
      .map((d) => ({ ...d, key: d.employee_id + d.work_date })),
  );
  protected readonly stats = computed(() => dayStats(this.days.rows()));
  protected readonly rangeError = computed(() => rangeProblem(this.from(), this.to()));
  protected readonly columns: GridColumn<DayRow>[] = [
    { field: 'employee_id', header: 'Employee', format: (r) => this.name(r.employee_id) },
    { field: 'work_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'first_in', header: 'In', format: (r) => clock(r.first_in), width: '80px' },
    { field: 'last_out', header: 'Out', format: (r) => clock(r.last_out), width: '80px' },
    { field: 'worked_minutes', header: 'Worked', format: (r) => hoursMinutes(r.worked_minutes) },
    { field: 'late_minutes', header: 'Late', format: (r) => hoursMinutes(r.late_minutes) },
    { field: 'ot_minutes', header: 'Overtime', format: (r) => hoursMinutes(r.ot_minutes) },
    { field: 'status', header: 'Status', type: 'badge', format: (r) => statusLabel(r.status) + (r.locked ? ' · locked' : ''), width: '150px', tone: (r) => (r.status === 'present' ? 'success' : r.status === 'absent' ? 'danger' : r.status === 'half_day' ? 'warning' : statusTone(r.status)) },
  ];
  protected readonly computing = signal(false);
  protected readonly actionError = signal<ProblemDetails | null>(null);

  protected readonly punchEmployee = signal<Employee | null>(null);
  protected readonly punchAt = signal('');
  protected readonly direction = signal<'in' | 'out'>('in');
  protected readonly punchOpen = signal(false);
  protected readonly punchReason = signal('');
  protected readonly punchSubmit = submitState();

  protected readonly editing = signal<AttendanceDay | null>(null);
  protected readonly overrideOpen = signal(false);
  protected readonly oStatus = signal<string | null>('present');
  protected readonly oWorked = signal('');
  protected readonly oOt = signal('');
  protected readonly oReason = signal('');
  protected readonly overrideSubmit = submitState();
  private readonly employeeIds = computed(() => (this.employee() ? [this.employee()!.id] : []));

  constructor() {
    this.api.allEmployees().subscribe({ next: (list) => this.remember(list), error: () => undefined });
    effect(() => {
      const e = this.employee();
      if (e) this.remember([e]);
    });
    effect(() => {
      this.from();
      this.to();
      this.employee();
      if (!this.rangeError()) this.days.reload();
    });
  }

  private remember(list: Employee[]): void {
    this.names.update((n) => ({ ...n, ...Object.fromEntries(list.map((e) => [e.id, e.name])) }));
  }

  protected name(id: string): string {
    return this.names()[id] ?? `Employee ${id.slice(0, 8)}`;
  }

  protected compute(): void {
    this.computing.set(true);
    this.actionError.set(null);
    this.api.compute(this.from(), this.to(), this.employeeIds()).subscribe({
      next: (r) => {
        this.computing.set(false);
        this.toast.success(`${r.days} day(s) worked out`);
        this.days.reload();
      },
      error: (e: unknown) => {
        this.computing.set(false);
        this.actionError.set(toProblem(e));
      },
    });
  }

  protected flags(d: AttendanceDay): string {
    return (d.flags ?? []).map(statusLabel).join(', ');
  }

  protected openPunch(): void {
    this.punchSubmit.reset();
    if (this.employee()) this.punchEmployee.set(this.employee());
    this.punchOpen.set(true);
  }

  protected punch(): void {
    const errors: Record<string, string> = {};
    if (!this.punchEmployee()) errors['employee_id'] = 'Choose the employee.';
    if (!localToRfc3339(this.punchAt())) errors['punched_at'] = 'Enter the time.';
    if (!this.punchReason().trim()) errors['reason'] = 'Say why the punch is entered by hand.';
    if (!this.punchSubmit.check(errors)) return;
    const body = {
      employee_id: this.punchEmployee()!.id,
      punched_at: localToRfc3339(this.punchAt()),
      direction: this.direction(),
      source: 'manual' as const,
      reason: opt(this.punchReason()),
    };
    this.punchSubmit.run(
      (key) => this.api.punch(body, key),
      (res) => {
        this.toast.success(res.duplicate ? 'Punch was already there' : res.needs_approval ? 'Punch saved for approval' : 'Punch saved');
        this.punchAt.set('');
        this.punchReason.set('');
        this.punchOpen.set(false);
      },
    );
  }

  protected openOverride(d: AttendanceDay): void {
    this.overrideSubmit.reset();
    this.editing.set(d);
    this.oStatus.set(d.status);
    this.oWorked.set(String(d.worked_minutes ?? 0));
    this.oOt.set(String(d.ot_minutes ?? 0));
    this.oReason.set('');
    this.overrideOpen.set(true);
  }

  protected saveOverride(): void {
    const d = this.editing();
    if (!d || !this.oStatus()) return;
    if (!this.overrideSubmit.check(this.oReason().trim() ? {} : { reason: 'Say why the day is changed.' })) return;
    this.overrideSubmit.run(
      () =>
        this.api.override({
          employee_id: d.employee_id,
          work_date: rfc3339(dateOnly(d.work_date)),
          status: this.oStatus()!,
          worked_minutes: Number(this.oWorked() || 0),
          ot_minutes: Number(this.oOt() || 0),
          reason: this.oReason().trim(),
        }),
      () => {
        this.overrideOpen.set(false);
        this.toast.success('Day corrected');
        this.days.reload();
      },
    );
  }
}
