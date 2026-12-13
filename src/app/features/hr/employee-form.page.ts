import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { Observable, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { loadState, today } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { PayrollApi } from '../payroll/payroll.api';
import { CONTRACT_TYPES, Employee, EmployeeForm, HrApi, HrSetupApi, PAY_TYPES, RosterApi, WEEK_DAYS, employeeBody, idOrNone } from './hr.api';

type Opt = { value: string; label: string };

const blankForm = (branchId: string | null): EmployeeForm => ({
  employeeNo: '',
  name: '',
  phone: '',
  email: '',
  nationalId: '',
  branchId,
  joinDate: today(),
  contractType: 'permanent',
  payType: 'monthly',
  weeklyOff: [0],
  deviceUserId: '',
  departmentId: null,
  designationId: null,
  gradeId: null,
  payGroupId: null,
  shiftId: null,
});

/** Client-side checks of the employee form. */
export function validateEmployee(f: EmployeeForm): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.name.trim()) e['name'] = 'Enter the name.';
  if (!f.joinDate) e['join_date'] = 'Enter the joining date.';
  if (f.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) e['email'] = 'This is not an email address.';
  if (f.weeklyOff.length > 6) e['weekly_off'] = 'At least one working day is needed.';
  return e;
}

/** New or edit employee. Exit and delete for an existing record. */
@Component({
  selector: 'erp-employee-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="id() ? 'Employee ' + (before()?.employee_no ?? '') : 'New employee'" [subtitle]="before()?.name ?? ''">
      <a erp-button routerLink="/people/employees">All employees</a>
      @if (before(); as b) {
        <erp-badge [tone]="b.status === 'active' ? 'success' : 'warning'">{{ label(b.status) }}</erp-badge>
        @if (canEdit && !b.exit_date) {
          <button erp-button type="button" (click)="exitOpen.set(true)">Record exit</button>
        }
        @if (canDelete) {
          <button erp-button variant="danger" type="button" [loading]="deleting()" (click)="deleteOpen.set(true)">Delete</button>
        }
      }
      @if (!id() || canEdit) {
        <button erp-button variant="primary" type="button" [loading]="submit.saving()" [disabled]="!ready()" (click)="save()">Save <kbd>Ctrl S</kbd></button>
      }
    </erp-page-header>

    @if (state.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem() ?? actionError()" />
        @if (before()?.exit_date) {
          <div class="note note-warning">Leaves on {{ day(before()!.exit_date) }}.</div>
        }
        <erp-card>
          <div class="doc-head">
            <erp-form-field label="Name" [required]="true" [error]="errors()['name']">
              <erp-input [value]="f().name" (valueChange)="set('name', $event)" [invalid]="!!errors()['name']" ariaLabel="Name" />
            </erp-form-field>
            <erp-form-field label="Employee number" hint="Left empty, the next number is used." [error]="errors()['employee_no']">
              <erp-input [value]="f().employeeNo" (valueChange)="set('employeeNo', $event)" ariaLabel="Employee number" />
            </erp-form-field>
            <erp-form-field label="Phone">
              <erp-input type="tel" [value]="f().phone" (valueChange)="set('phone', $event)" ariaLabel="Phone" />
            </erp-form-field>
            <erp-form-field label="Email" [error]="errors()['email']">
              <erp-input type="email" [value]="f().email" (valueChange)="set('email', $event)" ariaLabel="Email" />
            </erp-form-field>
            <erp-form-field label="National ID">
              <erp-input [value]="f().nationalId" (valueChange)="set('nationalId', $event)" ariaLabel="National ID" />
            </erp-form-field>
            <erp-form-field label="Branch">
              <erp-select [options]="branches()" [value]="f().branchId" (valueChange)="set('branchId', $event)" [clearable]="true" placeholder="Any branch" ariaLabel="Branch" />
            </erp-form-field>
            <erp-form-field label="Joined on" [required]="true" [error]="errors()['join_date']">
              <erp-input type="date" [value]="f().joinDate" (valueChange)="set('joinDate', $event)" ariaLabel="Joined on" />
            </erp-form-field>
            <erp-form-field label="Contract">
              <erp-select [options]="contracts" [value]="f().contractType" (valueChange)="set('contractType', $event ?? 'permanent')" ariaLabel="Contract" />
            </erp-form-field>
            <erp-form-field label="Paid">
              <erp-select [options]="payTypes" [value]="f().payType" (valueChange)="set('payType', $event ?? 'monthly')" ariaLabel="Paid" />
            </erp-form-field>
            <erp-form-field label="Attendance device user" hint="The id on the fingerprint machine.">
              <erp-input [value]="f().deviceUserId" (valueChange)="set('deviceUserId', $event)" ariaLabel="Device user id" />
            </erp-form-field>
            <erp-form-field label="Department">
              <erp-select [options]="opts().departments" [value]="f().departmentId ?? null" (valueChange)="set('departmentId', $event)" [clearable]="true" placeholder="None" ariaLabel="Department" />
            </erp-form-field>
            <erp-form-field label="Designation">
              <erp-select [options]="opts().designations" [value]="f().designationId ?? null" (valueChange)="set('designationId', $event)" [clearable]="true" placeholder="None" ariaLabel="Designation" />
            </erp-form-field>
            <erp-form-field label="Grade">
              <erp-select [options]="opts().grades" [value]="f().gradeId ?? null" (valueChange)="set('gradeId', $event)" [clearable]="true" placeholder="None" ariaLabel="Grade" />
            </erp-form-field>
            <erp-form-field label="Pay group" hint="Payroll runs pay everyone in a group together.">
              <erp-select [options]="opts().payGroups" [value]="f().payGroupId ?? null" (valueChange)="set('payGroupId', $event)" [clearable]="true" placeholder="Not on payroll" ariaLabel="Pay group" />
            </erp-form-field>
            <erp-form-field label="Usual shift">
              <erp-select [options]="opts().shifts" [value]="f().shiftId ?? null" (valueChange)="set('shiftId', $event)" [clearable]="true" placeholder="None" ariaLabel="Shift" />
            </erp-form-field>
            <erp-form-field label="Weekly off" [error]="errors()['weekly_off']">
              <div class="days">
                @for (d of weekDays; track $index) {
                  <label><input type="checkbox" [checked]="f().weeklyOff.includes($index)" (change)="toggleDay($index, $any($event.target).checked)" /> {{ d }}</label>
                }
              </div>
            </erp-form-field>
          </div>
          @if (id()) {
            <p class="muted small">Manager and bank details are kept as they are.</p>
          }
        </erp-card>
      </div>
    }

    <erp-dialog title="Record exit" [(visible)]="exitOpen">
      <erp-form-field label="Last working day" [required]="true">
        <erp-input type="date" [(value)]="exitDate" ariaLabel="Last working day" />
      </erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="exitOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [disabled]="!exitDate()" [loading]="exiting()" (click)="recordExit()">Record exit</button>
      </div>
    </erp-dialog>
    <erp-dialog title="Delete this employee?" [(visible)]="deleteOpen">
      <p>The record is removed. Employees with attendance or payslips should get an exit date instead.</p>
      <div dialog-footer>
        <button erp-button type="button" (click)="deleteOpen.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" (click)="remove()">Delete</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .days {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-3);
      font-size: 13px;
      min-height: 36px;
      align-items: center;
    }
    .days label {
      display: inline-flex;
      gap: var(--sp-1);
      align-items: center;
    }
    .small {
      font-size: 12px;
    }
  `,
})
export class EmployeeFormPage {
  private readonly api = inject(HrApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);

  readonly id = input<string>('');

  protected readonly canEdit = this.auth.can('hr.employee.edit');
  protected readonly canDelete = this.auth.can('hr.employee.delete');
  protected readonly contracts = CONTRACT_TYPES;
  protected readonly payTypes = PAY_TYPES;
  protected readonly weekDays = WEEK_DAYS;
  protected readonly label = statusLabel;
  protected readonly day = dateOnly;
  protected readonly branches = computed(() => this.ctx.branches().map((b) => ({ value: b.id, label: b.name })));

  protected readonly opts = signal<{ departments: Opt[]; designations: Opt[]; grades: Opt[]; payGroups: Opt[]; shifts: Opt[] }>({ departments: [], designations: [], grades: [], payGroups: [], shifts: [] });
  protected readonly state = loadState<Employee>();
  protected readonly before = signal<Employee | null>(null);
  protected readonly f = signal<EmployeeForm>(blankForm(null));
  protected readonly ready = computed(() => !this.id() || !!this.before());
  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly exitOpen = signal(false);
  protected readonly exitDate = signal(today());
  protected readonly exiting = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly deleting = signal(false);

  constructor() {
    const setup = inject(HrSetupApi);
    const soft = (src: Observable<{ id: string; code: string; name: string }[]>) =>
      src.pipe(catchError(() => of([] as { id: string; code: string; name: string }[])));
    const toOpts = (rows: { id: string; code: string; name: string }[]): Opt[] => rows.map((r) => ({ value: r.id, label: r.name || r.code }));
    forkJoin({
      departments: soft(setup.orgUnits('departments')),
      designations: soft(setup.orgUnits('designations')),
      grades: soft(setup.orgUnits('grades')),
      payGroups: soft(inject(PayrollApi).payGroups()),
      shifts: soft(inject(RosterApi).shifts()),
    }).subscribe((o) =>
      this.opts.set({ departments: toOpts(o.departments), designations: toOpts(o.designations), grades: toOpts(o.grades), payGroups: toOpts(o.payGroups), shifts: toOpts(o.shifts) }),
    );
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save the employee', handler: () => this.save() }]);
    effect(() => {
      const id = this.id();
      this.before.set(null);
      this.submit.reset();
      if (id) this.load();
      else this.f.set(blankForm(this.ctx.branchId()));
    });
  }

  protected load(): void {
    this.state.run(this.api.employee(this.id()), (e) => this.fill(e));
  }

  private fill(e: Employee): void {
    this.before.set(e);
    this.f.set({
      employeeNo: e.employee_no,
      name: e.name,
      phone: e.phone ?? '',
      email: '',
      nationalId: '',
      branchId: idOrNone(e.branch_id) ?? null,
      joinDate: dateOnly(e.join_date),
      contractType: e.contract_type,
      payType: e.pay_type,
      weeklyOff: e.weekly_off ?? [],
      deviceUserId: e.device_user_id ?? '',
      departmentId: idOrNone(e.department_id) ?? null,
      designationId: idOrNone(e.designation_id) ?? null,
      gradeId: idOrNone(e.grade_id) ?? null,
      payGroupId: idOrNone(e.pay_group_id) ?? null,
      shiftId: idOrNone(e.default_shift_id) ?? null,
    });
  }

  protected set<K extends keyof EmployeeForm>(key: K, value: EmployeeForm[K]): void {
    this.f.update((f) => ({ ...f, [key]: value }));
  }

  protected toggleDay(d: number, on: boolean): void {
    this.f.update((f) => ({ ...f, weeklyOff: on ? [...new Set([...f.weeklyOff, d])] : f.weeklyOff.filter((x) => x !== d) }));
  }

  protected save(): void {
    if (!this.ready() || (this.id() && !this.canEdit)) return;
    this.actionError.set(null);
    if (!this.submit.check(validateEmployee(this.f()))) {
      this.toast.warning('Cannot save yet', Object.values(this.errors())[0]);
      return;
    }
    const body = employeeBody(this.f(), this.before());
    const id = this.id();
    this.submit.run(
      (key) => (id ? this.api.updateEmployee(id, body) : this.api.createEmployee(body, key)),
      (e) => {
        this.toast.success(`Employee ${e.employee_no} saved`);
        if (id) this.fill(e);
        else void this.router.navigate(['/people/employees', e.id]);
      },
      (p) => {
        if (p.status === 409 && id) {
          this.toast.warning('Changed by someone else', 'The latest version is loaded. Make your change again.');
          this.load();
          return true;
        }
        return false;
      },
    );
  }

  protected recordExit(): void {
    this.exiting.set(true);
    this.api.exitEmployee(this.id(), this.exitDate()).subscribe({
      next: () => {
        this.exiting.set(false);
        this.exitOpen.set(false);
        this.toast.success('Exit recorded');
        this.load();
      },
      error: (e: unknown) => {
        this.exiting.set(false);
        this.exitOpen.set(false);
        this.actionError.set(toProblem(e));
      },
    });
  }

  protected remove(): void {
    this.deleteOpen.set(false);
    this.deleting.set(true);
    this.api.deleteEmployee(this.id()).subscribe({
      next: () => {
        this.deleting.set(false);
        this.toast.success('Employee deleted');
        void this.router.navigate(['/people/employees']);
      },
      error: (e: unknown) => {
        this.deleting.set(false);
        this.actionError.set(toProblem(e));
      },
    });
  }
}
