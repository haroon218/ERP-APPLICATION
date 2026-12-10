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
import { dateOnly, monthRange, rfc3339 } from '../../shared/util/dates';
import { listState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { AttendanceDay, DAY_STATUSES, Employee, HrApi, hoursMinutes, localToRfc3339 } from './hr.api';

const employeeLabel = (e: unknown): string => (e ? `${(e as Employee).name}` : '');
const employeeDetail = (e: unknown): string => (e ? (e as Employee).employee_no : '');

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
      <a erp-button routerLink="/people/employees">Employees</a>
      @if (canCompute) {
        <button erp-button type="button" [loading]="computing()" (click)="compute()">Work out days</button>
      }
    </erp-page-header>

    <div class="doc-stack">
      <erp-problem-note [problem]="actionError()" />
      @if (canPunch) {
        <erp-card title="Manual punch">
          <erp-problem-note [problem]="punchSubmit.problem()" />
          <div class="doc-head">
            <erp-form-field label="Employee" [required]="true" [error]="punchSubmit.errors()['employee_id']">
              <erp-autocomplete [search]="api.searchEmployees" [display]="employeeLabel" [detail]="employeeDetail" [(selected)]="punchEmployee" placeholder="Type a name" ariaLabel="Employee for punch" />
            </erp-form-field>
            <erp-form-field label="Time" [required]="true" [error]="punchSubmit.errors()['punched_at']">
              <erp-input type="datetime-local" [(value)]="punchAt" ariaLabel="Punch time" />
            </erp-form-field>
            <erp-form-field label="In or out">
              <erp-select [options]="directions" [(value)]="direction" ariaLabel="Direction" />
            </erp-form-field>
            <erp-form-field label="Reason" [required]="true" hint="Manual punches are reviewed." [error]="punchSubmit.errors()['reason']">
              <erp-input [(value)]="punchReason" ariaLabel="Reason" />
            </erp-form-field>
          </div>
          <button erp-button type="button" [loading]="punchSubmit.saving()" (click)="punch()">Save punch</button>
        </erp-card>
      }

      <erp-card title="Days" [flush]="true">
        <div class="bar">
          <erp-autocomplete [search]="api.searchEmployees" [display]="employeeLabel" [detail]="employeeDetail" [(selected)]="employee" placeholder="All employees" ariaLabel="Employee" />
          <erp-input type="date" [(value)]="from" ariaLabel="From" />
          <erp-input type="date" [(value)]="to" ariaLabel="To" />
        </div>
        <erp-data-grid
          [columns]="columns"
          [rows]="days.rows()"
          [loading]="days.loading()"
          [error]="days.error()"
          [hasMore]="days.hasMore()"
          dataKey="work_date"
          emptyTitle="No attendance days"
          emptyMessage="Use 'Work out days' to build days from the punches."
          (loadMore)="days.more()"
          (retry)="days.reload()"
          (rowClick)="openOverride($event)"
        />
      </erp-card>
    </div>

    <erp-dialog title="Correct a day" [(visible)]="overrideOpen">
      @if (editing(); as d) {
        <p>{{ name(d.employee_id) }} · {{ day(d.work_date) }}</p>
        <erp-form-field label="Status">
          <erp-select [options]="statuses" [(value)]="oStatus" ariaLabel="Status" />
        </erp-form-field>
        <erp-form-field label="Minutes worked">
          <erp-decimal-input [(value)]="oWorked" [precision]="0" ariaLabel="Minutes worked" />
        </erp-form-field>
        <erp-form-field label="Overtime minutes">
          <erp-decimal-input [(value)]="oOt" [precision]="0" ariaLabel="Overtime minutes" />
        </erp-form-field>
        <erp-form-field label="Reason" [required]="true">
          <erp-input [(value)]="oReason" ariaLabel="Reason" />
        </erp-form-field>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="overrideOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [disabled]="!oReason().trim() || !oStatus()" [loading]="overriding()" (click)="saveOverride()">Save</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .bar {
      display: grid;
      grid-template-columns: minmax(0, 300px) 160px 160px;
      gap: var(--sp-3);
      padding: var(--sp-3);
    }
  `,
})
export class AttendancePage {
  protected readonly api = inject(HrApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly employeeLabel = employeeLabel;
  protected readonly employeeDetail = employeeDetail;
  protected readonly day = dateOnly;

  protected readonly canCompute = this.auth.can('hr.attendance.edit');
  protected readonly canPunch = this.auth.can('hr.attendance.create');
  private readonly canOverride = this.auth.can('hr.attendance.edit_manual');
  protected readonly statuses = DAY_STATUSES;
  protected readonly directions = [
    { value: 'in', label: 'In' },
    { value: 'out', label: 'Out' },
  ];

  protected readonly employee = signal<Employee | null>(null);
  protected readonly from = signal(monthRange(today()).from);
  protected readonly to = signal(today());
  /** Names of employees seen on this page (the days list carries only the id). */
  private readonly names = signal<Record<string, string>>({});
  protected readonly days = listState<AttendanceDay>((cursor) => this.api.days(this.from(), this.to(), this.employee()?.id ?? null, cursor));
  protected readonly columns: GridColumn<AttendanceDay>[] = [
    { field: 'work_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'employee_id', header: 'Employee', format: (r) => this.name(r.employee_id) },
    { field: 'first_in', header: 'In', format: (r) => clock(r.first_in), width: '80px' },
    { field: 'last_out', header: 'Out', format: (r) => clock(r.last_out), width: '80px' },
    { field: 'worked_minutes', header: 'Worked', format: (r) => hoursMinutes(r.worked_minutes) },
    { field: 'late_minutes', header: 'Late', format: (r) => hoursMinutes(r.late_minutes) },
    { field: 'ot_minutes', header: 'Overtime', format: (r) => hoursMinutes(r.ot_minutes) },
    { field: 'status', header: 'Status', type: 'badge', format: (r) => statusLabel(r.status) + (r.locked ? ' · locked' : ''), tone: (r) => (r.status === 'present' ? 'success' : r.status === 'absent' ? 'danger' : statusTone(r.status)) },
  ];
  protected readonly computing = signal(false);
  protected readonly actionError = signal<ProblemDetails | null>(null);

  protected readonly punchEmployee = signal<Employee | null>(null);
  protected readonly punchAt = signal('');
  protected readonly direction = signal<string | null>('in');
  protected readonly punchReason = signal('');
  protected readonly punchSubmit = submitState();

  protected readonly editing = signal<AttendanceDay | null>(null);
  protected readonly overrideOpen = signal(false);
  protected readonly oStatus = signal<string | null>('present');
  protected readonly oWorked = signal('');
  protected readonly oOt = signal('');
  protected readonly oReason = signal('');
  protected readonly overriding = signal(false);
  private readonly employeeIds = computed(() => (this.employee() ? [this.employee()!.id] : []));

  constructor() {
    this.api.searchEmployees('').subscribe({ next: (list) => this.remember(list), error: () => undefined });
    effect(() => {
      const e = this.employee();
      if (e) this.remember([e]);
    });
    effect(() => {
      this.from();
      this.to();
      this.employee();
      if (this.from() && this.to()) this.days.reload();
    });
  }

  private remember(list: Employee[]): void {
    this.names.update((n) => ({ ...n, ...Object.fromEntries(list.map((e) => [e.id, `${e.name} (${e.employee_no})`])) }));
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

  protected punch(): void {
    const errors: Record<string, string> = {};
    if (!this.punchEmployee()) errors['employee_id'] = 'Choose the employee.';
    if (!localToRfc3339(this.punchAt())) errors['punched_at'] = 'Enter the time.';
    if (!this.punchReason().trim()) errors['reason'] = 'Say why the punch is entered by hand.';
    if (!this.punchSubmit.check(errors)) return;
    const body = {
      employee_id: this.punchEmployee()!.id,
      punched_at: localToRfc3339(this.punchAt()),
      direction: (this.direction() ?? undefined) as 'in' | 'out' | undefined,
      source: 'manual' as const,
      reason: opt(this.punchReason()),
    };
    this.punchSubmit.run(
      (key) => this.api.punch(body, key),
      (res) => {
        this.toast.success(res.duplicate ? 'Punch was already there' : res.needs_approval ? 'Punch saved for approval' : 'Punch saved');
        this.punchAt.set('');
        this.punchReason.set('');
      },
    );
  }

  protected openOverride(d: AttendanceDay): void {
    if (!this.canOverride || d.locked) return;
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
    this.overriding.set(true);
    this.actionError.set(null);
    this.api
      .override({
        employee_id: d.employee_id,
        work_date: rfc3339(dateOnly(d.work_date)),
        status: this.oStatus()!,
        worked_minutes: Number(this.oWorked() || 0),
        ot_minutes: Number(this.oOt() || 0),
        reason: this.oReason().trim(),
      })
      .subscribe({
        next: () => {
          this.overriding.set(false);
          this.overrideOpen.set(false);
          this.toast.success('Day corrected');
          this.days.reload();
        },
        error: (e: unknown) => {
          this.overriding.set(false);
          this.overrideOpen.set(false);
          this.actionError.set(toProblem(e));
        },
      });
  }
}
