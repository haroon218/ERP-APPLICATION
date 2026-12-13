import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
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
import { dec } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { AccountRow, JournalFormLine, LedgerApi, journalBody, journalProblem, journalTotals, postingAccounts } from './ledger.api';

let seq = 0;
const blank = (): JournalFormLine => ({ key: ++seq, account_id: null, party: null, debit: '', credit: '', memo: '' });

/** Customers for receivable-side control accounts, vendors for payable-side ones. */
export function partySide(a: Pick<AccountRow, 'type' | 'roles'> | undefined): 'customer' | 'vendor' {
  if (a?.roles?.includes('customer_advances')) return 'customer';
  if (a?.roles?.includes('vendor_advances')) return 'vendor';
  return a?.type === 'liability' ? 'vendor' : 'customer';
}

/**
 * New journal entry, or (route data opening) the opening balances of a business that starts using the
 * system: what it has and is owed on the left, what it owes on the right. Customer and vendor balances
 * name the party so their khata starts right. An opening entry need not balance: the difference goes to
 * Opening Balance Equity, as every accounting package does.
 */
@Component({
  selector: 'erp-journal-form-page',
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
    <erp-page-header [title]="opening() ? 'Opening balances' : 'New journal entry'" [subtitle]="opening() ? 'What the business had, was owed and owed on the day it starts in the system' : 'Move amounts between accounts; debits must equal credits'">
      <a erp-button routerLink="/accounts/journals">Cancel</a>
      <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Post <kbd>Ctrl S</kbd></button>
    </erp-page-header>

    @if (chart.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!chart.data()) {
      <erp-card><erp-skeleton [lines]="5" height="36px" /></erp-card>
    } @else {
      <div class="doc-stack form">
        <erp-problem-note [problem]="saveError()" />
        @if (opening()) {
          <div class="note">
            Enter each balance once: cash in hand and in each bank, what each customer owes (Receivables, then the customer),
            what you owe each vendor (Payables, then the vendor), loans and assets. Put stock in through Stock → Opening stock so
            each item has its quantity and cost. Whatever does not balance goes to Opening Balance Equity.
          </div>
        }
        <erp-card>
          <div class="grid">
            <erp-form-field label="Date" [required]="true" [hint]="opening() ? 'Usually the day before you start.' : ''">
              <erp-input type="date" [(value)]="date" ariaLabel="Date" />
            </erp-form-field>
            <erp-form-field label="Note">
              <erp-input [(value)]="memo" [placeholder]="opening() ? 'Balances brought forward' : 'Why the entry is made'" ariaLabel="Note" />
            </erp-form-field>
          </div>
        </erp-card>

        <erp-card [title]="opening() ? 'Balances' : 'Lines'" [flush]="true">
          <table class="erp-table lines">
            <thead>
              <tr>
                <th>Account</th>
                <th>Customer or vendor</th>
                <th class="num amt">{{ opening() ? 'Have / owed to us' : 'Debit' }}</th>
                <th class="num amt">{{ opening() ? 'We owe' : 'Credit' }}</th>
                <th>Note</th>
                <th><span class="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              @for (l of lines(); track l.key; let i = $index) {
                <tr>
                  <td>
                    <erp-select [options]="accounts()" [value]="l.account_id" (valueChange)="patch(i, { account_id: $event, party: null })" [compact]="true" placeholder="Choose" [ariaLabel]="'Account line ' + (i + 1)" />
                  </td>
                  <td>
                    @if (l.account_id && controls().has(l.account_id)) {
                      <erp-autocomplete [search]="searchFor(l.account_id)" [display]="partyLabel" [detail]="partyDetail" [selected]="l.party" (selectedChange)="patch(i, { party: $event })" [compact]="true" placeholder="Who" [ariaLabel]="'Party line ' + (i + 1)" />
                    } @else {
                      <span class="muted">—</span>
                    }
                  </td>
                  <td class="amt"><erp-decimal-input [value]="l.debit" (valueChange)="patch(i, { debit: $event })" [precision]="2" [compact]="true" [ariaLabel]="'Debit line ' + (i + 1)" /></td>
                  <td class="amt"><erp-decimal-input [value]="l.credit" (valueChange)="patch(i, { credit: $event })" [precision]="2" [compact]="true" [ariaLabel]="'Credit line ' + (i + 1)" /></td>
                  <td><erp-input [value]="l.memo" (valueChange)="patch(i, { memo: $event })" [compact]="true" [ariaLabel]="'Note line ' + (i + 1)" /></td>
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
                <th colspan="2"><button erp-button size="sm" type="button" (click)="add()">Add line</button></th>
                <th class="num">{{ totals().debit | money }}</th>
                <th class="num">{{ totals().credit | money }}</th>
                <th colspan="2" class="diff">
                  @if (!balanced()) {
                    @if (opening()) {
                      {{ totals().diff | money }} to Opening Balance Equity
                    } @else {
                      <span class="bad">Differs by {{ totals().diff | money }}</span>
                    }
                  } @else {
                    Balanced
                  }
                </th>
              </tr>
            </tfoot>
          </table>
        </erp-card>
        @if (problem(); as msg) {
          <p class="err" role="alert">{{ msg }}</p>
        }
        <div class="actions">
          <button erp-button variant="primary" size="lg" type="button" [loading]="saving()" (click)="save()">{{ opening() ? 'Post opening balances' : 'Post journal entry' }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    .form {
      max-width: 1100px;
    }
    .grid {
      display: grid;
      grid-template-columns: 180px minmax(0, 1fr);
      gap: var(--sp-4);
    }
    .lines td {
      vertical-align: top;
    }
    .lines td:first-child {
      width: 28%;
    }
    .amt {
      width: 150px;
    }
    .act {
      width: 1%;
      white-space: nowrap;
      text-align: right;
    }
    .diff {
      font-weight: 500;
      text-align: left;
    }
    .bad,
    .err {
      color: var(--danger);
    }
    .err {
      font-size: 13px;
      margin: 0;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class JournalFormPage {
  private readonly api = inject(LedgerApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;

  /** Route data: the opening balances screen. */
  readonly opening = input(false);

  protected readonly chart = loadState<AccountRow[]>();
  protected readonly accounts = computed(() => postingAccounts(this.chart.data() ?? []));
  protected readonly controls = computed(() => new Set((this.chart.data() ?? []).filter((a) => a.is_control).map((a) => a.id)));
  private readonly equityId = computed(() => (this.chart.data() ?? []).find((a) => a.roles?.includes('opening_equity'))?.id ?? null);
  protected readonly date = signal(today());
  protected readonly memo = signal('');
  protected readonly lines = signal<JournalFormLine[]>([blank(), blank()]);
  protected readonly totals = computed(() => journalTotals(this.lines()));
  protected readonly balanced = computed(() => dec(this.totals().diff).eq(0));
  protected readonly saving = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  private key = newIdempotencyKey();

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Post the entry', handler: () => this.save() }]);
    this.load();
  }

  protected load(): void {
    this.chart.run(this.api.chart(false));
  }

  protected searchFor(accountId: string): (q: string) => Observable<PartyRef[]> {
    const a = (this.chart.data() ?? []).find((x) => x.id === accountId);
    return partySide(a) === 'vendor' ? this.lookups.searchVendors : this.lookups.searchCustomers;
  }

  protected patch(i: number, change: Partial<JournalFormLine>): void {
    this.lines.update((ls) => ls.map((l, j) => (j === i ? { ...l, ...change } : l)));
    this.problem.set(null);
  }

  protected add(): void {
    this.lines.update((ls) => [...ls, blank()]);
  }

  protected remove(i: number): void {
    this.lines.update((ls) => ls.filter((_, j) => j !== i));
  }

  protected save(): void {
    if (this.saving() || !this.chart.data()) return;
    const v = { date: this.date(), memo: this.memo(), lines: this.lines(), opening: this.opening() };
    const msg = journalProblem(v, this.controls());
    this.problem.set(msg);
    this.saveError.set(null);
    if (msg) return;
    this.saving.set(true);
    this.api.postJournal(journalBody(v, this.equityId()), this.key).subscribe({
      next: (j) => {
        this.saving.set(false);
        this.key = newIdempotencyKey();
        this.toast.success(`${this.opening() ? 'Opening balances' : 'Journal'} ${j.doc_no} posted`);
        void this.router.navigate(['/accounts/journals', j.id]);
      },
      error: (e: unknown) => {
        this.saving.set(false);
        this.saveError.set(toProblem(e));
      },
    });
  }
}
