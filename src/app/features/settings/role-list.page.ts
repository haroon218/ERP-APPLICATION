import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthStore } from '../../core/auth/auth.store';
import { translator } from '../../core/i18n/translator';
import { CanDirective } from '../../core/permissions/can.directive';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ButtonComponent, CardComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { RolesApi } from './roles.api';
import { Role } from './users.api';

/** Settings → Roles & Permissions: every role of the account and how much it may see. */
@Component({
  selector: 'erp-role-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink, CanDirective, ButtonComponent, CardComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header [title]="'settings.roles.title' | transloco" [subtitle]="'settings.roles.subtitle' | transloco">
      <a *erpCan="'core.role.create'" erp-button variant="primary" routerLink="/settings/roles/new">{{ 'settings.roles.new' | transloco }} <kbd>Alt N</kbd></a>
    </erp-page-header>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns()"
        [rows]="rows()"
        [loading]="roles.loading()"
        [error]="roles.error()"
        [emptyTitle]="'settings.roles.empty' | transloco"
        (retry)="load()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
})
export class RoleListPage {
  private readonly api = inject(RolesApi);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStore);
  private readonly t = translator('settings');

  protected readonly roles = loadState<Role[]>();
  /** The owner first, then built-in roles, then the account's own, each by name. */
  protected readonly rows = computed(() =>
    [...(this.roles.data() ?? [])].sort(
      (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
    ),
  );

  protected readonly columns = computed<GridColumn<Role>[]>(() => {
    const t = this.t();
    return [
      { field: 'name', header: t('settings.field.name') },
      { field: 'code', header: t('settings.field.code'), width: '160px' },
      {
        field: 'permissions',
        header: t('settings.roles.access'),
        format: (r) => (r.permissions.includes('*') ? t('settings.roles.everything') : t('settings.roles.permissionCount', { n: r.permissions.length })),
      },
      {
        field: 'is_system',
        header: t('settings.roles.kind'),
        width: '130px',
        type: 'badge',
        format: (r) => t(r.is_system ? 'settings.roles.builtIn' : 'settings.roles.custom'),
        tone: (r) => (r.is_system ? 'neutral' : 'info'),
      },
    ];
  });

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'alt+n', description: 'New role', handler: () => this.create() }]);
    this.load();
  }

  protected load(): void {
    this.roles.run(this.api.roles());
  }

  protected open(row: Role): void {
    void this.router.navigate(['/settings/roles', row.id]);
  }

  private create(): void {
    if (this.auth.can('core.role.create')) void this.router.navigateByUrl('/settings/roles/new');
  }
}

function rank(r: Role): number {
  if (r.code === 'owner') return 0;
  return r.is_system ? 1 : 2;
}
