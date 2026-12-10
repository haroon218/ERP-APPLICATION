import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatQty } from '../../shared/util/decimal';
import { listState } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { MfgApi, WorkOrderSummary } from './mfg.api';

export const WORK_ORDER_STATUSES = [
  { value: '', label: 'All work orders' },
  { value: 'planned', label: 'Planned' },
  { value: 'released', label: 'Released' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'done', label: 'Done' },
  { value: 'closed', label: 'Closed' },
  { value: 'cancelled', label: 'Cancelled' },
];

/** Work orders: what the floor is making, newest first. */
@Component({
  selector: 'erp-work-order-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Work orders" subtitle="Make items in steps: release, issue parts, record time, complete">
      @if (canCreate) {
        <a erp-button variant="primary" routerLink="/make/work-orders/new">New work order <kbd>Alt N</kbd></a>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="item" placeholder="Any item" ariaLabel="Item" />
        <erp-select [options]="statuses" [(value)]="status" ariaLabel="Status" />
        <erp-input type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No work orders"
        emptyMessage="Create a work order to make an item in steps."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: `
    .bar {
      display: grid;
      grid-template-columns: minmax(0, 300px) 180px 160px 160px;
      gap: var(--sp-3);
      padding: var(--sp-3);
    }
    @media (max-width: 900px) {
      .bar {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      }
    }
  `,
})
export class WorkOrderListPage {
  private readonly api = inject(MfgApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly canCreate = inject(AuthStore).can('mfg.work_order.create');
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly statuses = WORK_ORDER_STATUSES;

  protected readonly item = signal<ItemRef | null>(null);
  protected readonly status = signal<string | null>('');
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly list = listState<WorkOrderSummary>((cursor) =>
    this.api.workOrders({ status: this.status(), item_id: this.item()?.id, from: this.from(), to: this.to() }, cursor),
  );

  protected readonly columns: GridColumn<WorkOrderSummary>[] = [
    { field: 'doc_no', header: 'Work order', width: '140px' },
    { field: 'date', header: 'Date', type: 'date', width: '110px' },
    { field: 'item_name', header: 'Item', format: (r) => `${r.item_name} (${r.item_code})` },
    { field: 'qty_planned', header: 'Planned', type: 'qty' },
    { field: 'qty_done', header: 'Made', type: 'qty', format: (r) => formatQty(r.qty_done) },
    { field: 'actual_cost', header: 'Actual cost', type: 'money' },
    { field: 'variance', header: 'Variance', type: 'money' },
    { field: 'status', header: 'Status', type: 'badge', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'New work order', handler: () => void this.router.navigate(['/make/work-orders/new']) },
    ]);
    effect(() => {
      this.item();
      this.status();
      this.from();
      this.to();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(w: WorkOrderSummary): void {
    void this.router.navigate(['/make/work-orders', w.id]);
  }
}
