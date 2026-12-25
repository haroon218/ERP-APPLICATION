import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Observable, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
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
import { ACCRUALS, Holiday, HrApi, HrSetupApi, LeaveType, OrgKind, OrgUnit, RosterApi, Saved, SetupList, Shift, idOrNone } from './hr.api';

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
    <erp-page-header title="HR setup" subtitle="Departments, designations, grades, shifts, leave types and holidays">
      @if (canAdd()) {
        <button erp-button variant="primary" type="button" (click)="add()">Add {{ addLabel() }}</button>
      }
    </erp-page-header>
    <erp-tabs [tabs]="tabs" [active]="tab()" (activeChange)="tab.set($any($event))" />

    @if (data.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!data.data()) {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    } @else {
      @switch (tab()) {
        @case ('shifts') {
          <erp-card [flush]="true">
            <div class="toolbar">
              <span class="muted">Late marks use the grace minutes; overtime starts after the shift ends.</span>
            </div>
            <div class="scroll">
            <table class="erp-table" aria-label="Shifts">
              <thead><tr><th>Code</th><th>Name</th><th>Hours</th><th class="num">Grace</th><th class="num">Break</th><th>Overtime</th><th><span class="sr-only">Night</span></th><th><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>
                @for (s of d().shifts; track s.id) {
                  <tr>
                    <td><strong>{{ s.code }}</strong></td><td>{{ s.name }}</td><td>{{ s.start_time }} to {{ s.end_time }}</td>
                    <td class="num">{{ s.grace_minutes }} min</td><td class="num">{{ s.break_minutes }} min</td><td>{{ overtime(s) }}</td>
                    <td>@if (s.is_night) {<erp-badge tone="info">Night</erp-badge>}</td>
                    <td class="act">
                      @if (canEdit()) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Change ' + s.name" (click)="openShift(s)">Change</button>}
                      @if (canDelete()) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Delete ' + s.name" (click)="ask(s)">Delete</button>}
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="8" class="muted">No shifts yet. Add the usual working hours, for example 09:00 to 17:00.</td></tr>
                }
              </tbody>
            </table>
            </div>
          </erp-card>
        }
        @case ('leave') {
          <erp-card [flush]="true">
            <div class="toolbar">
              <span class="muted">Annual, casual and sick leave are usual. Unpaid leave cuts pay for the days taken.</span>
            </div>
            <div class="scroll">
            <table class="erp-table" aria-label="Leave types">
              <thead><tr><th>Code</th><th>Name</th><th>Paid</th><th>Earned</th><th class="num">Days a year</th><th class="num">Carry forward</th><th>Encash</th><th><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>
                @for (t of d().leave; track t.id) {
                  <tr>
                    <td><strong>{{ t.code }}</strong></td><td>{{ t.name }} @if (!t.is_active) {<erp-badge tone="neutral">Off</erp-badge>}</td><td>{{ t.is_paid ? 'Paid' : 'Unpaid' }}</td>
                    <td>{{ accrualLabel(t.policy?.accrual) }}</td><td class="num">{{ t.policy?.days_per_year ?? '' }}</td>
                    <td class="num">{{ t.policy?.carry_forward_max ?? '' }}</td><td>{{ t.policy?.encashable ? 'Yes' : '' }}</td>
                    <td class="act">
                      @if (canEdit()) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Change ' + t.name" (click)="openLeave(t)">Change</button>}
                      @if (canDelete()) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Delete ' + t.name" (click)="ask(t)">Delete</button>}
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="8" class="muted">No leave types yet.</td></tr>
                }
              </tbody>
            </table>
            </div>
          </erp-card>
          @if (can('hr.leave_type.edit')) {
            <erp-card class="next" title="Leave balances">
              <div class="row">
                <erp-form-field label="Month"><erp-input type="month" [(value)]="month" ariaLabel="Accrual month" /></erp-form-field>
                <button erp-button type="button" [loading]="busy()" (click)="accrue()">Add the month's leave</button>
                <erp-form-field label="Leave year"><erp-input [(value)]="year" ariaLabel="Leave year" /></erp-form-field>
                <button erp-button type="button" [loading]="busy()" (click)="yearOpen.set(true)">Close the leave year</button>
              </div>
              <p class="muted">Closing a year carries unused days forward up to each type's limit; the rest lapse.</p>
            </erp-card>
          }
        }
        @case ('holidays') {
          <erp-card [flush]="true">
            <div class="toolbar">
              <erp-select class="filter" [options]="holidayYears" [value]="holidayYear()" (valueChange)="setHolidayYear($event)" ariaLabel="Holiday year" />
              <span class="muted">Work on a holiday is paid at its rate.</span>
            </div>
            <div class="scroll">
            <table class="erp-table" aria-label="Holidays">
              <thead><tr><th>Date</th><th>Name</th><th>Where</th><th class="num">Pay rate</th><th><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>
                @for (h of d().holidays; track h.id) {
                  <tr><td>{{ day(h.holiday_date) }}</td><td>{{ h.name }}</td><td>{{ branchName(h.branch_id) }}</td><td class="num">{{ h.pay_multiplier ? 'x ' + h.pay_multiplier : '' }}</td>
                    <td class="act">
                      @if (canEdit()) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Change ' + h.name" (click)="openHoliday(h)">Change</button>}
                      @if (canDelete()) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Delete ' + h.name" (click)="ask(h)">Delete</button>}
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="5" class="muted">No holidays in {{ holidayYear() }}. Add the public holidays before planning rosters.</td></tr>
                }
              </tbody>
            </table>
            </div>
          </erp-card>
        }
        @default {
          <erp-card [flush]="true">
            <div class="toolbar">
              <span class="muted">{{ orgHint() }}</span>
            </div>
            <div class="scroll">
            <table class="erp-table" [attr.aria-label]="tab()">
              <thead><tr><th>Code</th><th>Name</th>@if (tab() === 'departments') {<th>Under</th>}<th><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>
                @for (u of orgRows(); track u.id) {
                  <tr><td><strong>{{ u.code }}</strong></td><td>{{ u.name }}</td>@if (tab() === 'departments') {<td>{{ parentName(u.parent_id) }}</td>}
                    <td class="act">
                      @if (canEdit()) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Change ' + u.name" (click)="openOrg(u)">Change</button>}
                      @if (canDelete()) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Delete ' + u.name" (click)="ask(u)">Delete</button>}
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="4" class="muted">None yet.</td></tr>
                }
              </tbody>
            </table>
            </div>
          </erp-card>
        }
      }
    }

    <erp-dialog [title]="(editing() ? 'Change ' : 'New ') + orgLabel()" [side]="true" [(visible)]="orgOpen" width="480px">
      <div class="doc-stack">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="oCode" ariaLabel="Code" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="oName" ariaLabel="Name" /></erp-form-field>
        @if (tab() === 'departments') {
          <erp-form-field label="Under"><erp-select [options]="deptOptions()" [value]="oParent()" (valueChange)="oParent.set($event)" [clearable]="true" placeholder="Top level" ariaLabel="Parent department" /></erp-form-field>
        }
      </div>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="orgOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveOrg()">Save</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="editing() ? 'Change shift' : 'New shift'" [side]="true" [(visible)]="shiftOpen" width="560px">
      <div class="doc-stack">
        <div class="doc-head">
          <erp-form-field label="Code" [required]="true"><erp-input [(value)]="sCode" ariaLabel="Shift code" /></erp-form-field>
          <erp-form-field label="Name" [required]="true"><erp-input [(value)]="sName" ariaLabel="Shift name" /></erp-form-field>
          <erp-form-field label="Starts" [required]="true"><erp-input type="time" [(value)]="sStart" ariaLabel="Shift start" /></erp-form-field>
          <erp-form-field label="Ends" [required]="true" hint="Before the start means it ends the next day."><erp-input type="time" [(value)]="sEnd" ariaLabel="Shift end" /></erp-form-field>
          <erp-form-field label="Grace minutes" hint="Late only after this."><erp-decimal-input [(value)]="sGrace" [precision]="0" ariaLabel="Grace minutes" /></erp-form-field>
          <erp-form-field label="Break minutes"><erp-decimal-input [(value)]="sBreak" [precision]="0" ariaLabel="Break minutes" /></erp-form-field>
          <erp-form-field label="Half day below (minutes)" hint="Working less than this is half a day. Empty uses half the shift."><erp-decimal-input [(value)]="sHalf" [precision]="0" ariaLabel="Half day minutes" /></erp-form-field>
        </div>
        <div class="line"><span id="s-ot">Overtime is paid</span><button class="sw" type="button" role="switch" aria-labelledby="s-ot" [attr.aria-checked]="sOt()" (click)="sOt.set(!sOt())"><i></i></button></div>
        @if (sOt()) {
          <div class="doc-head">
            <erp-form-field label="Rate on a working day" hint="1.5 = time and a half."><erp-decimal-input [(value)]="sRate" [precision]="2" ariaLabel="Overtime rate" /></erp-form-field>
            <erp-form-field label="Rate on a weekly off" hint="Empty means 2."><erp-decimal-input [(value)]="sRateOff" [precision]="2" ariaLabel="Weekly off rate" /></erp-form-field>
            <erp-form-field label="Rate on a holiday" hint="Empty means 2."><erp-decimal-input [(value)]="sRateHoliday" [precision]="2" ariaLabel="Holiday rate" /></erp-form-field>
            <erp-form-field label="Counts after (minutes)" hint="Shorter overtime is not paid."><erp-decimal-input [(value)]="sOtMin" [precision]="0" ariaLabel="Minimum overtime minutes" /></erp-form-field>
            <erp-form-field label="Rounded down to (minutes)"><erp-decimal-input [(value)]="sOtRound" [precision]="0" ariaLabel="Overtime rounding" /></erp-form-field>
            <erp-form-field label="At most a day (minutes)" hint="0 = no limit."><erp-decimal-input [(value)]="sOtMax" [precision]="0" ariaLabel="Overtime limit" /></erp-form-field>
          </div>
        }
      </div>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="shiftOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveShift()">Save shift</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="editing() ? 'Change leave type' : 'New leave type'" [side]="true" [(visible)]="leaveOpen" width="480px">
      <div class="doc-stack">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="lCode" ariaLabel="Leave code" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="lName" ariaLabel="Leave name" /></erp-form-field>
        <erp-form-field label="Earned"><erp-select [options]="accruals" [value]="lAccrual()" (valueChange)="lAccrual.set($event ?? 'yearly_upfront')" ariaLabel="Accrual" /></erp-form-field>
        @if (lAccrual() === 'per_days_worked') {
          <erp-form-field label="One day per days worked"><erp-decimal-input [(value)]="lPer" [precision]="0" ariaLabel="Days worked per leave day" /></erp-form-field>
        } @else if (lAccrual() !== 'none') {
          <erp-form-field label="Days a year"><erp-decimal-input [(value)]="lDays" [precision]="1" ariaLabel="Days a year" /></erp-form-field>
        }
        <erp-form-field label="Carry forward up to"><erp-decimal-input [(value)]="lCarry" [precision]="1" ariaLabel="Carry forward days" /></erp-form-field>
        <div class="line"><span id="l-paid">Paid leave</span><button class="sw" type="button" role="switch" aria-labelledby="l-paid" [attr.aria-checked]="lPaid()" (click)="lPaid.set(!lPaid())"><i></i></button></div>
        <div class="line"><span id="l-cash">Unused days can be paid out</span><button class="sw" type="button" role="switch" aria-labelledby="l-cash" [attr.aria-checked]="lEncash()" (click)="lEncash.set(!lEncash())"><i></i></button></div>
        @if (editing()) {
          <div class="line"><span id="l-on">Can be asked for</span><button class="sw" type="button" role="switch" aria-labelledby="l-on" [attr.aria-checked]="lActive()" (click)="lActive.set(!lActive())"><i></i></button></div>
        }
      </div>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="leaveOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveLeave()">Save leave type</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="editing() ? 'Change holiday' : 'New holiday'" [side]="true" [(visible)]="holidayOpen" width="480px">
      <div class="doc-stack">
        <erp-form-field label="Date" [required]="true"><erp-input type="date" [(value)]="hDate" ariaLabel="Holiday date" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="hName" ariaLabel="Holiday name" /></erp-form-field>
        <erp-form-field label="Pay rate if worked" hint="Empty uses the holiday rate of the shift."><erp-decimal-input [(value)]="hRate" [precision]="2" ariaLabel="Holiday pay rate" /></erp-form-field>
        <erp-form-field label="Where"><erp-select [options]="branchOptions()" [value]="hBranch()" (valueChange)="hBranch.set($event)" [clearable]="true" placeholder="All branches" ariaLabel="Holiday branch" /></erp-form-field>
      </div>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="holidayOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveHoliday()">Save holiday</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="'Delete ' + (removing()?.name ?? '') + '?'" [visible]="!!removing()" (visibleChange)="$event || removing.set(null)">
      <p>It goes off the list and can no longer be chosen. What was recorded with it stays as it is.</p>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="removing.set(null)">Go back</button>
        <button erp-button variant="danger" type="button" data-delete [loading]="busy()" (click)="remove()">Delete</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="'Close leave year ' + year() + '?'" [(visible)]="yearOpen">
      <p>Unused days are carried forward up to each leave type's limit and the rest lapse. This cannot be undone.</p>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="yearOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" (click)="yearEnd()">Close {{ year() }}</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    erp-tabs {
      display: block;
      margin-block-end: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    .next {
      margin-block-start: var(--sp-4);
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-3);
      align-items: end;
    }
    .act {
      width: 1%;
      white-space: nowrap;
      text-align: end;
    }
    .line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--sp-3);
      font-weight: 550;
      font-size: 13px;
    }
    .err {
      margin: var(--sp-3) 0 0;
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
  private readonly ctx = inject(ContextStore);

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
  /** The record whose drawer is open for a change; null while adding. */
  protected readonly editing = signal<Saved | null>(null);
  protected readonly removing = signal<{ id: string; name: string } | null>(null);
  protected readonly deptOptions = computed(() => this.d().departments.filter((u) => u.id !== this.editing()?.id).map((u) => ({ value: u.id, label: u.name })));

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
  protected readonly sRateOff = signal('');
  protected readonly sRateHoliday = signal('');
  protected readonly sOtMin = signal('30');
  protected readonly sOtRound = signal('15');
  protected readonly sOtMax = signal('0');
  protected readonly sHalf = signal('');

  protected readonly leaveOpen = signal(false);
  protected readonly lCode = signal('');
  protected readonly lName = signal('');
  protected readonly lAccrual = signal('yearly_upfront');
  protected readonly lDays = signal('');
  protected readonly lPer = signal('');
  protected readonly lCarry = signal('0');
  protected readonly lPaid = signal(true);
  protected readonly lEncash = signal(false);
  protected readonly lActive = signal(true);
  /** Longest leave in a row: not on the form, kept when a type is changed. */
  private lMaxRun: number | undefined;

  protected readonly holidayOpen = signal(false);
  protected readonly hDate = signal(today());
  protected readonly hName = signal('');
  protected readonly hRate = signal('');
  protected readonly hBranch = signal<string | null>(null);
  protected readonly branchOptions = computed(() => this.ctx.branches().map((b) => ({ value: b.id, label: b.name })));
  private readonly thisYear = new Date().getFullYear();
  protected readonly holidayYears = [this.thisYear + 1, this.thisYear, this.thisYear - 1].map((y) => ({ value: y, label: String(y) }));
  protected readonly holidayYear = signal(this.thisYear);
  protected readonly yearOpen = signal(false);
  /** What the permissions of the open list start with. */
  private readonly resource = computed(() => {
    const t = this.tab();
    return t === 'shifts' ? 'hr.shift' : t === 'leave' ? 'hr.leave_type' : t === 'holidays' ? 'hr.holiday' : 'hr.department';
  });
  protected readonly canAdd = computed(() => this.can(`${this.resource()}.create`));
  protected readonly canEdit = computed(() => this.can(`${this.resource()}.edit`));
  protected readonly canDelete = computed(() => this.can(`${this.resource()}.delete`));
  protected readonly addLabel = computed(() => {
    const t = this.tab();
    return t === 'shifts' ? 'shift' : t === 'leave' ? 'leave type' : t === 'holidays' ? 'holiday' : ORG_LABEL[t];
  });

  protected readonly month = signal(today().slice(0, 7));
  protected readonly year = signal(String(new Date().getFullYear() - 1));

  constructor() {
    this.load();
  }

  protected can(perm: string): boolean {
    return this.auth.can(perm);
  }

  protected load(): void {
    const y = this.holidayYear();
    const soft = <T>(src: Observable<T[]>) => src.pipe(catchError(() => of([] as T[])));
    this.data.run(
      forkJoin({
        departments: soft(this.setup.orgUnits('departments')),
        designations: soft(this.setup.orgUnits('designations')),
        grades: soft(this.setup.orgUnits('grades')),
        shifts: soft(this.roster.shifts()),
        leave: soft(this.setup.allLeaveTypes()),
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

  protected add(): void {
    const t = this.tab();
    if (t === 'shifts') this.openShift();
    else if (t === 'leave') this.openLeave();
    else if (t === 'holidays') this.openHoliday();
    else this.openOrg();
  }

  protected setHolidayYear(y: number | null): void {
    this.holidayYear.set(y ?? this.thisYear);
    this.load();
  }

  protected branchName(id: string | null | undefined): string {
    return idOrNone(id) ? (this.ctx.branches().find((b) => b.id === id)?.name ?? 'One branch') : 'All branches';
  }

  protected overtime(s: Shift): string {
    const o = s.ot_rules;
    return o?.allowed ? `x ${o.rate_normal || '1.5'}${o.min_minutes ? ` after ${o.min_minutes} min` : ''}` : 'Not paid';
  }

  private begin(was?: Saved): void {
    this.problem.set(null);
    this.editing.set(was ?? null);
  }

  protected ask(r: { id: string; name: string }): void {
    this.problem.set(null);
    this.removing.set(r);
  }

  protected remove(): void {
    const r = this.removing();
    if (!r) return;
    const t = this.tab();
    const list: SetupList = t === 'leave' ? 'leave/types' : t;
    this.problem.set(null);
    this.busy.set(true);
    this.setup.remove(list, r.id).subscribe({ next: () => this.done(`${r.name} deleted`, () => this.removing.set(null)), error: (e: unknown) => this.fail(e) });
  }

  protected openOrg(u?: OrgUnit): void {
    this.begin(u);
    this.oCode.set(u?.code ?? '');
    this.oName.set(u?.name ?? '');
    this.oParent.set(idOrNone(u?.parent_id) || null);
    this.orgOpen.set(true);
  }

  protected saveOrg(): void {
    if (!this.oCode().trim() || !this.oName().trim()) return this.problem.set('Enter a code and a name.');
    this.busy.set(true);
    this.setup
      .saveOrgUnit(this.tab() as OrgKind, { code: this.oCode().trim(), name: this.oName().trim(), parent_id: this.oParent() ?? undefined }, this.editing())
      .subscribe({ next: () => this.done(`${this.oName().trim()} ${this.editing() ? 'changed' : 'added'}`, () => this.orgOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected openShift(x?: Shift): void {
    this.begin(x);
    const o = x?.ot_rules;
    this.sCode.set(x?.code ?? '');
    this.sName.set(x?.name ?? '');
    this.sStart.set(x?.start_time ?? '09:00');
    this.sEnd.set(x?.end_time ?? '17:00');
    this.sGrace.set(String(x?.grace_minutes ?? 15));
    this.sBreak.set(String(x?.break_minutes ?? 60));
    this.sHalf.set(x?.half_day_minutes ? String(x.half_day_minutes) : '');
    this.sOt.set(x ? !!o?.allowed : true);
    this.sRate.set(o?.rate_normal || '1.5');
    this.sRateOff.set(o?.rate_weekly_off ?? '');
    this.sRateHoliday.set(o?.rate_holiday ?? '');
    this.sOtMin.set(String(o?.allowed ? (o.min_minutes ?? 0) : 30));
    this.sOtRound.set(String(o?.allowed ? (o.round_to ?? 0) : 15));
    this.sOtMax.set(String(o?.max_per_day_minutes ?? 0));
    this.shiftOpen.set(true);
  }

  protected saveShift(): void {
    const msg = shiftProblem({ code: this.sCode(), name: this.sName(), start: this.sStart(), end: this.sEnd() });
    this.problem.set(msg);
    if (msg) return;
    this.busy.set(true);
    this.setup
      .saveShift({
        code: this.sCode().trim(),
        name: this.sName().trim(),
        start_time: this.sStart(),
        end_time: this.sEnd(),
        grace_minutes: Number(this.sGrace() || 0),
        break_minutes: Number(this.sBreak() || 0),
        half_day_minutes: Number(this.sHalf() || 0) || undefined,
        ot_rules: this.sOt()
          ? {
              allowed: true,
              rate_normal: this.sRate() || undefined,
              rate_weekly_off: this.sRateOff() || undefined,
              rate_holiday: this.sRateHoliday() || undefined,
              min_minutes: Number(this.sOtMin() || 0),
              round_to: Number(this.sOtRound() || 0),
              max_per_day_minutes: Number(this.sOtMax() || 0),
            }
          : { allowed: false },
      }, this.editing())
      .subscribe({ next: () => this.done(this.editing() ? 'Shift changed' : 'Shift added', () => this.shiftOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected openLeave(t?: LeaveType): void {
    this.begin(t);
    const p = t?.policy;
    this.lCode.set(t?.code ?? '');
    this.lName.set(t?.name ?? '');
    this.lAccrual.set(t ? p?.accrual || 'none' : 'yearly_upfront');
    this.lDays.set(p?.days_per_year ?? '');
    this.lPer.set(p?.per_days_worked ? String(p.per_days_worked) : '');
    this.lCarry.set(p?.carry_forward_max ?? '0');
    this.lPaid.set(t?.is_paid ?? true);
    this.lEncash.set(p?.encashable ?? false);
    this.lActive.set(t?.is_active ?? true);
    this.lMaxRun = p?.max_consecutive;
    this.leaveOpen.set(true);
  }

  protected saveLeave(): void {
    if (!this.lCode().trim() || !this.lName().trim()) return this.problem.set('Enter a code and a name.');
    const a = this.lAccrual();
    if ((a === 'monthly' || a === 'yearly_upfront') && !Number(this.lDays())) return this.problem.set('Enter the days a year.');
    if (a === 'per_days_worked' && !Number(this.lPer())) return this.problem.set('Enter how many days worked earn one day of leave.');
    this.busy.set(true);
    this.setup
      .saveLeaveType({
        code: this.lCode().trim(),
        name: this.lName().trim(),
        is_paid: this.lPaid(),
        policy: { accrual: a, days_per_year: this.lDays() || '0', per_days_worked: a === 'per_days_worked' ? Number(this.lPer()) : undefined, carry_forward_max: this.lCarry() || '0', encashable: this.lEncash(), max_consecutive: this.lMaxRun },
        is_active: this.editing() ? this.lActive() : undefined,
      }, this.editing())
      .subscribe({ next: () => this.done(this.editing() ? 'Leave type changed' : 'Leave type added', () => this.leaveOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected openHoliday(h?: Holiday): void {
    this.begin(h);
    this.hDate.set(h ? dateOnly(h.holiday_date) : today());
    this.hName.set(h?.name ?? '');
    this.hRate.set(h?.pay_multiplier ?? '');
    this.hBranch.set(idOrNone(h?.branch_id) || null);
    this.holidayOpen.set(true);
  }

  protected saveHoliday(): void {
    if (!this.hDate() || !this.hName().trim()) return this.problem.set('Enter the date and the name.');
    this.busy.set(true);
    this.setup.saveHoliday(this.hDate(), this.hName().trim(), this.hRate(), this.hBranch(), this.editing()).subscribe({ next: () => this.done(this.editing() ? 'Holiday changed' : 'Holiday added', () => this.holidayOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected accrue(): void {
    if (!this.month()) return;
    this.busy.set(true);
    this.setup.accrueLeave(this.month()).subscribe({ next: (r) => this.done(`Leave added to ${r.balances} balances`), error: (e: unknown) => this.fail(e) });
  }

  protected yearEnd(): void {
    this.yearOpen.set(false);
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
