import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { CanDirective } from '../../core/permissions/can.directive';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ButtonComponent, CardComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState } from '../../shared/util/load';
import { ItemRow, ItemsApi } from './items.api';

@Component({
  selector: 'erp-item-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CanDirective, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header title="Items" subtitle="Everything you buy, make and sell">
      <a *erpCan="'inventory.item.create'" erp-button variant="primary" routerLink="/items/new">New item <kbd>Alt N</kbd></a>
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-input type="search" [(value)]="query" placeholder="Search by name, code or barcode" ariaLabel="Search items" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No items yet"
        [emptyMessage]="query() ? 'Nothing matches your search.' : 'Add your first item. It takes less than 30 seconds.'"
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      >
        <a grid-empty-action erp-button variant="primary" routerLink="/items/new">New item</a>
      </erp-data-grid>
    </erp-card>
  `,
  styles: `
    .bar {
      padding: var(--sp-3);
      max-width: 420px;
    }
    kbd {
      font-family: inherit;
      font-size: 11px;
      opacity: 0.8;
    }
  `,
})
export class ItemListPage {
  private readonly api = inject(ItemsApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);

  protected readonly query = signal('');
  protected readonly list = listState<ItemRow>((cursor) => this.api.list(this.query().trim(), cursor));

  /** Items come in name order; the API has no other sort. */
  protected readonly columns: GridColumn<ItemRow>[] = [
    { field: 'code', header: 'Code', width: '140px' },
    { field: 'name', header: 'Name' },
    { field: 'base_uom', header: 'Unit', width: '90px' },
    { field: 'last_cost', header: 'Cost', type: 'money' },
    { field: 'sale_price', header: 'Sale price', type: 'money' },
    { field: 'status', header: 'Status', type: 'badge', tone: (r) => (r.status === 'active' ? 'success' : 'neutral') },
  ];

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      this.query();
      this.ctx.companyId();
      clearTimeout(timer);
      timer = setTimeout(() => this.list.reload(), 200);
    });
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'New item', handler: () => void this.router.navigateByUrl('/items/new') },
    ]);
  }


  protected open(row: ItemRow): void {
    void this.router.navigate(['/items', row.id]);
  }
}

