import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  ErrorStateComponent,
  FormActionsComponent,
  FormFieldComponent,
  FormSectionComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  LineRow,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
  newRowId,
} from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { accountCode, accountSearch, accountText } from './account-pick';
import { Account, AccountsApi, ExpenseFormLine, MoneyAccount, expenseBody, expenseProblem, expenseTotal, headAccounts } from './accounts.api';

export interface ExpenseGridRow extends LineRow {
  head: Account | null;
  amount: string;
  memo: string;
}
const blankRow = (): ExpenseGridRow => ({ _id: newRowId(), head: null, amount: '', memo: '' });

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
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, ErrorStateComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, LineGridComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Record expense" subtitle="Money paid for running the business: rent, power, fuel, repairs" back="/accounts/expenses" backLabel="Expenses" />

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="5" height="36px" /></erp-card>
    } @else {
      <div class="doc-stack form">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-card [flush]="true">
          <erp-form-section title="Payment" help="The money leaves this account on this date.">
            <erp-form-field label="Date" [required]="true">
              <erp-input type="date" [(value)]="date" ariaLabel="Date" />
            </erp-form-field>
            <erp-form-field label="Paid from" [required]="true" [hint]="balance()">
              <erp-select [options]="paidFrom()" [value]="from()" (valueChange)="from.set($event)" ariaLabel="Paid from" />
            </erp-form-field>
            <erp-form-field label="Paid to" hint="Optional: the landlord, utility or shop, if it is one of your vendors.">
              <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="party" placeholder="Anyone" ariaLabel="Paid to" />
            </erp-form-field>
            <erp-form-field label="Note">
              <erp-input [(value)]="notes" placeholder="e.g. Shop rent for January" ariaLabel="Note" />
            </erp-form-field>
          </erp-form-section>
        </erp-card>
        <erp-card title="Spent on" subtitle="One line for each expense head. Type its name or code, press Enter to move on." [flush]="true">
          <erp-line-grid [columns]="columns" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="blank" />
          <div class="sum"><span>Total paid</span><b>{{ total() | money }}</b></div>
        </erp-card>
        @if (problem(); as msg) {
          <div class="note note-danger" role="alert">{{ msg }}</div>
        }
        <erp-form-actions>
          <span form-info>{{ filled() }} {{ filled() === 1 ? 'line' : 'lines' }} · <strong>{{ total() | money }}</strong></span>
          <a erp-button routerLink="/accounts/expenses">Cancel</a>
          <button erp-button type="button" [loading]="submit.saving()" (click)="save(true)">Save and record another</button>
          <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save expense <kbd>Ctrl S</kbd></button>
        </erp-form-actions>
      </div>
    }
  `,
  styles: `
    .form {
      max-width: 1040px;
    }
    .sum {
      display: flex;
      justify-content: flex-end;
      align-items: baseline;
      gap: var(--sp-4);
      padding: 12px 18px;
      border-block-start: 1px solid var(--border);
      color: var(--text-muted);
    }
    .sum b {
      font-size: 20px;
      color: var(--text);
      font-variant-numeric: tabular-nums;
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
  protected readonly blank = blankRow;

  protected readonly ready = signal(false);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly problem = signal<string | null>(null);
  protected readonly submit = submitState();

  protected readonly heads = signal<Account[]>([]);
  private readonly money = signal<MoneyAccount[]>([]);
  protected readonly paidFrom = computed(() => paidFromOptions(this.money()));
  protected readonly date = signal(today());
  protected readonly from = signal<string | null>(null);
  protected readonly balance = computed(() => {
    const m = this.money().find((a) => a.account_id === this.from());
    return m?.balance != null ? `Balance in the books ${formatMoney(m.balance)}` : 'The cash box or bank account the money left.';
  });
  protected readonly party = signal<PartyRef | null>(null);
  protected readonly notes = signal('');
  protected readonly rows = signal<ExpenseGridRow[]>([blankRow()]);
  protected readonly lines = computed<ExpenseFormLine[]>(() => this.rows().map((r) => ({ key: r._id, account_id: r.head?.id ?? null, amount: r.amount, memo: r.memo })));
  protected readonly filled = computed(() => this.lines().filter((l) => l.account_id || l.amount).length);
  protected readonly total = computed(() => expenseTotal(this.lines()));

  protected readonly columns: LineColumn<ExpenseGridRow>[] = [
    { key: 'head', header: 'Expense head', type: 'lookup', search: accountSearch(() => this.heads()), display: accountText, detail: accountCode, placeholder: 'Rent, fuel, repairs…' },
    { key: 'memo', header: 'Note', type: 'text', placeholder: 'e.g. January rent' },
    { key: 'amount', header: 'Amount', type: 'decimal', width: '170px' },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save the expense', handler: () => this.save() }]);
    this.load();
  }

  protected load(): void {
    this.loadError.set(null);
    forkJoin([this.api.accounts('expense'), this.api.moneyAccounts()]).subscribe({
      next: ([accounts, money]) => {
        this.heads.set(headAccounts(accounts));
        this.money.set(money);
        if (!this.from()) this.from.set(this.paidFrom()[0]?.value ?? null);
        this.ready.set(true);
      },
      error: (e: unknown) => this.loadError.set(toProblem(e)),
    });
  }

  protected setRows(rows: ExpenseGridRow[]): void {
    this.rows.set(rows);
    this.problem.set(null);
  }

  /** `again` keeps the date and account for the next voucher of a pile. */
  protected save(again = false): void {
    if (this.submit.saving() || !this.ready()) return;
    const v = { date: this.date(), paidFrom: this.from(), lines: this.lines() };
    const msg = expenseProblem(v);
    this.problem.set(msg);
    if (msg) return;
    const body = expenseBody({ date: v.date, paidFrom: v.paidFrom!, partyId: this.party()?.id ?? null, notes: this.notes(), lines: v.lines });
    this.submit.run(
      (key) => this.api.recordExpense(body, key),
      (r) => {
        this.toast.success(`Expense ${r.doc_no} saved`, `Paid ${formatMoney(this.total())}`);
        if (!again) {
          void this.router.navigate(['/accounts/expenses', r.id]);
          return;
        }
        this.rows.set([blankRow()]);
        this.notes.set('');
        this.party.set(null);
        this.submit.reset();
        this.load();
      },
    );
  }
}
