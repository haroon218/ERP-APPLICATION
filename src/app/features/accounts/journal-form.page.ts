import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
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
  FormActionsComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dec, toFixed } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { accountCode, accountSearch, accountText } from './account-pick';
import { AccountRow, JournalFormLine, LedgerApi, journalBody, journalProblem, journalTotals } from './ledger.api';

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
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, ErrorStateComponent, FormActionsComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent],
  template: `
    <erp-page-header
      [title]="opening() ? 'Opening balances' : 'New journal entry'"
      [subtitle]="opening() ? 'What the business had, was owed and owed on the day it starts in the system' : 'Move amounts between accounts; debits must equal credits'"
      back="/accounts/journals"
      backLabel="Journal entries"
    />

    @if (chart.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!chart.data()) {
      <erp-card><erp-skeleton [lines]="5" height="36px" /></erp-card>
    } @else {
      <div class="doc-stack form">
        <erp-problem-note [problem]="submit.problem()" />
        @if (opening()) {
          <div class="note note-info">
            <strong>Enter each balance once</strong>
            <span>Cash in hand and in each bank, what each customer owes (Receivables, then the customer), what you owe each vendor (Payables, then the vendor), loans and assets.</span>
            <span>Stock goes in through Stock → Opening stock, so every item has its quantity and cost. Whatever does not balance goes to Opening Balance Equity.</span>
          </div>
        }
        <erp-card>
          <div class="head">
            <erp-form-field label="Date" [required]="true" [hint]="opening() ? 'Usually the day before you start.' : ''">
              <erp-input type="date" [(value)]="date" ariaLabel="Date" />
            </erp-form-field>
            <erp-form-field label="Note">
              <erp-input [(value)]="memo" [placeholder]="opening() ? 'Balances brought forward' : 'Why the entry is made'" ariaLabel="Note" />
            </erp-form-field>
          </div>
        </erp-card>

        <erp-card [title]="opening() ? 'Balances' : 'Lines'" subtitle="Type an account's code or name. Enter moves on; a new line starts after the last." [flush]="true">
          <div class="scroll" #grid>
            <table class="erp-table lines">
              <thead>
                <tr>
                  <th>Account</th>
                  <th class="who">Customer or vendor</th>
                  <th>Note</th>
                  <th class="num amt">{{ opening() ? 'Have / owed to us' : 'Debit' }}</th>
                  <th class="num amt">{{ opening() ? 'We owe' : 'Credit' }}</th>
                  <th class="act"><span class="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody>
                @for (l of lines(); track l.key; let i = $index) {
                  <tr [attr.data-row]="i" (keydown.control.delete)="remove(i)">
                    <td>
                      <erp-autocomplete [search]="searchAccounts" [display]="accountText" [detail]="accountCode" [selected]="accountOf(l)" (selectedChange)="setAccount(i, $event)" (picked)="picked(grid, i, $event)" [compact]="true" placeholder="Account" [ariaLabel]="'Account line ' + (i + 1)" />
                    </td>
                    <td>
                      @if (l.account_id && controls().has(l.account_id)) {
                        <erp-autocomplete [search]="searchFor(l.account_id)" [display]="partyLabel" [detail]="partyDetail" [selected]="l.party" (selectedChange)="patch(i, { party: $event })" (picked)="focus(grid, i, 'Note')" [compact]="true" placeholder="Who" [ariaLabel]="'Party line ' + (i + 1)" />
                      } @else {
                        <span class="na" aria-hidden="true">–</span>
                      }
                    </td>
                    <td><erp-input [value]="l.memo" (valueChange)="patch(i, { memo: $event })" [compact]="true" (keydown.enter)="focus(grid, i, 'Debit')" [ariaLabel]="'Note line ' + (i + 1)" /></td>
                    <td class="amt"><erp-decimal-input [value]="l.debit" (valueChange)="patch(i, { debit: $event })" (enter)="l.debit ? nextLine(grid, i) : focus(grid, i, 'Credit')" [precision]="2" [compact]="true" [ariaLabel]="'Debit line ' + (i + 1)" /></td>
                    <td class="amt"><erp-decimal-input [value]="l.credit" (valueChange)="patch(i, { credit: $event })" (enter)="nextLine(grid, i)" [precision]="2" [compact]="true" [ariaLabel]="'Credit line ' + (i + 1)" /></td>
                    <td class="act">
                      <button erp-button variant="ghost" size="sm" type="button" (click)="remove(i)" [attr.aria-label]="'Remove line ' + (i + 1)" title="Remove (Ctrl Delete)"><erp-icon name="x" [size]="15" /></button>
                    </td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr>
                  <th colspan="3">Total</th>
                  <th class="num">{{ totals().debit | money }}</th>
                  <th class="num">{{ totals().credit | money }}</th>
                  <th></th>
                </tr>
              </tfoot>
            </table>
          </div>
          <div class="under">
            <button erp-button size="sm" type="button" (click)="add()">Add line</button>
            @if (!entered()) {
              <span class="muted">{{ opening() ? 'Enter what you have and what you owe' : 'Every debit needs a credit' }}</span>
            } @else if (balanced()) {
              <span class="ok"><erp-icon name="check" [size]="16" /> Balanced</span>
            } @else if (opening()) {
              <span class="muted">{{ gap() | money }} goes to Opening Balance Equity</span>
            } @else {
              <span class="bad">{{ short() }} side is short by {{ gap() | money }}</span>
              @if (canFill()) {
                <button erp-button size="sm" type="button" (click)="fill()">Put it on the last line</button>
              }
            }
          </div>
        </erp-card>
        @if (problem(); as msg) {
          <div class="note note-danger" role="alert">{{ msg }}</div>
        }
        <erp-form-actions>
          <span form-info>Debit <strong>{{ totals().debit | money }}</strong> · Credit <strong>{{ totals().credit | money }}</strong></span>
          <a erp-button routerLink="/accounts/journals">Cancel</a>
          <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">{{ opening() ? 'Post opening balances' : 'Post journal entry' }} <kbd>Ctrl S</kbd></button>
        </erp-form-actions>
      </div>
    }
  `,
  styles: `
    .form {
      max-width: 1160px;
    }
    .head {
      display: grid;
      grid-template-columns: 180px minmax(0, 1fr);
      gap: var(--sp-4);
    }
    @media (max-width: 560px) {
      .head {
        grid-template-columns: minmax(0, 1fr);
      }
    }
    .scroll {
      overflow-x: auto;
    }
    .lines {
      min-width: 860px;
    }
    .lines td {
      padding: var(--sp-1) var(--sp-2);
    }
    .who {
      width: 21%;
    }
    .amt {
      width: 150px;
    }
    .act {
      width: 44px;
    }
    .na {
      padding-inline-start: 10px;
      color: var(--text-disabled);
    }
    .under {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--sp-3);
      padding: 10px 14px;
      font-size: 13px;
    }
    .under button:first-child {
      margin-inline-end: auto;
    }
    .ok {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: var(--success);
    }
    .bad {
      color: var(--danger);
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
  protected readonly accountText = accountText;
  protected readonly accountCode = accountCode;

  /** Route data: the opening balances screen. */
  readonly opening = input(false);

  protected readonly chart = loadState<AccountRow[]>();
  private readonly accounts = computed(() => (this.chart.data() ?? []).filter((a) => a.is_active && !a.is_group));
  protected readonly searchAccounts = accountSearch(() => this.accounts());
  protected readonly controls = computed(() => new Set(this.accounts().filter((a) => a.is_control).map((a) => a.id)));
  private readonly equityId = computed(() => this.accounts().find((a) => a.roles?.includes('opening_equity'))?.id ?? null);
  protected readonly date = signal(today());
  protected readonly memo = signal('');
  protected readonly lines = signal<JournalFormLine[]>([blank(), blank()]);
  protected readonly totals = computed(() => journalTotals(this.lines()));
  protected readonly balanced = computed(() => dec(this.totals().diff).eq(0));
  protected readonly entered = computed(() => this.lines().some((l) => l.debit || l.credit));
  protected readonly gap = computed(() => toFixed(dec(this.totals().diff).abs(), 2));
  protected readonly short = computed(() => (dec(this.totals().diff).gt(0) ? 'Credit' : 'Debit'));
  /** The last line can take the difference when it has no amount yet. */
  protected readonly canFill = computed(() => {
    const l = this.lines().at(-1);
    return !!l && !l.debit && !l.credit;
  });
  protected readonly problem = signal<string | null>(null);
  protected readonly submit = submitState();

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Post the entry', handler: () => this.save() }]);
    this.load();
  }

  protected load(): void {
    this.chart.run(this.api.chart(false));
  }

  protected accountOf(l: JournalFormLine): AccountRow | null {
    return this.accounts().find((a) => a.id === l.account_id) ?? null;
  }

  protected searchFor(accountId: string): (q: string) => Observable<PartyRef[]> {
    return partySide(this.accounts().find((x) => x.id === accountId)) === 'vendor' ? this.lookups.searchVendors : this.lookups.searchCustomers;
  }

  protected setAccount(i: number, a: AccountRow | null): void {
    this.patch(i, { account_id: a?.id ?? null, party: null });
  }

  protected picked(grid: HTMLElement, i: number, a: AccountRow): void {
    this.focus(grid, i, this.controls().has(a.id) ? 'Party' : 'Note');
  }

  /** Moves to a cell of a line by the start of its label. */
  protected focus(grid: HTMLElement, i: number, cell: string): void {
    setTimeout(() => grid.querySelector<HTMLElement>(`[data-row="${i}"] input[aria-label^="${cell}"]`)?.focus());
  }

  protected nextLine(grid: HTMLElement, i: number): void {
    if (i === this.lines().length - 1) this.add();
    this.focus(grid, i + 1, 'Account');
  }

  protected patch(i: number, change: Partial<JournalFormLine>): void {
    this.lines.update((ls) => ls.map((l, j) => (j === i ? { ...l, ...change } : l)));
    this.problem.set(null);
  }

  protected add(): void {
    this.lines.update((ls) => [...ls, blank()]);
  }

  protected remove(i: number): void {
    this.lines.update((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : [blank()]));
  }

  protected fill(): void {
    this.patch(this.lines().length - 1, this.short() === 'Credit' ? { credit: this.gap() } : { debit: this.gap() });
  }

  protected save(): void {
    if (this.submit.saving() || !this.chart.data()) return;
    const v = { date: this.date(), memo: this.memo(), lines: this.lines(), opening: this.opening() };
    const msg = journalProblem(v, this.controls());
    this.problem.set(msg);
    if (msg) return;
    this.submit.run(
      (key) => this.api.postJournal(journalBody(v, this.equityId()), key),
      (j) => {
        this.toast.success(`${this.opening() ? 'Opening balances' : 'Journal'} ${j.doc_no} posted`);
        void this.router.navigate(['/accounts/journals', j.id]);
      },
    );
  }
}
