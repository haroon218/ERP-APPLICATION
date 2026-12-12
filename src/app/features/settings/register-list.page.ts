import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { catchError, of } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { translator } from '../../core/i18n/translator';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ButtonComponent, CardComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatDecimal } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { RegisterRow, RegistersApi } from './registers.api';
import { Branch, WarehouseRow } from './settings.api';

/** Settings → POS registers of the active company. Each PC running the POS picks one of them. */
@Component({
  selector: 'erp-register-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink, ButtonComponent, CardComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header [title]="'settings.registers.title' | transloco" [subtitle]="ctx.company()?.name ?? ''">
      <a erp-button variant="primary" routerLink="/settings/pos-registers/new">{{ 'settings.registers.new' | transloco }} <kbd>Alt N</kbd></a>
    </erp-page-header>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.data() ?? []"
        [loading]="list.loading()"
        [error]="list.error()"
        [emptyTitle]="'settings.registers.empty' | transloco"
        [emptyMessage]="'settings.registers.emptyHint' | transloco"
        (retry)="load()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
})
export class RegisterListPage {
  private readonly api = inject(RegistersApi);
  private readonly router = inject(Router);
  protected readonly ctx = inject(ContextStore);
  private readonly t = translator('settings');

  protected readonly list = loadState<RegisterRow[]>();
  /** For the branch and warehouse names; without permission to see them the columns stay empty. */
  private readonly branches = loadState<Branch[]>();
  private readonly warehouses = loadState<WarehouseRow[]>();

  protected readonly columns = computed<GridColumn<RegisterRow>[]>(() => {
    const t = this.t();
    const branchNames = new Map((this.branches.data() ?? []).map((b) => [b.id, b.name]));
    const warehouseNames = new Map((this.warehouses.data() ?? []).map((w) => [w.id, w.name]));
    return [
      { field: 'code', header: t('settings.field.code'), width: '120px' },
      { field: 'name', header: t('settings.field.name') },
      { field: 'branch_id', header: t('settings.field.branch'), format: (r) => (r.branch_id ? (branchNames.get(r.branch_id) ?? '') : '') },
      { field: 'warehouse_id', header: t('settings.field.warehouse'), format: (r) => warehouseNames.get(r.warehouse_id) ?? '' },
      {
        field: 'max_line_discount_pct',
        header: t('settings.field.maxDiscount'),
        width: '140px',
        format: (r) => (r.max_line_discount_pct === null ? t('settings.registers.noLimit') : `${formatDecimal(r.max_line_discount_pct, 2)}%`),
      },
      {
        field: 'open_shift_id',
        header: t('settings.field.shift'),
        width: '120px',
        type: 'badge',
        format: (r) => (r.open_shift_id ? t('settings.registers.shiftOpen') : t('settings.registers.shiftClosed')),
        tone: (r) => (r.open_shift_id ? 'info' : 'neutral'),
      },
      {
        field: 'is_active',
        header: t('settings.field.status'),
        width: '120px',
        type: 'badge',
        format: (r) => t(r.is_active ? 'settings.registers.active' : 'settings.registers.inactive'),
        tone: (r) => (r.is_active ? 'success' : 'neutral'),
      },
    ];
  });

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'New register', handler: () => void this.router.navigateByUrl('/settings/pos-registers/new') },
    ]);
    // Registers belong to a company: reload when the user switches company.
    effect(() => {
      if (!this.ctx.companyId()) return;
      untracked(() => {
        this.load();
        this.branches.run(this.api.branches().pipe(catchError(() => of([] as Branch[]))));
        this.warehouses.run(this.api.warehouses().pipe(catchError(() => of([] as WarehouseRow[]))));
      });
    });
  }

  protected load(): void {
    this.list.run(this.api.registers());
  }

  protected open(row: RegisterRow): void {
    void this.router.navigate(['/settings/pos-registers', row.id]);
  }
}
