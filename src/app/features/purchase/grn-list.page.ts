import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { addDays } from '../../shared/util/dates';
import { listState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { warehouseNames } from './doc-bits';
import { Grn, PurchaseApi } from './purchase.api';

/** Buy → Goods receipts: what came in from vendors against purchase orders. */
@Component({
  selector: 'erp-grn-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Goods receipts" subtitle="What came in against purchase orders">
      <a erp-button routerLink="/purchase/orders">Purchase orders</a>
      @if (canBill) {<a erp-button variant="primary" routerLink="/purchase/bills/new">Enter vendor bill</a>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-autocomplete class="search" [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="Any vendor" ariaLabel="Vendor" />
        <erp-select class="filter" [options]="statuses" [(value)]="status" ariaLabel="Status" />
        <erp-input class="filter" type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input class="filter" type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No goods receipts in these dates"
        emptyMessage="Open an approved purchase order and choose Receive goods."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
})
export class GrnListPage {
  private readonly api = inject(PurchaseApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly canBill = inject(AuthStore).can('purchase.bill.create');
  protected readonly statuses = [
    { value: '', label: 'All receipts' },
    { value: 'qc_pending', label: 'Waiting for check' },
    { value: 'posted', label: 'Posted' },
    { value: 'cancelled', label: 'Cancelled' },
  ];
  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly status = signal<string | null>('');
  protected readonly from = signal(addDays(today(), -30));
  protected readonly to = signal(today());
  protected readonly list = listState<Grn>((cursor) => this.api.grns({ vendor_id: this.vendor()?.id, status: this.status(), from: this.from(), to: this.to() }, cursor));
  private readonly places = warehouseNames();
  protected readonly columns = computed<GridColumn<Grn>[]>(() => [
    { field: 'doc_no', header: 'Receipt', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'vendor_name', header: 'Vendor' },
    { field: 'purchase_order_no', header: 'Order', width: '140px' },
    { field: 'warehouse_id', header: 'Warehouse', format: (r) => this.places()[r.warehouse_id] ?? '' },
    { field: 'total_value', header: 'Stock value', type: 'money' },
    { field: 'status', header: 'Status', type: 'badge', width: '140px', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ]);

  constructor() {
    effect(() => {
      this.vendor();
      this.status();
      this.from();
      this.to();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(g: Grn): void {
    void this.router.navigate(['/purchase/grns', g.id]);
  }
}
