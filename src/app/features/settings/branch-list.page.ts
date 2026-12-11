import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { translator } from '../../core/i18n/translator';
import { CanDirective } from '../../core/permissions/can.directive';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ButtonComponent, CardComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { Branch, SettingsApi, branchToForm } from './settings.api';

/** Settings → Branches of the active company. */
@Component({
  selector: 'erp-branch-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink, CanDirective, ButtonComponent, CardComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header [title]="'settings.branches.title' | transloco" [subtitle]="ctx.company()?.name ?? ''">
      <a *erpCan="'core.branch.create'" erp-button variant="primary" routerLink="/settings/branches/new">{{ 'settings.branches.new' | transloco }} <kbd>Alt N</kbd></a>
    </erp-page-header>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.data() ?? []"
        [loading]="list.loading()"
        [error]="list.error()"
        [emptyTitle]="'settings.branches.empty' | transloco"
        (retry)="load()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
})
export class BranchListPage {
  private readonly api = inject(SettingsApi);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStore);
  protected readonly ctx = inject(ContextStore);
  private readonly t = translator('settings');

  protected readonly list = loadState<Branch[]>();

  protected readonly columns = computed<GridColumn<Branch>[]>(() => {
    const t = this.t();
    return [
      { field: 'code', header: t('settings.field.code'), width: '120px' },
      { field: 'name', header: t('settings.field.name') },
      { field: 'city', header: t('settings.field.city'), format: (r) => branchToForm(r).city },
      { field: 'phone', header: t('settings.field.phone') },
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
      { combo: 'alt+n', description: 'New branch', handler: () => this.create() },
    ]);
    // Reload when the user switches company.
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.list.run(this.api.branches());
  }

  protected open(row: Branch): void {
    void this.router.navigate(['/settings/branches', row.id]);
  }

  private create(): void {
    if (this.auth.can('core.branch.create')) void this.router.navigateByUrl('/settings/branches/new');
  }
}
