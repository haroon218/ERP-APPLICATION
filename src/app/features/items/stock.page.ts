import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { catchError, of, tap } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ContextStore } from '../../core/context/context.store';
import { LookupApi } from '../../shared/data/lookup.api';
import { MoneyOrDashPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatQty, moneyOrDash } from '../../shared/util/decimal';
import { csvName, saveText } from '../../shared/util/download';
import { listState, today } from '../../shared/util/load';
import { ItemsApi, StockFilter, StockRow, StockTotals, reorderState } from './items.api';

/** On-hand text of a stock row: the server's mixed-unit text, else the quantity and base unit. */
export function onHandText(r: Pick<StockRow, 'qty' | 'qty_display' | 'base_uom_code'>): string {
  return r.qty_display || formatQty(r.qty, 6, r.base_uom_code);
}

/** Stock on hand by item, warehouse and lot (GET /reports/stock), with its value and a CSV export. */
@Component({
  selector: 'erp-stock-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyOrDashPipe, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Stock on hand" subtitle="What you have now, where it is, and what it is worth">
      @if (canExport) {
        <button erp-button type="button" [loading]="exporting()" (click)="exportCsv()">Download CSV</button>
      }
    </erp-page-header>
    @if (totals(); as t) {
      <div class="kpis">
        <div><b>{{ t.value | moneyOrDash }}</b><span>Stock value</span></div>
        <div><b>{{ t.rows }}</b><span>{{ t.rows === 1 ? 'Line' : 'Lines' }}</span></div>
      </div>
    }
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="query" placeholder="Search item" ariaLabel="Search stock" />
        <erp-select class="filter" [options]="warehouseOptions()" [(value)]="warehouseId" [clearable]="true" placeholder="All warehouses" ariaLabel="Warehouse" />
        <erp-select class="filter" [options]="categoryOptions()" [(value)]="categoryId" [clearable]="true" placeholder="All categories" ariaLabel="Category" />
        <label class="chk"><input type="checkbox" [checked]="belowReorder()" (change)="belowReorder.set($any($event.target).checked)" /> To reorder</label>
        <label class="chk"><input type="checkbox" [checked]="showZero()" (change)="showZero.set($any($event.target).checked)" /> Also with no stock</label>
      </div>
      <erp-problem-note [problem]="exportError()" />
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        dataKey="item_id"
        emptyTitle="No stock"
        emptyMessage="Stock appears here after your first purchase."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: `
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
    }
  `,
})
export class StockPage {
  private readonly api = inject(ItemsApi);
  private readonly lookups = inject(LookupApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly canExport = inject(AuthStore).can('reports.export');

  protected readonly query = signal('');
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly categoryId = signal<string | null>(null);
  protected readonly belowReorder = signal(false);
  protected readonly showZero = signal(false);
  protected readonly totals = signal<StockTotals | null>(null);
  protected readonly exporting = signal(false);
  protected readonly exportError = signal<ProblemDetails | null>(null);

  private readonly warehouses = toSignal(this.lookups.warehouses().pipe(catchError(() => of([]))), { initialValue: [] });
  private readonly categories = toSignal(this.lookups.categories().pipe(catchError(() => of([]))), { initialValue: [] });
  protected readonly warehouseOptions = computed(() => this.warehouses().map((w) => ({ value: w.id, label: w.name })));
  protected readonly categoryOptions = computed(() => this.categories().map((c) => ({ value: c.id, label: c.name })));

  private readonly filter = computed<StockFilter>(() => ({
    q: this.query(),
    warehouse_id: this.warehouseId(),
    category_id: this.categoryId(),
    below_reorder: this.belowReorder(),
    show_zero: this.showZero(),
  }));

  protected readonly list = listState<StockRow>((cursor) =>
    this.api.stock(this.filter(), cursor).pipe(
      tap((p) => {
        if (!cursor) this.totals.set(p.totals);
      }),
    ),
  );

  protected readonly columns: GridColumn<StockRow>[] = [
    { field: 'name', header: 'Item' },
    { field: 'code', header: 'Code', width: '120px' },
    { field: 'warehouse_name', header: 'Warehouse', width: '140px' },
    { field: 'lot_no', header: 'Batch', width: '110px', format: (r) => (r.lot_no ? r.lot_no + (r.expiry_date ? ` · exp ${r.expiry_date.slice(0, 10)}` : '') : '') },
    { field: 'qty', header: 'On hand', type: 'qty', format: onHandText },
    { field: 'reserved', header: 'Promised', type: 'qty' },
    { field: 'available', header: 'Free to sell', type: 'qty' },
    { field: 'avg_cost', header: 'Avg cost', type: 'money', format: (r) => moneyOrDash(r.avg_cost) },
    { field: 'value', header: 'Value', type: 'money', format: (r) => moneyOrDash(r.value) },
    { field: 'below_reorder', header: 'Level', type: 'badge', width: '80px', format: (r) => reorderState(r).label, tone: (r) => reorderState(r).tone },
  ];

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      this.filter();
      this.ctx.companyId();
      clearTimeout(timer);
      timer = setTimeout(() => {
        this.totals.set(null);
        this.list.reload();
      }, 200);
    });
  }

  protected exportCsv(): void {
    this.exporting.set(true);
    this.exportError.set(null);
    this.api.stockCsv(this.filter()).subscribe({
      next: (csv) => {
        this.exporting.set(false);
        saveText(csvName('stock-on-hand', today()), csv);
      },
      error: (e: unknown) => {
        this.exporting.set(false);
        this.exportError.set(toProblem(e));
      },
    });
  }

  protected open(row: StockRow): void {
    void this.router.navigate(['/items', row.item_id], { queryParams: { tab: 'stock' } });
  }
}
