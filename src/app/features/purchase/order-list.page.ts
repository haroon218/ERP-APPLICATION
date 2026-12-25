import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, IconComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { Order, PurchaseApi } from './purchase.api';

export const ORDER_STATUSES = [
  { value: '', label: 'All statuses' },
  { value: 'draft', label: 'Draft' },
  { value: 'submitted', label: 'Waiting for approval' },
  { value: 'approved', label: 'Approved' },
  { value: 'partially_received', label: 'Partly received' },
  { value: 'received', label: 'Received' },
  { value: 'closed', label: 'Closed' },
  { value: 'cancelled', label: 'Cancelled' },
];

/** Purchase orders: what was ordered from vendors and how far each order has come. */
@Component({
  selector: 'erp-order-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, IconComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Purchase orders" subtitle="Order → receive goods → bill → pay">
      @if (canCreate) {<a erp-button variant="primary" routerLink="/purchase/orders/new"><erp-icon name="plus" [size]="16" />New order</a>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-autocomplete class="search" [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="Any vendor" ariaLabel="Vendor" />
        <erp-select class="filter" [options]="statuses" [(value)]="status" ariaLabel="Status" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="vendor() || status() ? 'No orders match' : 'No purchase orders yet'"
        emptyMessage="Orders you place with vendors appear here."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      >
        @if (canCreate) {<a grid-empty-action erp-button routerLink="/purchase/orders/new">New order</a>}
      </erp-data-grid>
    </erp-card>
  `,
})
export class OrderListPage {
  private readonly api = inject(PurchaseApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly statuses = ORDER_STATUSES;
  protected readonly canCreate = inject(AuthStore).can('purchase.order.create');

  protected readonly status = signal<string | null>('');
  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly list = listState<Order>((cursor) => this.api.orders(this.status() || null, this.vendor()?.id ?? null, cursor));

  protected readonly columns: GridColumn<Order>[] = [
    { field: 'doc_no', header: 'Order', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'vendor_name', header: 'Vendor' },
    { field: 'expected_date', header: 'Expected', type: 'date', width: '110px' },
    { field: 'total', header: 'Total', type: 'money' },
    { field: 'status', header: 'Status', type: 'badge', format: (r) => ORDER_STATUSES.find((o) => o.value === r.status)?.label ?? statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];

  constructor() {
    effect(() => {
      this.status();
      this.vendor();
      this.ctx.companyId();
      this.list.reload();
    });
    if (this.canCreate) {
      inject(ShortcutService).registerFor(inject(DestroyRef), [
        { combo: 'alt+n', description: 'New purchase order', handler: () => void this.router.navigateByUrl('/purchase/orders/new') },
      ]);
    }
  }

  protected open(o: Order): void {
    void this.router.navigate(['/purchase/orders', o.id]);
  }
}
