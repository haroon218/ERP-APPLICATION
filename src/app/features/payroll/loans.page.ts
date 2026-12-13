import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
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
} from '../../shared/ui';
import { dec, toFixed } from '../../shared/util/decimal';
import { listState, today } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { Employee, HrApi } from '../hr/hr.api';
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
    DatePipe,
    MoneyPipe,
    AutocompleteComponent,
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
  ],
  template: `
    <erp-page-header title="Loans and advances" subtitle="Money lent to staff and taken back from salary">
      @if (canCreate) {<button erp-button variant="primary" type="button" (click)="open()">Give a loan or advance</button>}
    </erp-page-header>

    <erp-card [flush]="true">
      <div class="head">
        <span class="muted">Installments are deducted in each payroll run from the first month.</span>
        <erp-select [options]="statuses" [value]="status()" (valueChange)="status.set($event ?? '')" ariaLabel="Status" />
      </div>
      @if (list.error(); as err) {
        <erp-error-state [problem]="err" (retry)="list.reload()" />
      } @else {
        <table class="erp-table" aria-label="Loans">
          <thead><tr><th>No.</th><th>Employee</th><th>Kind</th><th>Given</th><th class="num">Amount</th><th class="num">Monthly</th><th class="num">Still owed</th><th>Status</th></tr></thead>
          <tbody>
            @for (l of list.rows(); track l.id) {
              <tr>
                <td>{{ l.doc_no }}</td>
                <td><strong>{{ l.employee_name }}</strong> <span class="muted">{{ l.employee_no }}</span></td>
                <td>{{ l.kind === 'advance' ? 'Advance' : 'Loan' }}</td>
                <td>{{ l.disbursed_on | date: 'd MMM y' }}</td>
                <td class="num">{{ l.principal | money }}</td>
                <td class="num">{{ l.installment_amount | money }}</td>
                <td class="num">{{ l.outstanding | money }}</td>
                <td><erp-badge [tone]="l.status === 'active' ? 'warning' : 'success'">{{ l.status === 'active' ? 'Being repaid' : label(l.status) }}</erp-badge></td>
              </tr>
            } @empty {
              <tr><td colspan="8" class="muted">{{ list.loading() ? 'Loading...' : 'No loans.' }}</td></tr>
            }
          </tbody>
        </table>
        @if (list.hasMore()) {<div class="more"><button erp-button size="sm" type="button" (click)="list.more()">Show more</button></div>}
      }
    </erp-card>

    <erp-dialog title="Give a loan or advance" [(visible)]="openDlg" width="560px">
      <div class="grid">
        <erp-form-field label="Employee" [required]="true"><erp-autocomplete [search]="hr.searchEmployees" [display]="empLabel" [(selected)]="emp" ariaLabel="Employee" /></erp-form-field>
        <erp-form-field label="Kind"><erp-select [options]="kinds" [value]="kind()" (valueChange)="kind.set($any($event) ?? 'loan')" ariaLabel="Loan kind" /></erp-form-field>
        <erp-form-field label="Amount" [required]="true"><erp-decimal-input [(value)]="principal" ariaLabel="Loan amount" /></erp-form-field>
        <erp-form-field label="Monthly installment" [hint]="kind() === 'advance' ? 'Empty takes it all back next month.' : ''"><erp-decimal-input [(value)]="installment" ariaLabel="Monthly installment" /></erp-form-field>
        <erp-form-field label="Given on"><erp-input type="date" [(value)]="date" ariaLabel="Given on" /></erp-form-field>
        <erp-form-field label="First deduction in"><erp-input type="month" [(value)]="start" ariaLabel="First deduction month" /></erp-form-field>
        <erp-form-field label="Paid from"><erp-select [options]="methods" [value]="method()" (valueChange)="method.set($any($event) ?? 'cash')" ariaLabel="Paid from" /></erp-form-field>
      </div>
      @if (principal()) {<p class="muted small">{{ count() }} installment{{ count() === 1 ? '' : 's' }}.</p>}
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="openDlg.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [disabled]="!emp()" [loading]="saving()" (click)="save()">Give {{ kind() }}</button>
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
    .more {
      padding: var(--sp-3);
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
export class LoansPage {
  private readonly api = inject(PaySetupApi);
  protected readonly hr = inject(HrApi);
  private readonly toast = inject(ToastService);
  protected readonly canCreate = inject(AuthStore).can('payroll.loan.create');
  protected readonly label = statusLabel;
  protected readonly empLabel = (e: Employee) => `${e.name} (${e.employee_no})`;
  protected readonly statuses = [
    { value: '', label: 'Any status' },
    { value: 'active', label: 'Being repaid' },
    { value: 'settled', label: 'Repaid' },
  ];
  protected readonly kinds = [
    { value: 'loan', label: 'Loan' },
    { value: 'advance', label: 'Salary advance' },
  ];
  protected readonly methods = [
    { value: 'cash', label: 'Cash' },
    { value: 'bank', label: 'Bank' },
  ];
  protected readonly status = signal('active');
  protected readonly list = listState<LoanRow>((c) => this.api.loans(this.status(), c));

  protected readonly openDlg = signal(false);
  protected readonly emp = signal<Employee | null>(null);
  protected readonly kind = signal<'loan' | 'advance'>('loan');
  protected readonly principal = signal('');
  protected readonly installment = signal('');
  protected readonly date = signal(today());
  protected readonly start = signal(today().slice(0, 7));
  protected readonly method = signal<'cash' | 'bank'>('cash');
  protected readonly saving = signal(false);
  protected readonly problem = signal<string | null>(null);

  constructor() {
    effect(() => {
      this.status();
      untracked(() => this.list.reload());
    });
  }

  protected count(): number {
    return installmentCount(this.principal(), this.installment() || this.principal());
  }

  protected open(): void {
    this.problem.set(null);
    this.emp.set(null);
    this.principal.set('');
    this.installment.set('');
    this.openDlg.set(true);
  }

  protected save(): void {
    const e = this.emp();
    if (!e) return;
    const msg = loanProblem({ kind: this.kind(), principal: this.principal(), installment: this.installment() });
    this.problem.set(msg);
    if (msg) return;
    this.saving.set(true);
    this.api
      .addLoan({
        employee_id: e.id,
        kind: this.kind(),
        principal: this.principal(),
        disbursed_on: this.date(),
        method: this.method(),
        installment_amount: this.installment() || toFixed(this.principal(), 2),
        start_period: `${this.start() || this.date().slice(0, 7)}-01`,
      })
      .subscribe({
        next: (l) => {
          this.saving.set(false);
          this.openDlg.set(false);
          this.toast.success(`${l.doc_no} given to ${e.name}`, 'Posted to staff loans and advances.');
          this.list.reload();
        },
        error: (err: unknown) => {
          this.saving.set(false);
          const p = toProblem(err);
          this.problem.set(p.detail ?? p.title);
        },
      });
  }
}
