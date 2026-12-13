import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, Warehouse, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { dec } from '../../shared/util/decimal';
import { listState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { DeliveryRow, OrderRow, QuotationRow, SalesDocsApi, hasId } from './orders.api';

/** Customer and date filters every sales document list has. */
abstract class DocListBase {
  protected readonly api = inject(SalesDocsApi);
  protected readonly router = inject(Router);
  protected readonly ctx = inject(ContextStore);
  protected readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly status = signal('');
  protected readonly from = signal(`${today().slice(0, 8)}01`);
  protected readonly to = signal(today());
  protected filter() {
    return { customer_id: this.customer()?.id, status: this.status() || null, from: this.from(), to: this.to() };
  }
  protected watch(reload: () => void): void {
    effect(() => {
      this.filter();
      this.ctx.companyId();
      reload();
    });
  }
}

const FILTER_BAR = `
  <div class="bar">
    <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" placeholder="Any customer" ariaLabel="Customer" />
    <erp-select [options]="statuses" [value]="status()" (valueChange)="status.set($event ?? '')" ariaLabel="Status" />
    <erp-input type="date" [(value)]="from" ariaLabel="From date" />
    <erp-input type="date" [(value)]="to" ariaLabel="To date" />
  </div>`;
const BAR_STYLE = `
  .bar { display: grid; grid-template-columns: minmax(0, 280px) 180px 160px 160px; gap: var(--sp-3); padding: var(--sp-3); }
  @media (max-width: 900px) { .bar { grid-template-columns: minmax(0, 1fr); } }
`;
const opts = (list: string[]) => [{ value: '', label: 'Any status' }, ...list.map((s) => ({ value: s, label: statusLabel(s) }))];

/** Sell → Quotations: prices offered; "Make order" turns one into a sales order. */
@Component({
  selector: 'erp-quotation-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Quotations" subtitle="Prices offered to customers">
      @if (auth.can('sales.quotation.create')) {
        <a erp-button variant="primary" routerLink="/sales/quotations/new">New quotation</a>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      ${FILTER_BAR}
      <erp-data-grid [columns]="columns" [rows]="list.rows()" [loading]="list.loading()" [error]="list.error()" [hasMore]="list.hasMore()"
        emptyTitle="No quotations in these dates" emptyMessage="A quotation is a price offer; it reserves and posts nothing."
        (loadMore)="list.more()" (retry)="list.reload()" (rowClick)="pick($event)" />
    </erp-card>

    <erp-dialog [title]="picked() ? 'Quotation ' + picked()!.doc_no : ''" [(visible)]="open">
      @if (picked(); as q) {
        @if (has(q.order_id)) {
          <p>This quotation became order {{ q.order_no }}.</p>
        } @else if (isOpen(q.status)) {
          <p>Make a sales order for {{ q.customer_name }} from this quotation. Its lines and prices are copied and the stock is reserved.</p>
          <erp-form-field label="Deliver from" [required]="true">
            <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
          </erp-form-field>
          <label class="chk"><input type="checkbox" [checked]="backorder()" (change)="backorder.set($any($event.target).checked)" /> Take it even if stock is short</label>
          @if (error()) {<p class="err" role="alert">{{ error() }}</p>}
        } @else {
          <p>This quotation is {{ label(q.status) }}.</p>
        }
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Close</button>
        @if (has(picked()?.order_id)) {
          <a erp-button variant="primary" [routerLink]="['/sales/orders', picked()!.order_id]" (click)="open.set(false)">Open the order</a>
        } @else if (isOpen(picked()?.status) && auth.can('sales.order.post')) {
          <button erp-button variant="primary" type="button" [loading]="busy()" [disabled]="!warehouseId()" (click)="convert()">Make order</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: BAR_STYLE + `.chk { display: block; margin-top: var(--sp-2); font-size: 13px; } .err { color: var(--danger); }`,
})
export class QuotationListPage extends DocListBase {
  private readonly toast = inject(ToastService);
  protected readonly statuses = opts(['open', 'converted', 'expired', 'rejected', 'cancelled']);
  protected readonly list = listState<QuotationRow>(() => this.api.quotations(this.filter()));
  protected readonly label = statusLabel;
  protected readonly has = hasId;
  protected isOpen(s: string | undefined): boolean {
    return s === 'draft' || s === 'sent' || s === 'accepted';
  }
  protected readonly columns: GridColumn<QuotationRow>[] = [
    { field: 'doc_no', header: 'Quotation', width: '130px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'customer_name', header: 'Customer' },
    { field: 'valid_until', header: 'Valid until', type: 'date', width: '110px' },
    { field: 'total', header: 'Total', type: 'money' },
    { field: 'status', header: 'Status', type: 'badge', width: '120px', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
    { field: 'order_no', header: 'Order', width: '120px' },
  ];

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly picked = signal<QuotationRow | null>(null);
  protected readonly open = signal(false);
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly backorder = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    super();
    this.watch(() => this.list.reload());
    this.lookups.warehouses().subscribe((w) => {
      this.warehouses.set(w);
      this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
    });
  }

  protected pick(q: QuotationRow): void {
    this.picked.set(q);
    this.error.set('');
    this.open.set(true);
  }

  protected convert(): void {
    const q = this.picked();
    if (!q || !this.warehouseId()) return;
    this.busy.set(true);
    this.api.createOrder({ quotation_id: q.id, warehouse_id: this.warehouseId()!, date: today(), allow_backorder: this.backorder() || undefined }, newIdempotencyKey()).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.open.set(false);
        this.toast.success(`Order ${r.doc_no} made from ${q.doc_no}`);
        void this.router.navigate(['/sales/orders', r.id]);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const p = toProblem(e);
        this.error.set(p.detail || p.title);
      },
    });
  }
}

/** Sell → Sales orders: what customers ordered, how much is delivered and invoiced. */
@Component({
  selector: 'erp-sales-order-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Sales orders" subtitle="Orders to deliver and invoice">
      <a erp-button routerLink="/sales/deliveries">Deliveries</a>
      @if (auth.can('sales.order.post')) {
        <a erp-button variant="primary" routerLink="/sales/orders/new">New order</a>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      ${FILTER_BAR}
      <erp-data-grid [columns]="columns" [rows]="list.rows()" [loading]="list.loading()" [error]="list.error()" [hasMore]="list.hasMore()"
        emptyTitle="No orders in these dates" emptyMessage="Make an order, or turn a quotation into one."
        (loadMore)="list.more()" (retry)="list.reload()" (rowClick)="openOrder($event)" />
    </erp-card>
  `,
  styles: BAR_STYLE,
})
export class SalesOrderListPage extends DocListBase {
  protected readonly statuses = opts(['open', 'confirmed', 'on_hold', 'partially_delivered', 'delivered', 'closed', 'cancelled']);
  protected readonly list = listState<OrderRow>(() => this.api.orders(this.filter()));
  protected readonly columns: GridColumn<OrderRow>[] = [
    { field: 'doc_no', header: 'Order', width: '120px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'customer_name', header: 'Customer' },
    { field: 'warehouse_name', header: 'From', width: '140px' },
    { field: 'expected_date', header: 'Deliver by', type: 'date', width: '110px' },
    { field: 'total', header: 'Total', type: 'money' },
    { field: 'qty_delivered', header: 'Delivered', width: '110px', format: (r) => `${pct(r.qty_delivered, r.qty)}%` },
    { field: 'status', header: 'Status', type: 'badge', width: '150px', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];

  constructor() {
    super();
    this.watch(() => this.list.reload());
  }

  protected openOrder(o: OrderRow): void {
    void this.router.navigate(['/sales/orders', o.id]);
  }
}

/** Share of `part` in `whole`, whole percent. */
export function pct(part: string, whole: string): string {
  const w = dec(whole || 0);
  return w.gt(0) ? dec(part || 0).times(100).div(w).round(0, 1).toString() : '0';
}

/** Sell → Deliveries: goods sent against orders (cost posted), and the invoice made for them. */
@Component({
  selector: 'erp-delivery-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Deliveries" subtitle="Goods sent to customers against orders">
      <a erp-button routerLink="/sales/orders">Sales orders</a>
    </erp-page-header>
    <erp-card [flush]="true">
      ${FILTER_BAR}
      <erp-data-grid [columns]="columns" [rows]="list.rows()" [loading]="list.loading()" [error]="list.error()" [hasMore]="list.hasMore()"
        emptyTitle="No deliveries in these dates" emptyMessage="Open a sales order and choose Deliver."
        (loadMore)="list.more()" (retry)="list.reload()" (rowClick)="openOrder($event)" />
    </erp-card>
  `,
  styles: BAR_STYLE,
})
export class DeliveryListPage extends DocListBase {
  protected readonly statuses = opts(['delivered', 'cancelled']);
  protected readonly list = listState<DeliveryRow>(() => this.api.deliveries(this.filter()));
  protected readonly columns: GridColumn<DeliveryRow>[] = [
    { field: 'doc_no', header: 'Delivery', width: '120px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'order_no', header: 'Order', width: '120px' },
    { field: 'customer_name', header: 'Customer' },
    { field: 'warehouse_name', header: 'From', width: '140px' },
    { field: 'qty', header: 'Qty', type: 'qty', width: '100px' },
    { field: 'invoice_no', header: 'Invoice', width: '120px', format: (r) => r.invoice_no || 'Not yet' },
  ];

  constructor() {
    super();
    this.watch(() => this.list.reload());
  }

  protected openOrder(d: DeliveryRow): void {
    void this.router.navigate(['/sales/orders', d.order_id]);
  }
}
