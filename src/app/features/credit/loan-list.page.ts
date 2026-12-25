import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, EmptyStateComponent, IconComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { LoanSummary, LoanSummaryRow, LoansApi } from './loans.api';

/** Cash lent to customers: who has it, what came back and what is late. A row opens the customer's loans. */
@Component({
  selector: 'erp-loan-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, ButtonComponent, CardComponent, EmptyStateComponent, IconComponent, InputComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header title="Cash lent" subtitle="Money lent to customers is kept apart from their bills and never counts as income">
      @if (canReceive()) {
        <a erp-button routerLink="/credit/receive">Receive repayment</a>
      }
      @if (canLend()) {
        <a erp-button variant="primary" routerLink="/credit/lend"><erp-icon name="plus" [size]="16" />Lend cash <kbd>Alt N</kbd></a>
      }
    </erp-page-header>
    @if (canSee()) {
      @if (data.data(); as d) {
        <div class="kpis">
          <div><b>{{ d.outstanding | money }}</b><span>Still out</span></div>
          <div [class.bad]="late()"><b>{{ overdue() | money }}</b><span>Overdue</span></div>
          <div><b>{{ d.lent | money }}</b><span>Lent so far</span></div>
          <div><b>{{ d.recovered | money }}</b><span>Came back</span></div>
        </div>
      }
      <erp-card [flush]="true">
        <div class="toolbar">
          <erp-input class="search" type="search" [(value)]="query" placeholder="Search a customer" ariaLabel="Search" />
        </div>
        <erp-data-grid
          [columns]="columns"
          [rows]="rows()"
          [loading]="data.loading()"
          [error]="data.error()"
          dataKey="party_id"
          scrollHeight="calc(100vh - 380px)"
          emptyTitle="No cash lent yet"
          emptyMessage="Lend cash to a customer and follow the installments here."
          (retry)="load()"
          (rowClick)="open($event)"
        >
          @if (canLend()) {<a grid-empty-action erp-button variant="primary" routerLink="/credit/lend">Lend cash</a>}
        </erp-data-grid>
      </erp-card>
    } @else {
      <erp-card><erp-empty-state title="Lend cash to a customer" message="The list of money lent is for people who may see credit reports." /></erp-card>
    }
  `,
})
export class LoanListPage {
  private readonly api = inject(LoansApi);
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);

  protected readonly canLend = computed(() => this.auth.can('sales.loan.post'));
  protected readonly canSee = computed(() => this.auth.can('reports.credit.view'));
  protected readonly canReceive = computed(() => this.auth.can('acct.receipt.post'));
  protected readonly query = signal('');
  protected readonly data = loadState<LoanSummary>();
  protected readonly rows = computed(() => {
    const q = this.query().trim().toLowerCase();
    return (this.data.data()?.rows ?? []).filter((r) => !q || r.party_name.toLowerCase().includes(q));
  });
  protected readonly overdue = computed(() => toFixed(sum((this.data.data()?.rows ?? []).map((r) => r.overdue)), 2));
  protected readonly late = computed(() => dec(this.overdue()).gt(0));

  protected readonly columns: GridColumn<LoanSummaryRow>[] = [
    { field: 'party_name', header: 'Customer' },
    { field: 'lent', header: 'Lent', type: 'money', width: '150px' },
    { field: 'recovered', header: 'Came back', type: 'money', width: '150px' },
    { field: 'outstanding', header: 'Still out', type: 'money', width: '150px' },
    { field: 'overdue', header: 'Overdue', type: 'money', width: '150px', format: (r) => (dec(r.overdue).gt(0) ? formatMoney(r.overdue) : '') },
    {
      field: 'state',
      header: 'Status',
      type: 'badge',
      width: '110px',
      format: (r) => (dec(r.overdue).gt(0) ? 'Late' : dec(r.outstanding).gt(0) ? 'On time' : 'Repaid'),
      tone: (r) => (dec(r.overdue).gt(0) ? 'danger' : dec(r.outstanding).gt(0) ? 'info' : 'success'),
    },
  ];

  constructor() {
    effect(() => {
      this.ctx.companyId();
      untracked(() => this.load());
    });
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'Lend cash', handler: () => void (this.canLend() && this.router.navigateByUrl('/credit/lend')) },
    ]);
  }

  protected load(): void {
    if (this.canSee()) this.data.run(this.api.summary());
  }

  protected open(r: LoanSummaryRow): void {
    void this.router.navigate(['/credit/customers', r.party_id], { queryParams: { tab: 'loans' } });
  }
}
