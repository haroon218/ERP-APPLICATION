import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { sum, toFixed } from '../../shared/util/decimal';
import { listState, today } from '../../shared/util/load';
import { ReturnRow, SalesApi } from './sales.api';

/** How the money went back, in plain words. */
export const REFUND_LABELS: Record<string, string> = {
  credit_account: 'On account',
  cash: 'Cash',
  bank: 'Bank',
  store_credit: 'Store credit',
  exchange: 'Exchange',
};

/** Sales returns: what came back, against which sale, and how the money went back. */
@Component({
  selector: 'erp-return-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header title="Sales returns" subtitle="Goods customers brought back">
      <a erp-button routerLink="/sales/invoices">Invoices</a>
      @if (canReturn) {
        <a erp-button variant="primary" routerLink="/sales/returns/new">Return goods</a>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" placeholder="Any customer" ariaLabel="Customer" />
        <erp-input type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      @if (list.rows().length) {
        <p class="sum muted">{{ list.rows().length }} {{ list.rows().length === 1 ? 'return' : 'returns' }} · total <strong>{{ total() | money }}</strong></p>
      }
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No returns in these dates"
        emptyMessage="When a customer brings goods back, open their sale and choose Return goods."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: `
    .bar {
      display: grid;
      grid-template-columns: minmax(0, 300px) 160px 160px;
      gap: var(--sp-3);
      padding: var(--sp-3);
    }
    @media (max-width: 900px) {
      .bar {
        grid-template-columns: minmax(0, 1fr);
      }
    }
    .sum {
      margin: 0;
      padding: 0 var(--sp-3) var(--sp-2);
      font-size: 13px;
    }
  `,
})
export class ReturnListPage {
  private readonly api = inject(SalesApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly canReturn = inject(AuthStore).can('sales.return.post');

  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly from = signal(`${today().slice(0, 7)}-01`);
  protected readonly to = signal(today());
  protected readonly list = listState<ReturnRow>(() => this.api.returns({ customer_id: this.customer()?.id, from: this.from(), to: this.to() }));
  protected readonly total = computed(() => toFixed(sum(this.list.rows().map((r) => r.total)), 2));

  protected readonly columns: GridColumn<ReturnRow>[] = [
    { field: 'doc_no', header: 'Return', width: '130px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'invoice_no', header: 'Sale', width: '130px' },
    { field: 'customer_name', header: 'Customer', format: (r) => r.customer_name || 'Walk-in' },
    { field: 'refund_method', header: 'Money', width: '120px', format: (r) => REFUND_LABELS[r.refund_method] ?? r.refund_method },
    { field: 'total', header: 'Total', type: 'money' },
    { field: 'reason', header: 'Reason' },
  ];

  constructor() {
    effect(() => {
      this.customer();
      this.from();
      this.to();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(r: ReturnRow): void {
    void this.router.navigate(['/sales/invoices', r.invoice_id]);
  }
}
