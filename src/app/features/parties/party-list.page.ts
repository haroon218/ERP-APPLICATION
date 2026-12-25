import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { CanDirective } from '../../core/permissions/can.directive';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, formatMoney } from '../../shared/util/decimal';
import { listState } from '../../shared/util/load';
import { ltr } from '../../shared/util/bidi';
import { PartiesApi, PartyBalances, PartyKind, PartyRow, accountLink } from './parties.api';

/** Customers or vendors: search, group and archive filters, and what each one owes. A row opens the account. */
@Component({
  selector: 'erp-party-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CanDirective, MoneyPipe, ButtonComponent, CardComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header [title]="isCustomer() ? 'Customers' : 'Vendors'" [subtitle]="isCustomer() ? 'People and businesses who buy from you, and what they owe' : 'People and businesses you buy from, and what you owe them'">
      @if (isCustomer() && canReceive()) {
        <a erp-button routerLink="/credit/receive">Receive payment</a>
      }
      <a *erpCan="'core.party.create'" erp-button variant="primary" [routerLink]="newLink()"><erp-icon name="plus" [size]="16" />{{ isCustomer() ? 'New customer' : 'New vendor' }} <kbd>Alt N</kbd></a>
    </erp-page-header>

    @if (balances(); as b) {
      <div class="kpis">
        <div><b>{{ b.totals.total | money }}</b><span>{{ isCustomer() ? 'Customers owe you' : 'You owe vendors' }}</span></div>
        <div [class.bad]="positive(b.totals.overdue)"><b>{{ b.totals.overdue | money }}</b><span>Overdue</span></div>
        <div><b>{{ b.byParty.size }}</b><span>With a balance</span></div>
        <div><b>{{ b.totals.credits | money }}</b><span>{{ isCustomer() ? 'Advances and credit notes' : 'Advances paid' }}</span></div>
      </div>
    }

    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="query" placeholder="Search by name, code or phone" ariaLabel="Search" />
        @if (isCustomer() && groups().length) {
          <erp-select class="filter" [options]="groupOptions()" [(value)]="group" ariaLabel="Customer group" />
        }
        <div class="seg end" role="group" aria-label="Which ones">
          <button type="button" [attr.aria-pressed]="!archived()" (click)="archived.set(false)">In use</button>
          <button type="button" [attr.aria-pressed]="archived()" (click)="archived.set(true)">Archived</button>
        </div>
      </div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="emptyTitle()"
        [emptyMessage]="filtered() ? 'Nothing matches these filters.' : archived() ? 'Archived records can be brought back from here.' : 'Add one now, or add them while making a sale or purchase.'"
        scrollHeight="calc(100vh - 380px)"
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      >
        @if (!filtered() && !archived() && canCreate()) {
          <a grid-empty-action erp-button variant="primary" [routerLink]="newLink()">{{ isCustomer() ? 'New customer' : 'New vendor' }}</a>
        }
      </erp-data-grid>
    </erp-card>
  `,
})
export class PartyListPage {
  private readonly api = inject(PartiesApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);

  /** From route data. */
  readonly kind = input<PartyKind>('customer');
  protected readonly isCustomer = computed(() => this.kind() === 'customer');
  protected readonly newLink = computed(() => `/parties/${this.kind()}s/new`);
  protected readonly canCreate = computed(() => this.auth.can('core.party.create'));
  protected readonly canReceive = computed(() => this.auth.can('acct.receipt.post'));

  protected readonly query = signal('');
  protected readonly archived = signal(false);
  protected readonly group = signal<string | null>('');
  protected readonly groups = signal<{ id: string; name: string }[]>([]);
  protected readonly groupOptions = computed(() => [{ value: '', label: 'All groups' }, ...this.groups().map((g) => ({ value: g.id, label: g.name }))]);
  protected readonly filtered = computed(() => !!this.query().trim() || !!this.group());
  protected readonly balances = signal<PartyBalances | null>(null);
  protected readonly list = listState<PartyRow>((cursor) =>
    this.api.list(this.kind(), this.query().trim(), cursor, { archived: this.archived(), groupId: this.isCustomer() ? (this.group() ?? '') : '' }),
  );
  protected readonly emptyTitle = computed(() => {
    const who = this.isCustomer() ? 'customers' : 'vendors';
    return this.filtered() ? 'No matches' : this.archived() ? `No archived ${who}` : `No ${who} yet`;
  });

  protected readonly columns = computed<GridColumn<PartyRow>[]>(() => {
    const b = this.balances()?.byParty;
    return [
      { field: 'name', header: 'Name' },
      { field: 'code', header: 'Code', width: '140px' },
      { field: 'phone', header: 'Phone', width: '160px', format: (r) => ltr(r.phone || r.whatsapp) },
      { field: 'email', header: 'Email' },
      {
        field: 'both',
        header: 'Also',
        width: '110px',
        type: 'badge',
        format: (r) => (r.is_customer && r.is_vendor ? (this.isCustomer() ? 'Vendor' : 'Customer') : ''),
      },
      ...(b
        ? ([
            { field: 'overdue', header: 'Overdue', type: 'money', width: '140px', format: (r) => blankZero(b.get(r.id)?.overdue) },
            { field: 'total', header: this.isCustomer() ? 'Owes' : 'You owe', type: 'money', width: '150px', format: (r) => blankZero(b.get(r.id)?.total) },
          ] satisfies GridColumn<PartyRow>[])
        : []),
    ];
  });

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      this.query();
      this.kind();
      this.archived();
      this.group();
      this.ctx.companyId();
      clearTimeout(timer);
      timer = setTimeout(() => this.list.reload(), 200);
    });
    effect(() => {
      const kind = this.kind();
      this.ctx.companyId();
      untracked(() => {
        this.balances.set(null);
        if (this.auth.can('reports.acct.view') || (kind === 'customer' && this.auth.can('reports.credit.view'))) {
          this.api.balances(kind).subscribe({ next: (b) => this.balances.set(b), error: () => this.balances.set(null) });
        }
        if (kind === 'customer' && this.auth.can('core.customer.view')) {
          this.api.customerGroups().subscribe({ next: (g) => this.groups.set(g), error: () => this.groups.set([]) });
        }
      });
    });
    const destroy = inject(DestroyRef);
    destroy.onDestroy(() => clearTimeout(timer));
    inject(ShortcutService).registerFor(destroy, [
      { combo: 'alt+n', description: 'New party', handler: () => void this.router.navigateByUrl(this.newLink()) },
    ]);
  }

  protected positive(v: string): boolean {
    return dec(v).gt(0);
  }

  protected open(row: PartyRow): void {
    void this.router.navigate(accountLink(this.kind(), row.id, (p) => this.auth.can(p)));
  }
}

/** Nothing owed stays empty, so the amounts that matter stand out. */
function blankZero(v: string | undefined): string {
  return v === undefined || dec(v).eq(0) ? '' : formatMoney(v);
}
