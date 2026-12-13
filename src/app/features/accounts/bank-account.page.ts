import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, TabsComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { formatMoney } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { AccountRow, BankAccount, BankRegister, LedgerApi, Reconciliation, StatementLineRow, matchCandidates, postingAccounts } from './ledger.api';

/**
 * One cash or bank account: its register (every movement with a running balance) and, for a bank,
 * reconciliation against the bank's statement: import the CSV, match lines (automatically, or one by
 * one), post bank charges and profit straight from a statement line, and see the difference fall to zero.
 */
@Component({
  selector: 'erp-bank-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, TabsComponent],
  template: `
    <erp-page-header [title]="acc()?.name ?? 'Account'" [subtitle]="acc() ? 'Balance in the books ' + money(acc()!.balance) : ''">
      <a erp-button routerLink="/accounts/bank">All accounts</a>
    </erp-page-header>
    <erp-tabs [tabs]="tabs" [active]="tab()" (activeChange)="tab.set($any($event))" />

    @if (tab() === 'register') {
      <erp-card>
        <div class="bar">
          <erp-form-field label="From"><erp-input type="date" [(value)]="from" ariaLabel="From date" /></erp-form-field>
          <erp-form-field label="To"><erp-input type="date" [(value)]="to" ariaLabel="To date" /></erp-form-field>
        </div>
        @if (reg.error(); as err) {
          <erp-error-state [problem]="err" (retry)="loadRegister()" />
        } @else if (reg.loading() || !reg.data()) {
          <erp-skeleton [lines]="6" height="28px" />
        } @else {
          @let d = reg.data()!;
          <table class="erp-table" aria-label="Register">
            <thead><tr><th>Date</th><th>Journal</th><th>Note</th><th>From / to</th><th>Cheque</th><th class="num">Money in</th><th class="num">Money out</th><th class="num">Balance</th><th>Bank</th></tr></thead>
            <tbody>
              <tr class="sub"><td colspan="7">Opening balance</td><td class="num">{{ d.opening_balance | money }}</td><td></td></tr>
              @for (r of d.items; track r.line_id) {
                <tr>
                  <td>{{ day(r.date) }}</td>
                  <td><a [routerLink]="['/accounts/journals', r.journal_id]">{{ r.doc_no }}</a></td>
                  <td>{{ r.memo }}</td>
                  <td>{{ r.party_name ?? '' }}</td>
                  <td>{{ r.cheque_no }}</td>
                  <td class="num">{{ r.debit === '0' ? '' : (r.debit | money) }}</td>
                  <td class="num">{{ r.credit === '0' ? '' : (r.credit | money) }}</td>
                  <td class="num">{{ r.balance | money }}</td>
                  <td>@if (r.cleared) {<erp-badge tone="success">Cleared</erp-badge>}</td>
                </tr>
              }
            </tbody>
            <tfoot><tr><th colspan="5">Closing balance</th><th class="num">{{ d.period_debit | money }}</th><th class="num">{{ d.period_credit | money }}</th><th class="num">{{ d.closing_balance | money }}</th><th></th></tr></tfoot>
          </table>
        }
      </erp-card>
    } @else {
      <erp-card title="Bank statement">
        <div class="bar">
          <erp-form-field label="Statement up to"><erp-input type="date" [(value)]="asOf" ariaLabel="Reconcile as of" /></erp-form-field>
          @if (canImport) {
            <erp-form-field label="Dates in the file">
              <erp-select [options]="dateFormats" [value]="dateFormat()" (valueChange)="dateFormat.set($event ?? '')" ariaLabel="Date format" />
            </erp-form-field>
            <erp-form-field label="Statement file (CSV)" hint="The CSV your bank's internet banking exports.">
              <input type="file" accept=".csv,text/csv" (change)="upload($any($event.target))" aria-label="Statement file" />
            </erp-form-field>
            <div class="go"><button erp-button type="button" [loading]="busy()" (click)="autoMatch()">Match automatically</button></div>
          }
        </div>
        @if (rec.error(); as err) {
          <erp-error-state [problem]="err" (retry)="loadRec()" />
        } @else if (rec.loading() || !rec.data()) {
          <erp-skeleton [lines]="6" height="28px" />
        } @else {
          @let r = rec.data()!;
          <div class="two">
            <table class="erp-table" aria-label="Bank side">
              <tbody>
                <tr><td>Balance as per bank statement</td><td class="num">{{ r.statement_balance | money }}</td></tr>
                <tr><td>Add: deposits not yet in the bank</td><td class="num">{{ r.deposits_in_transit | money }}</td></tr>
                <tr><td>Less: cheques not yet presented</td><td class="num">{{ r.outstanding_payments | money }}</td></tr>
              </tbody>
              <tfoot><tr><th>Adjusted bank balance</th><th class="num">{{ r.adjusted_bank_balance | money }}</th></tr></tfoot>
            </table>
            <table class="erp-table" aria-label="Book side">
              <tbody>
                <tr><td>Balance as per books</td><td class="num">{{ r.book_balance | money }}</td></tr>
                <tr><td>Add: money in not yet entered</td><td class="num">{{ r.unrecorded_receipts | money }}</td></tr>
                <tr><td>Less: charges not yet entered</td><td class="num">{{ r.unrecorded_payments | money }}</td></tr>
              </tbody>
              <tfoot><tr><th>Adjusted book balance</th><th class="num">{{ r.adjusted_book_balance | money }}</th></tr></tfoot>
            </table>
          </div>
          <p class="state">
            @if (r.reconciled) {
              <erp-badge tone="success">Reconciled</erp-badge>
            } @else {
              <erp-badge tone="warning">Difference {{ r.difference | money }}</erp-badge>
            }
          </p>
        }
      </erp-card>
      @if (rec.data(); as r) {
        <erp-card title="Statement lines not matched" [flush]="true">
          @if (!r.unmatched_statement_lines.length) {
            <p class="muted pad">Every imported line is matched.</p>
          } @else {
            <table class="erp-table" aria-label="Unmatched statement lines">
              <thead><tr><th>Date</th><th>Description</th><th>Reference</th><th class="num">Amount</th><th>Match to the books</th><th>Or post it to</th></tr></thead>
              <tbody>
                @for (s of r.unmatched_statement_lines; track s.id) {
                  <tr>
                    <td>{{ day(s.txn_date) }}</td>
                    <td>{{ s.description }}</td>
                    <td>{{ s.reference }}</td>
                    <td class="num">{{ s.amount | money }}</td>
                    <td>
                      @if (candidates(s).length) {
                        <erp-select [options]="candidates(s)" [value]="null" (valueChange)="match(s, $event)" [compact]="true" placeholder="Pick the entry" [ariaLabel]="'Match ' + s.description" />
                      } @else {
                        <span class="muted">No entry of this amount</span>
                      }
                    </td>
                    <td>
                      @if (canPost) {
                        <erp-select [options]="accounts()" [value]="null" (valueChange)="post(s, $event)" [compact]="true" placeholder="Bank charges, profit…" [ariaLabel]="'Post ' + s.description" />
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </erp-card>
        <erp-card title="Entries in the books not on the statement yet" [flush]="true">
          @if (!r.uncleared_book_lines.length) {
            <p class="muted pad">Nothing outstanding.</p>
          } @else {
            <table class="erp-table" aria-label="Uncleared book lines">
              <thead><tr><th>Date</th><th>Journal</th><th>Note</th><th class="num">Amount</th></tr></thead>
              <tbody>
                @for (b of r.uncleared_book_lines; track b.line_id) {
                  <tr><td>{{ day(b.date) }}</td><td><a [routerLink]="['/accounts/journals', b.journal_id]">{{ b.doc_no }}</a></td><td>{{ b.memo }}</td><td class="num">{{ b.amount | money }}</td></tr>
                }
              </tbody>
            </table>
          }
        </erp-card>
      }
    }
  `,
  styles: `
    .bar {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-4);
      align-items: flex-end;
      margin-bottom: var(--sp-4);
    }
    .go {
      padding-bottom: 22px;
    }
    .two {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-5);
    }
    .sub td {
      font-weight: 500;
    }
    .state {
      margin: var(--sp-3) 0 0;
    }
    .pad {
      padding: var(--sp-3);
      margin: 0;
    }
  `,
})
export class BankAccountPage {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canImport = this.auth.can('acct.bank_reconciliation.create');
  protected readonly canPost = this.auth.can('acct.bank_reconciliation.post');

  readonly id = input.required<string>();

  protected readonly tabs = [
    { id: 'register', label: 'Register' },
    { id: 'reconcile', label: 'Reconcile with the bank' },
  ];
  protected readonly tab = signal<'register' | 'reconcile'>('register');
  protected readonly dateFormats = [
    { value: '', label: 'Detect' },
    { value: 'DD/MM/YYYY', label: '31/01/2027' },
    { value: 'YYYY-MM-DD', label: '2027-01-31' },
    { value: 'MM/DD/YYYY', label: '01/31/2027' },
    { value: 'DD-MON-YYYY', label: '31-Jan-2027' },
  ];
  protected readonly dateFormat = signal('');
  protected readonly from = signal(`${today().slice(0, 7)}-01`);
  protected readonly to = signal(today());
  protected readonly asOf = signal(today());
  protected readonly busy = signal(false);
  protected readonly acc = signal<BankAccount | null>(null);
  protected readonly reg = loadState<BankRegister>();
  protected readonly rec = loadState<Reconciliation>();
  private readonly chart = loadState<AccountRow[]>([]);
  protected readonly accounts = computed(() => postingAccounts((this.chart.data() ?? []).filter((a) => a.type === 'expense' || a.type === 'income')));

  constructor() {
    this.chart.run(this.api.chart(false));
    effect(() => {
      const id = this.id();
      untracked(() => this.api.banks().subscribe({ next: (all) => this.acc.set(all.find((a) => a.id === id) ?? null), error: () => undefined }));
    });
    effect(() => {
      this.id();
      this.from();
      this.to();
      if (this.tab() === 'register') untracked(() => this.loadRegister());
    });
    effect(() => {
      this.id();
      this.asOf();
      if (this.tab() === 'reconcile') untracked(() => this.loadRec());
    });
  }

  protected loadRegister(): void {
    this.reg.run(this.api.register(this.id(), this.from(), this.to()));
  }

  protected loadRec(): void {
    this.rec.run(this.api.reconciliation(this.id(), this.asOf()));
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected day(s: string | null): string {
    return dateOnly(s);
  }

  protected candidates(s: StatementLineRow): { value: string; label: string }[] {
    return matchCandidates(s, this.rec.data()?.uncleared_book_lines ?? []).map((b) => ({ value: b.line_id, label: `${dateOnly(b.date)} · ${b.doc_no}${b.memo ? ' · ' + b.memo : ''}` }));
  }

  protected upload(el: HTMLInputElement): void {
    const file = el.files?.[0];
    if (!file) return;
    this.busy.set(true);
    file.text().then((csv) =>
      this.api.importStatement(this.id(), file.name, csv, this.dateFormat()).subscribe({
        next: (r) => {
          this.busy.set(false);
          el.value = '';
          this.toast.success(`${r.lines} lines imported`, `${r.matched} matched${r.duplicates ? `, ${r.duplicates} already imported` : ''}`);
          this.loadRec();
        },
        error: (e: unknown) => {
          this.busy.set(false);
          this.toast.problem(toProblem(e));
        },
      }),
    );
  }

  protected autoMatch(): void {
    this.busy.set(true);
    this.api.autoMatch(this.id()).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.toast.success(`${r.matched} lines matched`);
        this.loadRec();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }

  protected match(s: StatementLineRow, lineId: string | null): void {
    if (!lineId) return;
    this.api.match(s.id, lineId).subscribe({ next: () => this.loadRec(), error: (e: unknown) => this.toast.problem(toProblem(e)) });
  }

  protected post(s: StatementLineRow, accountId: string | null): void {
    if (!accountId) return;
    this.api.postStatementLine(s.id, accountId, s.description).subscribe({
      next: () => {
        this.toast.success('Posted and matched');
        this.loadRec();
      },
      error: (e: unknown) => this.toast.problem(toProblem(e)),
    });
  }
}
