import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { formatMoney } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { AccountsApi, ExpenseDetail } from './accounts.api';
import { EXPENSE_STATUS } from './expense-list.page';

/** One expense: what it was for, where it was paid from; cancel it with a reason. */
@Component({
  selector: 'erp-expense-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SkeletonComponent,
  ],
  template: `
    @if (exp.error(); as err) {
      <erp-page-header title="Expense" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!exp.data()) {
      <erp-page-header title="Expense" />
      <erp-card><erp-skeleton [lines]="5" height="24px" /></erp-card>
    } @else {
      @let v = exp.data()!;
      <erp-page-header [title]="'Expense ' + v.doc_no" [subtitle]="v.accounts">
        <a erp-button routerLink="/accounts/expenses">All expenses</a>
        @if (v.status === 'posted' && canCancel) {
          <button erp-button variant="danger" type="button" (click)="cancelOpen.set(true)">Cancel expense</button>
        }
        @if (canRecord) {
          <a erp-button variant="primary" routerLink="/accounts/expenses/new">Record another</a>
        }
      </erp-page-header>
      <div class="doc-stack">
        <erp-problem-note [problem]="cancelError()" />
        @if (v.status === 'cancelled') {
          <div class="note note-danger">Cancelled{{ v.cancel_reason ? ': ' + v.cancel_reason : '' }}. The money is back in {{ v.paid_from }} through a reversal journal.</div>
        }
        <erp-card>
          <erp-facts [facts]="facts()" />
        </erp-card>
        <erp-card title="Spent on" [flush]="true">
          <table class="erp-table">
            <thead>
              <tr><th>#</th><th>Expense head</th><th>Note</th><th class="num">Amount</th></tr>
            </thead>
            <tbody>
              @for (l of v.lines; track l.line_no) {
                <tr>
                  <td>{{ l.line_no }}</td>
                  <td>{{ l.account_name }} <span class="muted">{{ l.account_code }}</span></td>
                  <td>{{ l.memo ?? '' }}</td>
                  <td class="num">{{ l.amount | money }}</td>
                </tr>
              }
            </tbody>
            <tfoot>
              <tr><th colspan="3">Total</th><th class="num">{{ v.total | money }}</th></tr>
            </tfoot>
          </table>
        </erp-card>
      </div>
    }

    <erp-dialog title="Cancel this expense?" [(visible)]="cancelOpen">
      <p>The money goes back to where it was paid from with a reversal journal. The expense keeps its number.</p>
      <erp-form-field label="Reason" [required]="true">
        <erp-input [(value)]="reason" ariaLabel="Reason" />
      </erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="cancelOpen.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" [disabled]="!reason().trim()" [loading]="cancelling()" (click)="cancel()">Cancel expense</button>
      </div>
    </erp-dialog>
  `,
})
export class ExpenseDetailPage {
  private readonly api = inject(AccountsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();

  protected readonly canCancel = this.auth.can('acct.expense.cancel');
  protected readonly canRecord = this.auth.can('acct.expense.create');
  protected readonly exp = loadState<ExpenseDetail>();
  protected readonly cancelOpen = signal(false);
  protected readonly reason = signal('');
  protected readonly cancelling = signal(false);
  protected readonly cancelError = signal<ProblemDetails | null>(null);

  protected readonly facts = computed<[string, string][]>(() => {
    const v = this.exp.data();
    if (!v) return [];
    const facts: [string, string][] = [
      ['Status', EXPENSE_STATUS[v.status]?.label ?? v.status],
      ['Date', dateOnly(v.doc_date)],
      ['Paid from', v.paid_from],
      ['Amount', formatMoney(v.total)],
    ];
    if (v.party_name) facts.push(['Paid to', v.party_name]);
    if (v.notes) facts.push(['Note', v.notes]);
    if (v.cancelled_at) facts.push(['Cancelled on', dateOnly(v.cancelled_at)]);
    return facts;
  });

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.exp.run(this.api.expense(this.id()));
  }

  protected cancel(): void {
    this.cancelling.set(true);
    this.cancelError.set(null);
    this.api.cancelExpense(this.id(), this.reason().trim()).subscribe({
      next: () => {
        this.cancelling.set(false);
        this.cancelOpen.set(false);
        this.toast.success('Expense cancelled');
        this.load();
      },
      error: (e: unknown) => {
        this.cancelling.set(false);
        this.cancelOpen.set(false);
        this.cancelError.set(toProblem(e));
      },
    });
  }
}
