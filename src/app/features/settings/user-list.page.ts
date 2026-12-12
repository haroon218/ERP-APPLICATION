import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { Subject, debounceTime } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { translator } from '../../core/i18n/translator';
import { CanDirective } from '../../core/permissions/can.directive';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ButtonComponent, CardComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState } from '../../shared/util/load';
import { UserRow, UsersApi, roleNames } from './users.api';

/** Settings → Users: the staff who can sign in, with their roles. Search by name or email. */
@Component({
  selector: 'erp-user-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink, CanDirective, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header [title]="'settings.users.title' | transloco" [subtitle]="'settings.users.subtitle' | transloco">
      <a *erpCan="'core.user.create'" erp-button variant="primary" routerLink="/settings/users/new">{{ 'settings.users.new' | transloco }} <kbd>Alt N</kbd></a>
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-input type="search" [value]="search()" (valueChange)="typed.next($event)" [placeholder]="'settings.users.search' | transloco" [ariaLabel]="'settings.users.search' | transloco" />
      </div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="(search() ? 'settings.users.noMatch' : 'settings.users.empty') | transloco"
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: `
    .bar {
      padding: var(--sp-3);
      max-inline-size: 360px;
    }
  `,
})
export class UserListPage {
  private readonly api = inject(UsersApi);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStore);
  private readonly t = translator('settings');

  protected readonly typed = new Subject<string>();
  protected readonly search = signal('');
  protected readonly list = listState<UserRow>((cursor) => this.api.users(this.search(), cursor));

  protected readonly columns = computed<GridColumn<UserRow>[]>(() => {
    const t = this.t();
    return [
      { field: 'full_name', header: t('settings.field.fullName') },
      { field: 'email', header: t('settings.field.email') },
      { field: 'roles', header: t('settings.field.roles'), format: (r) => roleNames(r) || t('settings.users.noRoles') },
      { field: 'last_login_at', header: t('settings.field.lastSignIn'), type: 'date', width: '130px' },
      {
        field: 'is_active',
        header: t('settings.field.status'),
        width: '120px',
        type: 'badge',
        format: (r) => t(r.is_active ? 'settings.users.active' : 'settings.users.inactive'),
        tone: (r) => (r.is_active ? 'success' : 'neutral'),
      },
    ];
  });

  constructor() {
    const destroy = inject(DestroyRef);
    inject(ShortcutService).registerFor(destroy, [{ combo: 'alt+n', description: 'New user', handler: () => this.create() }]);
    this.typed.pipe(debounceTime(250), takeUntilDestroyed(destroy)).subscribe((q) => this.search.set(q.trim()));
    // Users belong to the whole account, not to one company: only a new search reloads the list.
    effect(() => {
      this.search();
      untracked(() => this.list.reload());
    });
  }

  protected open(row: UserRow): void {
    void this.router.navigate(['/settings/users', row.id]);
  }

  private create(): void {
    if (this.auth.can('core.user.create')) void this.router.navigateByUrl('/settings/users/new');
  }
}
