import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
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
import { LINKS } from '../reports/link-style';

/** One expense: what it was for, where it was paid from; cancel it with a reason. */
@Component({
  selector: 'erp-expense-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    BadgeComponent,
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
      <erp-page-header title="Expense" back="/accounts/expenses" backLabel="Expenses" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!exp.data()) {
      <erp-page-header title="Expense" back="/accounts/expenses" backLabel="Expenses" />
      <erp-card><erp-skeleton [lines]="5" height="24px" /></erp-card>
    } @else {
      @let v = exp.data()!;
      <erp-page-header [title]="'Expense ' + v.doc_no" [subtitle]="v.accounts" back="/accounts/expenses" backLabel="Expenses">
        <erp-badge header-badge [tone]="tone()">{{ status() }}</erp-badge>
        @if (v.status === 'posted' && canCancel) {
          <button erp-button type="button" (click)="cancelOpen.set(true)">Cancel expense</button>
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
        <div class="doc-split">
          <erp-card title="Spent on" [flush]="true">
            <div class="scroll">
              <table class="erp-table">
                <thead>
                  <tr><th>Expense head</th><th>Note</th><th class="num">Amount</th></tr>
                </thead>
                <tbody>
                  @for (l of v.lines; track l.line_no) {
                    <tr>
                      <td>{{ l.account_name }} <span class="muted">{{ l.account_code }}</span></td>
                      <td>{{ l.memo ?? '' }}</td>
                      <td class="num">{{ l.amount | money }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot>
                  <tr><th colspan="2">Total</th><th class="num">{{ v.total | money }}</th></tr>
                </tfoot>
              </table>
            </div>
          </erp-card>
          <div class="doc-stack">
            <erp-card title="Payment"><erp-facts [facts]="facts()" /></erp-card>
            @if (canJournal && (v.journal_id || v.reversal_journal_id)) {
              <erp-card title="In the books" [flush]="true">
                <ul class="rows">
                  @if (v.journal_id) {
                    <li><a [routerLink]="['/accounts/journals', v.journal_id]">Journal of this expense</a></li>
                  }
                  @if (v.reversal_journal_id) {
                    <li><a [routerLink]="['/accounts/journals', v.reversal_journal_id]">Reversal journal</a></li>
                  }
                </ul>
              </erp-card>
            }
          </div>
        </div>
      </div>
    }

    <erp-dialog title="Cancel this expense?" [(visible)]="cancelOpen">
      <p class="muted">The money goes back to where it was paid from with a reversal journal. The expense keeps its number.</p>
      <erp-form-field label="Reason" [required]="true">
        <erp-input [(value)]="reason" ariaLabel="Reason" />
      </erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="cancelOpen.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" [disabled]="!reason().trim()" [loading]="cancelling()" (click)="cancel()">Cancel expense</button>
      </div>
    </erp-dialog>
  `,
  styles: [
    LINKS,
    `
    .scroll {
      overflow-x: auto;
    }
  `,
  ],
})
export class ExpenseDetailPage {
  private readonly api = inject(AccountsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();

  protected readonly canCancel = this.auth.can('acct.expense.cancel');
  protected readonly canRecord = this.auth.can('acct.expense.create');
  protected readonly canJournal = this.auth.can('acct.journal.view');
  protected readonly status = computed(() => EXPENSE_STATUS[this.exp.data()?.status ?? '']?.label ?? '');
  protected readonly tone = computed(() => EXPENSE_STATUS[this.exp.data()?.status ?? '']?.tone ?? 'neutral');
  protected readonly exp = loadState<ExpenseDetail>();
  protected readonly cancelOpen = signal(false);
  protected readonly reason = signal('');
  protected readonly cancelling = signal(false);
  protected readonly cancelError = signal<ProblemDetails | null>(null);

  protected readonly facts = computed<[string, string][]>(() => {
    const v = this.exp.data();
    if (!v) return [];
    const facts: [string, string][] = [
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
