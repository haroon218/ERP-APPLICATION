import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Observable, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  TabsComponent,
} from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { loadState, today } from '../../shared/util/load';
import { ACCRUALS, Holiday, HrApi, HrSetupApi, LeaveType, OrgKind, OrgUnit, RosterApi, Shift } from './hr.api';

type Tab = OrgKind | 'shifts' | 'leave' | 'holidays';

interface SetupData {
  departments: OrgUnit[];
  designations: OrgUnit[];
  grades: OrgUnit[];
  shifts: Shift[];
  leave: LeaveType[];
  holidays: Holiday[];
}

const ORG_LABEL: Record<OrgKind, string> = { departments: 'department', designations: 'designation', grades: 'grade' };

/** Problem with a new shift, or null. Times are HH:MM. */
export function shiftProblem(v: { code: string; name: string; start: string; end: string }): string | null {
  if (!v.code.trim() || !v.name.trim()) return 'Give the shift a code and a name.';
  if (!/^\d{2}:\d{2}$/.test(v.start) || !/^\d{2}:\d{2}$/.test(v.end)) return 'Enter the start and end times.';
  if (v.start === v.end) return 'The shift cannot start and end at the same time.';
  return null;
}

/**
 * People → HR setup: the lists everything else picks from. Departments, designations and grades for
 * the employee record and payroll summaries; shifts for the roster and attendance (late, overtime);
 * leave types with how days are earned; public holidays. Leave accrual and the leave year end run here.
 */
@Component({
  selector: 'erp-hr-setup-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
    TabsComponent,
  ],
  template: `
    <erp-page-header title="HR setup" subtitle="Departments, designations, grades, shifts, leave types and holidays" />
    <erp-tabs [tabs]="tabs" [active]="tab()" (activeChange)="tab.set($any($event))" />

    @if (data.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!data.data()) {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    } @else {
      @switch (tab()) {
        @case ('shifts') {
          <erp-card [flush]="true">
            <div class="head">
              <span class="muted">Late marks use the grace minutes; overtime starts after the shift ends.</span>
              @if (can('hr.shift.create')) {<button erp-button size="sm" variant="primary" type="button" (click)="openShift()">Add shift</button>}
            </div>
            <table class="erp-table" aria-label="Shifts">
              <thead><tr><th>Code</th><th>Name</th><th>Hours</th><th class="num">Grace</th><th class="num">Break</th><th></th></tr></thead>
              <tbody>
                @for (s of d().shifts; track s.id) {
                  <tr>
                    <td><strong>{{ s.code }}</strong></td><td>{{ s.name }}</td><td>{{ s.start_time }} to {{ s.end_time }}</td>
                    <td class="num">{{ s.grace_minutes }} min</td><td class="num">{{ s.break_minutes }} min</td>
                    <td>@if (s.is_night) {<erp-badge tone="info">Night</erp-badge>}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="muted">No shifts yet. Add the usual working hours, for example 09:00 to 17:00.</td></tr>
                }
              </tbody>
            </table>
          </erp-card>
        }
        @case ('leave') {
          <erp-card [flush]="true">
            <div class="head">
              <span class="muted">Annual, casual and sick leave are usual. Unpaid leave cuts pay for the days taken.</span>
              @if (can('hr.leave_type.create')) {<button erp-button size="sm" variant="primary" type="button" (click)="openLeave()">Add leave type</button>}
            </div>
            <table class="erp-table" aria-label="Leave types">
              <thead><tr><th>Code</th><th>Name</th><th>Paid</th><th>Earned</th><th class="num">Days a year</th><th class="num">Carry forward</th><th>Encash</th></tr></thead>
              <tbody>
                @for (t of d().leave; track t.id) {
                  <tr>
                    <td><strong>{{ t.code }}</strong></td><td>{{ t.name }}</td><td>{{ t.is_paid ? 'Paid' : 'Unpaid' }}</td>
                    <td>{{ accrualLabel(t.policy?.accrual) }}</td><td class="num">{{ t.policy?.days_per_year ?? '' }}</td>
                    <td class="num">{{ t.policy?.carry_forward_max ?? '' }}</td><td>{{ t.policy?.encashable ? 'Yes' : '' }}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="7" class="muted">No leave types yet.</td></tr>
                }
              </tbody>
            </table>
          </erp-card>
          @if (can('hr.leave_type.edit')) {
            <erp-card title="Leave balances">
              <div class="row">
                <erp-form-field label="Month"><erp-input type="month" [(value)]="month" ariaLabel="Accrual month" /></erp-form-field>
                <button erp-button type="button" [loading]="busy()" (click)="accrue()">Add this month's leave</button>
                <erp-form-field label="Leave year"><erp-input [(value)]="year" ariaLabel="Leave year" /></erp-form-field>
                <button erp-button type="button" [loading]="busy()" (click)="yearEnd()">Close the leave year</button>
              </div>
              <p class="muted small">Closing a year carries unused days forward up to each type's limit; the rest lapse.</p>
            </erp-card>
          }
        }
        @case ('holidays') {
          <erp-card [flush]="true">
            <div class="head">
              <span class="muted">Public holidays this year. Work on a holiday is paid at its rate.</span>
              @if (can('hr.holiday.create')) {<button erp-button size="sm" variant="primary" type="button" (click)="openHoliday()">Add holiday</button>}
            </div>
            <table class="erp-table" aria-label="Holidays">
              <thead><tr><th>Date</th><th>Name</th><th class="num">Pay rate</th></tr></thead>
              <tbody>
                @for (h of d().holidays; track h.id) {
                  <tr><td>{{ day(h.holiday_date) }}</td><td>{{ h.name }}</td><td class="num">{{ h.pay_multiplier ? 'x ' + h.pay_multiplier : '' }}</td></tr>
                } @empty {
                  <tr><td colspan="3" class="muted">No holidays this year.</td></tr>
                }
              </tbody>
            </table>
          </erp-card>
        }
        @default {
          <erp-card [flush]="true">
            <div class="head">
              <span class="muted">{{ orgHint() }}</span>
              @if (can('hr.department.create')) {<button erp-button size="sm" variant="primary" type="button" (click)="openOrg()">Add {{ orgLabel() }}</button>}
            </div>
            <table class="erp-table" [attr.aria-label]="tab()">
              <thead><tr><th>Code</th><th>Name</th>@if (tab() === 'departments') {<th>Under</th>}</tr></thead>
              <tbody>
                @for (u of orgRows(); track u.id) {
                  <tr><td><strong>{{ u.code }}</strong></td><td>{{ u.name }}</td>@if (tab() === 'departments') {<td>{{ parentName(u.parent_id) }}</td>}</tr>
                } @empty {
                  <tr><td colspan="3" class="muted">None yet.</td></tr>
                }
              </tbody>
            </table>
          </erp-card>
        }
      }
    }

    <erp-dialog [title]="'New ' + orgLabel()" [(visible)]="orgOpen" width="480px">
      <div class="grid">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="oCode" ariaLabel="Code" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="oName" ariaLabel="Name" /></erp-form-field>
        @if (tab() === 'departments') {
          <erp-form-field label="Under"><erp-select [options]="deptOptions()" [value]="oParent()" (valueChange)="oParent.set($event)" [clearable]="true" placeholder="Top level" ariaLabel="Parent department" /></erp-form-field>
        }
      </div>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="orgOpen.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveOrg()">Save</button>
      </div>
    </erp-dialog>

    <erp-dialog title="New shift" [(visible)]="shiftOpen" width="560px">
      <div class="grid">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="sCode" ariaLabel="Shift code" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="sName" ariaLabel="Shift name" /></erp-form-field>
        <erp-form-field label="Starts" [required]="true"><erp-input type="time" [(value)]="sStart" ariaLabel="Shift start" /></erp-form-field>
        <erp-form-field label="Ends" [required]="true" hint="Before the start means it ends the next day."><erp-input type="time" [(value)]="sEnd" ariaLabel="Shift end" /></erp-form-field>
        <erp-form-field label="Grace minutes" hint="Late only after this."><erp-decimal-input [(value)]="sGrace" [precision]="0" ariaLabel="Grace minutes" /></erp-form-field>
        <erp-form-field label="Break minutes"><erp-decimal-input [(value)]="sBreak" [precision]="0" ariaLabel="Break minutes" /></erp-form-field>
        <label class="chk"><input type="checkbox" [checked]="sOt()" (change)="sOt.set($any($event.target).checked)" /> Overtime is paid</label>
        @if (sOt()) {<erp-form-field label="Overtime rate" hint="1.5 = time and a half."><erp-decimal-input [(value)]="sRate" [precision]="2" ariaLabel="Overtime rate" /></erp-form-field>}
      </div>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="shiftOpen.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveShift()">Save shift</button>
      </div>
    </erp-dialog>

    <erp-dialog title="New leave type" [(visible)]="leaveOpen" width="560px">
      <div class="grid">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="lCode" ariaLabel="Leave code" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="lName" ariaLabel="Leave name" /></erp-form-field>
        <erp-form-field label="Earned"><erp-select [options]="accruals" [value]="lAccrual()" (valueChange)="lAccrual.set($event ?? 'yearly_upfront')" ariaLabel="Accrual" /></erp-form-field>
        @if (lAccrual() === 'per_days_worked') {
          <erp-form-field label="One day per days worked"><erp-decimal-input [(value)]="lPer" [precision]="0" ariaLabel="Days worked per leave day" /></erp-form-field>
        } @else if (lAccrual() !== 'none') {
          <erp-form-field label="Days a year"><erp-decimal-input [(value)]="lDays" [precision]="1" ariaLabel="Days a year" /></erp-form-field>
        }
        <erp-form-field label="Carry forward up to"><erp-decimal-input [(value)]="lCarry" [precision]="1" ariaLabel="Carry forward days" /></erp-form-field>
        <label class="chk"><input type="checkbox" [checked]="lPaid()" (change)="lPaid.set($any($event.target).checked)" /> Paid leave</label>
        <label class="chk"><input type="checkbox" [checked]="lEncash()" (change)="lEncash.set($any($event.target).checked)" /> Unused days can be paid out</label>
      </div>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="leaveOpen.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveLeave()">Save leave type</button>
      </div>
    </erp-dialog>

    <erp-dialog title="New holiday" [(visible)]="holidayOpen" width="480px">
      <div class="grid">
        <erp-form-field label="Date" [required]="true"><erp-input type="date" [(value)]="hDate" ariaLabel="Holiday date" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="hName" ariaLabel="Holiday name" /></erp-form-field>
        <erp-form-field label="Pay rate if worked" hint="Empty uses the shift's holiday rate."><erp-decimal-input [(value)]="hRate" [precision]="2" ariaLabel="Holiday pay rate" /></erp-form-field>
      </div>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="holidayOpen.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveHoliday()">Save holiday</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .head {
      display: flex;
      justify-content: space-between;
      gap: var(--sp-3);
      align-items: center;
      padding: var(--sp-3);
    }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-3) var(--sp-4);
      align-items: end;
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-3);
      align-items: end;
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
      cursor: pointer;
    }
    .small {
      font-size: 12px;
    }
    .err {
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class HrSetupPage {
  private readonly setup = inject(HrSetupApi);
  private readonly hr = inject(HrApi);
  private readonly roster = inject(RosterApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  protected readonly tabs = [
    { id: 'departments', label: 'Departments' },
    { id: 'designations', label: 'Designations' },
    { id: 'grades', label: 'Grades' },
    { id: 'shifts', label: 'Shifts' },
    { id: 'leave', label: 'Leave types' },
    { id: 'holidays', label: 'Holidays' },
  ];
  protected readonly accruals = ACCRUALS;
  protected readonly day = dateOnly;
  protected readonly tab = signal<Tab>('departments');
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly data = loadState<SetupData>();
  protected readonly d = computed(() => this.data.data() ?? { departments: [], designations: [], grades: [], shifts: [], leave: [], holidays: [] });
  protected readonly orgRows = computed(() => {
    const t = this.tab();
    return t === 'departments' || t === 'designations' || t === 'grades' ? this.d()[t] : [];
  });
  protected readonly orgLabel = computed(() => ORG_LABEL[this.tab() as OrgKind] ?? '');
  protected readonly orgHint = computed(() =>
    this.tab() === 'departments' ? 'Payroll totals and the cost of salaries are shown by department.' : this.tab() === 'designations' ? 'Job titles: Cashier, Store Manager, Pharmacist, Driver.' : 'Pay bands, for example G1 to G5.',
  );
  protected readonly deptOptions = computed(() => this.d().departments.map((u) => ({ value: u.id, label: u.name })));

  protected readonly orgOpen = signal(false);
  protected readonly oCode = signal('');
  protected readonly oName = signal('');
  protected readonly oParent = signal<string | null>(null);

  protected readonly shiftOpen = signal(false);
  protected readonly sCode = signal('');
  protected readonly sName = signal('');
  protected readonly sStart = signal('09:00');
  protected readonly sEnd = signal('17:00');
  protected readonly sGrace = signal('15');
  protected readonly sBreak = signal('60');
  protected readonly sOt = signal(true);
  protected readonly sRate = signal('1.5');

  protected readonly leaveOpen = signal(false);
  protected readonly lCode = signal('');
  protected readonly lName = signal('');
  protected readonly lAccrual = signal('yearly_upfront');
  protected readonly lDays = signal('');
  protected readonly lPer = signal('');
  protected readonly lCarry = signal('0');
  protected readonly lPaid = signal(true);
  protected readonly lEncash = signal(false);

  protected readonly holidayOpen = signal(false);
  protected readonly hDate = signal(today());
  protected readonly hName = signal('');
  protected readonly hRate = signal('');

  protected readonly month = signal(today().slice(0, 7));
  protected readonly year = signal(String(new Date().getFullYear() - 1));

  constructor() {
    this.load();
  }

  protected can(perm: string): boolean {
    return this.auth.can(perm);
  }

  protected load(): void {
    const y = new Date().getFullYear();
    const soft = <T>(src: Observable<T[]>) => src.pipe(catchError(() => of([] as T[])));
    this.data.run(
      forkJoin({
        departments: soft(this.setup.orgUnits('departments')),
        designations: soft(this.setup.orgUnits('designations')),
        grades: soft(this.setup.orgUnits('grades')),
        shifts: soft(this.roster.shifts()),
        leave: soft(this.hr.leaveTypes()),
        holidays: soft(this.roster.holidays(`${y}-01-01`, `${y}-12-31`)),
      }),
    );
  }

  protected parentName(id: string | null | undefined): string {
    return id ? (this.d().departments.find((u) => u.id === id)?.name ?? '') : '';
  }

  protected accrualLabel(a: string | undefined): string {
    return ACCRUALS.find((x) => x.value === a)?.label ?? 'No balance kept';
  }

  protected openOrg(): void {
    this.problem.set(null);
    this.oCode.set('');
    this.oName.set('');
    this.oParent.set(null);
    this.orgOpen.set(true);
  }

  protected saveOrg(): void {
    if (!this.oCode().trim() || !this.oName().trim()) return this.problem.set('Enter a code and a name.');
    this.busy.set(true);
    this.setup
      .addOrgUnit(this.tab() as OrgKind, { code: this.oCode().trim(), name: this.oName().trim(), parent_id: this.oParent() ?? undefined })
      .subscribe({ next: () => this.done(`${this.oName().trim()} added`, () => this.orgOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected openShift(): void {
    this.problem.set(null);
    this.sCode.set('');
    this.sName.set('');
    this.shiftOpen.set(true);
  }

  protected saveShift(): void {
    const msg = shiftProblem({ code: this.sCode(), name: this.sName(), start: this.sStart(), end: this.sEnd() });
    this.problem.set(msg);
    if (msg) return;
    this.busy.set(true);
    this.setup
      .addShift({
        code: this.sCode().trim(),
        name: this.sName().trim(),
        start_time: this.sStart(),
        end_time: this.sEnd(),
        grace_minutes: Number(this.sGrace() || 0),
        break_minutes: Number(this.sBreak() || 0),
        ot_rules: { allowed: this.sOt(), rate_normal: this.sOt() ? this.sRate() || undefined : undefined },
      })
      .subscribe({ next: () => this.done('Shift added', () => this.shiftOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected openLeave(): void {
    this.problem.set(null);
    this.lCode.set('');
    this.lName.set('');
    this.lDays.set('');
    this.leaveOpen.set(true);
  }

  protected saveLeave(): void {
    if (!this.lCode().trim() || !this.lName().trim()) return this.problem.set('Enter a code and a name.');
    const a = this.lAccrual();
    if ((a === 'monthly' || a === 'yearly_upfront') && !Number(this.lDays())) return this.problem.set('Enter the days a year.');
    if (a === 'per_days_worked' && !Number(this.lPer())) return this.problem.set('Enter how many days worked earn one day of leave.');
    this.busy.set(true);
    this.setup
      .addLeaveType({
        code: this.lCode().trim(),
        name: this.lName().trim(),
        is_paid: this.lPaid(),
        policy: { accrual: a, days_per_year: this.lDays() || '0', per_days_worked: a === 'per_days_worked' ? Number(this.lPer()) : undefined, carry_forward_max: this.lCarry() || '0', encashable: this.lEncash() },
      })
      .subscribe({ next: () => this.done('Leave type added', () => this.leaveOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected openHoliday(): void {
    this.problem.set(null);
    this.hName.set('');
    this.hRate.set('');
    this.holidayOpen.set(true);
  }

  protected saveHoliday(): void {
    if (!this.hDate() || !this.hName().trim()) return this.problem.set('Enter the date and the name.');
    this.busy.set(true);
    this.setup.addHoliday(this.hDate(), this.hName().trim(), this.hRate()).subscribe({ next: () => this.done('Holiday added', () => this.holidayOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected accrue(): void {
    if (!this.month()) return;
    this.busy.set(true);
    this.setup.accrueLeave(this.month()).subscribe({ next: (r) => this.done(`Leave added to ${r.balances} balances`), error: (e: unknown) => this.fail(e) });
  }

  protected yearEnd(): void {
    const y = Number(this.year());
    if (!y) return;
    this.busy.set(true);
    this.setup.leaveYearEnd(y).subscribe({ next: () => this.done(`Leave year ${y} closed`), error: (e: unknown) => this.fail(e) });
  }

  private done(msg: string, after?: () => void): void {
    this.busy.set(false);
    after?.();
    this.toast.success(msg);
    this.load();
  }

  private fail(e: unknown): void {
    this.busy.set(false);
    const p = toProblem(e);
    this.problem.set(p.detail ?? p.title);
    this.toast.problem(p);
  }
}
