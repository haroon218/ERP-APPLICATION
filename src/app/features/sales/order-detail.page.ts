import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { PAYMENT_METHODS, PaymentMethod } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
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
import { statusLabel } from '../../shared/util/status';
import { ORDER_STEPS, OrderDetail, OrderDetailLine, SalesDocsApi, toDeliver } from './orders.api';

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
      <erp-page-header title="Sales order" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-page-header title="Sales order" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let o = state.data()!;
      <erp-page-header [title]="'Sales order ' + o.doc_no" [subtitle]="o.customer_name">
        <a erp-button routerLink="/sales/orders">All orders</a>
        @if (canCancel()) {
          <button erp-button variant="danger" type="button" (click)="cancelOpen.set(true)">Cancel order</button>
        }
        @if (canRelease()) {
          <button erp-button variant="primary" type="button" data-release [loading]="busy()" (click)="release()">Release from hold</button>
        }
        @if (canInvoice()) {
          <button erp-button type="button" (click)="startInvoice()">Invoice delivered goods</button>
        }
        @if (canDeliver()) {
          <button erp-button variant="primary" type="button" (click)="startDeliver()">Deliver</button>
        }
      </erp-page-header>

      <div class="doc-stack">
        <erp-problem-note [problem]="actionError()" />
        @if (o.status === 'on_hold') {
          <p class="hold-note" data-hold-note>
            On credit hold: this order would take the customer over the credit limit, or the customer has overdue invoices.
            It cannot be delivered until someone who may approve orders releases it.
          </p>
        }
        <erp-card>
          <erp-status-stepper [steps]="steps" [current]="o.status" />
          <erp-facts [facts]="facts()" />
        </erp-card>
        <erp-card title="Lines" [flush]="true">
          <table class="erp-table">
            <thead>
              <tr><th>#</th><th>Item</th><th class="num">Ordered</th><th class="num">Price</th><th class="num">Amount</th><th class="num">Tax</th><th class="num">Delivered</th><th class="num">Invoiced</th><th></th></tr>
            </thead>
            <tbody>
              @for (l of o.lines; track l.id) {
                <tr>
                  <td>{{ l.line_no }}</td>
                  <td>{{ l.item_name }}</td>
                  <td class="num">{{ l.qty | qty }} {{ l.uom }}</td>
                  <td class="num">{{ l.unit_price | money: 4 }}</td>
                  <td class="num">{{ l.line_total | money }}</td>
                  <td class="num">{{ l.tax_amount | money }}</td>
                  <td class="num">{{ l.qty_delivered | qty }}</td>
                  <td class="num">{{ l.qty_invoiced | qty }}</td>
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
        </erp-card>
      </div>
    }

    <erp-dialog title="Deliver goods" [(visible)]="deliverOpen">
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

    <erp-dialog title="Invoice delivered goods" [(visible)]="invoiceOpen">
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
    .err {
      color: var(--danger);
    }
    .hold-note {
      margin: 0;
      padding: var(--sp-3) var(--sp-4);
      border-radius: var(--radius-md, 6px);
      background: var(--warning-bg, #fff7e6);
      color: var(--warning-fg, #8a5a00);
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
  protected readonly facts = computed<[string, string][]>(() => {
    const o = this.state.data();
    if (!o) return [];
    return [
      ['Status', statusLabel(o.status)],
      ['Order date', dateOnly(o.doc_date)],
      ['Deliver by', dateOnly(o.expected_date)],
      ['From', o.warehouse_name],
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
    this.state.run(this.api.order(this.id()));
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
