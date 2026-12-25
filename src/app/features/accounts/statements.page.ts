import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, InputComponent, PageHeaderComponent, SkeletonComponent, TabsComponent } from '../../shared/ui';
import { addDays } from '../../shared/util/dates';
import { dec, percent } from '../../shared/util/decimal';
import { csvName, saveText } from '../../shared/util/download';
import { loadState, today } from '../../shared/util/load';
import { printTable } from '../reports/print-table';
import { accountCode, accountSearch, accountText } from './account-pick';
import { AccountRow, BalanceSheet, CashBook, GeneralLedger, LedgerApi, ProfitLoss, TrialBalance } from './ledger.api';
import { PeriodPickerComponent } from './period-picker';
import { Sheet, SheetComponent, sheetCsv, sheetPrint } from './sheet';
import { balanceSheets, cashBookSheet, ledgerSheet, previousPeriod, profitLossSheet, trialBalanceSheet } from './statement-sheets';
import { LINKS } from '../reports/link-style';

type Tab = 'pl' | 'bs' | 'tb' | 'gl' | 'cash';

/** The first day of the year a date falls in (a calendar-year default for the from date). */
export function yearStart(d: string): string {
  return `${d.slice(0, 4)}-01-01`;
}

/**
 * Accounts → Financial statements: profit and loss, balance sheet, trial balance, the ledger of one
 * account and the cash and bank book. Each reads the posted journals; every account line opens its
 * ledger for the same dates. Profit and loss and the balance sheet compare with the period before.
 */
@Component({
  selector: 'erp-statements-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, InputComponent, PageHeaderComponent, SkeletonComponent, TabsComponent, PeriodPickerComponent, SheetComponent],
  template: `
    <erp-page-header title="Financial statements" subtitle="From the posted journals, for the dates you choose">
      <button erp-button type="button" [disabled]="!sheets().length" (click)="print()"><erp-icon name="print" [size]="16" /> Print</button>
      <button erp-button type="button" [disabled]="!sheets().length" (click)="download()"><erp-icon name="download" [size]="16" /> Download</button>
    </erp-page-header>
    <erp-tabs [tabs]="tabs" [active]="tab()" (activeChange)="go($any($event))" />

    @if (kpis().length) {
      <div class="kpis">
        @for (k of kpis(); track k.label) {
          <div [class.bad]="k.bad" [class.good]="k.good"><b>{{ k.value | money }}</b><span>{{ k.label }}</span></div>
        }
      </div>
    }
    <erp-card [flush]="true">
      <div class="toolbar">
        @if (tab() === 'gl') {
          <erp-autocomplete class="acct" [search]="search" [display]="accountText" [detail]="accountCode" [selected]="picked()" (picked)="account.set($event.id)" placeholder="Account: type its name or code" ariaLabel="Ledger account" />
        }
        @if (tab() === 'bs') {
          <span class="muted">As of</span>
          <erp-input class="day" type="date" [(value)]="to" ariaLabel="To date" />
        } @else {
          <erp-period-picker [(from)]="from" [(to)]="to" />
        }
        @if (tab() === 'pl' || tab() === 'bs') {
          <label class="cmp end">
            <button type="button" class="sw" role="switch" [attr.aria-checked]="compare()" aria-label="Compare with the period before" (click)="compare.set(!compare())"><i></i></button>
            Compare with {{ prevText() }}
          </label>
        }
        @if (tab() === 'tb' && tb.data(); as d) {
          <span class="end"><erp-badge [tone]="d.balanced ? 'success' : 'danger'">{{ d.balanced ? 'Balanced' : 'Not balanced' }}</erp-badge></span>
        }
        @if (tab() === 'bs' && bs.data() && !bs.data()!.balanced) {
          <erp-badge tone="danger">Out by {{ bs.data()!.difference | money }}</erp-badge>
        }
      </div>
      @if (tab() === 'gl' && !account()) {
        <erp-empty-state title="Choose an account" message="Type its name or code above, or open one from the trial balance or any statement." />
      } @else if (state().error(); as err) {
        <erp-error-state [problem]="err" (retry)="run()" />
      } @else if (state().loading() || !sheets().length) {
        <div class="pad"><erp-skeleton [lines]="10" height="26px" /></div>
      } @else {
        <div [class.two]="sheets().length > 1 && !compare()">
          @for (s of sheets(); track s.label) {
            <erp-sheet [sheet]="s" />
          }
        </div>
        @if (tab() === 'gl' && gl.data()?.truncated) {
          <p class="more muted">Showing the first {{ gl.data()!.items.length }} postings. Choose a shorter period to see the rest.</p>
        }
      }
    </erp-card>
  `,
  styles: [
    LINKS,
    `
    .pad {
      padding: var(--sp-4);
    }
    .acct {
      flex: 0 1 320px;
    }
    .day {
      width: 150px;
    }
    .cmp {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      color: var(--text-muted);
    }
    .two {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .two > :last-child {
      border-inline-start: 1px solid var(--border);
    }
    .more {
      margin: 0;
      padding: 10px 16px;
      font-size: 13px;
    }
    @media (max-width: 1000px) {
      .two {
        grid-template-columns: minmax(0, 1fr);
      }
      .two > :last-child {
        border: 0;
      }
    }
  `,
  ],
})
export class StatementsPage {
  private readonly api = inject(LedgerApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  protected readonly accountText = accountText;
  protected readonly accountCode = accountCode;

  /** Query parameters: which statement, its dates and the account of the ledger. */
  readonly tabParam = input<string | undefined>(undefined, { alias: 'tab' });
  readonly accountParam = input<string | undefined>(undefined, { alias: 'account' });
  readonly fromParam = input<string | undefined>(undefined, { alias: 'from' });
  readonly toParam = input<string | undefined>(undefined, { alias: 'to' });

  protected readonly tabs = [
    { id: 'pl', label: 'Profit and loss' },
    { id: 'bs', label: 'Balance sheet' },
    { id: 'tb', label: 'Trial balance' },
    { id: 'gl', label: 'General ledger' },
    { id: 'cash', label: 'Cash and bank book' },
  ];
  protected readonly tab = computed<Tab>(() => (this.tabs.some((t) => t.id === this.tabParam()) ? (this.tabParam() as Tab) : 'pl'));
  protected readonly from = signal(yearStart(today()));
  protected readonly to = signal(today());
  protected readonly compare = signal(false);
  protected readonly account = signal<string | null>(null);
  private readonly period = computed(() => ({ from: this.from(), to: this.to() }));
  private readonly before = computed(() => (this.from() && this.to() ? previousPeriod(this.period()) : null));
  /** The balance sheet looks back to the end of the month before. */
  private readonly beforeDay = computed(() => (this.to() ? addDays(`${this.to().slice(0, 7)}-01`, -1) : ''));
  protected readonly prevText = computed(() => (this.tab() === 'bs' ? this.beforeDay() : this.before() ? `${this.before()!.from} to ${this.before()!.to}` : ''));

  private readonly chart = loadState<AccountRow[]>([]);
  private readonly accounts = computed(() => (this.chart.data() ?? []).filter((a) => !a.is_group));
  protected readonly search = accountSearch(() => this.accounts());
  protected readonly picked = computed(() => this.accounts().find((a) => a.id === this.account()) ?? null);

  protected readonly tb = loadState<TrialBalance>();
  protected readonly pl = loadState<ProfitLoss>();
  protected readonly bs = loadState<BalanceSheet>();
  protected readonly gl = loadState<GeneralLedger>();
  protected readonly cash = loadState<CashBook>();
  private readonly plOld = loadState<ProfitLoss>();
  private readonly bsOld = loadState<BalanceSheet>();
  protected readonly state = computed(() => ({ tb: this.tb, pl: this.pl, bs: this.bs, gl: this.gl, cash: this.cash })[this.tab()]);

  protected readonly sheets = computed<Sheet[]>(() => {
    const p = this.period();
    switch (this.tab()) {
      case 'pl': {
        const d = this.pl.data();
        return d ? [profitLossSheet(d, p, this.compare() ? this.plOld.data() : null, 'Period before')] : [];
      }
      case 'bs': {
        const d = this.bs.data();
        return d ? balanceSheets(d, p.to, this.compare() ? this.bsOld.data() : null, this.beforeDay()) : [];
      }
      case 'tb':
        return this.tb.data() ? [trialBalanceSheet(this.tb.data()!, p)] : [];
      case 'gl':
        return this.account() && this.gl.data() ? [ledgerSheet(this.gl.data()!)] : [];
      case 'cash':
        return this.cash.data() ? [cashBookSheet(this.cash.data()!, p)] : [];
    }
  });

  protected readonly kpis = computed<{ label: string; value: string; bad?: boolean; good?: boolean }[]>(() => {
    const pl = this.pl.data();
    const bs = this.bs.data();
    if (this.tab() === 'pl' && pl) {
      const loss = dec(pl.net_profit).lt(0);
      const of = (v: string): string => (dec(pl.net_sales).eq(0) ? '' : ` · ${percent(v, pl.net_sales, 1)}% of sales`);
      return [
        { label: 'Net sales', value: pl.net_sales },
        { label: `Gross profit${of(pl.gross_profit)}`, value: pl.gross_profit },
        { label: 'Running costs and losses', value: pl.expenses },
        { label: `${loss ? 'Net loss' : 'Net profit'}${of(pl.net_profit)}`, value: pl.net_profit, bad: loss, good: !loss },
      ];
    }
    if (this.tab() === 'bs' && bs) {
      return [
        { label: 'What the business has', value: bs.total_assets },
        { label: 'What it owes', value: bs.total_liabilities },
        { label: "Owners' share", value: bs.total_equity, bad: dec(bs.total_equity).lt(0) },
        { label: 'Profit of this year', value: bs.profit_for_year, bad: dec(bs.profit_for_year).lt(0) },
      ];
    }
    return [];
  });

  constructor() {
    this.chart.run(this.api.chart());
    effect(() => {
      const [a, f, t] = [this.accountParam(), this.fromParam(), this.toParam()];
      untracked(() => {
        if (a) this.account.set(a);
        if (f) this.from.set(f);
        if (t) this.to.set(t);
      });
    });
    effect(() => {
      this.tab();
      this.from();
      this.to();
      this.account();
      this.compare();
      this.ctx.companyId();
      untracked(() => this.run());
    });
  }

  /** The dates go along in the address, so the back button and a copied link show the same statement. */
  protected go(t: Tab): void {
    void this.router.navigate([], { queryParams: { tab: t, from: this.from(), to: this.to() }, queryParamsHandling: 'merge' });
  }

  protected run(): void {
    const [from, to] = [this.from(), this.to()];
    if (!to || (this.tab() !== 'bs' && !from)) return;
    switch (this.tab()) {
      case 'tb':
        return this.tb.run(this.api.trialBalance(to, from));
      case 'pl': {
        const b = this.before();
        if (this.compare() && b) this.plOld.run(this.api.profitLoss(b.from, b.to));
        return this.pl.run(this.api.profitLoss(from, to));
      }
      case 'bs':
        if (this.compare()) this.bsOld.run(this.api.balanceSheet(this.beforeDay()));
        return this.bs.run(this.api.balanceSheet(to));
      case 'gl':
        if (this.account()) this.gl.run(this.api.generalLedger(this.account()!, from, to));
        return;
      case 'cash':
        return this.cash.run(this.api.cashBook(from, to));
    }
  }

  private title(): string {
    const t = this.tabs.find((x) => x.id === this.tab())!.label;
    return this.tab() === 'gl' && this.gl.data() ? `${t}: ${this.gl.data()!.account.name}` : t;
  }

  protected download(): void {
    saveText(csvName(this.title(), this.to()), sheetCsv(this.sheets()));
    this.toast.success('File saved', 'Opens in Excel and other spreadsheets.');
  }

  protected print(): void {
    printTable(sheetPrint(this.sheets(), this.title(), this.tab() === 'bs' ? `As of ${this.to()}` : `${this.from()} to ${this.to()}`, this.ctx.company()?.name ?? ''));
  }
}
