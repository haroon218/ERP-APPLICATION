import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { dateOnly, rfc3339 } from '../../shared/util/dates';
import { listState, loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatQty } from '../../shared/util/decimal';
import { Employee, HrApi, LEAVE_STATUSES, LeaveBalance, LeaveRequestBody, LeaveRequestRow, LeaveType } from './hr.api';

const employeeLabel = (e: unknown): string => (e ? (e as Employee).name : '');
const employeeDetail = (e: unknown): string => (e ? (e as Employee).employee_no : '');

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

/** Leave: balances by employee and year, asking for leave, and deciding requests. */
@Component({
  selector: 'erp-leave-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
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
    <erp-page-header title="Leave" subtitle="Balances, requests and approvals">
      <a erp-button routerLink="/people/employees">Employees</a>
      <a erp-button routerLink="/people/attendance">Attendance</a>
    </erp-page-header>

    <div class="doc-stack">
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Employee" [required]="true">
            <erp-autocomplete [search]="api.searchEmployees" [display]="employeeLabel" [detail]="employeeDetail" [(selected)]="employee" placeholder="Type a name" ariaLabel="Employee" />
          </erp-form-field>
          <erp-form-field label="Year">
            <erp-select [options]="years" [(value)]="year" ariaLabel="Year" />
          </erp-form-field>
        </div>
      </erp-card>

      @if (!employee()) {
        <erp-card><erp-empty-state icon="🌴" title="Choose an employee" message="Their leave balances appear here, and leave can be asked for." /></erp-card>
      } @else {
        <erp-card title="Balances" [flush]="true">
          @if (balances.error(); as err) {
            <erp-error-state [problem]="err" (retry)="loadBalances()" />
          } @else if (balances.loading() && !balances.data()) {
            <div class="pad"><erp-skeleton [lines]="3" height="20px" /></div>
          } @else if (!(balances.data() ?? []).length) {
            <erp-empty-state icon="📭" title="No leave balances" message="Leave types are given to employees by the yearly accrual." />
          } @else {
            <table class="erp-table">
              <thead>
                <tr><th>Leave</th><th class="num">Opening</th><th class="num">Earned</th><th class="num">Taken</th><th class="num">Cashed</th><th class="num">Lapsed</th><th class="num">Left</th></tr>
              </thead>
              <tbody>
                @for (b of balances.data() ?? []; track b.leave_type_id) {
                  <tr>
                    <td>{{ b.code }}</td>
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
          }
        </erp-card>

        <erp-card title="Ask for leave">
          <erp-problem-note [problem]="submit.problem()" />
          <div class="doc-head">
            <erp-form-field label="Leave type" [required]="true" [error]="submit.errors()['leave_type_id']" [hint]="typeOptions().length ? '' : 'No leave types are set up yet.'">
              <erp-select [options]="typeOptions()" [(value)]="typeId" ariaLabel="Leave type" />
            </erp-form-field>
            <erp-form-field label="From" [required]="true" [error]="submit.errors()['from_date']">
              <erp-input type="date" [(value)]="from" ariaLabel="From" />
            </erp-form-field>
            @if (!halfDay()) {
              <erp-form-field label="To" [required]="true" [error]="submit.errors()['to_date']">
                <erp-input type="date" [(value)]="to" ariaLabel="To" />
              </erp-form-field>
            }
            <erp-form-field label="Reason">
              <erp-input [(value)]="reason" ariaLabel="Reason" />
            </erp-form-field>
            <erp-form-field label="Length">
              <label class="chk"><input type="checkbox" [checked]="halfDay()" (change)="halfDay.set($any($event.target).checked)" /> Half a day</label>
            </erp-form-field>
          </div>
          <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="ask()">Send request</button>
        </erp-card>
      }

      <erp-card title="Leave requests" [flush]="true">
        <div class="bar">
          <erp-select [options]="statuses" [(value)]="status" ariaLabel="Status" />
          <erp-input type="date" [(value)]="listFrom" ariaLabel="From date" />
          <erp-input type="date" [(value)]="listTo" ariaLabel="To date" />
          <span class="muted">{{ employee() ? 'Requests of ' + employee()!.name : canViewAll ? 'Everyone' : 'Choose an employee to see their requests' }}</span>
        </div>
        <erp-problem-note [problem]="actionError()" />
        @if (canViewAll || employee()) {
          <erp-data-grid
            [columns]="columns"
            [rows]="requests.rows()"
            [loading]="requests.loading()"
            [error]="requests.error()"
            [hasMore]="requests.hasMore()"
            dataKey="id"
            emptyTitle="No leave requests"
            emptyMessage="Requests appear here once they are sent."
            (loadMore)="requests.more()"
            (retry)="requests.reload()"
            (rowClick)="selected.set($event)"
          />
        }
        @if (selected(); as r) {
          <div class="decide">
            <span><strong>{{ r.employee_name }}</strong> · {{ r.leave_type_code }} · {{ day(r.from_date) }} to {{ day(r.to_date) }} · {{ r.days | qty: 1 }} day(s)</span>
            <erp-badge [tone]="tone(r.status)">{{ label(r.status) }}</erp-badge>
            @if (r.reason) {
              <span class="muted">{{ r.reason }}</span>
            }
            <span class="actions">
              @if (r.status === 'submitted' && canApprove) {
                <button erp-button size="sm" variant="primary" type="button" [loading]="busy() === r.id + 'approve'" (click)="decide(r, 'approve')">Approve</button>
                <button erp-button size="sm" type="button" [loading]="busy() === r.id + 'reject'" (click)="decide(r, 'reject')">Reject</button>
              }
              @if (r.status === 'submitted' || r.status === 'approved') {
                <button erp-button size="sm" variant="ghost" type="button" [loading]="busy() === r.id + 'cancel'" (click)="decide(r, 'cancel')">Cancel leave</button>
              }
              <button erp-button size="sm" variant="ghost" type="button" (click)="selected.set(null)">Close</button>
            </span>
          </div>
        }
      </erp-card>
    </div>
  `,
  styles: `
    .pad {
      padding: var(--sp-4);
    }
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
      min-height: 36px;
    }
    .actions {
      display: flex;
      gap: var(--sp-2);
      margin-left: auto;
    }
    .bar,
    .decide {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-3);
      align-items: center;
      padding: var(--sp-3);
    }
    .decide {
      border-top: 1px solid var(--border);
    }
  `,
})
export class LeavePage {
  protected readonly api = inject(HrApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canApprove = this.auth.can('hr.leave_request.approve');
  /** Without hr.leave_request.view the list needs an employee (the server checks it is the caller). */
  protected readonly canViewAll = this.auth.can('hr.leave_request.view');
  protected readonly statuses = LEAVE_STATUSES;
  protected readonly employeeLabel = employeeLabel;
  protected readonly employeeDetail = employeeDetail;
  protected readonly day = dateOnly;
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;

  private readonly thisYear = Number(today().slice(0, 4));
  protected readonly years = [this.thisYear + 1, this.thisYear, this.thisYear - 1, this.thisYear - 2].map((y) => ({ value: y, label: String(y) }));
  protected readonly employee = signal<Employee | null>(null);
  protected readonly year = signal<number | null>(this.thisYear);
  protected readonly balances = loadState<LeaveBalance[]>();
  protected readonly types = loadState<LeaveType[]>();
  protected readonly typeOptions = computed(() => leaveTypeOptions(this.types.data() ?? [], this.balances.data() ?? []));

  protected readonly typeId = signal<string | null>(null);
  protected readonly from = signal(today());
  protected readonly to = signal(today());
  protected readonly halfDay = signal(false);
  protected readonly reason = signal('');
  protected readonly submit = submitState();

  protected readonly status = signal<string | null>('submitted');
  protected readonly listFrom = signal('');
  protected readonly listTo = signal('');
  protected readonly selected = signal<LeaveRequestRow | null>(null);
  protected readonly requests = listState<LeaveRequestRow>((cursor) =>
    this.api.leaveRequests({ status: this.status(), employee_id: this.employee()?.id, from: this.listFrom(), to: this.listTo() }, cursor),
  );
  protected readonly columns: GridColumn<LeaveRequestRow>[] = [
    { field: 'employee_name', header: 'Employee' },
    { field: 'leave_type_code', header: 'Leave', width: '90px' },
    { field: 'from_date', header: 'From', type: 'date', width: '120px' },
    { field: 'to_date', header: 'To', type: 'date', width: '120px' },
    { field: 'days', header: 'Days', type: 'qty', width: '80px', format: (r) => formatQty(r.days, 1) },
    { field: 'status', header: 'Status', type: 'badge', width: '180px', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];
  protected readonly busy = signal<string | null>(null);
  protected readonly actionError = signal<ProblemDetails | null>(null);

  constructor() {
    this.types.run(this.api.leaveTypes());
    effect(() => {
      this.employee();
      this.year();
      this.typeId.set(null);
      this.loadBalances();
    });
    effect(() => {
      this.status();
      this.listFrom();
      this.listTo();
      const e = this.employee();
      this.selected.set(null);
      if (this.canViewAll || e) this.requests.reload();
    });
  }

  protected loadBalances(): void {
    const e = this.employee();
    if (!e) {
      this.balances.set(null);
      return;
    }
    this.balances.run(this.api.balances(e.id, this.year() ?? this.thisYear), () => {
      const first = this.typeOptions()[0];
      if (first && !this.typeId()) this.typeId.set(first.value);
    });
  }

  protected ask(): void {
    const e = this.employee();
    const errors: Record<string, string> = {};
    if (!this.typeId()) errors['leave_type_id'] = 'Choose the leave type.';
    if (!this.from()) errors['from_date'] = 'Enter the first day.';
    if (!this.halfDay() && (!this.to() || this.to() < this.from())) errors['to_date'] = 'The last day is before the first.';
    if (!e || !this.submit.check(errors)) return;
    const body = leaveBody(e.id, this.typeId()!, this.from(), this.to(), this.halfDay(), this.reason());
    this.submit.run(
      (key) => this.api.requestLeave(body, key),
      (req) => {
        this.toast.success(`Leave asked: ${req.days} day(s)`, statusLabel(req.status));
        this.requests.reload();
        this.reason.set('');
        this.loadBalances();
      },
    );
  }

  protected decide(r: LeaveRequestRow, action: 'approve' | 'reject' | 'cancel'): void {
    this.busy.set(r.id + action);
    this.actionError.set(null);
    const status = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'cancelled';
    this.api.decideLeave(r.id, action).subscribe({
      next: () => {
        this.busy.set(null);
        this.selected.set({ ...r, status });
        this.requests.reload();
        this.toast.success(`Leave ${status}`);
        if (this.employee()?.id === r.employee_id) this.loadBalances();
      },
      error: (e: unknown) => {
        this.busy.set(null);
        this.actionError.set(toProblem(e));
      },
    });
  }
}
