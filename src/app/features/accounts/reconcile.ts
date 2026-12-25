import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, IconComponent, InputComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { accountCode, accountSearch, accountText } from './account-pick';
import { AccountRow, LedgerApi, RecBookLine, Reconciliation, StatementLineRow, matchCandidates } from './ledger.api';
import { LINKS } from '../reports/link-style';

/** Book entries for the matching list: with a bank line picked, the ones it could be come first. */
export function rankBook(book: RecBookLine[], line: StatementLineRow | null): { line: RecBookLine; fits: boolean }[] {
  if (!line) return book.map((b) => ({ line: b, fits: false }));
  const fits = matchCandidates(line, book);
  return [...fits.map((b) => ({ line: b, fits: true })), ...book.filter((b) => !fits.includes(b)).map((b) => ({ line: b, fits: false }))];
}

/**
 * Reconciliation of a bank account: import the bank's statement, then pair each line of it with the
 * entry in the books. A line the books do not have yet (charges, profit) is posted from here. The two
 * adjusted balances meet when everything is explained.
 */
@Component({
  selector: 'erp-reconcile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, IconComponent, InputComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent],
  template: `
    @if (rec.data(); as r) {
      <div class="kpis">
        <div><b>{{ r.statement_balance | money }}</b><span>Bank statement says</span></div>
        <div><b>{{ r.book_balance | money }}</b><span>The books say</span></div>
        <div [class.warn]="r.unmatched_statement_lines.length"><b>{{ r.unmatched_statement_lines.length }}</b><span>Statement lines to explain</span></div>
        @if (noStatement()) {
          <div><b>Not started</b><span>Import the first statement</span></div>
        } @else {
          <div [class.good]="r.reconciled && !r.unmatched_statement_lines.length" [class.bad]="!r.reconciled"><b>{{ r.reconciled ? (r.unmatched_statement_lines.length ? 'Explained' : 'Reconciled') : (r.difference | money) }}</b><span>{{ !r.reconciled ? 'Still unexplained' : r.unmatched_statement_lines.length ? 'Both sides agree once the open lines are entered' : 'Both sides agree' }}</span></div>
        }
      </div>
    }
    <div class="bar">
      <span class="muted">Statement up to</span>
      <erp-input class="day" type="date" [(value)]="asOf" ariaLabel="Reconcile as of" />
      <span class="grow"></span>
      @if (canMatch) {
        <button erp-button type="button" [loading]="busy()" [disabled]="!rec.data()?.unmatched_statement_lines?.length" (click)="auto()">Match automatically</button>
      }
      @if (canImport) {
        <button erp-button variant="primary" type="button" (click)="openImport()"><erp-icon name="upload" [size]="16" /> Import statement</button>
      }
    </div>
    @if (rec.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!rec.data()) {
      <erp-card><erp-skeleton [lines]="8" height="28px" /></erp-card>
    } @else {
      @let r = rec.data()!;
      <div class="two">
        <erp-card title="On the statement, not matched" [subtitle]="r.unmatched_statement_lines.length ? 'Choose a line, then its entry in the books' : ''" [flush]="true">
          @for (s of r.unmatched_statement_lines; track s.id) {
            <button type="button" class="row" [class.on]="sel()?.id === s.id" [attr.aria-pressed]="sel()?.id === s.id" (click)="pick(s)">
              <span class="what"><b>{{ s.description || 'No description' }}</b><small>{{ day(s.txn_date) }}{{ s.reference ? ' · ' + s.reference : '' }}</small></span>
              <span class="amt" [class.out]="s.amount.startsWith('-')">{{ s.amount | money }}</span>
            </button>
            @if (sel()?.id === s.id && canPost) {
              <div class="post">
                <p class="muted">Not in the books yet? Post it now, for example as bank charges.</p>
                <erp-autocomplete [search]="searchAccounts" [display]="accountText" [detail]="accountCode" [(selected)]="account" placeholder="Bank charges, profit, rent…" [ariaLabel]="'Post ' + s.description" />
                <button erp-button size="sm" type="button" [disabled]="!account()" [loading]="busy()" (click)="post(s)">Post and match</button>
              </div>
            }
          } @empty {
            <erp-empty-state [title]="noStatement() ? 'No statement imported yet' : 'Every statement line is matched'" [message]="noStatement() ? 'Download the CSV from your bank and import it here. Lines that agree with the books are matched for you.' : canImport ? 'Import the next statement when the bank sends it.' : ''" />
          }
        </erp-card>
        <erp-card title="In the books, not on the statement" [subtitle]="sel() ? 'Entries of the same amount come first' : ''" [flush]="true">
          @for (b of book(); track b.line.line_id) {
            <div class="row" [class.fits]="b.fits" [class.dim]="sel() && !b.fits">
              <span class="what">
                <b><a [routerLink]="['/accounts/journals', b.line.journal_id]">{{ b.line.doc_no }}</a> {{ b.line.memo }}</b>
                <small>{{ day(b.line.date) }}</small>
              </span>
              <span class="amt" [class.out]="b.line.amount.startsWith('-')">{{ b.line.amount | money }}</span>
              @if (b.fits && canMatch) {
                <button erp-button size="sm" variant="primary" type="button" [loading]="busy()" (click)="match(b.line)">Match</button>
              }
            </div>
          } @empty {
            <erp-empty-state title="Nothing outstanding" message="Every entry in the books is on the bank statement." />
          }
        </erp-card>
      </div>
      <erp-card title="Reconciliation statement" class="end">
        <div class="two">
          <dl class="totals">
            <dt>Balance as per bank statement</dt><dd>{{ r.statement_balance | money }}</dd>
            <dt>Add deposits not yet in the bank</dt><dd>{{ r.deposits_in_transit | money }}</dd>
            <dt>Less cheques not yet presented</dt><dd>{{ r.outstanding_payments | money }}</dd>
            <dt class="grand">Adjusted bank balance</dt><dd class="grand">{{ r.adjusted_bank_balance | money }}</dd>
          </dl>
          <dl class="totals">
            <dt>Balance as per books</dt><dd>{{ r.book_balance | money }}</dd>
            <dt>Add money in not yet entered</dt><dd>{{ r.unrecorded_receipts | money }}</dd>
            <dt>Less charges not yet entered</dt><dd>{{ r.unrecorded_payments | money }}</dd>
            <dt class="grand">Adjusted book balance</dt><dd class="grand">{{ r.adjusted_book_balance | money }}</dd>
          </dl>
        </div>
      </erp-card>
    }

    <erp-dialog title="Import a bank statement" [(visible)]="importing" width="520px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Statement file (CSV)" [required]="true" hint="The CSV your bank's internet banking exports. Lines already imported are skipped.">
          <input class="file" type="file" accept=".csv,text/csv" (change)="choose($any($event.target).files?.[0] ?? null)" aria-label="Statement file" />
        </erp-form-field>
        <erp-form-field label="Dates in the file look like">
          <erp-select [options]="dateFormats" [value]="dateFormat()" (valueChange)="dateFormat.set($event ?? '')" ariaLabel="Date format" />
        </erp-form-field>
        <erp-form-field label="Closing balance" hint="Only if the file has no balance column.">
          <erp-decimal-input [(value)]="closing" [precision]="2" [allowNegative]="true" ariaLabel="Closing balance" />
        </erp-form-field>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="importing.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [disabled]="!file()" [loading]="submit.saving()" (click)="upload()">Import and match</button>
      </div>
    </erp-dialog>
  `,
  styles: [
    LINKS,
    `
    .bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      margin-block-end: var(--sp-4);
    }
    .day {
      width: 150px;
    }
    .grow {
      flex: 1;
    }
    .two {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: var(--sp-4);
      align-items: start;
    }
    .end {
      display: block;
      margin-block-start: var(--sp-4);
    }
    @media (max-width: 960px) {
      .two {
        grid-template-columns: minmax(0, 1fr);
      }
    }
    .row {
      display: flex;
      align-items: center;
      gap: var(--sp-3);
      width: 100%;
      padding: 10px 16px;
      border: 0;
      border-block-end: 1px solid var(--border);
      background: none;
      color: inherit;
      font: inherit;
      text-align: start;
    }
    button.row {
      cursor: pointer;
    }
    button.row:hover {
      background: var(--surface-2);
    }
    .row.on {
      background: var(--brand-50);
      box-shadow: inset 3px 0 0 var(--brand-500);
    }
    .what {
      flex: 1;
      min-width: 0;
      display: grid;
    }
    .what b {
      font-weight: 550;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    small {
      color: var(--text-muted);
      font-size: 12.5px;
    }
    .amt {
      font-variant-numeric: tabular-nums;
      font-weight: 550;
    }
    .amt.out {
      color: var(--danger);
    }
    .dim {
      opacity: 0.5;
    }
    .post {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      gap: 8px;
      padding: 10px 16px 14px;
      border-block-end: 1px solid var(--border);
      background: var(--brand-50);
    }
    .post p {
      grid-column: 1 / -1;
      margin: 0;
      font-size: 13px;
    }
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    .file {
      width: 100%;
      font: inherit;
      font-size: 13px;
    }
  `,
  ],
})
export class ReconcileComponent {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly accountText = accountText;
  protected readonly accountCode = accountCode;
  protected readonly canImport = this.auth.can('acct.bank_reconciliation.create');
  protected readonly canMatch = this.auth.can('acct.bank_reconciliation.edit');
  protected readonly canPost = this.auth.can('acct.bank_reconciliation.post');

  readonly id = input.required<string>();
  /** A posting changed the balance of the account. */
  readonly changed = output<void>();

  protected readonly asOf = signal(today());
  protected readonly rec = loadState<Reconciliation>();
  /** Nothing from the bank to compare with: an agreeing difference would mean nothing. */
  protected readonly noStatement = computed(() => {
    const r = this.rec.data();
    return !!r && !r.statement_reported_balance && !r.unmatched_statement_lines.length && dec(r.statement_balance).eq(0);
  });
  protected readonly busy = signal(false);
  protected readonly sel = signal<StatementLineRow | null>(null);
  protected readonly account = signal<AccountRow | null>(null);
  protected readonly book = computed(() => rankBook(this.rec.data()?.uncleared_book_lines ?? [], this.sel()));
  private readonly chart = loadState<AccountRow[]>([]);
  /** Charges and profit first: that is what a statement has and the books do not. */
  private readonly accounts = computed(() => {
    const score = (a: AccountRow): number => (a.roles?.includes('bank_charges') ? 0 : a.type === 'expense' ? 1 : a.type === 'income' ? 2 : 3);
    return (this.chart.data() ?? []).filter((a) => a.is_active && !a.is_group && !a.is_control).sort((a, b) => score(a) - score(b));
  });
  protected readonly searchAccounts = accountSearch(() => this.accounts());

  protected readonly importing = signal(false);
  protected readonly submit = submitState();
  protected readonly file = signal<File | null>(null);
  protected readonly dateFormat = signal('');
  protected readonly closing = signal('');
  protected readonly dateFormats = [
    { value: '', label: 'Find out from the file' },
    { value: 'DD/MM/YYYY', label: '31/01/2027' },
    { value: 'YYYY-MM-DD', label: '2027-01-31' },
    { value: 'MM/DD/YYYY', label: '01/31/2027' },
    { value: 'DD-MON-YYYY', label: '31-Jan-2027' },
  ];

  constructor() {
    if (this.canPost) this.chart.run(this.api.chart(false));
    effect(() => {
      this.id();
      this.asOf();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    if (!this.asOf()) return;
    this.rec.run(this.api.reconciliation(this.id(), this.asOf()), () => {
      this.sel.set(null);
      this.account.set(null);
    });
  }

  protected day(s: string | null): string {
    return dateOnly(s);
  }

  protected pick(s: StatementLineRow): void {
    const same = this.sel()?.id === s.id;
    this.sel.set(same ? null : s);
    // Money taken by the bank without an entry is nearly always its charges.
    const charges = this.accounts().find((a) => a.roles?.includes('bank_charges')) ?? null;
    const none = !matchCandidates(s, this.rec.data()?.uncleared_book_lines ?? []).length;
    this.account.set(!same && none && dec(s.amount).lt(0) ? charges : null);
  }

  protected openImport(): void {
    this.file.set(null);
    this.closing.set('');
    this.submit.reset();
    this.importing.set(true);
  }

  protected choose(f: File | null): void {
    this.file.set(f);
  }

  protected upload(): void {
    const file = this.file();
    if (!file) return;
    void file.text().then((csv) =>
      this.submit.run(
        () => this.api.importStatement(this.id(), file.name, csv, this.dateFormat(), this.closing()),
        (r) => {
          this.importing.set(false);
          this.toast.success(`${r.lines} ${r.lines === 1 ? 'line' : 'lines'} imported`, `${r.matched} matched${r.duplicates ? `, ${r.duplicates} already imported` : ''}`);
          this.load();
        },
      ),
    );
  }

  protected auto(): void {
    this.act(this.api.autoMatch(this.id()), (r) => (r.matched ? `${r.matched} lines matched` : 'No more lines match by themselves'));
  }

  protected match(b: RecBookLine): void {
    this.act(this.api.match(this.sel()!.id, b.line_id), () => 'Matched');
  }

  protected post(s: StatementLineRow): void {
    this.act(this.api.postStatementLine(s.id, this.account()!.id, s.description), () => {
      this.changed.emit();
      return 'Posted and matched';
    });
  }

  private act<T>(call: import('rxjs').Observable<T>, done: (r: T) => string): void {
    if (this.busy()) return;
    this.busy.set(true);
    call.subscribe({
      next: (r) => {
        this.busy.set(false);
        this.toast.success(done(r));
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }
}
