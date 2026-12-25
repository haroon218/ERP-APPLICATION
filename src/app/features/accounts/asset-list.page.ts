import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState, loadState, today } from '../../shared/util/load';
import { AssetFormComponent } from './asset-form';
import { ASSET_STATUS, Asset, AssetRegister, AssetsApi } from './assets.api';

/** Accounts → Asset register: machines, vehicles, furniture and buildings, what they cost and what they are still worth. */
@Component({
  selector: 'erp-asset-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent, AssetFormComponent],
  template: `
    <erp-page-header title="Asset register" subtitle="Machines, vehicles, furniture and buildings the business keeps and uses">
      <a erp-button routerLink="/accounts/assets/report">Register report</a>
      @if (canAdd) {
        <button erp-button variant="primary" type="button" (click)="adding.set(true)">Add asset <kbd>Alt N</kbd></button>
      }
    </erp-page-header>
    @if (totals.data(); as t) {
      <div class="kpis">
        <div><b>{{ count() }}</b><span>In use today</span></div>
        <div><b>{{ t.cost | money }}</b><span>Cost</span></div>
        <div><b>{{ t.accumulated | money }}</b><span>Depreciation so far</span></div>
        <a routerLink="/accounts/assets/report" [class.bad]="!t.agrees"><b>{{ t.book_value | money }}</b><span>Book value{{ t.agrees ? '' : ' · does not agree with the ledger' }}</span></a>
      </div>
    }
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="q" placeholder="Name, number, tag or serial" ariaLabel="Search assets" />
        <erp-select class="filter" [options]="categories()" [value]="category()" (valueChange)="category.set($event)" [clearable]="true" placeholder="Any category" ariaLabel="Category" />
        <erp-select class="filter" [options]="statuses" [value]="status()" (valueChange)="status.set($event)" [clearable]="true" placeholder="Any status" ariaLabel="Status" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="filtered() ? 'No assets match' : 'No assets yet'"
        [emptyMessage]="filtered() ? 'Clear the search or the filters.' : 'Add the vehicles, machines and furniture you own. Their cost is spread over the years you use them.'"
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      >
        @if (canAdd && !filtered()) {
          <button grid-empty-action erp-button variant="primary" type="button" (click)="adding.set(true)">Add asset</button>
        }
      </erp-data-grid>
    </erp-card>
    @if (canAdd) {
      <erp-asset-form [(visible)]="adding" (saved)="open($event)" />
    }
  `,
})
export class AssetListPage {
  private readonly api = inject(AssetsApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly canAdd = inject(AuthStore).can('acct.fixed_asset.create');

  protected readonly adding = signal(false);
  protected readonly q = signal('');
  protected readonly category = signal<string | null>(null);
  protected readonly status = signal<string | null>(null);
  protected readonly statuses = Object.entries(ASSET_STATUS).map(([value, s]) => ({ value, label: s.label }));
  protected readonly categories = signal<{ value: string; label: string }[]>([]);
  protected readonly filtered = computed(() => !!(this.q().trim() || this.category() || this.status()));
  protected readonly totals = loadState<AssetRegister>();
  protected readonly count = computed(() => (this.totals.data()?.categories ?? []).reduce((n, c) => n + (c.assets?.length ?? 0), 0));
  protected readonly list = listState<Asset>((cursor) => this.api.list({ q: this.q(), category_id: this.category(), status: this.status() }, cursor));

  protected readonly columns: GridColumn<Asset>[] = [
    { field: 'code', header: 'Asset', width: '120px' },
    { field: 'name', header: 'Name' },
    { field: 'category_name', header: 'Category', width: '170px' },
    { field: 'place', header: 'Where', width: '190px', format: (a) => [a.warehouse_name || a.branch_name, a.custodian].filter(Boolean).join(' · ') },
    { field: 'cost', header: 'Cost', type: 'money', width: '130px' },
    { field: 'book_value', header: 'Book value', type: 'money', width: '130px' },
    { field: 'status', header: 'Status', type: 'badge', width: '120px', format: (a) => ASSET_STATUS[a.status]?.label ?? a.status, tone: (a) => ASSET_STATUS[a.status]?.tone ?? 'neutral' },
  ];

  constructor() {
    if (this.canAdd) {
      inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'alt+n', description: 'Add an asset', handler: () => this.adding.set(true) }]);
    }
    effect(() => {
      this.ctx.companyId();
      this.api.categories().subscribe({ next: (c) => this.categories.set(c.map((x) => ({ value: x.id, label: x.name }))), error: () => undefined });
      this.totals.run(this.api.register(today()));
    });
    effect(() => {
      this.q();
      this.category();
      this.status();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(a: Asset): void {
    void this.router.navigate(['/accounts/assets', a.id]);
  }
}
