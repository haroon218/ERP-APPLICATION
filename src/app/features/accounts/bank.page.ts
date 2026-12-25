import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, sum, toFixed } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { BankFormComponent, moneyKind } from './bank-form';
import { BankAccount, LedgerApi } from './ledger.api';
import { LINKS } from '../reports/link-style';

/** Money in the books by kind of account: cash, bank, wallet; kinds not in use are left out. */
export function moneyTotals(accounts: BankAccount[]): { label: string; total: string; n: number }[] {
  return [
    { kind: 'cash', label: 'In cash boxes' },
    { kind: 'bank', label: 'At banks' },
    { kind: 'wallet', label: 'In wallets' },
  ]
    .map((k) => ({ ...k, of: accounts.filter((a) => a.kind === k.kind) }))
    .filter((k) => k.of.length)
    .map((k) => ({ label: k.label, n: k.of.length, total: toFixed(sum(k.of.map((a) => a.balance)), 2) }));
}

/** Accounts → Bank and cash: every cash box, bank account and wallet with its balance. A row opens its register. */
@Component({
  selector: 'erp-bank-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, ButtonComponent, CardComponent, PageHeaderComponent, DataGridComponent, BankFormComponent],
  template: `
    <erp-page-header title="Bank and cash" subtitle="Cash boxes, bank accounts and wallets, with their balance in the books">
      @if (canCheques) {
        <a erp-button routerLink="/accounts/cheques">Cheques</a>
      }
      @if (canCreate) {
        <button erp-button variant="primary" type="button" (click)="form.set(true)">Add account</button>
      }
    </erp-page-header>
    @if (list.data()?.length) {
      <div class="kpis">
        <div><b>{{ all() | money }}</b><span>Money in the business</span></div>
        @for (t of totals(); track t.label) {
          <div><b>{{ t.total | money }}</b><span>{{ t.label }}</span></div>
        }
        @if (minus()) {
          <div class="bad"><b>{{ minus() }}</b><span>Below zero</span></div>
        }
      </div>
    }
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns"
        [rows]="list.data() ?? []"
        [loading]="list.loading()"
        [error]="list.error()"
        emptyTitle="No cash or bank accounts"
        emptyMessage="Add the cash box and each bank account money moves through."
        (retry)="load()"
        (rowClick)="open($event)"
      />
    </erp-card>
    <erp-bank-form [(visible)]="form" (saved)="load()" />
  `,
  styles: LINKS,
})
export class BankPage {
  private readonly api = inject(LedgerApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('acct.bank_account.create');
  protected readonly canCheques = this.auth.can('acct.cheque.view');

  protected readonly list = loadState<BankAccount[]>();
  protected readonly form = signal(false);
  protected readonly totals = computed(() => moneyTotals(this.list.data() ?? []));
  protected readonly all = computed(() => toFixed(sum((this.list.data() ?? []).map((a) => a.balance)), 2));
  protected readonly minus = computed(() => (this.list.data() ?? []).filter((a) => dec(a.balance).lt(0)).length);

  protected readonly columns: GridColumn<BankAccount>[] = [
    { field: 'name', header: 'Account' },
    { field: 'kind', header: 'Kind', width: '150px', format: (a) => moneyKind(a.kind) },
    { field: 'bank_name', header: 'Bank and number', format: (a) => [a.bank_name, a.account_number].filter(Boolean).join(' · ') },
    { field: 'code', header: 'Code', width: '110px' },
    { field: 'is_active', header: 'Status', type: 'badge', width: '110px', format: (a) => (a.is_active ? '' : 'Not used') },
    { field: 'balance', header: 'Balance', type: 'money', width: '170px' },
  ];

  constructor() {
    effect(() => {
      this.ctx.companyId();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.list.run(this.api.banks());
  }

  protected open(a: BankAccount): void {
    void this.router.navigate(['/accounts/bank', a.id]);
  }
}
