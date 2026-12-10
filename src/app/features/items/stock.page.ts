import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { CardComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState } from '../../shared/util/load';
import { ItemsApi, StockRow } from './items.api';

@Component({
  selector: 'erp-stock-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CardComponent, InputComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header title="Stock on hand" subtitle="What you have now, and what it is worth" />
    <erp-card [flush]="true">
      <div class="bar">
        <erp-input type="search" [(value)]="query" placeholder="Search item" ariaLabel="Search stock" />
        <label class="chk"><input type="checkbox" [checked]="lowOnly()" (change)="lowOnly.set($any($event.target).checked)" /> Only items below reorder level</label>
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        dataKey="item_id"
        emptyTitle="No stock"
        [emptyMessage]="lowOnly() ? 'Nothing is below its reorder level.' : 'Stock appears here after your first purchase.'"
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: `
    .bar {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-4);
      align-items: center;
      padding: var(--sp-3);
    }
    erp-input {
      width: 320px;
      max-width: 100%;
    }
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
    }
  `,
})
export class StockPage {
  private readonly api = inject(ItemsApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);

  protected readonly query = signal('');
  protected readonly lowOnly = signal(false);
  protected readonly list = listState<StockRow>((cursor) => this.api.stock(this.query().trim(), this.lowOnly(), cursor));

  protected readonly columns: GridColumn<StockRow>[] = [
    { field: 'code', header: 'Code', width: '130px' },
    { field: 'name', header: 'Item' },
    { field: 'warehouse_name', header: 'Warehouse' },
    { field: 'lot_no', header: 'Lot' },
    { field: 'qty', header: 'On hand', type: 'qty', format: (r) => r.qty_display || `${r.qty} ${r.base_uom_code}` },
    { field: 'qty2', header: 'Second unit', type: 'qty', format: (r) => (r.qty2 ? `${r.qty2} ${r.secondary_uom_code ?? ''}` : '') },
    { field: 'avg_cost', header: 'Avg cost', type: 'money' },
    { field: 'value', header: 'Value', type: 'money' },
    {
      field: 'below_reorder',
      header: 'Level',
      type: 'badge',
      format: (r) => (r.below_reorder ? 'Low' : 'OK'),
      tone: (r) => (r.below_reorder ? 'warning' : 'success'),
    },
  ];

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      this.query();
      this.lowOnly();
      this.ctx.companyId();
      this.ctx.branchId();
      clearTimeout(timer);
      timer = setTimeout(() => this.list.reload(), 200);
    });
  }

  protected open(row: StockRow): void {
    void this.router.navigate(['/items', row.item_id, 'story']);
  }
}
