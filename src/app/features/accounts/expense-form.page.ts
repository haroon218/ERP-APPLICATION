import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { AccountsApi, ExpenseFormLine, MoneyAccount, expenseBody, expenseHeads, expenseProblem, expenseTotal } from './accounts.api';

let lineSeq = 0;
const blankLine = (): ExpenseFormLine => ({ key: ++lineSeq, account_id: null, amount: '', memo: '' });

/** Cash first, then bank and wallet accounts, each labelled with its kind. */
export function paidFromOptions(accounts: MoneyAccount[]): { value: string; label: string }[] {
  const order: Record<string, number> = { cash: 0, bank: 1, wallet: 2 };
  return [...accounts]
    .sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || a.name.localeCompare(b.name))
    .map((a) => ({ value: a.account_id, label: a.kind === 'bank' && a.bank_name ? `${a.name} · ${a.bank_name}` : a.name }));
}

/**
 * Record Expense (Scenario 9: Rent 2,000 and Electricity 500, paid in cash): what the money was spent
 * on, how much, and where it was paid from. Posts Dr expense / Cr cash or bank in one step.
 */
@Component({
  selector: 'erp-expense-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Record expense" subtitle="Money paid for running the business: rent, power, fuel, repairs">
      <a erp-button routerLink="/accounts/expenses">Cancel</a>
      <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Save <kbd>Ctrl S</kbd></button>
    </erp-page-header>

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="5" height="36px" /></erp-card>
    } @else {
      <div class="doc-stack form">
        <erp-problem-note [problem]="saveError()" />
        <erp-card>
          <div class="grid">
            <erp-form-field label="Date" [required]="true">
              <erp-input type="date" [(value)]="date" ariaLabel="Date" />
            </erp-form-field>
            <erp-form-field label="Paid from" [required]="true" hint="The cash box or bank account the money left.">
              <erp-select [options]="paidFrom()" [value]="from()" (valueChange)="from.set($event)" ariaLabel="Paid from" />
            </erp-form-field>
            <erp-form-field label="Paid to" hint="Optional: the landlord, utility or shop.">
              <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="party" placeholder="Anyone" ariaLabel="Paid to" />
            </erp-form-field>
          </div>
        </erp-card>

        <erp-card title="Spent on" [flush]="true">
          <table class="erp-table lines">
            <thead>
              <tr><th>Expense head</th><th class="num amt">Amount</th><th>Note</th><th><span class="sr-only">Remove</span></th></tr>
            </thead>
            <tbody>
              @for (l of lines(); track l.key; let i = $index) {
                <tr>
                  <td>
                    <erp-select [options]="heads()" [value]="l.account_id" (valueChange)="patch(i, { account_id: $event })" [compact]="true" placeholder="Choose" [ariaLabel]="'Expense head line ' + (i + 1)" />
                  </td>
                  <td class="amt">
                    <erp-decimal-input [value]="l.amount" (valueChange)="patch(i, { amount: $event })" [precision]="2" [compact]="true" [ariaLabel]="'Amount line ' + (i + 1)" />
                  </td>
                  <td>
                    <erp-input [value]="l.memo" (valueChange)="patch(i, { memo: $event })" [compact]="true" placeholder="e.g. January rent" [ariaLabel]="'Note line ' + (i + 1)" />
                  </td>
                  <td class="act">
                    @if (lines().length > 1) {
                      <button erp-button variant="ghost" size="sm" type="button" (click)="remove(i)" [attr.aria-label]="'Remove line ' + (i + 1)">Remove</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
            <tfoot>
              <tr>
                <th>
                  <button erp-button size="sm" type="button" (click)="add()">Add line</button>
                </th>
                <th class="num">{{ total() | money }}</th>
                <th colspan="2"></th>
              </tr>
            </tfoot>
          </table>
        </erp-card>

        <erp-card>
          <erp-form-field label="Note for the whole expense">
            <erp-input [(value)]="notes" placeholder="e.g. Shop rent for January" ariaLabel="Note" />
          </erp-form-field>
          @if (problem(); as msg) {
            <p class="err" role="alert">{{ msg }}</p>
          }
          <div class="actions">
            <button erp-button variant="primary" size="lg" type="button" [loading]="saving()" (click)="save()">Save expense · {{ total() | money }}</button>
          </div>
        </erp-card>
      </div>
    }
  `,
  styles: `
    .form {
      max-width: 960px;
    }
    .grid {
      display: grid;
      grid-template-columns: 180px minmax(0, 1fr) minmax(0, 1fr);
      gap: var(--sp-4);
    }
    @media (max-width: 900px) {
      .grid {
        grid-template-columns: minmax(0, 1fr);
      }
    }
    .lines td {
      vertical-align: top;
    }
    .lines td:first-child {
      width: 38%;
    }
    .amt {
      width: 160px;
    }
    .act {
      width: 1%;
      white-space: nowrap;
      text-align: right;
    }
    .err {
      color: var(--danger);
      font-size: 13px;
      margin: var(--sp-3) 0 0;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      margin-top: var(--sp-4);
    }
  `,
})
export class ExpenseFormPage {
  private readonly api = inject(AccountsApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;

  protected readonly ready = signal(false);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly problem = signal<string | null>(null);
  protected readonly saving = signal(false);

  protected readonly heads = signal<{ value: string; label: string }[]>([]);
  protected readonly paidFrom = signal<{ value: string; label: string }[]>([]);
  protected readonly date = signal(today());
  protected readonly from = signal<string | null>(null);
  protected readonly party = signal<PartyRef | null>(null);
  protected readonly notes = signal('');
  protected readonly lines = signal<ExpenseFormLine[]>([blankLine()]);
  protected readonly total = computed(() => expenseTotal(this.lines()));
  /** One key per expense being entered, so a double click or a retry cannot post it twice. */
  private key = newIdempotencyKey();

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save the expense', handler: () => this.save() }]);
    this.load();
  }

  protected load(): void {
    this.loadError.set(null);
    forkJoin([this.api.accounts('expense'), this.api.moneyAccounts()]).subscribe({
      next: ([accounts, money]) => {
        this.heads.set(expenseHeads(accounts));
        this.paidFrom.set(paidFromOptions(money));
        if (!this.from()) this.from.set(this.paidFrom()[0]?.value ?? null);
        this.ready.set(true);
      },
      error: (e: unknown) => this.loadError.set(toProblem(e)),
    });
  }

  protected patch(i: number, change: Partial<ExpenseFormLine>): void {
    this.lines.update((ls) => ls.map((l, j) => (j === i ? { ...l, ...change } : l)));
    this.problem.set(null);
  }

  protected add(): void {
    this.lines.update((ls) => [...ls, blankLine()]);
  }

  protected remove(i: number): void {
    this.lines.update((ls) => ls.filter((_, j) => j !== i));
  }

  protected save(): void {
    if (this.saving() || !this.ready()) return;
    const v = { date: this.date(), paidFrom: this.from(), lines: this.lines() };
    const msg = expenseProblem(v);
    this.problem.set(msg);
    this.saveError.set(null);
    if (msg) return;
    this.saving.set(true);
    const body = expenseBody({ date: v.date, paidFrom: v.paidFrom!, partyId: this.party()?.id ?? null, notes: this.notes(), lines: v.lines });
    this.api.recordExpense(body, this.key).subscribe({
      next: (r) => {
        this.saving.set(false);
        this.key = newIdempotencyKey();
        this.toast.success(`Expense ${r.doc_no} saved`, `Paid ${formatMoney(this.total())}`);
        void this.router.navigate(['/accounts/expenses', r.id]);
      },
      error: (e: unknown) => {
        this.saving.set(false);
        this.saveError.set(toProblem(e));
      },
    });
  }
}
