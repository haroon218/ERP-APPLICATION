import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FormActionsComponent,
  FormFieldComponent,
  FormSectionComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { AttachmentsCardComponent } from '../../shared/attachments/attachments-card';
import { dateOnly } from '../../shared/util/dates';
import { loadState, today } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { UserRow, UsersApi } from '../settings/users.api';
import { PayrollApi } from '../payroll/payroll.api';
import { CONTRACT_TYPES, Employee, EmployeeForm, HrApi, HrSetupApi, PAY_TYPES, RosterApi, WEEK_DAYS, employeeBody, employeeName, employeeNumber, employeeTone, idOrNone } from './hr.api';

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
  managerId: null,
  userId: null,
  bankName: '',
  accountNo: '',
  iban: '',
});

/** Client-side checks of the employee form. */
export function validateEmployee(f: EmployeeForm): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.name.trim()) e['name'] = 'Enter the name.';
  if (!f.joinDate) e['join_date'] = 'Enter the joining date.';
  if (f.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) e['email'] = 'This is not an email address.';
  const iban = (f.iban ?? '').replace(/\s+/g, '');
  if (iban && !/^[A-Za-z]{2}\d{2}[A-Za-z0-9]{11,30}$/.test(iban)) e['iban'] = 'An IBAN starts with two letters and two digits, for example PK36.';
  if (f.weeklyOff.length > 6) e['weekly_off'] = 'At least one working day is needed.';
  return e;
}

/** New or edit employee. Exit and delete for an existing record. */
@Component({
  selector: 'erp-employee-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    AttachmentsCardComponent,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FormActionsComponent,
    FormFieldComponent,
    FormSectionComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header
      [title]="id() ? (before()?.name ?? 'Employee') : 'New employee'"
      [subtitle]="id() ? (before()?.employee_no ?? '') : 'Only the name and joining date are needed; the rest can follow.'"
      back="/people/employees"
      backLabel="Employees"
    >
      @if (before(); as b) {
        <erp-badge header-badge [tone]="tone(b.status)">{{ label(b.status) }}</erp-badge>
      }
      @if (before(); as b) {
        @if (canEdit && !b.exit_date) {
          <button erp-button type="button" (click)="exitOpen.set(true)">Record exit</button>
        }
        @if (canDelete) {
          <button erp-button variant="ghost" type="button" [loading]="deleting()" (click)="deleteOpen.set(true)">Delete</button>
        }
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
          <div class="note note-warning">Last working day {{ day(before()!.exit_date) }}. Pay for the final days is worked out in Payroll as a final settlement.</div>
        }
        <erp-card [flush]="true">
          <erp-form-section title="Person" help="Who they are and how to reach them.">
            <erp-form-field label="Name" [required]="true" [error]="errors()['name']">
              <erp-input [value]="f().name" (valueChange)="set('name', $event)" [disabled]="locked" [invalid]="!!errors()['name']" ariaLabel="Name" />
            </erp-form-field>
            <erp-form-field label="Employee number" hint="Left empty, the next number is used." [error]="errors()['employee_no']">
              <erp-input [value]="f().employeeNo" (valueChange)="set('employeeNo', $event)" [disabled]="locked" ariaLabel="Employee number" />
            </erp-form-field>
            <erp-form-field label="Phone" [error]="errors()['phone']">
              <erp-input type="tel" [value]="f().phone" (valueChange)="set('phone', $event)" [disabled]="locked" ariaLabel="Phone" />
            </erp-form-field>
            <erp-form-field label="Email" [error]="errors()['email']">
              <erp-input type="email" [value]="f().email" (valueChange)="set('email', $event)" [disabled]="locked" ariaLabel="Email" />
            </erp-form-field>
            @if (canSensitive) {
              <erp-form-field label="National ID" [error]="errors()['national_id']">
                <erp-input [value]="f().nationalId" (valueChange)="set('nationalId', $event)" [disabled]="locked" ariaLabel="National ID" />
              </erp-form-field>
            }
          </erp-form-section>

          <erp-form-section title="Job" help="Where they work and whom they report to.">
            <erp-form-field label="Joined on" [required]="true" [error]="errors()['join_date']">
              <erp-input type="date" [value]="f().joinDate" (valueChange)="set('joinDate', $event)" [disabled]="locked" ariaLabel="Joined on" />
            </erp-form-field>
            <erp-form-field label="Contract">
              <erp-select [options]="contracts" [value]="f().contractType" (valueChange)="set('contractType', $event ?? 'permanent')" [disabled]="locked" ariaLabel="Contract" />
            </erp-form-field>
            <erp-form-field label="Designation">
              <erp-select [options]="opts().designations" [value]="f().designationId ?? null" (valueChange)="set('designationId', $event)" [disabled]="locked" [clearable]="true" placeholder="None" ariaLabel="Designation" />
            </erp-form-field>
            <erp-form-field label="Department">
              <erp-select [options]="opts().departments" [value]="f().departmentId ?? null" (valueChange)="set('departmentId', $event)" [disabled]="locked" [clearable]="true" placeholder="None" ariaLabel="Department" />
            </erp-form-field>
            @if (opts().grades.length) {
              <erp-form-field label="Grade">
                <erp-select [options]="opts().grades" [value]="f().gradeId ?? null" (valueChange)="set('gradeId', $event)" [disabled]="locked" [clearable]="true" placeholder="None" ariaLabel="Grade" />
              </erp-form-field>
            }
            <erp-form-field label="Branch">
              <erp-select [options]="branches()" [value]="f().branchId" (valueChange)="set('branchId', $event)" [disabled]="locked" [clearable]="true" placeholder="Any branch" ariaLabel="Branch" />
            </erp-form-field>
            <erp-form-field label="Reports to" [error]="errors()['manager_id']">
              <erp-autocomplete [search]="searchManagers" [display]="employeeName" [detail]="employeeNumber" [selected]="manager()" (selectedChange)="setManager($event)" [disabled]="locked" placeholder="Nobody" ariaLabel="Reports to" />
            </erp-form-field>
          </erp-form-section>

          <erp-form-section title="Working time" help="Used by the roster and attendance when no other shift is planned.">
            <erp-form-field label="Usual shift">
              <erp-select [options]="opts().shifts" [value]="f().shiftId ?? null" (valueChange)="set('shiftId', $event)" [disabled]="locked" [clearable]="true" placeholder="None" ariaLabel="Shift" />
            </erp-form-field>
            <erp-form-field label="Number on the attendance machine" hint="The user id on the fingerprint machine." [error]="errors()['device_user_id']">
              <erp-input [value]="f().deviceUserId" (valueChange)="set('deviceUserId', $event)" [disabled]="locked" ariaLabel="Device user id" />
            </erp-form-field>
            <div class="full">
              <span class="lbl" id="weekly-off">Weekly off</span>
              <div class="days" role="group" aria-labelledby="weekly-off">
                @for (d of weekDays; track $index) {
                  <button type="button" [attr.aria-pressed]="f().weeklyOff.includes($index)" [disabled]="locked" (click)="toggleDay($index, !f().weeklyOff.includes($index))">{{ d }}</button>
                }
              </div>
              @if (errors()['weekly_off']; as e) {<p class="err" role="alert">{{ e }}</p>}
            </div>
          </erp-form-section>

          <erp-form-section title="Pay" help="The amounts themselves are set in Payroll, under Salaries.">
            <erp-form-field label="Pay group" hint="Everyone in a group is paid together." [error]="errors()['pay_group_id']">
              <erp-select [options]="opts().payGroups" [value]="f().payGroupId ?? null" (valueChange)="set('payGroupId', $event)" [disabled]="locked" [clearable]="true" placeholder="Not on payroll" ariaLabel="Pay group" />
            </erp-form-field>
            <erp-form-field label="Paid">
              <erp-select [options]="payTypes" [value]="f().payType" (valueChange)="set('payType', $event ?? 'monthly')" [disabled]="locked" ariaLabel="Paid" />
            </erp-form-field>
            @if (canSensitive) {
              <erp-form-field label="Bank">
                <erp-input [value]="f().bankName ?? ''" (valueChange)="set('bankName', $event)" [disabled]="locked" ariaLabel="Bank" />
              </erp-form-field>
              <erp-form-field label="Account number">
                <erp-input [value]="f().accountNo ?? ''" (valueChange)="set('accountNo', $event)" [disabled]="locked" ariaLabel="Account number" />
              </erp-form-field>
              <erp-form-field class="full" label="IBAN" [error]="errors()['iban']">
                <erp-input [value]="f().iban ?? ''" (valueChange)="set('iban', $event)" [disabled]="locked" [invalid]="!!errors()['iban']" ariaLabel="IBAN" />
              </erp-form-field>
            }
          </erp-form-section>

          @if (canLink) {
            <erp-form-section title="Login" help="Lets them see their own attendance, leave and payslips.">
              <erp-form-field label="User account" [error]="errors()['user_id']">
                <erp-autocomplete [search]="searchUsers" [display]="userName" [detail]="userEmail" [selected]="user()" (selectedChange)="setUser($event)" [disabled]="locked" placeholder="No login" ariaLabel="User account" />
              </erp-form-field>
            </erp-form-section>
          }
        </erp-card>
        @if (before(); as b) {
          <erp-attachments-card entity="hr.employee" [entityId]="b.id" [canAdd]="canEdit" />
        }
      </div>
      @if (!locked) {
        <erp-form-actions>
          <a erp-button routerLink="/people/employees">Cancel</a>
          <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save employee <kbd>Ctrl S</kbd></button>
        </erp-form-actions>
      }
    }

    <erp-dialog title="Record exit" [(visible)]="exitOpen">
      <p>They can still be given attendance and leave up to this day.</p>
      <erp-form-field label="Last working day" [required]="true">
        <erp-input type="date" [(value)]="exitDate" ariaLabel="Last working day" />
      </erp-form-field>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="exitOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [disabled]="!exitDate()" [loading]="exiting()" (click)="recordExit()">Record exit</button>
      </ng-container>
    </erp-dialog>
    <erp-dialog title="Delete this employee?" [(visible)]="deleteOpen">
      <p>The record is removed. Employees with attendance or payslips should get an exit date instead.</p>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="deleteOpen.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" (click)="remove()">Delete</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .lbl {
      display: block;
      margin-block-end: 5px;
      font-size: 13px;
      font-weight: 550;
    }
    .days {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .days button {
      min-width: 50px;
      height: 34px;
      border: 1px solid var(--border-strong);
      border-radius: var(--r-md);
      background: var(--surface);
      color: var(--text);
      font: inherit;
      font-size: 13px;
      cursor: pointer;
    }
    .days button[aria-pressed='true'] {
      background: var(--brand-50);
      border-color: var(--brand-500);
      color: var(--brand-500);
      font-weight: 600;
    }
    .err {
      margin: 4px 0 0;
      font-size: 12.5px;
      color: var(--danger);
    }
  `,
})
export class EmployeeFormPage {
  private readonly api = inject(HrApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);

  private readonly users = inject(UsersApi);

  readonly id = input<string>('');

  protected readonly canEdit = this.auth.can('hr.employee.edit');
  protected readonly canDelete = this.auth.can('hr.employee.delete');
  protected readonly canSensitive = this.auth.can('hr.employee.view_sensitive');
  protected readonly canLink = this.auth.can('core.user.view');
  protected locked = false;
  protected readonly employeeName = employeeName;
  protected readonly employeeNumber = employeeNumber;
  protected readonly tone = employeeTone;
  protected readonly userName = (u: unknown): string => (u ? (u as UserRow).full_name || (u as UserRow).email : '');
  protected readonly userEmail = (u: unknown): string => (u ? (u as UserRow).email : '');
  protected readonly manager = signal<Employee | null>(null);
  protected readonly user = signal<UserRow | null>(null);
  protected readonly searchManagers = (q: string): Observable<Employee[]> => this.api.searchEmployees(q).pipe(map((l) => l.filter((e) => e.id !== this.id())));
  protected readonly searchUsers = (q: string): Observable<UserRow[]> => this.users.users(q, null).pipe(map((p) => p.data));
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
      payGroups: soft(inject(PayrollApi).payGroups().pipe(map((g) => g.filter((x) => x.is_active)))),
      shifts: soft(inject(RosterApi).shifts()),
    }).subscribe((o) =>
      this.opts.set({ departments: toOpts(o.departments), designations: toOpts(o.designations), grades: toOpts(o.grades), payGroups: toOpts(o.payGroups), shifts: toOpts(o.shifts) }),
    );
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save the employee', handler: () => this.save() }]);
    effect(() => {
      const id = this.id();
      this.before.set(null);
      this.submit.reset();
      this.locked = !!id && !this.canEdit;
      this.manager.set(null);
      this.user.set(null);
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
      email: e.email ?? '',
      nationalId: e.national_id ?? '',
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
      managerId: idOrNone(e.manager_id) ?? null,
      userId: idOrNone(e.user_id) ?? null,
      bankName: e.bank?.bank_name ?? '',
      accountNo: e.bank?.account_no ?? '',
      iban: e.bank?.iban ?? '',
    });
    const boss = idOrNone(e.manager_id);
    if (boss) this.api.employee(boss).subscribe({ next: (m) => this.manager.set(m), error: () => undefined });
    const login = idOrNone(e.user_id);
    if (login && this.canLink) this.users.user(login).subscribe({ next: (u) => this.user.set(u), error: () => undefined });
  }

  protected set<K extends keyof EmployeeForm>(key: K, value: EmployeeForm[K]): void {
    this.f.update((f) => ({ ...f, [key]: value }));
  }

  protected setManager(e: Employee | null): void {
    this.manager.set(e);
    this.set('managerId', e?.id ?? null);
  }

  protected setUser(u: UserRow | null): void {
    this.user.set(u);
    this.set('userId', u?.id ?? null);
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
