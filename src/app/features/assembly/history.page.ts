import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { listState } from '../../shared/util/load';
import { LINKS } from '../reports/link-style';
import { MADE_KINDS, MadeSummary, MakeApi, madeLabel } from './make.api';

/** Everything that was made, mixed, repacked or taken apart, newest first. */
@Component({
  selector: 'erp-make-history-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Production history" subtitle="Everything made, mixed, repacked or taken apart, with its cost" />
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-autocomplete class="search" [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="item" placeholder="Item made or used" ariaLabel="Item" />
        <erp-select class="filter" [options]="kinds" [value]="kindIs()" (valueChange)="kindIs.set($event)" [clearable]="true" placeholder="Every kind" ariaLabel="Kind" />
        <erp-select class="filter" [options]="statuses" [value]="status()" (valueChange)="status.set($event)" [clearable]="true" placeholder="Any status" ariaLabel="Status" />
        <erp-input class="day end" type="date" [(value)]="from" ariaLabel="From date" />
        <span class="muted">to</span>
        <erp-input class="day" type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="Nothing made in this view"
        emptyMessage="Assemblies, mixes, repacks and work order output are listed here as soon as they are saved."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: [LINKS, `.day { width: 150px; }`],
})
export class MakeHistoryPage {
  private readonly api = inject(MakeApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly kinds = MADE_KINDS;
  protected readonly statuses = [
    { value: 'posted', label: 'Posted' },
    { value: 'cancelled', label: 'Cancelled' },
  ];
  /** `?kind=` from the making screens. */
  readonly kind = input<string>('');

  protected readonly item = signal<ItemRef | null>(null);
  protected readonly kindIs = signal<string | null>(null);
  protected readonly status = signal<string | null>(null);
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly list = listState<MadeSummary>((c) => this.api.history({ kind: this.kindIs(), status: this.status(), item_id: this.item()?.id, from: this.from(), to: this.to() }, c));

  protected readonly columns: GridColumn<MadeSummary>[] = [
    { field: 'doc_no', header: 'No.', width: '130px' },
    { field: 'date', header: 'Date', type: 'date', width: '130px' },
    { field: 'kind', header: 'Kind', width: '150px', format: (r) => madeLabel(r.kind) },
    { field: 'item_name', header: 'Item', format: (r) => (r.item_code ? `${r.item_name} (${r.item_code})` : r.item_name || '—') },
    { field: 'qty', header: 'Qty', type: 'qty', width: '110px' },
    { field: 'yield_pct', header: 'Yield', type: 'qty', width: '90px', format: (r) => (dec(r.yield_pct || '0').gt(0) ? `${trimZeros(dec(r.yield_pct).toFixed(1))}%` : '—') },
    { field: 'output_cost', header: 'Cost', type: 'money', width: '130px' },
    { field: 'status', header: 'Status', type: 'badge', width: '110px', format: (r) => (r.status === 'cancelled' ? 'Cancelled' : 'Posted'), tone: (r) => (r.status === 'cancelled' ? 'neutral' : 'success') },
  ];

  constructor() {
    effect(() => {
      const k = this.kind();
      untracked(() => this.kindIs.set(k || null));
    });
    effect(() => {
      this.item();
      this.kindIs();
      this.status();
      this.from();
      this.to();
      this.ctx.companyId();
      untracked(() => this.list.reload());
    });
  }

  protected open(m: MadeSummary): void {
    void this.router.navigate(['/make/history', m.id]);
  }
}
