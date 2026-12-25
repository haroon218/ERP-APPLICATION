import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { AttachmentsCardComponent } from '../../shared/attachments/attachments-card';
import { DayPipe, MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
  StatusStepperComponent,
} from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec, div, formatQty, sum } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { PrintButtonComponent, unitCodes, warehouseNames } from './doc-bits';
import { ORDER_STATUSES } from './order-list.page';
import { Grn, Order, OrderAction, OrderLine, PurchaseApi } from './purchase.api';

/** Actions allowed in each order status (purchase/order.go). */
export function orderActions(status: string): OrderAction[] {
  switch (status) {
    case 'draft':
      return ['submit', 'approve', 'cancel'];
    case 'submitted':
      return ['approve', 'reopen', 'cancel'];
    case 'approved':
      return ['close', 'cancel'];
    case 'partially_received':
    case 'received':
      return ['close'];
    default:
      return [];
  }
}

/** Quantity of an order line still to receive, in base units. */
export function toReceive(l: OrderLine): string {
  const left = dec(l.qty).minus(dec(l.qty_received));
  return left.gt(0) ? left.toString() : '0';
}

const ACTION_LABELS: Record<OrderAction, string> = {
  submit: 'Submit for approval',
  approve: 'Approve',
  reopen: 'Send back to draft',
  close: 'Close order',
  cancel: 'Cancel order',
};

/** How much of an order has come in (or been billed), by value: 0 to 100. */
export function orderProgress(lines: OrderLine[], key: 'qty_received' | 'qty_billed'): number {
  const all = sum(lines.map((l) => l.line_total));
  if (!all.gt(0)) return 0;
  const done = sum(lines.map((l) => (dec(l.qty).gt(0) ? dec(l.line_total).times(dec(l[key])).div(dec(l.qty)) : '0')));
  return Math.min(100, Math.round(done.div(all).times(100).toNumber()));
}

/** One purchase order: where it stands, its lines, the receipts against it, and the next step. */
@Component({
  selector: 'erp-order-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DayPipe,
    MoneyPipe,
    AttachmentsCardComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    PrintButtonComponent,
    ProblemNoteComponent,
    SkeletonComponent,
    StatusStepperComponent,
  ],
  template: `
    @if (state.error(); as err) {
      <erp-page-header title="Purchase order" back="/purchase/orders" backLabel="Purchase orders" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-page-header title="Purchase order" back="/purchase/orders" backLabel="Purchase orders" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let o = state.data()!;
      <erp-page-header [title]="o.doc_no" [subtitle]="o.vendor_name" back="/purchase/orders" backLabel="Purchase orders">
        <erp-badge header-badge [tone]="tone(o.status)">{{ statusName(o.status) }}</erp-badge>
        <erp-print-button doc="purchase.purchase_order" [id]="o.id" />
        @if (o.status === 'draft' && canEdit) {<a erp-button [routerLink]="['/purchase/orders', o.id, 'edit']">Edit</a>}
        @for (a of actions(); track a) {
          <button erp-button [attr.data-action]="a" [variant]="a === 'cancel' ? 'danger' : a === primary() ? 'primary' : 'secondary'" type="button" [loading]="busy() === a" (click)="ask(a)">{{ label(a) }}</button>
        }
        @if (canReceive()) {<a erp-button variant="primary" data-receive [routerLink]="['/purchase/orders', o.id, 'receive']">Receive goods</a>}
      </erp-page-header>

      <div class="kpis">
        <div><b>{{ o.total | money }}</b><span>Order total</span></div>
        <div [class.good]="received() === 100"><b>{{ received() }}%</b><span>Received</span></div>
        <div [class.good]="billed() === 100"><b>{{ billed() }}%</b><span>Billed</span></div>
        <div [class.warn]="late()"><b>{{ o.expected_date ? (o.expected_date | day) : 'Not set' }}</b><span>{{ late() ? 'Expected, now late' : 'Expected' }}</span></div>
      </div>

      <div class="doc-stack">
        <erp-problem-note [problem]="actionError()" />
        @if (o.status !== 'cancelled') {<erp-card><erp-status-stepper [steps]="steps" [current]="o.status" /></erp-card>}
        <div class="doc-split">
          <erp-card title="Items" [flush]="true">
            <div class="scroll">
              <table class="erp-table">
                <thead>
                  <tr><th>Item</th><th class="num">Ordered</th><th class="num">Price</th><th class="num">Amount</th><th class="num">Received</th><th class="num">Billed</th><th></th></tr>
                </thead>
                <tbody>
                  @for (l of o.lines; track l.id) {
                    <tr>
                      <td>{{ l.item_name }}</td>
                      <td class="num">{{ units(l, l.qty) }}</td>
                      <td class="num">{{ l.unit_price | money: 2 }}</td>
                      <td class="num">{{ l.line_total | money }}</td>
                      <td class="num">{{ units(l, l.qty_received) }}</td>
                      <td class="num">{{ units(l, l.qty_billed) }}</td>
                      <td>
                        @if (left(l) !== '0') {
                          @if (coming()) {<erp-badge tone="warning">{{ units(l, left(l)) }} to come</erp-badge>}
                        } @else {
                          <erp-badge tone="success">Complete</erp-badge>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
                <tfoot>
                  <tr><th colspan="3">Total before tax</th><th class="num">{{ o.subtotal | money }}</th><th colspan="3"></th></tr>
                  @if (taxed()) {<tr><th colspan="3">Tax</th><th class="num">{{ o.tax_total | money }}</th><th colspan="3"></th></tr>}
                  <tr><th colspan="3">Order total</th><th class="num">{{ o.total | money }}</th><th colspan="3"></th></tr>
                </tfoot>
              </table>
            </div>
          </erp-card>
          <div class="doc-stack">
            <erp-card title="Details"><erp-facts [facts]="facts()" /></erp-card>
            @if (canSeeGrns) {
              <erp-card title="Goods receipts" [flush]="true">
                <ul class="rows" data-order-grns>
                  @for (g of grns.data() ?? []; track g.id) {
                    <li><a [routerLink]="['/purchase/grns', g.id]">{{ g.doc_no }}</a><span class="muted">{{ g.doc_date | day }}</span></li>
                  } @empty {
                    <li class="muted">Nothing received yet.</li>
                  }
                </ul>
              </erp-card>
            }
            <erp-attachments-card entity="purchase.order" [entityId]="o.id" [canAdd]="canEdit" />
          </div>
        </div>
      </div>
    }

    <erp-dialog [title]="confirm() ? label(confirm()!) + '?' : ''" [(visible)]="confirmOpen">
      <p>{{ confirmText() }}</p>
      @if (confirm() === 'cancel') {
        <erp-form-field label="Why is it cancelled?" [required]="true">
          <erp-input [(value)]="reason" ariaLabel="Reason" />
        </erp-form-field>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="confirmOpen.set(false)">Go back</button>
        <button erp-button data-confirm [variant]="confirm() === 'cancel' ? 'danger' : 'primary'" type="button" [disabled]="confirm() === 'cancel' && !reason().trim()" (click)="run()">
          {{ confirm() ? label(confirm()!) : '' }}
        </button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .rows li {
      justify-content: space-between;
    }
  `,
})
export class OrderDetailPage {
  private readonly api = inject(PurchaseApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();

  protected readonly state = loadState<Order>();
  protected readonly steps = ['draft', 'submitted', 'approved', 'partially_received', 'received', 'closed'];
  protected readonly busy = signal<OrderAction | null>(null);
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly confirm = signal<OrderAction | null>(null);
  protected readonly confirmOpen = signal(false);
  protected readonly reason = signal('');

  protected readonly actions = computed(() => {
    const o = this.state.data();
    if (!o) return [];
    return orderActions(o.status).filter((a) => this.auth.can(`purchase.order.${a === 'approve' || a === 'cancel' ? a : 'edit'}`));
  });
  /** The next step of the order, shown as the main button. */
  protected readonly primary = computed<OrderAction | null>(() => {
    const a = this.actions();
    return a.includes('approve') ? 'approve' : a.includes('submit') ? 'submit' : null;
  });
  protected readonly canEdit = this.auth.can('purchase.order.edit');
  protected readonly canSeeGrns = this.auth.can('purchase.grn.view');
  protected readonly grns = loadState<Grn[]>();
  protected readonly received = computed(() => orderProgress(this.state.data()?.lines ?? [], 'qty_received'));
  protected readonly billed = computed(() => orderProgress(this.state.data()?.lines ?? [], 'qty_billed'));
  protected readonly taxed = computed(() => dec(this.state.data()?.tax_total || '0').gt(0));
  protected readonly coming = computed(() => ['approved', 'partially_received'].includes(this.state.data()?.status ?? ''));
  protected readonly late = computed(() => {
    const o = this.state.data();
    return !!o?.expected_date && ['submitted', 'approved', 'partially_received'].includes(o.status) && dateOnly(o.expected_date) < today();
  });
  private readonly codes = unitCodes();
  private readonly places = warehouseNames();
  protected readonly canReceive = computed(() => {
    const s = this.state.data()?.status;
    return (s === 'approved' || s === 'partially_received') && this.auth.can('purchase.grn.create');
  });
  protected readonly facts = computed<[string, string][]>(() => {
    const o = this.state.data();
    if (!o) return [];
    return [
      ['Order date', dateOnly(o.doc_date)],
      ['Deliver to', this.places()[o.warehouse_id] ?? ''],
      ['Notes', o.notes ?? ''],
    ];
  });
  protected readonly confirmText = computed(() => {
    switch (this.confirm()) {
      case 'submit':
        return 'The order is sent for approval and cannot be edited until it is sent back.';
      case 'approve':
        return 'Once approved, goods can be received against this order.';
      case 'reopen':
        return 'The order goes back to draft so it can be changed.';
      case 'close':
        return 'No more goods will be received on this order. Open quantities are dropped.';
      case 'cancel':
        return 'Nothing will be received on this order. This cannot be undone.';
      default:
        return '';
    }
  });

  protected readonly tone = statusTone;
  protected readonly left = toReceive;

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.state.run(this.api.order(this.id()));
    if (this.canSeeGrns) this.grns.run(this.api.grns({ purchase_order_id: this.id() }).pipe(map((p) => p.data)));
  }

  protected statusName(s: string): string {
    return ORDER_STATUSES.find((o) => o.value === s)?.label ?? statusLabel(s);
  }

  /** A base-unit quantity in the unit the line was ordered in: "3 ctn". */
  protected units(l: OrderLine, base: string): string {
    const factor = dec(l.uom_factor).gt(0) ? l.uom_factor : '1';
    return formatQty(div(base || '0', factor), 3, this.codes()[l.entered_uom_id] ?? '');
  }

  protected label(a: OrderAction): string {
    return ACTION_LABELS[a];
  }

  protected ask(a: OrderAction): void {
    this.confirm.set(a);
    this.reason.set('');
    this.confirmOpen.set(true);
  }

  protected run(): void {
    const o = this.state.data();
    const a = this.confirm();
    if (!o || !a) return;
    this.confirmOpen.set(false);
    this.busy.set(a);
    this.actionError.set(null);
    this.api.orderAction(o.id, a, o.version, this.reason().trim()).subscribe({
      next: (next) => {
        this.state.set(next);
        this.busy.set(null);
        this.toast.success(`Order ${next.doc_no}: ${statusLabel(next.status).toLowerCase()}`);
      },
      error: (e: unknown) => {
        this.busy.set(null);
        const p = toProblem(e);
        this.actionError.set(p);
        if (p.status === 409) this.load();
      },
    });
  }
}
