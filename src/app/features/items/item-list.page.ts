import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { CanDirective } from '../../core/permissions/can.directive';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi } from '../../shared/data/lookup.api';
import { ButtonComponent, CardComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { HIDDEN, moneyOrDash } from '../../shared/util/decimal';
import { listState } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { kindName, ItemRow, ItemsApi } from './items.api';

@Component({
  selector: 'erp-item-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CanDirective, ButtonComponent, CardComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Items" subtitle="Everything you buy, make and sell">
      <a *erpCan="'inventory.category.view'" erp-button routerLink="/items/setup">Categories and brands</a>
      <a *erpCan="'inventory.item.create'" erp-button variant="primary" routerLink="/items/new"><erp-icon name="plus" [size]="16" />New item <kbd>Alt N</kbd></a>
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="query" (enter)="scan()" placeholder="Name, code or barcode" ariaLabel="Search items" />
        <erp-select class="filter" [options]="categoryOptions()" [(value)]="category" [clearable]="true" placeholder="All categories" ariaLabel="Category" />
        <erp-select class="filter" [options]="kinds" [(value)]="kind" [clearable]="true" placeholder="All kinds" ariaLabel="Kind of item" />
        <erp-select class="filter" [options]="states" [(value)]="state" ariaLabel="Status" />
      </div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="filtered() ? 'No item matches' : 'No items yet'"
        [emptyMessage]="filtered() ? 'Change the search or the filters.' : 'Add your first item. It takes less than 30 seconds.'"
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      >
        @if (!filtered()) {
          <a *erpCan="'inventory.item.create'" grid-empty-action erp-button variant="primary" routerLink="/items/new">New item</a>
        }
      </erp-data-grid>
    </erp-card>
  `,
  styles: `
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
  protected readonly category = signal<string | null>(null);
  protected readonly kind = signal<string | null>(null);
  protected readonly state = signal<string | null>('');
  protected readonly kinds = ['stockable', 'kit', 'combo', 'service'].map((k) => ({ value: k, label: kindName({ item_type: k }, this.ctx.industry() === 'restaurant') }));
  protected readonly states = [
    { value: '', label: 'All in use' },
    { value: 'active', label: 'Active' },
    { value: 'blocked', label: 'Blocked' },
    { value: 'discontinued', label: 'Discontinued' },
    { value: 'deleted', label: 'Deleted' },
  ];
  private readonly categories = toSignal(inject(LookupApi).categories().pipe(catchError(() => of([]))), { initialValue: [] });
  protected readonly categoryOptions = computed(() => this.categories().map((c) => ({ value: c.id, label: c.name })));
  protected readonly filtered = computed(() => !!(this.query().trim() || this.category() || this.kind() || this.state()));

  protected readonly list = listState<ItemRow>((cursor) => {
    const deleted = this.state() === 'deleted';
    return this.api.list(this.query().trim(), cursor, { category: this.category(), type: this.kind(), status: deleted ? null : this.state(), deleted });
  });

  /** Items come in name order; the API has no other sort. */
  protected readonly columns = computed<GridColumn<ItemRow>[]>(() => {
    const names = new Map(this.categories().map((c) => [c.id, c.name]));
    return [
      { field: 'name', header: 'Name' },
      { field: 'code', header: 'Code', width: '150px' },
      { field: 'category_id', header: 'Category', width: '170px', format: (r) => names.get(r.category_id ?? '') ?? '' },
      { field: 'item_type', header: 'Kind', width: '120px', format: (r) => kindName(r, this.ctx.industry() === 'restaurant') || statusLabel(r.item_type) },
      { field: 'base_uom', header: 'Unit', width: '80px' },
      { field: 'last_cost', header: 'Cost', type: 'money', width: '120px', format: (r) => (r.item_type === 'combo' ? HIDDEN : moneyOrDash(r.last_cost)) },
      { field: 'sale_price', header: 'Sale price', type: 'money', width: '120px', format: (r) => (r.is_sold === false ? HIDDEN : moneyOrDash(r.sale_price)) },
      {
        field: 'status',
        header: 'Status',
        type: 'badge',
        width: '120px',
        format: (r) => (r.deleted_at ? 'Deleted' : statusLabel(r.status)),
        tone: (r) => (r.deleted_at || r.status === 'blocked' ? 'danger' : r.status === 'active' ? 'success' : 'neutral'),
      },
    ];
  });

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      this.query();
      this.category();
      this.kind();
      this.state();
      this.ctx.companyId();
      clearTimeout(timer);
      timer = setTimeout(() => this.list.reload(), 200);
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(timer));
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'New item', handler: () => void this.router.navigateByUrl('/items/new') },
    ]);
  }

  /** Enter in the search box: a scanned barcode opens its item; anything else stays a search. */
  protected scan(): void {
    const code = this.query().trim();
    if (!/^\d{6,}$/.test(code)) return;
    this.api.byBarcode(code).subscribe({
      next: (hit) => {
        const id = hit.item?.id ?? hit.item_id;
        if (id) void this.router.navigate(['/items', id]);
      },
      error: () => undefined, // not a barcode: the list already searches for it
    });
  }

  protected open(row: ItemRow): void {
    void this.router.navigate(['/items', row.id]);
  }
}
