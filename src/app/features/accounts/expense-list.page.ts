import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec } from '../../shared/util/decimal';
import { listState, today } from '../../shared/util/load';
import { PeriodPickerComponent } from './period-picker';
import { AccountsApi, ExpenseRow, expenseHeads, paidFromTotals, postedTotal } from './accounts.api';
import { LINKS } from '../reports/link-style';

export const EXPENSE_STATUS: Record<string, { label: string; tone: 'success' | 'neutral' | 'danger' }> = {
  posted: { label: 'Paid', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
};

/** Accounts → Expenses: money spent on running the business (rent, power, salaries), by month. */
@Component({
  selector: 'erp-expense-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent, PeriodPickerComponent],
  template: `
    <erp-page-header title="Expenses" subtitle="Rent, power, fuel and other running costs, paid from cash or bank">
      @if (canRecord) {
        <a erp-button variant="primary" routerLink="/accounts/expenses/new">Record expense <kbd>Alt N</kbd></a>
      }
    </erp-page-header>
    @if (list.rows().length) {
      <div class="kpis">
        <div><b>{{ total() | money }}</b><span>Spent · {{ count() }}</span></div>
        <div><b>{{ biggest()?.total ?? '0' | money }}</b><span>Largest{{ biggest() ? ': ' + biggest()!.accounts : '' }}</span></div>
        @for (s of sources(); track s.name) {
          <div><b>{{ s.total | money }}</b><span>From {{ s.name }}</span></div>
        }
      </div>
    }
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="q" placeholder="Number or note" ariaLabel="Search expenses" />
        <erp-period-picker [(from)]="from" [(to)]="to" />
        <erp-select class="filter" [options]="heads()" [value]="head()" (valueChange)="head.set($event)" [clearable]="true" placeholder="Any expense head" ariaLabel="Expense head" />
        <erp-select class="filter" [options]="statuses" [value]="status()" (valueChange)="status.set($event)" [clearable]="true" placeholder="Paid and cancelled" ariaLabel="Status" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No expenses in these dates"
        emptyMessage="Record rent, electricity, fuel and other running costs as they are paid, or choose another period."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      >
        @if (canRecord) {
          <a grid-empty-action erp-button variant="primary" routerLink="/accounts/expenses/new">Record expense</a>
        }
      </erp-data-grid>
    </erp-card>
  `,
  styles: [
    LINKS,
    `
    .toolbar > .search {
      flex: 0 1 170px;
    }
    .toolbar > .filter {
      flex: 0 1 150px;
    }
  `,
  ],
})
export class ExpenseListPage {
  private readonly api = inject(AccountsApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly canRecord = inject(AuthStore).can('acct.expense.create');

  protected readonly heads = signal<{ value: string; label: string }[]>([]);
  protected readonly head = signal<string | null>(null);
  protected readonly from = signal(`${today().slice(0, 7)}-01`);
  protected readonly to = signal(today());
  protected readonly status = signal<string | null>(null);
  protected readonly q = signal('');
  protected readonly statuses = [
    { value: 'posted', label: 'Paid' },
    { value: 'cancelled', label: 'Cancelled' },
  ];
  protected readonly list = listState<ExpenseRow>((cursor) =>
    this.api.expenses({ from: this.from(), to: this.to(), status: this.status(), account_id: this.head(), q: this.q() }, cursor),
  );
  protected readonly total = computed(() => postedTotal(this.list.rows()));
  private readonly posted = computed(() => this.list.rows().filter((r) => r.status === 'posted'));
  protected readonly count = computed(() => {
    const n = this.posted().length;
    return `${n}${this.list.hasMore() ? '+' : ''} ${n === 1 ? 'expense' : 'expenses'}`;
  });
  protected readonly biggest = computed(() => this.posted().reduce<ExpenseRow | null>((m, r) => (!m || dec(r.total).gt(dec(m.total)) ? r : m), null));
  protected readonly sources = computed(() => paidFromTotals(this.posted()).slice(0, 2));

  protected readonly columns: GridColumn<ExpenseRow>[] = [
    { field: 'doc_no', header: 'Expense', width: '120px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '130px' },
    { field: 'accounts', header: 'Spent on' },
    { field: 'notes', header: 'Note', format: (r) => [r.party_name, r.notes].filter(Boolean).join(' · ') },
    { field: 'paid_from', header: 'Paid from', width: '170px' },
    { field: 'total', header: 'Amount', type: 'money', width: '130px' },
    { field: 'status', header: 'Status', type: 'badge', width: '110px', format: (r) => EXPENSE_STATUS[r.status]?.label ?? r.status, tone: (r) => EXPENSE_STATUS[r.status]?.tone ?? 'neutral' },
  ];

  constructor() {
    if (this.canRecord) {
      inject(ShortcutService).registerFor(inject(DestroyRef), [
        { combo: 'alt+n', description: 'Record an expense', handler: () => void this.router.navigateByUrl('/accounts/expenses/new') },
      ]);
    }
    this.api.accounts('expense').subscribe({ next: (a) => this.heads.set(expenseHeads(a)), error: () => undefined });
    effect(() => {
      this.from();
      this.to();
      this.status();
      this.head();
      this.q();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(r: ExpenseRow): void {
    void this.router.navigate(['/accounts/expenses', r.id]);
  }
}
