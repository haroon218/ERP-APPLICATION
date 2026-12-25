import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ContextStore } from '../../core/context/context.store';
import { BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, IconComponent, PageHeaderComponent, SkeletonComponent, TabsComponent } from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';
import { monthRange } from '../../shared/util/dates';
import { csvName, saveText } from '../../shared/util/download';
import { loadState, today } from '../../shared/util/load';
import { Sheet, SheetComponent, SheetRow, sheetCsv, sheetPrint } from '../accounts/sheet';
import { PeriodPickerComponent } from '../accounts/period-picker';
import { LINKS } from './link-style';
import { printTable } from './print-table';
import { Consolidated, ReportsApi } from './reports.api';

const SECTIONS: Record<string, string> = { asset: 'Assets', liability: 'Liabilities', equity: 'Equity', income: 'Income', expense: 'Expenses' };
const RESULTS = new Set(['net_profit', 'gross_profit', 'sales_profit', 'assets', 'liabilities']);

/** The figures of several companies side by side, grouped as the server groups them, with their sum when there are two or more. */
export function companySheet(r: Consolidated): Sheet {
  const many = r.companies.length > 1;
  const rows: SheetRow[] = [];
  let section = '';
  for (const x of r.rows) {
    if (x.section && x.section !== section) {
      section = x.section;
      rows.push({ kind: 'head', cells: [SECTIONS[section] ?? section] });
    }
    rows.push({ kind: RESULTS.has(x.key) ? 'sub' : 'line', count: x.key === 'items_in_stock' || /(^|_)(count|receipts|invoices|orders)$/.test(x.key), cells: [x.label, ...x.values, ...(many ? [x.total] : [])] });
  }
  return { label: 'Companies', columns: [{ label: '' }, ...r.companies.map((c) => ({ label: c.name, num: true })), ...(many ? [{ label: 'All together', num: true }] : [])], rows };
}

/** Group reports: profit, position and the day-to-day figures of every company the person may see, next to each other. */
@Component({
  selector: 'erp-companies-report-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, IconComponent, PageHeaderComponent, SkeletonComponent, TabsComponent, PeriodPickerComponent, SheetComponent],
  template: `
    <erp-page-header title="Group reports" subtitle="Your companies side by side, and all together">
      @if (state.data()) {
        <button erp-button type="button" (click)="print()"><erp-icon name="print" [size]="16" /> Print</button>
        <button erp-button type="button" (click)="download()"><erp-icon name="download" [size]="16" /> Download</button>
      }
    </erp-page-header>
    <erp-tabs [tabs]="tabs" [active]="kind()" (activeChange)="kind.set($any($event))" />

    @if (kind() === 'financial' && tiles().length) {
      <div class="kpis">
        @for (t of tiles(); track t.label) {
          <div [class.bad]="t.bad"><b>{{ t.value }}</b><span>{{ t.label }}</span></div>
        }
      </div>
    }
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-period-picker [(from)]="from" [(to)]="to" />
        @if (companies().length > 1) {
          <span class="picks">
            @for (c of companies(); track c.id) {
              <button type="button" class="pick" [attr.aria-pressed]="!off().includes(c.id)" (click)="toggle(c.id)">{{ c.name }}</button>
            }
          </span>
        }
        @if (state.data()?.checks?.length) {
          <span class="end"><erp-badge [tone]="agrees() ? 'success' : 'danger'">{{ agrees() ? 'Agrees with the ledgers' : 'Does not agree with the ledgers' }}</erp-badge></span>
        }
      </div>
      @if (state.error(); as err) {
        <erp-error-state [problem]="err" (retry)="load()" />
      } @else if (!sheet()) {
        <div class="pad"><erp-skeleton [lines]="8" height="24px" /></div>
      } @else {
        <erp-sheet [sheet]="sheet()!" />
      }
    </erp-card>
  `,
  styles: [
    LINKS,
    `
    .pad {
      padding: var(--sp-4);
    }
    .picks {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .pick {
      padding: 4px 12px;
      border: 1px solid var(--border);
      border-radius: 999px;
      background: var(--surface);
      color: var(--text-muted);
      font: inherit;
      font-size: 13px;
      cursor: pointer;
    }
    .pick[aria-pressed='true'] {
      border-color: var(--brand-500);
      color: var(--brand-500);
      font-weight: 500;
    }
  `,
  ],
})
export class CompaniesReportPage {
  private readonly api = inject(ReportsApi);
  private readonly ctx = inject(ContextStore);
  protected readonly tabs = [
    { id: 'financial', label: 'Money' },
    { id: 'operations', label: 'Sales and stock' },
    { id: 'trial_balance', label: 'Trial balance' },
  ];
  protected readonly kind = signal<'financial' | 'operations' | 'trial_balance'>('financial');
  protected readonly from = signal(monthRange(today()).from);
  protected readonly to = signal(today());
  protected readonly state = loadState<Consolidated>();
  protected readonly companies = this.ctx.companies;
  /** Companies left out. */
  protected readonly off = signal<string[]>([]);
  protected readonly sheet = computed(() => (this.state.data() ? companySheet(this.state.data()!) : null));
  protected readonly agrees = computed(() => (this.state.data()?.checks ?? []).every((c) => c.ok));
  protected readonly tiles = computed(() =>
    ['sales', 'net_profit', 'cash_bank', 'receivable', 'payable'].flatMap((k) => {
      const r = this.state.data()?.rows.find((x) => x.key === k);
      return r?.total ? [{ label: r.label, value: formatMoney(r.total), bad: k === 'net_profit' && dec(r.total).lt(0) }] : [];
    }),
  );

  constructor() {
    effect(() => {
      this.ctx.companyId();
      this.kind();
      this.from();
      this.to();
      this.off();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    if (!this.from() || !this.to()) return;
    const on = this.companies().filter((c) => !this.off().includes(c.id));
    const k = this.kind();
    this.state.run(this.api.consolidated(k === 'operations' ? k : 'financial', { from: this.from(), to: this.to(), companies: this.off().length ? on.map((c) => c.id).join(',') : null, view: k === 'trial_balance' ? k : null }));
  }

  protected toggle(id: string): void {
    const next = this.off().includes(id) ? this.off().filter((x) => x !== id) : [...this.off(), id];
    if (next.length < this.companies().length) this.off.set(next);
  }

  protected print(): void {
    printTable(sheetPrint([this.sheet()!], 'Group report', `${this.from()} to ${this.to()}`, ''));
  }

  protected download(): void {
    saveText(csvName(`group ${this.kind()}`, this.to()), sheetCsv([this.sheet()!]));
  }
}
