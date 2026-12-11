import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { translator } from '../../core/i18n/translator';
import { CanDirective } from '../../core/permissions/can.directive';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ButtonComponent, CardComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { Branch, SettingsApi, WarehouseRow } from './settings.api';

/** Settings → Warehouses of the active company, optionally for one branch. */
@Component({
  selector: 'erp-warehouse-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink, CanDirective, ButtonComponent, CardComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header [title]="'settings.warehouses.title' | transloco" [subtitle]="ctx.company()?.name ?? ''">
      <a *erpCan="'core.warehouse.create'" erp-button variant="primary" routerLink="/settings/warehouses/new">{{ 'settings.warehouses.new' | transloco }} <kbd>Alt N</kbd></a>
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-select [options]="branchOptions()" [(value)]="branchId" [ariaLabel]="'settings.field.branch' | transloco" />
      </div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.data() ?? []"
        [loading]="list.loading()"
        [error]="list.error()"
        [emptyTitle]="'settings.warehouses.empty' | transloco"
        (retry)="load()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: `
    .bar {
      padding: var(--sp-3);
      max-inline-size: 320px;
    }
  `,
})
export class WarehouseListPage {
  private readonly api = inject(SettingsApi);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStore);
  protected readonly ctx = inject(ContextStore);
  private readonly t = translator('settings');

  protected readonly list = loadState<WarehouseRow[]>();
  private readonly branches = loadState<Branch[]>();
  /** '' shows every branch. */
  protected readonly branchId = signal<string | null>('');

  protected readonly branchOptions = computed(() => [
    { value: '', label: this.t()('settings.warehouses.allBranches') },
    ...(this.branches.data() ?? []).map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` })),
  ]);

  protected readonly columns = computed<GridColumn<WarehouseRow>[]>(() => {
    const t = this.t();
    const names = new Map((this.branches.data() ?? []).map((b) => [b.id, b.name]));
    return [
      { field: 'code', header: t('settings.field.code'), width: '120px' },
      { field: 'name', header: t('settings.field.name') },
      { field: 'branch_id', header: t('settings.field.branch'), format: (r) => names.get(r.branch_id) ?? '' },
      { field: 'kind', header: t('settings.field.kind'), width: '130px', format: (r) => t(`settings.kind.${r.kind}`) },
      { field: 'bin_depth', header: t('settings.field.binDepth'), width: '110px', format: (r) => String(r.bin_depth) },
      {
        field: 'is_active',
        header: t('settings.field.status'),
        width: '120px',
        type: 'badge',
        format: (r) => t(r.is_active ? 'settings.status.active' : 'settings.status.closed'),
        tone: (r) => (r.is_active ? 'success' : 'neutral'),
      },
    ];
  });

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'New warehouse', handler: () => this.create() },
    ]);
    effect(() => {
      if (!this.ctx.companyId()) return;
      untracked(() => {
        this.branchId.set('');
        this.branches.run(this.api.branches());
      });
    });
    effect(() => {
      const branch = this.branchId();
      if (this.ctx.companyId()) untracked(() => this.load(branch ?? ''));
    });
  }

  protected load(branch = this.branchId() ?? ''): void {
    this.list.run(this.api.warehouses(branch || undefined));
  }

  protected open(row: WarehouseRow): void {
    void this.router.navigate(['/settings/warehouses', row.id]);
  }

  private create(): void {
    if (this.auth.can('core.warehouse.create')) void this.router.navigateByUrl('/settings/warehouses/new');
  }
}
