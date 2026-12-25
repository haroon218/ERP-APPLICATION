import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { ApiClient } from '../../core/http/api-client';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatQty, sum, toFixed } from '../../shared/util/decimal';
import { listState } from '../../shared/util/load';

/** A row of the stock.expiry report (reports/stock.go ExpiryRow). */
export interface ExpiryRow {
  lot_id: string;
  lot_no: string;
  item_id: string;
  code: string;
  name: string;
  warehouse_name: string;
  expiry_date: string;
  /** Negative when already expired. */
  days_left: number;
  status: 'expired' | 'expiring';
  base_uom_code: string;
  qty: string;
  value: string | null;
}

/** "Expired 3 days ago", "Expires today", "12 days left". */
export function daysText(days: number): string {
  if (days < 0) return `Expired ${-days} ${-days === 1 ? 'day' : 'days'} ago`;
  if (days === 0) return 'Expires today';
  return `${days} ${days === 1 ? 'day' : 'days'} left`;
}

/** Value at cost of the expired batches: what a write-off will cost. */
export function expiredValue(rows: ExpiryRow[]): string {
  return toFixed(sum(rows.filter((r) => r.days_left < 0).map((r) => r.value ?? '0')), 2);
}

/** Stock → Expiring: batches that run out of date soon, first to expire first (pharmacy, food). */
@Component({
  selector: 'erp-expiring-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, ButtonComponent, CardComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Expiring stock" subtitle="Batches past or near their expiry date. Sell the near ones first; expired ones cannot be sold.">
      <a erp-button routerLink="/inventory/write-off">Write off expired</a>
    </erp-page-header>
    @if (list.rows().length) {
      <div class="kpis">
        <div [class.bad]="expiredCount() > 0"><b>{{ expiredCount() }}</b><span>Batches expired</span></div>
        <div [class.bad]="expiredCount() > 0"><b>{{ expired() | money }}</b><span>Value of expired stock</span></div>
        <div><b>{{ list.rows().length - expiredCount() }}</b><span>Batches expiring soon</span></div>
      </div>
    }
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-select class="filter" [options]="windows" [value]="days()" (valueChange)="days.set($event ?? '90')" ariaLabel="Expiring within" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="Nothing expires in this window"
        emptyMessage="Batch items bought with an expiry date show here as their date comes close."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
})
export class ExpiringPage {
  private readonly api = inject(ApiClient);
  private readonly ctx = inject(ContextStore);
  private readonly router = inject(Router);

  protected readonly windows = [
    { value: '30', label: 'Within 30 days' },
    { value: '90', label: 'Within 90 days' },
    { value: '180', label: 'Within 6 months' },
  ];
  protected readonly days = signal('90');
  protected readonly list = listState<ExpiryRow>((cursor) =>
    this.api.report<ExpiryRow>('/reports/run/stock.expiry', { days: this.days(), cursor, limit: 100 }, { silent: true }),
  );
  protected readonly expired = computed(() => expiredValue(this.list.rows()));
  protected readonly expiredCount = computed(() => this.list.rows().filter((r) => r.days_left < 0).length);

  protected readonly columns: GridColumn<ExpiryRow>[] = [
    { field: 'name', header: 'Item', format: (r) => `${r.name} (${r.code})` },
    { field: 'lot_no', header: 'Batch', width: '130px' },
    { field: 'expiry_date', header: 'Expiry', type: 'date', width: '120px' },
    { field: 'days_left', header: 'When', type: 'badge', width: '170px', format: (r) => daysText(r.days_left), tone: (r) => (r.days_left < 0 ? 'danger' : r.days_left <= 30 ? 'warning' : 'neutral') },
    { field: 'qty', header: 'On hand', type: 'qty', width: '110px', format: (r) => formatQty(r.qty, 3, r.base_uom_code) },
    { field: 'value', header: 'Value', type: 'money', width: '120px' },
    { field: 'warehouse_name', header: 'Warehouse', width: '160px' },
  ];

  constructor() {
    effect(() => {
      this.days();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  /** The item's stock: hold the batch there, or see where it is. */
  protected open(r: ExpiryRow): void {
    void this.router.navigate(['/items', r.item_id], { queryParams: { tab: 'stock' } });
  }
}
