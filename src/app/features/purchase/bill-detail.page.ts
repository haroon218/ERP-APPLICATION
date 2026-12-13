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
} from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec, formatMoney } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { billPayState } from './bill-list.page';
import { hasId } from '../../shared/util/ids';
import { Bill, Match, PurchaseApi } from './purchase.api';

/** One vendor bill: lines, the three-way match with order and receipt, cancel and pay. */
@Component({
  selector: 'erp-bill-detail-page',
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
  ],
  template: `
    @if (bill.error(); as err) {
      <erp-page-header title="Vendor bill" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!bill.data()) {
      <erp-page-header title="Vendor bill" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let b = bill.data()!;
      <erp-page-header [title]="'Vendor bill ' + b.doc_no" [subtitle]="b.vendor_name">
        <a erp-button routerLink="/purchase/bills">All bills</a>
        @if (has(b.grn_id)) {
          <a erp-button [routerLink]="['/purchase/grns', b.grn_id]">Goods receipt</a>
        }
        @if (b.status === 'posted' && canReturn) {
          <a erp-button routerLink="/purchase/returns/new" [queryParams]="{ bill: b.id }">Return to vendor</a>
        }
        @if (b.status !== 'cancelled' && canCancel) {
          <button erp-button variant="danger" type="button" (click)="cancelOpen.set(true)">Cancel bill</button>
        }
        @if (b.status !== 'cancelled' && owes()) {
          <a erp-button variant="primary" routerLink="/purchase/pay" [queryParams]="{ vendor_id: b.vendor_id }">Pay vendor</a>
        }
      </erp-page-header>

      <div class="doc-stack">
        <erp-problem-note [problem]="cancelError()" />
        @if (b.cancel_reason) {
          <div class="note note-danger">Cancelled: {{ b.cancel_reason }}</div>
        }
        <erp-card>
          <erp-facts [facts]="facts()" />
        </erp-card>
        <erp-card title="Lines" [flush]="true">
          <table class="erp-table">
            <thead>
              <tr><th>#</th><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th><th class="num">Landed cost</th><th class="num">Returned</th></tr>
            </thead>
            <tbody>
              @for (l of b.lines ?? []; track l.id) {
                <tr>
                  <td>{{ l.line_no }}</td>
                  <td>{{ l.item_name }}</td>
                  <td class="num">{{ l.entered_qty | qty }}</td>
                  <td class="num">{{ l.unit_price | money: 4 }}</td>
                  <td class="num">{{ l.line_total | money }}</td>
                  <td class="num">{{ l.landed_cost | money }}</td>
                  <td class="num">{{ l.returned_qty | qty }}</td>
                </tr>
              }
            </tbody>
            <tfoot>
              <tr><th colspan="4">Subtotal</th><th class="num">{{ b.subtotal | money }}</th><th colspan="2"></th></tr>
              <tr><th colspan="4">Freight and charges</th><th class="num">{{ b.freight_total | money }}</th><th colspan="2"></th></tr>
              <tr><th colspan="4">Total</th><th class="num">{{ b.total | money }}</th><th colspan="2"></th></tr>
            </tfoot>
          </table>
        </erp-card>

        @if (has(b.grn_id)) {
          <erp-card title="Three-way match (order · receipt · bill)" [flush]="true">
            @if (match.error(); as err) {
              <erp-error-state [problem]="err" (retry)="loadMatch()" />
            } @else if (!match.data()) {
              <div class="pad"><erp-skeleton [lines]="3" height="20px" /></div>
            } @else {
              @let m = match.data()!;
              <p class="pad muted">
                @if (m.matched) {
                  Every line matches within {{ m.tolerance_pct }}%.
                } @else {
                  Some lines differ by more than {{ m.tolerance_pct }}%.
                }
              </p>
              <table class="erp-table">
                <thead>
                  <tr><th>Item</th><th class="num">Ordered</th><th class="num">Received</th><th class="num">Billed</th><th class="num">Order price</th><th class="num">Bill price</th><th class="num">Difference</th><th></th></tr>
                </thead>
                <tbody>
                  @for (r of m.rows; track r.bill_line_id) {
                    <tr>
                      <td>{{ r.item_name }}</td>
                      <td class="num">{{ r.ordered_qty | qty }}</td>
                      <td class="num">{{ r.received_qty | qty }}</td>
                      <td class="num">{{ r.billed_qty | qty }}</td>
                      <td class="num">{{ r.order_price | money: 4 }}</td>
                      <td class="num">{{ r.bill_price | money: 4 }}</td>
                      <td class="num">{{ r.price_variance | money }} ({{ r.variance_pct }}%)</td>
                      <td><erp-badge [tone]="tone(r.status)">{{ label(r.status) }}</erp-badge></td>
                    </tr>
                  }
                </tbody>
              </table>
            }
          </erp-card>
        }
      </div>
    }

    <erp-dialog title="Cancel this bill?" [(visible)]="cancelOpen">
      <p>The bill, its stock and its journal are reversed with counter-entries. This cannot be undone.</p>
      <erp-form-field label="Reason" [required]="true">
        <erp-input [(value)]="reason" ariaLabel="Reason" />
      </erp-form-field>
      <erp-form-field label="Cancel on">
        <erp-input type="date" [(value)]="cancelDate" ariaLabel="Cancel date" />
      </erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="cancelOpen.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" [disabled]="!reason().trim()" [loading]="cancelling()" (click)="cancel()">Cancel bill</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .pad {
      padding: var(--sp-3) var(--sp-4);
      margin: 0;
    }
  `,
})
export class BillDetailPage {
  private readonly api = inject(PurchaseApi);
  private readonly toast = inject(ToastService);

  readonly id = input.required<string>();

  protected readonly canCancel = inject(AuthStore).can('purchase.bill.cancel');
  protected readonly canReturn = inject(AuthStore).can('purchase.return.create');
  protected readonly has = hasId;
  protected readonly bill = loadState<Bill>();
  protected readonly match = loadState<Match>();
  protected readonly cancelOpen = signal(false);
  protected readonly reason = signal('');
  protected readonly cancelDate = signal(today());
  protected readonly cancelling = signal(false);
  protected readonly cancelError = signal<ProblemDetails | null>(null);
  protected readonly tone = statusTone;
  protected readonly label = statusLabel;

  protected readonly owes = computed(() => dec(this.bill.data()?.open_amount).gt(0));
  protected readonly facts = computed<[string, string][]>(() => {
    const b = this.bill.data();
    if (!b) return [];
    return [
      ['Payment', billPayState(b).label],
      ['Bill date', dateOnly(b.doc_date)],
      ['Due', dateOnly(b.due_date)],
      ['Vendor bill no.', b.vendor_ref ?? ''],
      ['Total', formatMoney(b.total)],
      ['Paid', formatMoney(b.paid_amount)],
      ['To pay', formatMoney(b.open_amount)],
      ['Kind', statusLabel(b.kind)],
    ];
  });

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.bill.run(this.api.bill(this.id()), (b) => {
      if (hasId(b.grn_id)) this.loadMatch();
    });
  }

  protected loadMatch(): void {
    this.match.run(this.api.match(this.id()));
  }

  protected cancel(): void {
    this.cancelling.set(true);
    this.cancelError.set(null);
    this.api.cancelBill(this.id(), this.reason().trim(), this.cancelDate()).subscribe({
      next: () => {
        this.cancelling.set(false);
        this.cancelOpen.set(false);
        this.toast.success('Bill cancelled');
        this.load();
      },
      error: (e: unknown) => {
        this.cancelling.set(false);
        this.cancelOpen.set(false);
        this.cancelError.set(toProblem(e));
      },
    });
  }
}
