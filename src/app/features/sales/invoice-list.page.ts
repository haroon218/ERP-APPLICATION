import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { Tone } from '../../shared/ui/basics';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { listState, today } from '../../shared/util/load';
import { InvoiceRow, SalesApi } from './sales.api';

/** What the sale earns now: its profit less the profit of goods that came back. */
export function profitAfterReturns(i: Pick<InvoiceRow, 'profit' | 'returned_profit'>): string {
  return toFixed(dec(i.profit).minus(dec(i.returned_profit)), 2);
}

/** How the sale was made, in the words of the screens that make it. */
export const SALE_KINDS: Record<string, string> = { quick: 'Quick Sale', invoice: 'Invoice', pos: 'Point of Sale' };

/** "Cancelled", "Paid", "Part paid" or "Unpaid" from what is still owed on the invoice. */
export function invoicePayState(i: Pick<InvoiceRow, 'status' | 'total' | 'credit_amount'> & { open_amount?: string }): { label: string; tone: Tone } {
  if (i.status === 'cancelled') return { label: 'Cancelled', tone: 'danger' };
  const open = dec(i.open_amount ?? i.credit_amount);
  if (open.lte(0)) return { label: 'Paid', tone: 'success' };
  if (open.lt(dec(i.total))) return { label: 'Part paid', tone: 'warning' };
  return { label: 'Unpaid', tone: 'info' };
}

/** Sales invoices: every sale, what was paid, what went on account and, for those allowed, the profit. */
@Component({
  selector: 'erp-invoice-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Sales invoices" subtitle="Every sale from Quick Sale, the register, orders and On Approval">
      @if (canSeeReturns) {
        <a erp-button routerLink="/sales/returns">Returns</a>
      }
      @if (canSell) {
        <a erp-button variant="primary" routerLink="/sales/quick"><erp-icon name="plus" [size]="16" />New sale <kbd>Alt N</kbd></a>
      }
    </erp-page-header>
    <div class="kpis">
      <div><b>{{ live().length }}{{ list.hasMore() ? '+' : '' }}</b><span>Sales in these dates</span></div>
      <div><b>{{ total() | money }}</b><span>Sold</span></div>
      <div [class.warn]="someOwed()"><b>{{ owed() | money }}</b><span>Still owed</span></div>
      @if (seeProfit) {
        <div><b>{{ profit() | money }}</b><span>Profit after returns</span></div>
      }
    </div>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-autocomplete class="search" [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" placeholder="Any customer" ariaLabel="Customer" />
        <erp-select class="filter" [options]="kinds" [(value)]="kind" ariaLabel="Kind of sale" />
        <erp-input class="filter" type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input class="filter" type="date" [(value)]="to" ariaLabel="To date" />
        <div class="end seg" role="group" aria-label="Payment">
          <button type="button" [attr.aria-pressed]="!unpaid()" (click)="unpaid.set(false)">All</button>
          <button type="button" [attr.aria-pressed]="unpaid()" (click)="unpaid.set(true)">Unpaid</button>
        </div>
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="shown()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        scrollHeight="calc(100vh - 380px)"
        [emptyTitle]="unpaid() ? 'Nothing unpaid in these dates' : 'No sales in these dates'"
        emptyMessage="Sales appear here when you sell with Quick Sale, the register or On Approval."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      >
        @if (canSell) {<a grid-empty-action erp-button variant="primary" routerLink="/sales/quick">New sale</a>}
      </erp-data-grid>
    </erp-card>
  `,
})
export class InvoiceListPage {
  private readonly api = inject(SalesApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly seeProfit = this.auth.can('sales.profit.view');
  protected readonly canSell = this.auth.can('sales.quick_sale.post');
  protected readonly canSeeReturns = this.auth.can('sales.return.view');
  protected readonly kinds = [{ value: '', label: 'All sales' }, ...Object.entries(SALE_KINDS).map(([value, label]) => ({ value, label }))];

  /** `?customer_id=`: the customer the list starts with (from their account). */
  readonly customer_id = input<string>('');
  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly kind = signal<string | null>('');
  protected readonly from = signal(`${today().slice(0, 7)}-01`);
  protected readonly to = signal(today());
  protected readonly list = listState<InvoiceRow>(() =>
    this.api.invoices({ customer_id: this.customer()?.id, kind: this.kind(), from: this.from(), to: this.to() }),
  );
  protected readonly live = computed(() => this.list.rows().filter((i) => i.status !== 'cancelled'));
  protected readonly total = computed(() => toFixed(sum(this.live().map((i) => i.total)), 2));
  protected readonly owed = computed(() => toFixed(sum(this.live().map((i) => i.open_amount)), 2));
  protected readonly someOwed = computed(() => dec(this.owed()).gt(0));
  protected readonly unpaid = signal(false);
  protected readonly shown = computed(() => (this.unpaid() ? this.live().filter((i) => dec(i.open_amount).gt(0)) : this.list.rows()));
  protected readonly profit = computed(() => toFixed(sum(this.live().map(profitAfterReturns)), 2));

  protected readonly columns: GridColumn<InvoiceRow>[] = [
    { field: 'doc_no', header: 'Invoice', width: '130px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'customer_name', header: 'Customer', format: (r) => r.customer_name || 'Walk-in' },
    { field: 'kind', header: 'Sold by', width: '130px', format: (r) => SALE_KINDS[r.kind] ?? r.kind },
    { field: 'total', header: 'Total', type: 'money' },
    { field: 'paid_amount', header: 'Paid at sale', type: 'money' },
    { field: 'open_amount', header: 'Still owed', type: 'money' },
    ...(this.seeProfit ? [{ field: 'profit', header: 'Profit', type: 'money', format: (r) => formatMoney(profitAfterReturns(r)) } as GridColumn<InvoiceRow>] : []),
    { field: 'status', header: 'Payment', type: 'badge', format: (r) => invoicePayState(r).label, tone: (r) => invoicePayState(r).tone },
  ];

  constructor() {
    effect(() => {
      const id = this.customer_id();
      if (!id) return;
      untracked(() => {
        this.from.set(`${+today().slice(0, 4) - 1}-01-01`);
        this.lookups.party(id).subscribe({ next: (p) => this.customer.set(p), error: () => undefined });
      });
    });
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'New sale', handler: () => void (this.canSell && this.router.navigateByUrl('/sales/quick')) },
    ]);
    effect(() => {
      this.customer();
      this.kind();
      this.from();
      this.to();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(i: InvoiceRow): void {
    void this.router.navigate(['/sales/invoices', i.id]);
  }
}
