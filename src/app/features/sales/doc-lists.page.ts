import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PartyRef, Warehouse, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { PrintService } from '../../shared/data/print.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, DialogComponent, FactsComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { addDays, dateOnly } from '../../shared/util/dates';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { listState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { DeliveryRow, OrderRow, QuotationRow, SalesDocsApi, hasId, pct } from './orders.api';

export { pct } from './orders.api';

/** Order states with goods still to send. */
const TO_SEND = ['confirmed', 'on_hold', 'picking', 'partially_delivered'];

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
  protected worth(rows: { total: string }[]): string {
    return toFixed(sum(rows.map((r) => r.total)), 2);
  }
  protected shortcut(description: string, route: string, permission: string): void {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'alt+n', description, handler: () => void (this.auth.can(permission) && this.router.navigateByUrl(route)) }]);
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
  <div class="toolbar">
    <erp-autocomplete class="search" [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" placeholder="Any customer" ariaLabel="Customer" />
    <erp-select class="filter" [options]="statuses" [value]="status()" (valueChange)="status.set($event ?? '')" ariaLabel="Status" />
    <erp-input class="filter" type="date" [(value)]="from" ariaLabel="From date" />
    <erp-input class="filter" type="date" [(value)]="to" ariaLabel="To date" />
  </div>`;
const FOOT = `.foot { display: flex; justify-content: flex-end; gap: var(--sp-2); }`;
const GRID = 'scrollHeight="calc(100vh - 380px)"';
const opts = (list: string[]) => [{ value: '', label: 'Any status' }, ...list.map((s) => ({ value: s, label: statusLabel(s) }))];

/** Sell → Quotations: prices offered; "Make order" turns one into a sales order. */
@Component({
  selector: 'erp-quotation-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, DialogComponent, FactsComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Quotations" subtitle="Prices offered to customers">
      @if (auth.can('sales.quotation.create')) {
        <a erp-button variant="primary" routerLink="/sales/quotations/new"><erp-icon name="plus" [size]="16" />New quotation <kbd>Alt N</kbd></a>
      }
    </erp-page-header>
    <div class="kpis">
      <div><b>{{ waiting().length }}</b><span>Waiting for an answer</span></div>
      <div><b>{{ worth(waiting()) | money }}</b><span>Worth</span></div>
      <div [class.warn]="expiring() > 0"><b>{{ expiring() }}</b><span>Run out within 7 days</span></div>
      <div class="good"><b>{{ won() }}</b><span>Became orders</span></div>
    </div>
    <erp-card [flush]="true">
      ${FILTER_BAR}
      <erp-data-grid [columns]="columns" [rows]="list.rows()" [loading]="list.loading()" [error]="list.error()" [hasMore]="list.hasMore()" ${GRID}
        emptyTitle="No quotations in these dates" emptyMessage="A quotation is a price offer; it reserves and posts nothing."
        (loadMore)="list.more()" (retry)="list.reload()" (rowClick)="pick($event)">
        @if (auth.can('sales.quotation.create')) {<a grid-empty-action erp-button variant="primary" routerLink="/sales/quotations/new">New quotation</a>}
      </erp-data-grid>
    </erp-card>

    <erp-dialog [title]="picked() ? 'Quotation ' + picked()!.doc_no : ''" [side]="true" width="440px" [(visible)]="open">
      @if (picked(); as q) {
        <div class="doc-stack">
          <erp-facts [facts]="facts()" />
          @if (has(q.order_id)) {
            <div class="note note-info">This quotation became order {{ q.order_no }}.</div>
          } @else if (isOpen(q.status)) {
            @if (auth.can('sales.order.post')) {
              <erp-card title="Customer said yes?" subtitle="Make a sales order: lines and prices are copied and the stock is reserved.">
                <div class="doc-stack">
                  <erp-form-field label="Deliver from" [required]="true">
                    <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
                  </erp-form-field>
                  <label class="chk"><input type="checkbox" [checked]="backorder()" (change)="backorder.set($any($event.target).checked)" /> Take it even if stock is short</label>
                  @if (error()) {<p class="err" role="alert">{{ error() }}</p>}
                </div>
              </erp-card>
            }
          } @else {
            <div class="note note-warning">This quotation is {{ label(q.status).toLowerCase() }}.</div>
          }
        </div>
      }
      <div dialog-footer class="foot">
        @if (auth.can('sales.quotation.print')) {
          <button erp-button type="button" [loading]="print.busy()" (click)="print.print('sales.quotation', picked()!.id)">Print</button>
          <button erp-button type="button" [disabled]="print.busy()" (click)="print.whatsapp('sales.quotation', picked()!.id)">WhatsApp</button>
        }
        @if (has(picked()?.order_id)) {
          <a erp-button variant="primary" [routerLink]="['/sales/orders', picked()!.order_id]" (click)="open.set(false)">Open the order</a>
        } @else if (isOpen(picked()?.status) && auth.can('sales.order.post')) {
          <button erp-button variant="primary" type="button" [loading]="busy()" [disabled]="!warehouseId()" (click)="convert()">Make order</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: FOOT + `.chk { font-size: 13px; } .err { margin: 0; color: var(--danger); }`,
})
export class QuotationListPage extends DocListBase {
  private readonly toast = inject(ToastService);
  protected readonly statuses = opts(['open', 'converted', 'expired', 'rejected', 'cancelled']);
  protected readonly list = listState<QuotationRow>(() => this.api.quotations(this.filter()));
  protected readonly print = inject(PrintService);
  protected readonly waiting = computed(() => this.list.rows().filter((q) => this.isOpen(q.status)));
  protected readonly won = computed(() => this.list.rows().filter((q) => hasId(q.order_id)).length);
  protected readonly expiring = computed(() => {
    const soon = addDays(today(), 7);
    return this.waiting().filter((q) => q.valid_until && dateOnly(q.valid_until) <= soon).length;
  });
  protected readonly facts = computed<[string, string][]>(() => {
    const q = this.picked();
    if (!q) return [];
    return [
      ['Customer', q.customer_name],
      ['Status', statusLabel(q.status)],
      ['Date', dateOnly(q.doc_date)],
      ['Valid until', q.valid_until ? dateOnly(q.valid_until) : 'No end date'],
      ['Tax', formatMoney(q.tax_total)],
      ['Total', formatMoney(q.total)],
    ];
  });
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
    this.shortcut('New quotation', '/sales/quotations/new', 'sales.quotation.create');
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
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Sales orders" subtitle="Orders to deliver and invoice">
      <a erp-button routerLink="/sales/deliveries">Deliveries</a>
      @if (auth.can('sales.order.post')) {
        <a erp-button variant="primary" routerLink="/sales/orders/new"><erp-icon name="plus" [size]="16" />New order <kbd>Alt N</kbd></a>
      }
    </erp-page-header>
    <div class="kpis">
      <div><b>{{ toSend().length }}</b><span>To deliver</span></div>
      <div><b>{{ worth(toSend()) | money }}</b><span>Worth</span></div>
      <div [class.bad]="late() > 0"><b>{{ late() }}</b><span>Past the delivery date</span></div>
      <div [class.warn]="held() > 0"><b>{{ held() }}</b><span>On credit hold</span></div>
    </div>
    <erp-card [flush]="true">
      ${FILTER_BAR}
      <erp-data-grid [columns]="columns" [rows]="list.rows()" [loading]="list.loading()" [error]="list.error()" [hasMore]="list.hasMore()" ${GRID}
        emptyTitle="No orders in these dates" emptyMessage="Make an order, or turn a quotation into one."
        (loadMore)="list.more()" (retry)="list.reload()" (rowClick)="openOrder($event)">
        @if (auth.can('sales.order.post')) {<a grid-empty-action erp-button variant="primary" routerLink="/sales/orders/new">New order</a>}
      </erp-data-grid>
    </erp-card>
  `,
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

  protected readonly toSend = computed(() => this.list.rows().filter((o) => TO_SEND.includes(o.status)));
  protected readonly late = computed(() => this.toSend().filter((o) => o.expected_date && dateOnly(o.expected_date) < today()).length);
  protected readonly held = computed(() => this.list.rows().filter((o) => o.status === 'on_hold').length);

  constructor() {
    super();
    this.shortcut('New order', '/sales/orders/new', 'sales.order.post');
    this.watch(() => this.list.reload());
  }

  protected openOrder(o: OrderRow): void {
    void this.router.navigate(['/sales/orders', o.id]);
  }
}

/** Sell → Deliveries: goods sent against orders (cost posted), and the invoice made for them. */
@Component({
  selector: 'erp-delivery-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, DialogComponent, FactsComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Deliveries" subtitle="Goods sent to customers against orders">
      <a erp-button routerLink="/sales/orders">Sales orders</a>
    </erp-page-header>
    <erp-card [flush]="true">
      ${FILTER_BAR}
      <erp-data-grid [columns]="columns" [rows]="list.rows()" [loading]="list.loading()" [error]="list.error()" [hasMore]="list.hasMore()" ${GRID}
        emptyTitle="No deliveries in these dates" emptyMessage="Open a sales order and choose Deliver."
        (loadMore)="list.more()" (retry)="list.reload()" (rowClick)="picked.set($event)" />
    </erp-card>
    <erp-dialog [title]="'Delivery ' + (picked()?.doc_no ?? '')" [side]="true" width="420px" [visible]="!!picked()" (visibleChange)="$event || picked.set(null)">
      <erp-facts [facts]="facts()" />
      <div dialog-footer class="foot">
        @if (auth.can('sales.delivery.print')) {
          <button erp-button type="button" [loading]="print.busy()" (click)="print.print('sales.delivery', picked()!.id)">Print delivery note</button>
        }
        @if (has(picked()?.invoice_id) && auth.can('sales.invoice.view')) {
          <a erp-button [routerLink]="['/sales/invoices', picked()?.invoice_id]">Open invoice</a>
        }
        <a erp-button variant="primary" [routerLink]="['/sales/orders', picked()?.order_id]">Open order</a>
      </div>
    </erp-dialog>
  `,
  styles: FOOT,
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

  protected readonly print = inject(PrintService);
  protected readonly has = hasId;
  protected readonly picked = signal<DeliveryRow | null>(null);
  protected readonly facts = computed<[string, string][]>(() => {
    const d = this.picked();
    if (!d) return [];
    return [
      ['Customer', d.customer_name],
      ['Date', dateOnly(d.doc_date)],
      ['Order', d.order_no],
      ['From', d.warehouse_name],
      ['Quantity', trimZeros(d.qty)],
      ['Invoice', d.invoice_no || 'Not invoiced yet'],
      ['Status', statusLabel(d.status)],
    ];
  });

  constructor() {
    super();
    this.watch(() => this.list.reload());
  }
}
