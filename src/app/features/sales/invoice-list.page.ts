import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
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
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Sales invoices" subtitle="Every sale from Quick Sale, Point of Sale and On Approval">
      @if (canSeeReturns) {
        <a erp-button routerLink="/sales/returns">Returns</a>
      }
      @if (canSell) {
        <a erp-button variant="primary" routerLink="/sales/quick">Quick Sale</a>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" placeholder="Any customer" ariaLabel="Customer" />
        <erp-select [options]="kinds" [(value)]="kind" ariaLabel="Kind of sale" />
        <erp-input type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      @if (list.rows().length) {
        <p class="sum muted">
          {{ list.rows().length }} {{ list.rows().length === 1 ? 'sale' : 'sales' }} · total {{ total() | money }} · still owed <strong>{{ owed() | money }}</strong>
          @if (seeProfit) {
            · profit <strong>{{ profit() | money }}</strong>
          }
        </p>
      }
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No sales in these dates"
        emptyMessage="Sales appear here when you sell with Quick Sale, the register or On Approval."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: `
    .bar {
      display: grid;
      grid-template-columns: minmax(0, 300px) 180px 160px 160px;
      gap: var(--sp-3);
      padding: var(--sp-3);
    }
    @media (max-width: 900px) {
      .bar {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      }
    }
    .sum {
      margin: 0;
      padding: 0 var(--sp-3) var(--sp-2);
      font-size: 13px;
    }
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

  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly kind = signal<string | null>('');
  protected readonly from = signal(`${today().slice(0, 7)}-01`);
  protected readonly to = signal(today());
  protected readonly list = listState<InvoiceRow>(() =>
    this.api.invoices({ customer_id: this.customer()?.id, kind: this.kind(), from: this.from(), to: this.to() }),
  );
  private readonly live = computed(() => this.list.rows().filter((i) => i.status !== 'cancelled'));
  protected readonly total = computed(() => toFixed(sum(this.live().map((i) => i.total)), 2));
  protected readonly owed = computed(() => toFixed(sum(this.live().map((i) => i.open_amount)), 2));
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
