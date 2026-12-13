import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, TabsComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec, toFixed } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { AccountRow, BalanceSheet, CashBook, GeneralLedger, LedgerApi, ProfitLoss, Section, TrialBalance, postingAccounts } from './ledger.api';

type Tab = 'tb' | 'pl' | 'bs' | 'gl' | 'cash';

/** The first day of the year a date falls in (a calendar-year default for the from date). */
export function yearStart(d: string): string {
  return `${d.slice(0, 4)}-01-01`;
}

/**
 * Accounts → Financial statements: trial balance, profit and loss, balance sheet, the ledger of one
 * account and the cash and bank book. Each reads the posted journals as of the dates chosen.
 */
@Component({
  selector: 'erp-statements-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, TabsComponent],
  template: `
    <erp-page-header title="Financial statements" subtitle="From the posted journals, for the dates you choose" />
    <erp-tabs [tabs]="tabs" [active]="tab()" (activeChange)="go($any($event))" />
    <erp-card>
      <div class="bar">
        @if (tab() === 'pl' || tab() === 'gl' || tab() === 'cash') {
          <erp-form-field label="From"><erp-input type="date" [(value)]="from" ariaLabel="From date" /></erp-form-field>
        }
        <erp-form-field [label]="tab() === 'tb' || tab() === 'bs' ? 'As of' : 'To'"><erp-input type="date" [(value)]="to" ariaLabel="To date" /></erp-form-field>
        @if (tab() === 'gl') {
          <erp-form-field label="Account"><erp-select [options]="accounts()" [value]="account()" (valueChange)="account.set($event)" placeholder="Choose an account" ariaLabel="Ledger account" /></erp-form-field>
        }
      </div>

      @if (state().error(); as err) {
        <erp-error-state [problem]="err" (retry)="run()" />
      } @else if (state().loading()) {
        <erp-skeleton [lines]="8" height="28px" />
      } @else {
        @switch (tab()) {
          @case ('tb') {
            @if (tb.data(); as d) {
              <table class="erp-table" aria-label="Trial balance">
                <thead><tr><th>Code</th><th>Account</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
                <tbody>
                  @for (r of d.rows; track r.account_id) {
                    <tr>
                      <td>{{ r.code }}</td>
                      <td><a [routerLink]="[]" [queryParams]="{ tab: 'gl', account: r.account_id }">{{ r.name }}</a></td>
                      <td class="num">{{ r.closing_debit === '0' ? '' : (r.closing_debit | money) }}</td>
                      <td class="num">{{ r.closing_credit === '0' ? '' : (r.closing_credit | money) }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot><tr><th colspan="2">{{ d.balanced ? 'Balanced' : 'Not balanced' }}</th><th class="num">{{ d.totals.closing_debit | money }}</th><th class="num">{{ d.totals.closing_credit | money }}</th></tr></tfoot>
              </table>
            }
          }
          @case ('pl') {
            @if (pl.data(); as d) {
              <table class="erp-table stmt" aria-label="Profit and loss">
                <tbody>
                  @for (s of d.sections; track s.key) {
                    <tr class="head"><th colspan="2">{{ s.title }}</th></tr>
                    @for (l of s.lines; track $index) {
                      <tr><td>{{ l.name }} <span class="muted">{{ l.code }}</span></td><td class="num">{{ l.amount | money }}</td></tr>
                    }
                    <tr class="sub"><td>Total {{ s.title.toLowerCase() }}</td><td class="num">{{ s.total | money }}</td></tr>
                  }
                </tbody>
                <tfoot>
                  <tr><th>Net sales</th><th class="num">{{ d.net_sales | money }}</th></tr>
                  <tr><th>Gross profit</th><th class="num">{{ d.gross_profit | money }}</th></tr>
                  <tr class="total"><th>{{ isLoss(d.net_profit) ? 'Net loss' : 'Net profit' }}</th><th class="num">{{ d.net_profit | money }}</th></tr>
                </tfoot>
              </table>
            }
          }
          @case ('bs') {
            @if (bs.data(); as d) {
              <div class="two">
                <table class="erp-table stmt" aria-label="Assets">
                  <tbody>
                    @for (s of d.assets; track s.key) {
                      <tr class="head"><th colspan="2">{{ s.title }}</th></tr>
                      @for (l of s.lines; track $index) {
                        <tr><td>{{ l.name }} <span class="muted">{{ l.code }}</span></td><td class="num">{{ l.amount | money }}</td></tr>
                      }
                      <tr class="sub"><td>Total {{ s.title.toLowerCase() }}</td><td class="num">{{ s.total | money }}</td></tr>
                    }
                  </tbody>
                  <tfoot><tr class="total"><th>Total assets</th><th class="num">{{ d.total_assets | money }}</th></tr></tfoot>
                </table>
                <table class="erp-table stmt" aria-label="Liabilities and equity">
                  <tbody>
                    @for (s of liabEquity(d); track s.key) {
                      <tr class="head"><th colspan="2">{{ s.title }}</th></tr>
                      @for (l of s.lines; track $index) {
                        <tr><td>{{ l.name }} <span class="muted">{{ l.code }}</span></td><td class="num">{{ l.amount | money }}</td></tr>
                      }
                      <tr class="sub"><td>Total {{ s.title.toLowerCase() }}</td><td class="num">{{ s.total | money }}</td></tr>
                    }
                  </tbody>
                  <tfoot><tr class="total"><th>Total liabilities and equity</th><th class="num">{{ sumLE(d) | money }}</th></tr></tfoot>
                </table>
              </div>
              @if (!d.balanced) {
                <p class="bad">Out by {{ d.difference | money }}.</p>
              }
            }
          }
          @case ('gl') {
            @if (!account()) {
              <p class="muted">Choose an account, or click one in the trial balance.</p>
            } @else if (gl.data(); as d) {
              <table class="erp-table" aria-label="General ledger">
                <thead><tr><th>Date</th><th>Journal</th><th>Note</th><th>Customer or vendor</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>
                <tbody>
                  <tr class="sub"><td colspan="6">Opening balance</td><td class="num">{{ d.opening_balance | money }}</td></tr>
                  @for (r of d.items; track r.line_id) {
                    <tr>
                      <td>{{ day(r.date) }}</td>
                      <td><a [routerLink]="['/accounts/journals', r.journal_id]">{{ r.doc_no }}</a></td>
                      <td>{{ r.memo }}</td>
                      <td>{{ r.party_name ?? '' }}</td>
                      <td class="num">{{ r.debit === '0' ? '' : (r.debit | money) }}</td>
                      <td class="num">{{ r.credit === '0' ? '' : (r.credit | money) }}</td>
                      <td class="num">{{ r.balance | money }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot><tr><th colspan="4">Closing balance</th><th class="num">{{ d.period_debit | money }}</th><th class="num">{{ d.period_credit | money }}</th><th class="num">{{ d.closing_balance | money }}</th></tr></tfoot>
              </table>
              @if (d.truncated) {
                <p class="muted">Showing the first {{ d.items.length }} lines; narrow the dates to see the rest.</p>
              }
            }
          }
          @case ('cash') {
            @if (cash.data(); as d) {
              <table class="erp-table" aria-label="Cash and bank book">
                <thead><tr><th>Account</th><th class="num">Opening</th><th class="num">Money in</th><th class="num">Money out</th><th class="num">Closing</th></tr></thead>
                <tbody>
                  @for (a of d.accounts; track a.account.id) {
                    <tr>
                      <td><a [routerLink]="[]" [queryParams]="{ tab: 'gl', account: a.account.id }">{{ a.account.name }}</a> <span class="muted">{{ a.kind }}</span></td>
                      <td class="num">{{ a.opening_balance | money }}</td>
                      <td class="num">{{ a.period_debit | money }}</td>
                      <td class="num">{{ a.period_credit | money }}</td>
                      <td class="num">{{ a.closing_balance | money }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot><tr><th>All cash and bank</th><th class="num">{{ d.opening | money }}</th><th class="num">{{ d.receipts | money }}</th><th class="num">{{ d.payments | money }}</th><th class="num">{{ d.closing | money }}</th></tr></tfoot>
              </table>
            }
          }
        }
      }
    </erp-card>

  `,
  styles: `
    .bar {
      display: flex;
      gap: var(--sp-4);
      flex-wrap: wrap;
      margin-bottom: var(--sp-4);
    }
    .bar erp-form-field {
      min-width: 170px;
    }
    .stmt .head th {
      text-align: left;
      background: var(--surface-2, transparent);
      padding-top: var(--sp-3);
    }
    .stmt td:first-child {
      padding-left: var(--sp-5);
    }
    .sub td {
      font-weight: 500;
      border-top: 1px solid var(--border);
    }
    .total th {
      font-size: 15px;
      border-top: 2px solid var(--text);
    }
    .two {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-5);
      align-items: start;
    }
    @media (max-width: 1000px) {
      .two {
        grid-template-columns: 1fr;
      }
    }
    .bad {
      color: var(--danger);
    }
  `,
})
export class StatementsPage {
  private readonly api = inject(LedgerApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);

  /** Query parameters: which statement, and the account of the ledger. */
  readonly tabParam = input<string | undefined>(undefined, { alias: 'tab' });
  readonly accountParam = input<string | undefined>(undefined, { alias: 'account' });

  protected readonly tabs = [
    { id: 'tb', label: 'Trial balance' },
    { id: 'pl', label: 'Profit and loss' },
    { id: 'bs', label: 'Balance sheet' },
    { id: 'gl', label: 'General ledger' },
    { id: 'cash', label: 'Cash and bank book' },
  ];
  protected readonly tab = computed<Tab>(() => (this.tabs.some((t) => t.id === this.tabParam()) ? (this.tabParam() as Tab) : 'tb'));
  protected readonly from = signal(yearStart(today()));
  protected readonly to = signal(today());
  protected readonly account = signal<string | null>(null);
  protected readonly chart = loadState<AccountRow[]>([]);
  protected readonly accounts = computed(() => postingAccounts(this.chart.data() ?? []));

  protected readonly tb = loadState<TrialBalance>();
  protected readonly pl = loadState<ProfitLoss>();
  protected readonly bs = loadState<BalanceSheet>();
  protected readonly gl = loadState<GeneralLedger>();
  protected readonly cash = loadState<CashBook>();
  protected readonly state = computed(() => ({ tb: this.tb, pl: this.pl, bs: this.bs, gl: this.gl, cash: this.cash })[this.tab()]);

  constructor() {
    this.chart.run(this.api.chart(false));
    effect(() => {
      const a = this.accountParam();
      if (a) untracked(() => this.account.set(a));
    });
    effect(() => {
      this.tab();
      this.from();
      this.to();
      this.account();
      this.ctx.companyId();
      untracked(() => this.run());
    });
  }

  protected go(t: Tab): void {
    void this.router.navigate([], { queryParams: { tab: t }, queryParamsHandling: 'merge' });
  }

  protected run(): void {
    switch (this.tab()) {
      case 'tb':
        return this.tb.run(this.api.trialBalance(this.to()));
      case 'pl':
        return this.pl.run(this.api.profitLoss(this.from(), this.to()));
      case 'bs':
        return this.bs.run(this.api.balanceSheet(this.to()));
      case 'gl':
        if (this.account()) this.gl.run(this.api.generalLedger(this.account()!, this.from(), this.to()));
        return;
      case 'cash':
        return this.cash.run(this.api.cashBook(this.from(), this.to()));
    }
  }

  protected isLoss(v: string): boolean {
    return v.startsWith('-');
  }

  protected liabEquity(d: BalanceSheet): Section[] {
    return [...d.liabilities, d.equity];
  }

  protected sumLE(d: BalanceSheet): string {
    return toFixed(dec(d.total_liabilities).plus(dec(d.total_equity)), 2);
  }

  protected day(s: string | null): string {
    return dateOnly(s);
  }
}
