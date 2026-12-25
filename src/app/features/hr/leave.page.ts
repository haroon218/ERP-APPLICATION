import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { forkJoin } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { addDays, dateOnly, rfc3339 } from '../../shared/util/dates';
import { listState, loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatQty } from '../../shared/util/decimal';
import { Employee, HrApi, LEAVE_STATUSES, LeaveBalance, LeaveRequestBody, LeaveRequestRow, LeaveType, employeeName, employeeNumber } from './hr.api';

/** POST /leave/requests body: dates RFC 3339; a half day is one day long. */
export function leaveBody(employeeId: string, leaveTypeId: string, from: string, to: string, halfDay: boolean, reason: string): LeaveRequestBody {
  return {
    employee_id: employeeId,
    leave_type_id: leaveTypeId,
    from_date: rfc3339(from),
    to_date: rfc3339(halfDay ? from : to),
    half_day: halfDay,
    reason: opt(reason),
  };
}

/** Leave type choices: every active type, with what is left this year when the balance is known. */
export function leaveTypeOptions(types: LeaveType[], balances: LeaveBalance[]): { value: string; label: string }[] {
  const left = new Map(balances.map((b) => [b.leave_type_id, b.balance]));
  const list = types.filter((t) => t.is_active);
  // Without the leave type list (no access or not loaded yet), the balances still name the types.
  const source = list.length ? list.map((t) => ({ id: t.id, name: t.name || t.code })) : balances.map((b) => ({ id: b.leave_type_id, name: b.code }));
  return source.map((t) => ({ value: t.id, label: left.has(t.id) ? `${t.name} (${formatQty(left.get(t.id)!, 1)} left)` : t.name }));
}

/** Leave: requests to decide, everyone's leave by date, balances of an employee, and asking for leave. */
@Component({
  selector: 'erp-leave-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    QtyPipe,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    DataGridComponent,
  ],
  template: `
    <erp-page-header title="Leave" subtitle="Requests, approvals and what each person has left">
      @if (canAsk) {
        <button erp-button variant="primary" type="button" (click)="openAsk()">New leave request</button>
      }
    </erp-page-header>

    @if (canViewAll) {
      <div class="kpis">
        <div [class.warn]="figures().waiting"><b>{{ figures().waiting }}{{ figures().more ? '+' : '' }}</b><span>Waiting for approval</span></div>
        <div><b>{{ figures().today }}</b><span>On leave today</span></div>
        <div><b>{{ figures().week }}</b><span>On leave in the next 7 days</span></div>
      </div>
    }

    <div class="doc-stack">
      @if (employee(); as e) {
        <erp-card [title]="'Balances of ' + e.name" [flush]="true">
          <erp-select card-actions [options]="years" [(value)]="year" ariaLabel="Year" />
          @if (balances.error(); as err) {
            <erp-error-state [problem]="err" (retry)="loadBalances()" />
          } @else if (balances.loading() && !balances.data()) {
            <div class="pad"><erp-skeleton [lines]="3" height="20px" /></div>
          } @else if (!(balances.data() ?? []).length) {
            <p class="pad muted">No balances for {{ year() }}. Leave is added to balances in HR setup, under Leave types.</p>
          } @else {
            <div class="scroll">
              <table class="erp-table" aria-label="Leave balances">
                <thead>
                  <tr><th>Leave</th><th class="num">Opening</th><th class="num">Earned</th><th class="num">Taken</th><th class="num">Cashed</th><th class="num">Lapsed</th><th class="num">Left</th></tr>
                </thead>
                <tbody>
                  @for (b of balances.data() ?? []; track b.leave_type_id) {
                    <tr>
                      <td>{{ typeName(b.leave_type_id, b.code) }}</td>
                      <td class="num">{{ b.opening | qty: 1 }}</td>
                      <td class="num">{{ b.accrued | qty: 1 }}</td>
                      <td class="num">{{ b.taken | qty: 1 }}</td>
                      <td class="num">{{ b.encashed | qty: 1 }}</td>
                      <td class="num">{{ b.lapsed | qty: 1 }}</td>
                      <td class="num"><strong>{{ b.balance | qty: 1 }}</strong></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </erp-card>
      }

      <erp-card [flush]="true">
        <div class="toolbar">
          <erp-autocomplete class="search" [search]="api.searchEmployees" [display]="employeeName" [detail]="employeeNumber" [(selected)]="employee" placeholder="All employees" ariaLabel="Employee" />
          <erp-select class="filter" [options]="statuses" [(value)]="status" ariaLabel="Status" />
          <erp-input class="filter" type="date" [(value)]="listFrom" ariaLabel="From date" />
          <erp-input class="filter" type="date" [(value)]="listTo" ariaLabel="To date" />
        </div>
        @if (canViewAll || employee()) {
          <erp-data-grid
            [columns]="columns"
            [rows]="requests.rows()"
            [loading]="requests.loading()"
            [error]="requests.error()"
            [hasMore]="requests.hasMore()"
            dataKey="id"
            [emptyTitle]="status() === 'submitted' ? 'Nothing waiting for approval' : 'No leave requests'"
            [emptyMessage]="status() === 'submitted' ? 'Choose another status to see earlier requests.' : 'Requests appear here once they are sent.'"
            (loadMore)="requests.more()"
            (retry)="requests.reload()"
            (rowClick)="openRequest($event)"
          />
        } @else {
          <erp-empty-state title="Choose an employee" message="Their requests and balances appear here." />
        }
      </erp-card>
    </div>

    <erp-dialog title="Leave request" [side]="true" [visible]="!!selected()" (visibleChange)="$event || selected.set(null)" width="460px">
      @if (selected(); as r) {
        <div class="doc-stack">
          <erp-problem-note [problem]="actionError()" />
          <div class="who"><strong>{{ r.employee_name }}</strong><erp-badge [tone]="tone(r.status)">{{ label(r.status) }}</erp-badge></div>
          <dl class="facts">
            <div><dt>Leave</dt><dd>{{ typeName(r.leave_type_id, r.leave_type_code) }}</dd></div>
            <div><dt>Days</dt><dd>{{ r.days | qty: 1 }}{{ r.half_day ? ' (half day)' : '' }}</dd></div>
            <div><dt>First day</dt><dd>{{ day(r.from_date) }}</dd></div>
            <div><dt>Last day</dt><dd>{{ day(r.to_date) }}</dd></div>
            <div><dt>Asked on</dt><dd>{{ day(r.created_at) }}</dd></div>
            @if (r.decided_at) {<div><dt>Decided on</dt><dd>{{ day(r.decided_at) }}</dd></div>}
            @if (left(); as l) {<div><dt>Left this year</dt><dd>{{ l | qty: 1 }} days</dd></div>}
          </dl>
          @if (r.reason) {
            <div><span class="muted">Reason</span><br />{{ r.reason }}</div>
          }
          @if (others().length) {
            <div class="note note-warning">Also away then: {{ others().join(', ') }}</div>
          }
        </div>
      }
      <ng-container dialog-footer>
        @if (selected(); as r) {
          @if (r.status === 'submitted' || r.status === 'approved') {
            <button erp-button variant="ghost" type="button" [loading]="busy() === 'cancel'" (click)="decide(r, 'cancel')">Cancel leave</button>
          }
          @if (r.status === 'submitted' && canApprove) {
            <button erp-button type="button" [loading]="busy() === 'reject'" (click)="decide(r, 'reject')">Reject</button>
            <button erp-button variant="primary" type="button" [loading]="busy() === 'approve'" (click)="decide(r, 'approve')">Approve</button>
          } @else {
            <button erp-button type="button" (click)="selected.set(null)">Close</button>
          }
        }
      </ng-container>
    </erp-dialog>

    <erp-dialog title="New leave request" [side]="true" [(visible)]="askOpen" width="460px">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Employee" [required]="true" [error]="submit.errors()['employee_id']">
          <erp-autocomplete [search]="api.searchEmployees" [display]="employeeName" [detail]="employeeNumber" [(selected)]="askFor" placeholder="Type a name" ariaLabel="Leave for" />
        </erp-form-field>
        <erp-form-field label="Leave type" [required]="true" [error]="submit.errors()['leave_type_id']" [hint]="typeOptions().length ? '' : 'No leave types yet. Add them in HR setup.'">
          <erp-select [options]="typeOptions()" [(value)]="typeId" ariaLabel="Leave type" />
        </erp-form-field>
        <div class="seg" role="radiogroup" aria-label="Length">
          <button type="button" role="radio" [attr.aria-checked]="!halfDay()" (click)="halfDay.set(false)">Full days</button>
          <button type="button" role="radio" [attr.aria-checked]="halfDay()" (click)="halfDay.set(true)">Half a day</button>
        </div>
        <div class="doc-head">
          <erp-form-field [label]="halfDay() ? 'Day' : 'First day'" [required]="true" [error]="submit.errors()['from_date']">
            <erp-input type="date" [(value)]="from" ariaLabel="First day" />
          </erp-form-field>
          @if (!halfDay()) {
            <erp-form-field label="Last day" [required]="true" [error]="submit.errors()['to_date']">
              <erp-input type="date" [(value)]="to" ariaLabel="Last day" />
            </erp-form-field>
          }
        </div>
        <erp-form-field label="Reason">
          <erp-input [(value)]="reason" ariaLabel="Reason" />
        </erp-form-field>
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="askOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="ask()">Send request</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .pad {
      margin: 0;
      padding: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    .who {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 16px;
    }
  `,
})
export class LeavePage {
  protected readonly api = inject(HrApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  protected readonly canApprove = this.auth.can('hr.leave_request.approve');
  protected readonly canAsk = this.auth.can('hr.leave_request.create');
  /** Without hr.leave_request.view the list needs an employee (the server checks it is the caller). */
  protected readonly canViewAll = this.auth.can('hr.leave_request.view');
  protected readonly statuses = LEAVE_STATUSES;
  protected readonly employeeName = employeeName;
  protected readonly employeeNumber = employeeNumber;
  protected readonly day = dateOnly;
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;

  private readonly thisYear = Number(today().slice(0, 4));
  protected readonly years = [this.thisYear + 1, this.thisYear, this.thisYear - 1, this.thisYear - 2].map((y) => ({ value: y, label: String(y) }));
  protected readonly employee = signal<Employee | null>(null);
  protected readonly year = signal<number | null>(this.thisYear);
  protected readonly balances = loadState<LeaveBalance[]>();
  protected readonly types = loadState<LeaveType[]>();
  protected readonly figures = signal({ waiting: 0, more: false, today: 0, week: 0 });

  protected readonly status = signal<string | null>('submitted');
  protected readonly listFrom = signal('');
  protected readonly listTo = signal('');
  protected readonly requests = listState<LeaveRequestRow>((cursor) =>
    this.api.leaveRequests({ status: this.status(), employee_id: this.employee()?.id, from: this.listFrom(), to: this.listTo() }, cursor),
  );
  protected readonly columns: GridColumn<LeaveRequestRow>[] = [
    { field: 'employee_name', header: 'Employee' },
    { field: 'leave_type_code', header: 'Leave', width: '150px', format: (r) => this.typeName(r.leave_type_id, r.leave_type_code) },
    { field: 'from_date', header: 'First day', type: 'date', width: '120px' },
    { field: 'to_date', header: 'Last day', type: 'date', width: '120px' },
    { field: 'days', header: 'Days', type: 'qty', width: '80px', format: (r) => formatQty(r.days, 1) },
    { field: 'reason', header: 'Reason' },
    { field: 'status', header: 'Status', type: 'badge', width: '120px', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];

  protected readonly selected = signal<LeaveRequestRow | null>(null);
  /** Balance of the open request's leave type, and who else is away on those days. */
  protected readonly left = signal<string | null>(null);
  protected readonly others = signal<string[]>([]);
  protected readonly busy = signal<string | null>(null);
  protected readonly actionError = signal<ProblemDetails | null>(null);

  protected readonly askOpen = signal(false);
  protected readonly askFor = signal<Employee | null>(null);
  private readonly askBalances = signal<LeaveBalance[]>([]);
  protected readonly typeOptions = computed(() => leaveTypeOptions(this.types.data() ?? [], this.askBalances()));
  protected readonly typeId = signal<string | null>(null);
  protected readonly from = signal(today());
  protected readonly to = signal(today());
  protected readonly halfDay = signal(false);
  protected readonly reason = signal('');
  protected readonly submit = submitState();

  constructor() {
    effect(() => {
      this.ctx.companyId();
      this.types.run(this.api.leaveTypes());
      this.loadFigures();
    });
    effect(() => {
      this.employee();
      this.year();
      this.loadBalances();
    });
    effect(() => {
      this.status();
      this.listFrom();
      this.listTo();
      this.ctx.companyId();
      if (this.canViewAll || this.employee()) this.requests.reload();
    });
    effect(() => {
      const e = this.askFor();
      const year = Number(this.from().slice(0, 4)) || this.thisYear;
      this.askBalances.set([]);
      if (e) this.api.balances(e.id, year).subscribe({ next: (b) => this.askBalances.set(b), error: () => undefined });
    });
  }

  protected typeName(id: string, code: string): string {
    return (this.types.data() ?? []).find((t) => t.id === id)?.name || code;
  }

  private loadFigures(): void {
    if (!this.canViewAll) return;
    const day = today();
    forkJoin({
      waiting: this.api.leaveRequests({ status: 'submitted' }, null),
      away: this.api.leaveRequests({ status: 'approved', from: day, to: addDays(day, 7) }, null),
    }).subscribe({
      next: ({ waiting, away }) => {
        const people = (rows: LeaveRequestRow[]): number => new Set(rows.map((r) => r.employee_id)).size;
        this.figures.set({
          waiting: waiting.data.length,
          more: !!waiting.next_cursor,
          today: people(away.data.filter((r) => dateOnly(r.from_date) <= day)),
          week: people(away.data),
        });
      },
      error: () => undefined, // the list below shows the problem
    });
  }

  protected loadBalances(): void {
    const e = this.employee();
    if (e) this.balances.run(this.api.balances(e.id, this.year() ?? this.thisYear));
    else this.balances.set(null);
  }

  protected openRequest(r: LeaveRequestRow): void {
    this.actionError.set(null);
    this.left.set(null);
    this.others.set([]);
    this.selected.set(r);
    const still = (): boolean => this.selected()?.id === r.id;
    this.api.balances(r.employee_id, Number(r.from_date.slice(0, 4))).subscribe({
      next: (list) => still() && this.left.set(list.find((b) => b.leave_type_id === r.leave_type_id)?.balance ?? null),
      error: () => undefined,
    });
    if (!this.canViewAll) return;
    this.api.leaveRequests({ status: 'approved', from: dateOnly(r.from_date), to: dateOnly(r.to_date) }, null).subscribe({
      next: (p) => still() && this.others.set([...new Set(p.data.filter((o) => o.employee_id !== r.employee_id).map((o) => o.employee_name))]),
      error: () => undefined,
    });
  }

  protected openAsk(): void {
    this.submit.reset();
    this.askFor.set(this.employee());
    this.typeId.set(null);
    this.reason.set('');
    this.halfDay.set(false);
    this.askOpen.set(true);
  }

  protected ask(): void {
    const e = this.askFor();
    const errors: Record<string, string> = {};
    if (!e) errors['employee_id'] = 'Choose the employee.';
    if (!this.typeId()) errors['leave_type_id'] = 'Choose the leave type.';
    if (!this.from()) errors['from_date'] = 'Enter the first day.';
    if (!this.halfDay() && (!this.to() || this.to() < this.from())) errors['to_date'] = 'The last day is before the first.';
    if (!this.submit.check(errors) || !e) return;
    const body = leaveBody(e.id, this.typeId()!, this.from(), this.to(), this.halfDay(), this.reason());
    this.submit.run(
      (key) => this.api.requestLeave(body, key),
      (req) => {
        this.askOpen.set(false);
        this.toast.success(`Leave asked for ${e.name}: ${formatQty(req.days, 1)} day(s)`, statusLabel(req.status));
        this.refresh();
      },
    );
  }

  protected decide(r: LeaveRequestRow, action: 'approve' | 'reject' | 'cancel'): void {
    this.busy.set(action);
    this.actionError.set(null);
    this.api.decideLeave(r.id, action).subscribe({
      next: () => {
        this.busy.set(null);
        this.selected.set(null);
        this.toast.success(`Leave ${action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'cancelled'}`);
        this.refresh();
      },
      error: (e: unknown) => {
        this.busy.set(null);
        this.actionError.set(toProblem(e));
      },
    });
  }

  private refresh(): void {
    if (this.canViewAll || this.employee()) this.requests.reload();
    this.loadBalances();
    this.loadFigures();
  }
}
