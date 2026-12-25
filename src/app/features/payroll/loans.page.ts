import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { dateOnly } from '../../shared/util/dates';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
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
import { submitState } from '../../shared/util/submit';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { listState, today } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { Employee, HrApi, employeeName, employeeNumber } from '../hr/hr.api';
import { LoanRow, PaySetupApi } from './setup.api';

/** Problem with a new loan, or null. An advance with no installment is taken back in one go. */
export function loanProblem(v: { kind: string; principal: string; installment: string }): string | null {
  const p = dec(v.principal || 0);
  if (!p.gt(0)) return 'Enter the amount.';
  if (v.kind === 'loan' && !dec(v.installment || 0).gt(0)) return 'Enter the monthly installment.';
  if (dec(v.installment || 0).gt(p)) return 'The installment cannot be more than the amount.';
  return null;
}

/** Number of monthly installments, the last one smaller. */
export function installmentCount(principal: string, installment: string): number {
  const i = dec(installment || 0);
  return i.gt(0) ? Number(dec(principal || 0).div(i).round(0, 3).toString()) : 1;
}

/**
 * Payroll → Loans and advances: money given to staff from cash or bank, taken back from salary in
 * monthly installments (the LOAN component, LOAN_DUE). A salary advance is usually taken back next month.
 */
@Component({
  selector: 'erp-loans-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DataGridComponent,
    ProblemNoteComponent,
    MoneyPipe,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Loans and advances" subtitle="Money lent to staff and taken back from salary each month">
      @if (canCreate) {
        <button erp-button variant="primary" type="button" (click)="open()">Give a loan or advance</button>
      }
    </erp-page-header>

    <div class="kpis">
      <div><b>{{ stats().count }}</b><span>Being repaid</span></div>
      <div><b>{{ stats().owed }}</b><span>Still owed by staff</span></div>
      <div><b>{{ stats().monthly }}</b><span>Taken back each month</span></div>
    </div>

    <erp-card [flush]="true">
      <div class="toolbar">
        <div class="seg" role="radiogroup" aria-label="Status">
          @for (x of statuses; track x.value) {
            <button type="button" role="radio" [attr.aria-checked]="status() === x.value" (click)="status.set(x.value)">{{ x.label }}</button>
          }
        </div>
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="status() === 'active' ? 'No loan is being repaid' : 'No loans'"
        emptyMessage="Give a loan or a salary advance; it is taken back in the payroll runs."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="selected.set($event)"
      />
    </erp-card>

    <erp-dialog [title]="selected()?.doc_no ?? ''" [side]="true" [visible]="!!selected()" (visibleChange)="$event || selected.set(null)" width="460px">
      @if (selected(); as l) {
        <div class="doc-stack">
          <div class="who"><strong>{{ l.employee_name }}</strong><erp-badge [tone]="l.status === 'active' ? 'warning' : 'success'">{{ statusText(l.status) }}</erp-badge></div>
          <div>
            <div class="bar" role="img" [attr.aria-label]="repaid(l) + '% repaid'"><i [style.width.%]="repaid(l)"></i></div>
            <span class="muted">{{ repaid(l) }}% repaid, {{ l.outstanding | money }} still owed</span>
          </div>
          <dl class="facts">
            <div><dt>Kind</dt><dd>{{ l.kind === 'advance' ? 'Salary advance' : 'Loan' }}</dd></div>
            <div><dt>Amount</dt><dd>{{ l.principal | money }}</dd></div>
            <div><dt>Given on</dt><dd>{{ day(l.disbursed_on) }}</dd></div>
            <div><dt>Monthly installment</dt><dd>{{ l.installment_amount | money }}</dd></div>
            <div><dt>Installments</dt><dd>{{ l.installments }}</dd></div>
            <div><dt>First deduction</dt><dd>{{ day(l.start_period).slice(0, 7) }}</dd></div>
          </dl>
          <div class="note note-info">Each payroll run takes the installment due in its period. The deduction shows on the payslip.</div>
        </div>
      }
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="selected.set(null)">Close</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog title="Give a loan or advance" [side]="true" [(visible)]="openDlg" width="520px">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <div class="seg" role="radiogroup" aria-label="Kind">
          <button type="button" role="radio" [attr.aria-checked]="kind() === 'loan'" (click)="kind.set('loan')">Loan</button>
          <button type="button" role="radio" [attr.aria-checked]="kind() === 'advance'" (click)="kind.set('advance')">Salary advance</button>
        </div>
        <erp-form-field label="Employee" [required]="true" [error]="submit.errors()['employee_id']"><erp-autocomplete [search]="hr.searchEmployees" [display]="employeeName" [detail]="employeeNumber" [(selected)]="emp" placeholder="Type a name" ariaLabel="Employee" /></erp-form-field>
        <div class="doc-head">
          <erp-form-field label="Amount" [required]="true" [error]="submit.errors()['principal']"><erp-decimal-input [(value)]="principal" ariaLabel="Loan amount" /></erp-form-field>
          <erp-form-field label="Monthly installment" [required]="kind() === 'loan'" [hint]="kind() === 'advance' ? 'Empty takes it all back at once.' : ''"><erp-decimal-input [(value)]="installment" ariaLabel="Monthly installment" /></erp-form-field>
          <erp-form-field label="Given on"><erp-input type="date" [(value)]="date" ariaLabel="Given on" /></erp-form-field>
          <erp-form-field label="First deduction in"><erp-input type="month" [(value)]="start" ariaLabel="First deduction month" /></erp-form-field>
          <erp-form-field label="Paid from"><erp-select [options]="methods" [value]="method()" (valueChange)="method.set($any($event) ?? 'cash')" ariaLabel="Paid from" /></erp-form-field>
        </div>
        @if (+principal()) {
          <div class="note note-info">Taken back in {{ count() }} installment{{ count() === 1 ? '' : 's' }}, starting {{ start() }}.</div>
        }
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="openDlg.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Give {{ kind() }}</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .who {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 16px;
    }
    .bar {
      height: 8px;
      margin-block-end: 6px;
      border-radius: 4px;
      background: var(--surface-2);
      overflow: hidden;
    }
    .bar i {
      display: block;
      height: 100%;
      background: var(--success);
    }
  `,
})
export class LoansPage {
  private readonly api = inject(PaySetupApi);
  protected readonly hr = inject(HrApi);
  private readonly toast = inject(ToastService);
  protected readonly canCreate = inject(AuthStore).can('payroll.loan.create');
  protected readonly employeeName = employeeName;
  protected readonly employeeNumber = employeeNumber;
  protected readonly day = dateOnly;
  protected readonly statuses = [
    { value: 'active', label: 'Being repaid' },
    { value: 'settled', label: 'Repaid' },
    { value: '', label: 'All' },
  ];
  protected readonly methods = [
    { value: 'cash', label: 'Cash' },
    { value: 'bank', label: 'Bank' },
  ];
  protected readonly status = signal('active');
  protected readonly list = listState<LoanRow>((c) => this.api.loans(this.status(), c));
  protected readonly selected = signal<LoanRow | null>(null);
  protected readonly stats = computed(() => {
    const open = this.list.rows().filter((l) => l.status === 'active');
    return {
      count: `${open.length}${this.list.hasMore() ? '+' : ''}`,
      owed: formatMoney(sum(open.map((l) => l.outstanding))),
      monthly: formatMoney(sum(open.map((l) => (dec(l.installment_amount).gt(dec(l.outstanding)) ? l.outstanding : l.installment_amount)))),
    };
  });
  protected readonly columns: GridColumn<LoanRow>[] = [
    { field: 'employee_name', header: 'Employee' },
    { field: 'doc_no', header: 'Number', width: '130px' },
    { field: 'kind', header: 'Kind', width: '100px', format: (l) => (l.kind === 'advance' ? 'Advance' : 'Loan') },
    { field: 'disbursed_on', header: 'Given on', type: 'date', width: '110px' },
    { field: 'principal', header: 'Amount', type: 'money' },
    { field: 'installment_amount', header: 'Monthly', type: 'money' },
    { field: 'outstanding', header: 'Still owed', type: 'money' },
    { field: 'status', header: 'Status', type: 'badge', width: '120px', format: (l) => this.statusText(l.status), tone: (l) => (l.status === 'active' ? 'warning' : 'success') },
  ];

  protected readonly openDlg = signal(false);
  protected readonly emp = signal<Employee | null>(null);
  protected readonly kind = signal<'loan' | 'advance'>('loan');
  protected readonly principal = signal('');
  protected readonly installment = signal('');
  protected readonly date = signal(today());
  protected readonly start = signal(today().slice(0, 7));
  protected readonly method = signal<'cash' | 'bank'>('cash');
  protected readonly submit = submitState();

  constructor() {
    effect(() => {
      this.status();
      untracked(() => this.list.reload());
    });
  }

  protected count(): number {
    return installmentCount(this.principal(), this.installment() || this.principal());
  }

  protected statusText(s: string): string {
    return s === 'active' ? 'Being repaid' : s === 'settled' ? 'Repaid' : statusLabel(s);
  }

  protected repaid(l: LoanRow): number {
    const p = dec(l.principal);
    return p.gt(0) ? Math.round(Number(p.minus(dec(l.outstanding)).div(p).times(100).toString())) : 0;
  }

  protected open(): void {
    this.submit.reset();
    this.emp.set(null);
    this.principal.set('');
    this.installment.set('');
    this.openDlg.set(true);
  }

  protected save(): void {
    const e = this.emp();
    const errors: Record<string, string> = {};
    if (!e) errors['employee_id'] = 'Choose the employee.';
    const msg = loanProblem({ kind: this.kind(), principal: this.principal(), installment: this.installment() });
    if (msg) errors['principal'] = msg;
    if (!this.submit.check(errors) || !e) return;
    this.submit.run(
      () =>
        this.api.addLoan({
          employee_id: e.id,
          kind: this.kind(),
          principal: this.principal(),
          disbursed_on: this.date(),
          method: this.method(),
          installment_amount: this.installment() || toFixed(this.principal(), 2),
          start_period: `${this.start() || this.date().slice(0, 7)}-01`,
        }),
      (l) => {
        this.openDlg.set(false);
        this.toast.success(`${l.doc_no} given to ${e.name}`, 'Posted to staff loans and advances.');
        this.list.reload();
      },
    );
  }
}
