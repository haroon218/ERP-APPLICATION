import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi } from '../../shared/data/lookup.api';
import { ButtonComponent, CardComponent, IconComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dateOnly } from '../../shared/util/dates';
import { listState } from '../../shared/util/load';
import { ADJUSTMENT_KIND, ADJUSTMENT_STATUS, Adjustment, ReasonCode, WriteOffApi } from './write-off.api';

/** Stock → Adjustments: every document that changed stock by hand, and those waiting for approval. */
@Component({
  selector: 'erp-adjustment-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, IconComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Stock adjustments" subtitle="Corrections, write-offs and opening stock">
      @if (canWriteOff) {<a erp-button routerLink="/inventory/write-off">Write off</a>}
      @if (canCreate) {<a erp-button variant="primary" routerLink="/inventory/adjustments/new"><erp-icon name="plus" [size]="16" />New adjustment</a>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-select class="filter" [options]="kinds" [(value)]="kind" ariaLabel="Kind" />
        <erp-select class="filter" [options]="statuses" [(value)]="status" ariaLabel="Status" />
      </div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="kind() || status() ? 'Nothing matches' : 'No adjustments yet'"
        emptyMessage="Correct a stock figure that is wrong, or write off what is lost."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
})
export class AdjustmentListPage {
  private readonly api = inject(WriteOffApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('inventory.adjustment.create');
  protected readonly canWriteOff = this.auth.can('inventory.adjustment.write_off');

  protected readonly kinds = [{ value: '', label: 'All kinds' }, ...Object.entries(ADJUSTMENT_KIND).map(([value, label]) => ({ value, label }))];
  protected readonly statuses = [{ value: '', label: 'All statuses' }, ...(['draft', 'submitted', 'posted', 'cancelled'] as const).map((value) => ({ value, label: ADJUSTMENT_STATUS[value].label }))];
  protected readonly kind = signal<string | null>('');
  protected readonly status = signal<string | null>('');
  protected readonly list = listState<Adjustment>((cursor) => this.api.list(this.kind(), this.status(), cursor));

  private readonly warehouses = toSignal(inject(LookupApi).warehouses().pipe(catchError(() => of([]))), { initialValue: [] });
  private readonly reasons = toSignal(this.api.reasons().pipe(catchError(() => of([] as ReasonCode[]))), { initialValue: [] as ReasonCode[] });
  protected readonly columns = computed<GridColumn<Adjustment>[]>(() => [
    { field: 'doc_no', header: 'Number', width: '150px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '120px', format: (r) => dateOnly(r.doc_date) },
    { field: 'kind', header: 'Kind', width: '130px', format: (r) => ADJUSTMENT_KIND[r.kind] ?? r.kind },
    { field: 'warehouse_id', header: 'Warehouse', width: '170px', format: (r) => this.warehouses().find((w) => w.id === r.warehouse_id)?.name ?? '' },
    { field: 'reason', header: 'Reason', format: (r) => this.reasons().find((x) => x.id === r.reason_code_id)?.name ?? '' },
    { field: 'notes', header: 'Note', format: (r) => r.notes ?? '' },
    { field: 'total_value', header: 'Value', type: 'money', width: '130px' },
    { field: 'status', header: 'Status', type: 'badge', width: '170px', format: (r) => ADJUSTMENT_STATUS[r.status]?.label ?? r.status, tone: (r) => ADJUSTMENT_STATUS[r.status]?.tone ?? 'neutral' },
  ]);

  constructor() {
    effect(() => {
      this.kind();
      this.status();
      this.ctx.companyId();
      this.list.reload();
    });
    if (this.canCreate) {
      inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'alt+n', description: 'New adjustment', handler: () => void this.router.navigateByUrl('/inventory/adjustments/new') }]);
    }
  }

  protected open(a: Adjustment): void {
    void this.router.navigate(['/inventory/adjustments', a.id]);
  }
}
