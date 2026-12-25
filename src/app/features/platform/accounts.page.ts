import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { translator } from '../../core/i18n/translator';
import { ButtonComponent, CardComponent, InputComponent, IconComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState } from '../../shared/util/load';
import { PlatformApi, STATUS_TONE, TenantSummary } from './platform.api';

/** Operator console home: every company account, newest first, with search and "New company account". */
@Component({
  selector: 'erp-platform-accounts-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink, ButtonComponent, CardComponent, InputComponent, IconComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header [title]="'platform.accounts.title' | transloco" [subtitle]="'platform.accounts.subtitle' | transloco">
      <a erp-button variant="primary" routerLink="/platform/accounts/new"><erp-icon name="plus" [size]="16" />{{ 'platform.accounts.new' | transloco }}</a>
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [value]="query()" (valueChange)="search($event)" [placeholder]="'platform.accounts.search' | transloco" [ariaLabel]="'platform.accounts.search' | transloco" />
      </div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="'platform.accounts.empty' | transloco"
        scrollHeight="calc(100vh - 300px)"
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
})
export class PlatformAccountsPage {
  private readonly api = inject(PlatformApi);
  private readonly router = inject(Router);
  private readonly t = translator('platform');
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly query = signal('');
  protected readonly list = listState<TenantSummary>((cursor) => this.api.tenants(this.query().trim(), cursor));

  protected readonly columns = computed<GridColumn<TenantSummary>[]>(() => {
    const t = this.t();
    return [
      { field: 'name', header: t('platform.accounts.col.name') },
      { field: 'slug', header: t('platform.accounts.col.slug'), width: '240px' },
      {
        field: 'status',
        header: t('platform.accounts.col.status'),
        width: '130px',
        type: 'badge',
        format: (r) => t(`platform.status.${r.status}`),
        tone: (r) => STATUS_TONE[r.status] ?? 'neutral',
      },
      { field: 'created_at', header: t('platform.accounts.col.created'), width: '130px', type: 'date' },
    ];
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    this.list.reload();
  }

  /** Searches a moment after the operator stops typing. */
  protected search(q: string): void {
    this.query.set(q);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.list.reload(), 300);
  }

  protected open(row: TenantSummary): void {
    void this.router.navigate(['/platform/accounts', row.id]);
  }
}
