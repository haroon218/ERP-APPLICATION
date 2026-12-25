import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, InputComponent, PageHeaderComponent, SkeletonComponent, TabsComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec, formatMoney, percent, sum, toFixed } from '../../shared/util/decimal';
import { csvName, saveText } from '../../shared/util/download';
import { loadState, today } from '../../shared/util/load';
import { printTable } from '../reports/print-table';
import { Aging, AgingRow, LedgerApi } from './ledger.api';
import { Sheet, sheetCsv, sheetPrint } from './sheet';
import { LINKS } from '../reports/link-style';

const BUCKETS: { key: 'not_due' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus'; label: string }[] = [
  { key: 'not_due', label: 'Not due' },
  { key: 'd1_30', label: '1 to 30 days' },
  { key: 'd31_60', label: '31 to 60' },
  { key: 'd61_90', label: '61 to 90' },
  { key: 'd90_plus', label: 'Over 90' },
];

/** What is past its due date: everything but the first bucket. */
export function overdue(r: Pick<AgingRow, 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus'>): string {
  return toFixed(sum([r.d1_30, r.d31_60, r.d61_90, r.d90_plus]), 2);
}

/** Accounts → Who owes what: open balances of customers and vendors by how late they are, against the ledger. */
@Component({
  selector: 'erp-aging-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, InputComponent, PageHeaderComponent, SkeletonComponent, TabsComponent],
  template: `
    <erp-page-header title="Balances by age" subtitle="What customers owe and what is owed to vendors, by how late it is">
      <button erp-button type="button" [disabled]="!rows().length" (click)="print()"><erp-icon name="print" [size]="16" /> Print</button>
      <button erp-button type="button" [disabled]="!rows().length" (click)="download()"><erp-icon name="download" [size]="16" /> Download</button>
    </erp-page-header>
    @if (tabs.length > 1) {
      <erp-tabs [tabs]="tabs" [active]="side()" (activeChange)="go($event)" />
    }
    @if (data.data(); as d) {
      <div class="kpis">
        <div><b>{{ d.totals.total | money }}</b><span>{{ side() === 'ar' ? 'Owed to us' : 'We owe' }} · {{ d.items.length }} {{ d.items.length === 1 ? 'name' : 'names' }}</span></div>
        <div [class.bad]="late() !== '0.00'"><b>{{ late() | money }}</b><span>Late · {{ latePct() }}% of the total</span></div>
        <div [class.bad]="!zero(d.totals.d90_plus)"><b>{{ d.totals.d90_plus | money }}</b><span>Over 90 days late</span></div>
        <div [class.good]="zero(d.totals.difference)" [class.bad]="!zero(d.totals.difference)"><b>{{ zero(d.totals.difference) ? 'Agrees' : (d.totals.difference | money) }}</b><span>{{ zero(d.totals.difference) ? 'With the ledger, ' : 'Off the ledger, ' }}{{ d.totals.gl_balance | money }}</span></div>
      </div>
    }
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="q" placeholder="Name, code or phone" ariaLabel="Search names" />
        <span class="muted">As of</span>
        <erp-input class="day" type="date" [(value)]="asOf" ariaLabel="As of" />
        <div class="seg end" role="group" aria-label="Which balances">
          <button type="button" [attr.aria-pressed]="!lateOnly()" (click)="lateOnly.set(false)">Everyone</button>
          <button type="button" [attr.aria-pressed]="lateOnly()" (click)="lateOnly.set(true)">Late only</button>
        </div>
      </div>
      @if (data.error(); as err) {
        <erp-error-state [problem]="err" (retry)="load()" />
      } @else if (!data.data()) {
        <div class="pad"><erp-skeleton [lines]="8" height="28px" /></div>
      } @else if (!rows().length) {
        <erp-empty-state [title]="q() || lateOnly() ? 'Nobody matches' : side() === 'ar' ? 'Nobody owes anything' : 'Nothing is owed to vendors'" [message]="q() || lateOnly() ? 'Clear the search or show everyone.' : 'Unpaid invoices and bills show here with how late they are.'" />
      } @else {
        <div class="scroll">
          <table class="erp-table" aria-label="Balances by age">
            <thead>
              <tr>
                <th>{{ side() === 'ar' ? 'Customer' : 'Vendor' }}</th>
                @for (b of buckets; track b.key) {
                  <th class="num">{{ b.label }}</th>
                }
                <th class="num">Paid ahead</th>
                <th class="num">Balance</th>
                <th>Oldest due</th>
              </tr>
            </thead>
            <tbody>
              @for (r of rows(); track r.party_id) {
                <tr>
                  <td>
                    <a [routerLink]="link(r)">{{ r.name }}</a>
                    <small>{{ r.phone || r.code }}</small>
                  </td>
                  @for (b of buckets; track b.key) {
                    <td class="num" [class.late]="b.key !== 'not_due' && !zero(r[b.key])" [class.nil]="zero(r[b.key])">{{ zero(r[b.key]) ? '–' : (r[b.key] | money) }}</td>
                  }
                  <td class="num" [class.nil]="zero(r.credits)">{{ zero(r.credits) ? '–' : (r.credits | money) }}</td>
                  <td class="num"><strong>{{ r.total | money }}</strong></td>
                  <td>{{ day(r.oldest_due) }}</td>
                </tr>
              }
            </tbody>
            @if (!q() && !lateOnly()) {
              <tfoot>
                <tr>
                  <th>Total</th>
                  @for (b of buckets; track b.key) {
                    <th class="num">{{ data.data()!.totals[b.key] | money }}</th>
                  }
                  <th class="num">{{ data.data()!.totals.credits | money }}</th>
                  <th class="num">{{ data.data()!.totals.total | money }}</th>
                  <th></th>
                </tr>
              </tfoot>
            }
          </table>
        </div>
      }
    </erp-card>
  `,
  styles: [
    LINKS,
    `
    .day {
      width: 150px;
    }
    .pad {
      padding: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    table {
      min-width: 900px;
    }
    td small {
      display: block;
      color: var(--text-muted);
      font-size: 12px;
    }
    .late {
      color: var(--danger);
    }
    .nil {
      color: var(--text-disabled);
    }
  `,
  ],
})
export class AgingPage {
  private readonly api = inject(LedgerApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly buckets = BUCKETS;

  /** Query parameter: ar (customers) or ap (vendors). */
  readonly sideParam = input<string | undefined>(undefined, { alias: 'side' });
  protected readonly tabs = [{ id: 'ar', label: 'Customers owe us' }, ...(this.auth.can('reports.acct.view') ? [{ id: 'ap', label: 'We owe vendors' }] : [])];
  protected readonly side = computed<'ar' | 'ap'>(() => (this.sideParam() === 'ap' && this.tabs.length > 1 ? 'ap' : 'ar'));

  protected readonly asOf = signal(today());
  protected readonly q = signal('');
  protected readonly lateOnly = signal(false);
  protected readonly data = loadState<Aging>();
  protected readonly late = computed(() => (this.data.data() ? overdue(this.data.data()!.totals) : '0.00'));
  protected readonly latePct = computed(() => (this.data.data() && !this.zero(this.data.data()!.totals.total) ? percent(this.late(), this.data.data()!.totals.total, 0) : '0'));
  protected readonly rows = computed(() => {
    const s = this.q().trim().toLowerCase();
    return (this.data.data()?.items ?? [])
      .filter((r) => (!s || [r.name, r.code, r.phone ?? ''].some((v) => v.toLowerCase().includes(s))) && (!this.lateOnly() || !this.zero(overdue(r))))
      .sort((a, b) => dec(overdue(b)).cmp(dec(overdue(a))) || dec(b.total).cmp(dec(a.total)));
  });

  constructor() {
    effect(() => {
      this.side();
      this.asOf();
      this.ctx.companyId();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    if (!this.asOf()) return;
    this.data.set(null);
    this.data.run(this.api.aging(this.side(), this.asOf()));
  }

  protected go(side: string): void {
    void this.router.navigate([], { queryParams: { side } });
  }

  protected zero(v: string): boolean {
    return dec(v).eq(0);
  }

  protected day(s: string | null): string {
    return dateOnly(s);
  }

  /** A customer opens on the khata when lending is in use, otherwise on the record. */
  protected link(r: AgingRow): string[] {
    if (this.side() === 'ap') return ['/parties/vendors', r.party_id];
    return this.auth.can('reports.credit.view') || this.auth.can('acct.receipt.view') ? ['/credit/customers', r.party_id] : ['/parties/customers', r.party_id];
  }

  private sheet(): Sheet {
    return {
      label: 'Balances by age',
      columns: [{ label: this.side() === 'ar' ? 'Customer' : 'Vendor' }, ...BUCKETS.map((b) => ({ label: b.label, num: true })), { label: 'Paid ahead', num: true }, { label: 'Balance', num: true }],
      rows: this.rows().map((r) => ({ kind: 'line', cells: [r.name, ...BUCKETS.map((b) => r[b.key]), r.credits, r.total] })),
    };
  }

  private title(): string {
    return this.side() === 'ar' ? 'Customers owe, by age' : 'Owed to vendors, by age';
  }

  protected download(): void {
    saveText(csvName(this.title(), this.asOf()), sheetCsv([this.sheet()]));
  }

  protected print(): void {
    const total = formatMoney(sum(this.rows().map((r) => r.total)));
    printTable(sheetPrint([this.sheet()], this.title(), `As of ${this.asOf()} · total ${total}`, this.ctx.company()?.name ?? ''));
  }
}
