import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, PageHeaderComponent, SkeletonComponent, TabsComponent } from '../../shared/ui';
import { dateOnly, monthRange } from '../../shared/util/dates';
import { loadState, today } from '../../shared/util/load';
import { printTable } from '../reports/print-table';
import { BankFormComponent, moneyKind } from './bank-form';
import { BankAccount, BankRegister, LedgerApi } from './ledger.api';
import { PeriodPickerComponent } from './period-picker';
import { ReconcileComponent } from './reconcile';
import { sheetPrint } from './sheet';
import { StatementLinesComponent } from './statement-lines';
import { LINKS } from '../reports/link-style';

type Tab = 'register' | 'reconcile' | 'lines';

/**
 * One cash or bank account: its register (every movement with a running balance) and, for a bank or a
 * wallet, reconciliation against the bank's statement and the statement lines imported so far.
 */
@Component({
  selector: 'erp-bank-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, PageHeaderComponent, SkeletonComponent, TabsComponent, BankFormComponent, PeriodPickerComponent, ReconcileComponent, StatementLinesComponent],
  template: `
    <erp-page-header [title]="acc.data()?.name ?? 'Account'" [subtitle]="about()" back="/accounts/bank" backLabel="Bank and cash">
      @if (acc.data(); as a) {
        <erp-badge header-badge tone="neutral">{{ kind(a.kind) }}</erp-badge>
      }
      @if (acc.data() && canEdit) {
        <button erp-button type="button" (click)="form.set(true)">Change details</button>
      }
    </erp-page-header>
    @if (acc.error(); as err) {
      <erp-error-state [problem]="err" (retry)="loadAccount()" />
    } @else {
      @if (tabs().length > 1) {
        <erp-tabs [tabs]="tabs()" [active]="tab()" (activeChange)="go($event)" />
      }
      @switch (tab()) {
        @case ('reconcile') {
          <erp-reconcile [id]="id()" (changed)="loadAccount()" />
        }
        @case ('lines') {
          <erp-statement-lines [id]="id()" />
        }
        @default {
          <div class="kpis">
            <div><b>{{ acc.data()?.balance ?? '0' | money }}</b><span>Balance in the books today</span></div>
            <div><b>{{ reg.data()?.opening_balance ?? '0' | money }}</b><span>Opening, {{ from() }}</span></div>
            <div class="good"><b>{{ reg.data()?.period_debit ?? '0' | money }}</b><span>Money in</span></div>
            <div><b>{{ reg.data()?.period_credit ?? '0' | money }}</b><span>Money out</span></div>
            <div><b>{{ reg.data()?.closing_balance ?? '0' | money }}</b><span>Closing, {{ to() }}</span></div>
          </div>
          <erp-card [flush]="true">
            <div class="toolbar">
              <erp-period-picker [(from)]="from" [(to)]="to" />
              <button class="end" erp-button size="sm" type="button" [disabled]="!reg.data()?.items?.length" (click)="print()"><erp-icon name="print" [size]="15" /> Print</button>
            </div>
            @if (reg.error(); as err) {
              <erp-error-state [problem]="err" (retry)="loadRegister()" />
            } @else if (!reg.data()) {
              <div class="pad"><erp-skeleton [lines]="6" height="28px" /></div>
            } @else if (!reg.data()!.items.length) {
              <erp-empty-state title="No money moved in these dates" message="Choose another period. Receipts, payments and expenses paid from this account show here." />
            } @else {
              @let d = reg.data()!;
              <div class="scroll">
                <table class="erp-table" aria-label="Register">
                  <thead>
                    <tr><th>Date</th><th>Journal</th><th>What for</th><th>From or to</th><th class="num">Money in</th><th class="num">Money out</th><th class="num">Balance</th><th>Bank</th></tr>
                  </thead>
                  <tbody>
                    <tr class="open"><td colspan="6">Opening balance</td><td class="num">{{ d.opening_balance | money }}</td><td></td></tr>
                    @for (r of d.items; track r.line_id) {
                      <tr>
                        <td>{{ day(r.date) }}</td>
                        <td><a [routerLink]="['/accounts/journals', r.journal_id]">{{ r.doc_no }}</a></td>
                        <td>{{ r.memo }}{{ r.cheque_no ? ' · cheque ' + r.cheque_no : '' }}</td>
                        <td>{{ r.party_name ?? '' }}</td>
                        <td class="num">{{ r.debit === '0' ? '' : (r.debit | money) }}</td>
                        <td class="num">{{ r.credit === '0' ? '' : (r.credit | money) }}</td>
                        <td class="num">{{ r.balance | money }}</td>
                        <td>@if (r.cleared) {<erp-badge tone="success">Cleared</erp-badge>}</td>
                      </tr>
                    }
                  </tbody>
                  <tfoot><tr><th colspan="4">Closing balance</th><th class="num">{{ d.period_debit | money }}</th><th class="num">{{ d.period_credit | money }}</th><th class="num">{{ d.closing_balance | money }}</th><th></th></tr></tfoot>
                </table>
              </div>
            }
          </erp-card>
        }
      }
    }
    <erp-bank-form [account]="acc.data()" [(visible)]="form" (saved)="loadAccount()" />
  `,
  styles: [
    LINKS,
    `
    .pad {
      padding: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    table {
      min-width: 900px;
    }
    .open td {
      font-weight: 550;
    }
  `,
  ],
})
export class BankAccountPage {
  private readonly api = inject(LedgerApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canEdit = this.auth.can('acct.bank_account.edit');
  protected readonly kind = moneyKind;

  readonly id = input.required<string>();
  readonly tabParam = input<string | undefined>(undefined, { alias: 'tab' });

  protected readonly acc = loadState<BankAccount>();
  protected readonly reg = loadState<BankRegister>();
  protected readonly form = signal(false);
  protected readonly from = signal(monthRange(today()).from);
  protected readonly to = signal(today());
  /** Cash has no statement to agree with. */
  protected readonly tabs = computed(() => {
    const rec = this.acc.data() && this.acc.data()!.kind !== 'cash' && this.auth.can('acct.bank_reconciliation.view');
    return [{ id: 'register', label: 'Register' }, ...(rec ? [{ id: 'reconcile', label: 'Reconcile' }, { id: 'lines', label: 'Statement lines' }] : [])];
  });
  protected readonly tab = computed<Tab>(() => (this.tabs().some((t) => t.id === this.tabParam()) ? (this.tabParam() as Tab) : 'register'));
  protected readonly about = computed(() => {
    const a = this.acc.data();
    return a ? [a.bank_name, a.branch_name, a.account_number, a.iban].filter(Boolean).join(' · ') || `Account ${a.code}` : '';
  });

  constructor() {
    effect(() => {
      this.id();
      untracked(() => this.loadAccount());
    });
    effect(() => {
      this.id();
      this.from();
      this.to();
      if (this.tab() === 'register') untracked(() => this.loadRegister());
    });
  }

  protected loadAccount(): void {
    this.acc.run(this.api.bank(this.id()));
  }

  protected loadRegister(): void {
    if (this.from() && this.to()) this.reg.run(this.api.register(this.id(), this.from(), this.to()));
  }

  protected go(tab: string): void {
    void this.router.navigate([], { queryParams: { tab } });
  }

  protected day(s: string | null): string {
    return dateOnly(s);
  }

  protected print(): void {
    const d = this.reg.data()!;
    const n = (label: string): { label: string; num: true } => ({ label, num: true });
    printTable(
      sheetPrint(
        [
          {
            label: 'Register',
            columns: [{ label: 'Date' }, { label: 'Journal' }, { label: 'What for' }, { label: 'From or to' }, n('Money in'), n('Money out'), n('Balance')],
            rows: [
              { kind: 'sub', cells: ['Opening balance', null, null, null, null, null, d.opening_balance] },
              ...d.items.map((r) => ({ kind: 'line' as const, cells: [dateOnly(r.date), r.doc_no, r.memo, r.party_name, r.debit, r.credit, r.balance] })),
              { kind: 'total', cells: ['Closing balance', null, null, null, d.period_debit, d.period_credit, d.closing_balance] },
            ],
          },
        ],
        this.acc.data()?.name ?? 'Register',
        `${this.from()} to ${this.to()}`,
        this.ctx.company()?.name ?? '',
      ),
    );
  }
}
