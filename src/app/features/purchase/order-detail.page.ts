import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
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
import { dec, formatMoney } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { Order, OrderAction, OrderLine, PurchaseApi } from './purchase.api';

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
  close: 'Close (no more deliveries)',
  cancel: 'Cancel order',
};

/** One purchase order: its lines, what was received and billed, and the next step. */
@Component({
  selector: 'erp-order-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    QtyPipe,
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
  ],
  template: `
    @if (state.error(); as err) {
      <erp-page-header title="Purchase order" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-page-header title="Purchase order" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let o = state.data()!;
      <erp-page-header [title]="'Purchase order ' + o.doc_no" [subtitle]="o.vendor_name">
        <a erp-button routerLink="/purchase/orders">All orders</a>
        @if (o.status === 'draft') {
          <a erp-button [routerLink]="['/purchase/orders', o.id, 'edit']">Edit</a>
        }
        @for (a of actions(); track a) {
          <button erp-button [variant]="a === 'cancel' ? 'danger' : 'secondary'" type="button" [loading]="busy() === a" (click)="ask(a)">{{ label(a) }}</button>
        }
        @if (canReceive()) {
          <a erp-button variant="primary" [routerLink]="['/purchase/orders', o.id, 'receive']">Receive goods</a>
        }
      </erp-page-header>

      <div class="doc-stack">
        <erp-problem-note [problem]="actionError()" />
        <erp-card>
          <erp-status-stepper [steps]="steps" [current]="o.status" />
          <erp-facts [facts]="facts()" />
        </erp-card>
        <erp-card title="Lines" [flush]="true">
          <table class="erp-table">
            <thead>
              <tr><th>#</th><th>Item</th><th class="num">Ordered</th><th class="num">Price</th><th class="num">Amount</th><th class="num">Received</th><th class="num">Billed</th><th></th></tr>
            </thead>
            <tbody>
              @for (l of o.lines; track l.id) {
                <tr>
                  <td>{{ l.line_no }}</td>
                  <td>{{ l.item_name }}</td>
                  <td class="num">{{ l.entered_qty | qty }}</td>
                  <td class="num">{{ l.unit_price | money: 4 }}</td>
                  <td class="num">{{ l.line_total | money }}</td>
                  <td class="num">{{ l.qty_received | qty }}</td>
                  <td class="num">{{ l.qty_billed | qty }}</td>
                  <td>
                    @if (left(l) !== '0') {
                      <erp-badge tone="warning">{{ left(l) | qty }} to come</erp-badge>
                    } @else {
                      <erp-badge tone="success">Complete</erp-badge>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </erp-card>
      </div>
    }

    <erp-dialog [title]="confirm() ? label(confirm()!) : ''" [(visible)]="confirmOpen">
      @if (confirm() === 'cancel') {
        <erp-form-field label="Why is it cancelled?" [required]="true">
          <erp-input [(value)]="reason" ariaLabel="Reason" />
        </erp-form-field>
      } @else {
        <p>{{ confirmText() }}</p>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="confirmOpen.set(false)">Go back</button>
        <button erp-button [variant]="confirm() === 'cancel' ? 'danger' : 'primary'" type="button" [disabled]="confirm() === 'cancel' && !reason().trim()" (click)="run()">
          {{ confirm() ? label(confirm()!) : '' }}
        </button>
      </div>
    </erp-dialog>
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
    return orderActions(o.status).filter((a) => (a === 'approve' ? this.auth.can('purchase.order.approve') : true));
  });
  protected readonly canReceive = computed(() => {
    const s = this.state.data()?.status;
    return (s === 'approved' || s === 'partially_received') && this.auth.can('purchase.grn.create');
  });
  protected readonly facts = computed<[string, string][]>(() => {
    const o = this.state.data();
    if (!o) return [];
    return [
      ['Status', statusLabel(o.status)],
      ['Order date', dateOnly(o.doc_date)],
      ['Expected', dateOnly(o.expected_date)],
      ['Vendor', o.vendor_name],
      ['Total', formatMoney(o.total)],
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
