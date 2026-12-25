import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { PrintService } from '../../shared/data/print.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, DialogComponent, FactsComponent, IconComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { hasId } from '../../shared/util/ids';
import { listState, today } from '../../shared/util/load';
import { dateOnly } from '../../shared/util/dates';
import { ReturnRow, SalesApi } from './sales.api';

/** How the money went back, in plain words. */
export const REFUND_LABELS: Record<string, string> = {
  credit_account: 'On account',
  cash: 'Cash',
  bank: 'Bank',
  store_credit: 'Store credit',
  credit_note: 'On account',
  exchange: 'Exchange',
};

/** Sales returns: what came back, against which sale, and how the money went back. */
@Component({
  selector: 'erp-return-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, DialogComponent, FactsComponent, IconComponent, InputComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header title="Sales returns" subtitle="Goods customers brought back">
      @if (canLoose) {
        <a erp-button routerLink="/sales/returns/without-sale">Return without the sale</a>
      }
      @if (canReturn) {
        <a erp-button variant="primary" routerLink="/sales/returns/new"><erp-icon name="plus" [size]="16" />Return goods <kbd>Alt N</kbd></a>
      }
    </erp-page-header>
    <div class="kpis">
      <div><b>{{ list.rows().length }}{{ list.hasMore() ? '+' : '' }}</b><span>Returns in these dates</span></div>
      <div><b>{{ total() | money }}</b><span>Taken back</span></div>
      <div><b>{{ paidBack() | money }}</b><span>Paid back in cash or by bank</span></div>
    </div>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-autocomplete class="search" [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" placeholder="Any customer" ariaLabel="Customer" />
        <erp-input class="filter" type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input class="filter" type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        scrollHeight="calc(100vh - 380px)"
        emptyTitle="No returns in these dates"
        emptyMessage="When a customer brings goods back, find their sale and say what came back."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="picked.set($event)"
      >
        @if (canReturn) {<a grid-empty-action erp-button variant="primary" routerLink="/sales/returns/new">Return goods</a>}
      </erp-data-grid>
    </erp-card>

    <erp-dialog [title]="'Return ' + (picked()?.doc_no ?? '')" [side]="true" width="420px" [visible]="!!picked()" (visibleChange)="$event || picked.set(null)">
      <erp-facts [facts]="facts()" />
      <div dialog-footer class="foot">
        @if (canPrint) {
          <button erp-button type="button" [loading]="print.busy()" (click)="print.print('sales.sales_return', picked()!.id)">Print</button>
        }
        @if (canSale && has(picked()?.invoice_id)) {
          <a erp-button variant="primary" [routerLink]="['/sales/invoices', picked()?.invoice_id]">Open the sale</a>
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .foot {
      display: flex;
      justify-content: flex-end;
      gap: var(--sp-2);
    }
  `,
})
export class ReturnListPage {
  private readonly api = inject(SalesApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  private readonly auth = inject(AuthStore);
  protected readonly print = inject(PrintService);
  protected readonly has = hasId;
  protected readonly canReturn = this.auth.can('sales.return.post');
  protected readonly canLoose = this.canReturn && this.auth.can('sales.return.without_invoice');
  protected readonly canPrint = this.auth.can('sales.return.print');
  protected readonly canSale = this.auth.can('sales.invoice.view');
  protected readonly picked = signal<ReturnRow | null>(null);

  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly from = signal(`${today().slice(0, 7)}-01`);
  protected readonly to = signal(today());
  protected readonly list = listState<ReturnRow>(() => this.api.returns({ customer_id: this.customer()?.id, from: this.from(), to: this.to() }));
  protected readonly total = computed(() => toFixed(sum(this.list.rows().map((r) => r.total)), 2));

  protected readonly paidBack = computed(() => toFixed(sum(this.list.rows().filter((r) => ['cash', 'bank'].includes(r.refund_method)).map((r) => r.total)), 2));
  protected readonly facts = computed<[string, string][]>(() => {
    const r = this.picked();
    if (!r) return [];
    return [
      ['Customer', r.customer_name || 'Walk-in customer'],
      ['Date', dateOnly(r.doc_date)],
      ['From sale', r.invoice_no || 'Not known'],
      ['Money', REFUND_LABELS[r.refund_method] ?? r.refund_method],
      ['Total', formatMoney(r.total)],
      ['Tax given back', formatMoney(r.tax_total)],
      ['Warehouse', r.warehouse_name],
      ['Reason', r.reason],
    ];
  });

  protected readonly columns: GridColumn<ReturnRow>[] = [
    { field: 'doc_no', header: 'Return', width: '130px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'invoice_no', header: 'Sale', width: '130px', format: (r) => r.invoice_no || 'Not known' },
    { field: 'customer_name', header: 'Customer', format: (r) => r.customer_name || 'Walk-in' },
    { field: 'refund_method', header: 'Money', width: '120px', format: (r) => REFUND_LABELS[r.refund_method] ?? r.refund_method },
    { field: 'total', header: 'Total', type: 'money' },
    { field: 'reason', header: 'Reason' },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'Return goods', handler: () => void (this.canReturn && this.router.navigateByUrl('/sales/returns/new')) },
    ]);
    effect(() => {
      this.customer();
      this.from();
      this.to();
      this.ctx.companyId();
      this.list.reload();
    });
  }
}
