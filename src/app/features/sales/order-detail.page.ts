import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { PAYMENT_METHODS, PaymentMethod } from '../../shared/data/lookup.api';
import { PrintService } from '../../shared/data/print.service';
import { DayPipe, MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
  StatusStepperComponent,
} from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec, formatMoney, toMoneyString } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { hasId } from '../../shared/util/ids';
import { statusLabel, statusTone } from '../../shared/util/status';
import { DeliveryRow, ORDER_STEPS, OrderDetail, OrderDetailLine, SalesDocsApi, pct, toDeliver } from './orders.api';

/** Delivery lines from the quantities typed (blank or 0 = not this time); null when a quantity is too much. */
export function deliveryLines(lines: OrderDetailLine[], qty: Record<string, string | undefined>): { order_line_id: string; qty: string }[] | null {
  const out: { order_line_id: string; qty: string }[] = [];
  for (const l of lines) {
    const q = qty[l.id];
    if (!q || dec(q).lte(0)) continue;
    if (dec(q).gt(dec(toDeliver(l)))) return null;
    out.push({ order_line_id: l.id, qty: q });
  }
  return out;
}

/** One sales order: lines, what is delivered and invoiced, and the next step. */
@Component({
  selector: 'erp-sales-order-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DayPipe,
    MoneyPipe,
    QtyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    StatusStepperComponent,
  ],
  template: `
    @if (state.error(); as err) {
      <erp-page-header title="Sales order" back="/sales/orders" backLabel="Sales orders" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-page-header title="Sales order" back="/sales/orders" backLabel="Sales orders" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let o = state.data()!;
      <erp-page-header [title]="'Sales order ' + o.doc_no" [subtitle]="o.customer_name + ', ' + (o.doc_date | day)" back="/sales/orders" backLabel="Sales orders">
        <erp-badge header-badge [tone]="tone(o.status)">{{ label(o.status) }}</erp-badge>
        @if (canCancel()) {
          <button erp-button variant="ghost" type="button" (click)="cancelOpen.set(true)">Cancel order</button>
        }
        @if (canPrint) {
          <button erp-button type="button" [loading]="print.busy()" (click)="print.print('sales.sales_order', o.id)">Print</button>
          <button erp-button type="button" [disabled]="print.busy()" (click)="print.whatsapp('sales.sales_order', o.id)">WhatsApp</button>
        }
        @if (canInvoice()) {
          <button erp-button type="button" [variant]="canDeliver() ? 'secondary' : 'primary'" (click)="startInvoice()">Invoice delivered goods</button>
        }
        @if (canRelease()) {
          <button erp-button variant="primary" type="button" data-release [loading]="busy()" (click)="release()">Release from hold</button>
        }
        @if (canDeliver()) {
          <button erp-button variant="primary" type="button" (click)="startDeliver()">Deliver</button>
        }
      </erp-page-header>

      <erp-problem-note [problem]="actionError()" />
      @if (o.status === 'on_hold') {
        <div class="note note-warning gap" data-hold-note>
          <strong>On credit hold</strong>
          <span>This order would take the customer over the credit limit, or they have overdue invoices. It cannot be delivered until someone who may approve orders releases it.</span>
        </div>
      }
      <div class="kpis">
        <div><b>{{ o.total | money }}</b><span>Order total, with tax</span></div>
        <div><b>{{ share(o.qty_delivered, o.qty) }}%</b><span>Delivered</span></div>
        <div><b>{{ share(o.qty_invoiced, o.qty) }}%</b><span>Invoiced</span></div>
        <div [class.bad]="late()"><b class="date">{{ o.expected_date ? (o.expected_date | day) : 'Any day' }}</b><span>Deliver by</span></div>
      </div>
      <div class="two">
        <div class="doc-stack">
          @if (o.status !== 'cancelled' && o.status !== 'on_hold') {
            <erp-card><erp-status-stepper [steps]="steps" [current]="o.status" /></erp-card>
          }
          <erp-card title="Items" [flush]="true">
            <div class="scroll">
              <table class="erp-table" aria-label="Items">
                <thead>
                  <tr><th>#</th><th>Item</th><th class="num">Ordered</th><th class="num">Delivered</th><th class="num">Invoiced</th><th class="num">Price</th><th class="num">Amount</th><th class="num">Tax</th><th></th></tr>
                </thead>
                <tbody>
                  @for (l of o.lines; track l.id) {
                    <tr>
                      <td>{{ l.line_no }}</td>
                      <td><strong>{{ l.item_name }}</strong></td>
                      <td class="num">{{ l.qty | qty }} {{ l.uom }}</td>
                      <td class="num">{{ l.qty_delivered | qty }}</td>
                      <td class="num">{{ l.qty_invoiced | qty }}</td>
                      <td class="num">{{ l.unit_price | money }}</td>
                      <td class="num">{{ l.line_total | money }}</td>
                      <td class="num">{{ l.tax_amount | money }}</td>
                      <td>
                        @if (left(l) !== '0' && open()) {
                          <erp-badge tone="warning">{{ left(l) | qty }} to send</erp-badge>
                        } @else if (left(l) === '0') {
                          <erp-badge tone="success">Sent</erp-badge>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </erp-card>
        </div>
        <div class="doc-stack">
          <erp-card title="Details">
            @if (canSeeAccount) {<a card-actions [routerLink]="['/credit/customers', o.customer_id]">Customer account</a>}
            <erp-facts [facts]="facts()" />
          </erp-card>
          @if (canSeeDeliveries) {
            <erp-card title="Deliveries" [flush]="true">
              <ul class="rows">
                @for (d of sent(); track d.id) {
                  <li>
                    <div class="grow">
                      <strong>{{ d.doc_no }}</strong>
                      <div class="muted">
                        {{ d.doc_date | day }},
                        @if (has(d.invoice_id)) {<a [routerLink]="['/sales/invoices', d.invoice_id]">invoice {{ d.invoice_no }}</a>} @else {not invoiced}
                      </div>
                    </div>
                    @if (canPrintDelivery) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Print ' + d.doc_no" (click)="print.print('sales.delivery', d.id)">Print</button>}
                  </li>
                } @empty {
                  <li class="muted">Nothing sent yet.</li>
                }
              </ul>
            </erp-card>
          }
        </div>
      </div>
    }

    <erp-dialog title="Deliver goods" [side]="true" width="520px" [(visible)]="deliverOpen">
      <p class="muted">Type what leaves the warehouse now. Leave a line blank to send it later. Batches go first-to-expire first.</p>
      <table class="erp-table">
        <thead><tr><th>Item</th><th class="num">Still to send</th><th class="num">Send now</th></tr></thead>
        <tbody>
          @for (l of openLines(); track l.id) {
            <tr>
              <td>{{ l.item_name }}</td>
              <td class="num">{{ left(l) | qty }} {{ l.uom }}</td>
              <td class="num"><erp-decimal-input [value]="dQty()[l.id] ?? ''" (valueChange)="setQty(l.id, $event)" [precision]="6" [compact]="true" [ariaLabel]="'Send ' + l.item_name" /></td>
            </tr>
          }
        </tbody>
      </table>
      <erp-form-field label="Date"><erp-input type="date" [(value)]="dDate" ariaLabel="Delivery date" /></erp-form-field>
      @if (dError()) {<p class="err" role="alert">{{ dError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="deliverOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="deliver()">Deliver</button>
      </div>
    </erp-dialog>

    <erp-dialog title="Invoice delivered goods" [side]="true" width="440px" [(visible)]="invoiceOpen">
      <p class="muted">Bills the customer for everything delivered and not yet invoiced. Money not taken now goes on the customer's account.</p>
      <div class="doc-head">
        <erp-form-field label="Date"><erp-input type="date" [(value)]="iDate" ariaLabel="Invoice date" /></erp-form-field>
        <erp-form-field label="Paid now" hint="0 = all on account."><erp-decimal-input [(value)]="iPaid" [precision]="2" ariaLabel="Paid now" /></erp-form-field>
        <erp-form-field label="Paid by"><erp-select [options]="methods" [(value)]="iMethod" ariaLabel="Payment method" /></erp-form-field>
      </div>
      @if (iError()) {<p class="err" role="alert">{{ iError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="invoiceOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="invoice()">Make invoice</button>
      </div>
    </erp-dialog>

    <erp-dialog title="Cancel order" [(visible)]="cancelOpen">
      <p>The reserved stock is released. An order with deliveries cannot be cancelled.</p>
      <erp-form-field label="Why is it cancelled?" [required]="true"><erp-input [(value)]="reason" ariaLabel="Reason" /></erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="cancelOpen.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" [loading]="busy()" [disabled]="!reason().trim()" (click)="cancel()">Cancel order</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    a[card-actions] {
      color: var(--brand-500);
    }
    .err {
      color: var(--danger);
    }
    .gap {
      margin-bottom: var(--sp-4);
    }
    .date {
      font-size: 18px;
    }
    .two {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 300px;
      gap: var(--sp-4);
      align-items: start;
    }
    .scroll {
      overflow-x: auto;
    }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    .grow {
      flex: 1;
    }
    @media (max-width: 1200px) {
      .two {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
})
export class SalesOrderDetailPage {
  private readonly api = inject(SalesDocsApi);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();

  protected readonly state = loadState<OrderDetail>();
  protected readonly steps = ORDER_STEPS;
  protected readonly left = toDeliver;
  protected readonly share = pct;
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;
  protected readonly has = hasId;
  protected readonly print = inject(PrintService);
  protected readonly canPrint = this.auth.can('sales.order.print');
  protected readonly canPrintDelivery = this.auth.can('sales.delivery.print');
  protected readonly canSeeDeliveries = this.auth.can('sales.delivery.view');
  protected readonly canSeeAccount = this.auth.can('reports.credit.view') || this.auth.can('acct.receipt.view');
  protected readonly sent = signal<DeliveryRow[]>([]);
  protected readonly methods = PAYMENT_METHODS;
  protected readonly busy = signal(false);
  protected readonly actionError = signal<ProblemDetails | null>(null);

  protected readonly deliverOpen = signal(false);
  protected readonly dQty = signal<Record<string, string | undefined>>({});
  protected readonly dDate = signal(today());
  protected readonly dError = signal('');
  protected readonly invoiceOpen = signal(false);
  protected readonly iDate = signal(today());
  protected readonly iPaid = signal('');
  protected readonly iMethod = signal<PaymentMethod>('cash');
  protected readonly iError = signal('');
  protected readonly cancelOpen = signal(false);
  protected readonly reason = signal('');

  protected readonly open = computed(() => ['confirmed', 'on_hold', 'picking', 'partially_delivered'].includes(this.state.data()?.status ?? ''));
  protected readonly openLines = computed(() => (this.state.data()?.lines ?? []).filter((l) => toDeliver(l) !== '0'));
  protected readonly canDeliver = computed(
    () => this.open() && this.state.data()?.status !== 'on_hold' && this.openLines().length > 0 && this.auth.can('sales.delivery.post'),
  );
  /** Credit hold (X2, ADR-0049): sales.order.approve lets the order go on. */
  protected readonly canRelease = computed(() => this.state.data()?.status === 'on_hold' && this.auth.can('sales.order.approve'));
  protected readonly canInvoice = computed(
    () => (this.state.data()?.lines ?? []).some((l) => dec(l.qty_delivered).gt(dec(l.qty_invoiced))) && this.auth.can('sales.invoice.post'),
  );
  protected readonly canCancel = computed(() => {
    const o = this.state.data();
    return !!o && this.open() && dec(o.qty_delivered).eq(0) && this.auth.can('sales.order.cancel');
  });
  protected readonly late = computed(() => {
    const o = this.state.data();
    return !!o?.expected_date && this.open() && dateOnly(o.expected_date) < today();
  });
  protected readonly facts = computed<[string, string][]>(() => {
    const o = this.state.data();
    if (!o) return [];
    return [
      ['Customer', o.customer_name],
      ['Deliver from', o.warehouse_name],
      ['Tax', formatMoney(o.tax_total)],
      ['Total', formatMoney(o.total)],
      ['Notes', o.notes],
    ];
  });

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.state.run(this.api.order(this.id()), (o) => {
      if (!this.canSeeDeliveries) return;
      this.api.deliveries({ customer_id: o.customer_id, from: dateOnly(o.doc_date) }).subscribe({
        next: (p) => this.sent.set(p.data.filter((d) => d.order_id === o.id)),
        error: () => this.sent.set([]),
      });
    });
  }

  protected setQty(lineId: string, v: string): void {
    this.dQty.update((q) => ({ ...q, [lineId]: v }));
  }

  protected startDeliver(): void {
    this.dQty.set(Object.fromEntries(this.openLines().map((l) => [l.id, toDeliver(l)])));
    this.dDate.set(today());
    this.dError.set('');
    this.deliverOpen.set(true);
  }

  protected deliver(): void {
    const o = this.state.data();
    if (!o) return;
    const lines = deliveryLines(o.lines ?? [], this.dQty());
    if (lines === null) return this.dError.set('A line is more than is still to send.');
    if (!lines.length) return this.dError.set('Type a quantity to send.');
    this.busy.set(true);
    this.api.deliver(o.id, { date: this.dDate(), lines }, newIdempotencyKey()).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.deliverOpen.set(false);
        this.toast.success(`Delivery ${r.doc_no} posted`, `Order is now ${statusLabel(r.order_status).toLowerCase()}.`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const p = toProblem(e);
        this.dError.set(p.detail || p.title);
      },
    });
  }

  protected startInvoice(): void {
    this.iDate.set(today());
    this.iPaid.set('');
    this.iError.set('');
    this.invoiceOpen.set(true);
  }

  protected invoice(): void {
    const o = this.state.data();
    if (!o) return;
    const paid = this.iPaid() && dec(this.iPaid()).gt(0) ? [{ method: this.iMethod(), amount: toMoneyString(this.iPaid()) }] : undefined;
    this.busy.set(true);
    this.api.invoiceOrder(o.id, { date: this.iDate(), payments: paid }, newIdempotencyKey()).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.invoiceOpen.set(false);
        this.toast.success(`Invoice ${r.doc_no} made`, `Total ${formatMoney(r.total)}.`);
        void this.router.navigate(['/sales/invoices', r.id]);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const p = toProblem(e);
        this.iError.set(p.detail || p.title);
      },
    });
  }

  protected release(): void {
    const o = this.state.data();
    if (!o || this.busy()) return;
    this.busy.set(true);
    this.api.releaseOrder(o.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.toast.success(`Order ${o.doc_no} released`, 'It can be delivered now.');
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.actionError.set(toProblem(e));
      },
    });
  }

  protected cancel(): void {
    const o = this.state.data();
    if (!o) return;
    this.busy.set(true);
    this.api.cancelOrder(o.id, this.reason().trim()).subscribe({
      next: () => {
        this.busy.set(false);
        this.cancelOpen.set(false);
        this.toast.success(`Order ${o.doc_no} cancelled`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.cancelOpen.set(false);
        this.actionError.set(toProblem(e));
      },
    });
  }
}
