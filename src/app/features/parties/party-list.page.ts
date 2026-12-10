import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { CanDirective } from '../../core/permissions/can.directive';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ButtonComponent, CardComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, formatMoney } from '../../shared/util/decimal';
import { listState } from '../../shared/util/load';
import { PartiesApi, PartyKind, PartyRow } from './parties.api';

@Component({
  selector: 'erp-party-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CanDirective, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header [title]="isCustomer() ? 'Customers' : 'Vendors'" [subtitle]="isCustomer() ? 'People who buy from you, and what they owe' : 'People you buy from, and what you owe them'">
      <a *erpCan="'core.party.create'" erp-button variant="primary" [routerLink]="newLink()">{{ isCustomer() ? 'New customer' : 'New vendor' }} <kbd>Alt N</kbd></a>
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-input type="search" [(value)]="query" placeholder="Search by name, code or phone" ariaLabel="Search" />
      </div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="isCustomer() ? 'No customers yet' : 'No vendors yet'"
        [emptyMessage]="query() ? 'Nothing matches your search.' : 'Add one now, or add them while making a sale or purchase.'"
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: `
    .bar {
      padding: var(--sp-3);
      max-width: 420px;
    }
  `,
})
export class PartyListPage {
  private readonly api = inject(PartiesApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);

  /** From route data. */
  readonly kind = input<PartyKind>('customer');
  protected readonly isCustomer = computed(() => this.kind() === 'customer');
  protected readonly newLink = computed(() => `/parties/${this.kind()}s/new`);

  protected readonly query = signal('');
  protected readonly list = listState<PartyRow>((cursor) => this.api.list(this.kind(), this.query().trim(), cursor));

  protected readonly columns = computed<GridColumn<PartyRow>[]>(() => [
    { field: 'code', header: 'Code', width: '130px' },
    { field: 'name', header: 'Name' },
    { field: 'phone', header: 'Phone' },
    { field: 'email', header: 'Email' },
    ...(this.isCustomer()
      ? ([
          {
            field: 'credit_limit',
            header: 'Credit limit',
            type: 'money',
            format: (r) => (dec(r.customer?.credit_limit).eq(0) ? 'No limit' : formatMoney(r.customer?.credit_limit)),
          },
          { field: 'credit_days', header: 'Days to pay', format: (r) => String(r.customer?.credit_days ?? 0) },
          {
            field: 'credit_policy',
            header: 'Over limit',
            type: 'badge',
            format: (r) => (r.customer?.credit_policy === 'block' ? 'Blocks sale' : 'Warns'),
            tone: (r) => (r.customer?.credit_policy === 'block' ? 'warning' : 'neutral'),
          },
        ] satisfies GridColumn<PartyRow>[])
      : ([{ field: 'credit_days', header: 'Days to pay', format: (r) => String(r.vendor?.credit_days ?? 0) }] satisfies GridColumn<PartyRow>[])),
  ]);

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      this.query();
      this.kind();
      this.ctx.companyId();
      clearTimeout(timer);
      timer = setTimeout(() => this.list.reload(), 200);
    });
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'New party', handler: () => void this.router.navigateByUrl(this.newLink()) },
    ]);
  }

  protected open(row: PartyRow): void {
    if (this.isCustomer()) void this.router.navigate(['/credit/customers', row.id]);
    else void this.router.navigate(['/parties/vendors', row.id]);
  }
}

