import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject } from '@angular/core';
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
import { Company, SettingsApi } from './settings.api';

/** Settings → Companies: the companies of the tenant the user may work in. */
@Component({
  selector: 'erp-company-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink, CanDirective, ButtonComponent, CardComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header [title]="'settings.companies.title' | transloco" [subtitle]="'settings.companies.subtitle' | transloco">
      <a *erpCan="'core.company.create'" erp-button variant="primary" routerLink="/settings/companies/new">{{ 'settings.companies.new' | transloco }} <kbd>Alt N</kbd></a>
    </erp-page-header>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.data() ?? []"
        [loading]="list.loading()"
        [error]="list.error()"
        [emptyTitle]="'settings.companies.empty' | transloco"
        (retry)="load()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
})
export class CompanyListPage {
  private readonly api = inject(SettingsApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  private readonly t = translator('settings');

  protected readonly list = loadState<Company[]>();

  protected readonly columns = computed<GridColumn<Company>[]>(() => {
    const t = this.t();
    const current = this.ctx.companyId();
    return [
      { field: 'code', header: t('settings.field.code'), width: '120px' },
      {
        field: 'name',
        header: t('settings.field.name'),
        format: (r) => (r.id === current ? `${r.name} · ${t('settings.companies.current')}` : r.name),
      },
      { field: 'base_currency', header: t('settings.field.currency'), width: '110px' },
      { field: 'country', header: t('settings.field.country'), width: '100px' },
      { field: 'timezone', header: t('settings.field.timezone') },
    ];
  });

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'New company', handler: () => this.create() },
    ]);
    this.load();
  }

  protected load(): void {
    this.list.run(this.api.companies());
  }

  protected open(row: Company): void {
    if (this.auth.can('core.company.view')) void this.router.navigate(['/settings/companies', row.id]);
  }

  private create(): void {
    if (this.auth.can('core.company.create')) void this.router.navigateByUrl('/settings/companies/new');
  }
}
