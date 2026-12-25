import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { AttachmentsCardComponent } from '../../shared/attachments/attachments-card';
import { DayPipe, MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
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
import { dec, toFixed } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { billPayState } from './bill-list.page';
import { hasId } from '../../shared/util/ids';
import { PrintButtonComponent, unitCodes, warehouseNames } from './doc-bits';
import { LandedCostComponent } from './landed-cost';
import { Bill, BillLine, Match, PurchaseApi } from './purchase.api';

/** One vendor bill: lines, the three-way match with order and receipt, cancel and pay. */
@Component({
  selector: 'erp-bill-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DayPipe,
    MoneyPipe,
    QtyPipe,
    AttachmentsCardComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    LandedCostComponent,
    PageHeaderComponent,
    PrintButtonComponent,
    ProblemNoteComponent,
    SkeletonComponent,
  ],
  template: `
    @if (bill.error(); as err) {
      <erp-page-header title="Vendor bill" back="/purchase/bills" backLabel="Vendor bills" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!bill.data()) {
      <erp-page-header title="Vendor bill" back="/purchase/bills" backLabel="Vendor bills" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let b = bill.data()!;
      <erp-page-header [title]="b.doc_no" [subtitle]="b.vendor_name" back="/purchase/bills" backLabel="Vendor bills">
        <erp-badge header-badge [tone]="pay(b).tone">{{ pay(b).label }}</erp-badge>
        <erp-print-button doc="purchase.vendor_bill" [id]="b.id" />
        @if (b.status === 'posted') {
          @if (canLand) {<button erp-button type="button" data-landed (click)="landOpen.set(true)">Add freight or duty</button>}
          @if (canReturn) {<a erp-button data-return routerLink="/purchase/returns/new" [queryParams]="{ bill: b.id }">Return goods</a>}
        }
        @if (b.status !== 'cancelled' && canCancel) {<button erp-button variant="danger" type="button" data-cancel-bill (click)="cancelOpen.set(true)">Cancel bill</button>}
        @if (b.status !== 'cancelled' && owes() && canPay) {<a erp-button variant="primary" data-pay routerLink="/purchase/pay" [queryParams]="{ vendor_id: b.vendor_id }">Pay vendor</a>}
      </erp-page-header>

      <div class="kpis">
        <div><b>{{ b.total | money }}</b><span>Bill total</span></div>
        <div><b>{{ b.paid_amount | money }}</b><span>Paid</span></div>
        <div [class.warn]="owes() && !late()" [class.bad]="late()"><b>{{ b.open_amount | money }}</b><span>To pay</span></div>
        <div [class.bad]="late()"><b>{{ b.due_date | day }}</b><span>{{ late() ? 'Due, now late' : 'Due' }}</span></div>
      </div>

      <div class="doc-stack">
        <erp-problem-note [problem]="cancelError()" />
        @if (b.cancel_reason) {<div class="note note-danger">Cancelled: {{ b.cancel_reason }}</div>}
        <div class="doc-split">
          <erp-card title="Items" [flush]="true">
            <div class="scroll">
              <table class="erp-table">
                <thead>
                  <tr><th>Item</th><th class="num">Quantity</th><th class="num">Price</th><th class="num">Amount</th><th class="num">Cost with charges</th>@if (returned()) {<th class="num">Returned</th>}</tr>
                </thead>
                <tbody>
                  @for (l of b.lines ?? []; track l.id) {
                    <tr>
                      <td><a [routerLink]="['/items', l.item_id]">{{ l.item_name }}</a>@if (l.lot_no) {<br /><span class="muted">Batch {{ l.lot_no }}@if (l.expiry_date) {, expires {{ l.expiry_date | day }}}</span>}</td>
                      <td class="num">{{ l.entered_qty | qty }} {{ codes()[l.entered_uom_id] }}</td>
                      <td class="num">{{ l.unit_price | money: 2 }}</td>
                      <td class="num">{{ l.line_total | money }}</td>
                      <td class="num">{{ costOf(l) | money }}</td>
                      @if (returned()) {<td class="num">{{ l.returned_qty | qty }}</td>}
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </erp-card>
          <div class="doc-stack">
            <erp-card title="Total">
              <dl class="totals">
                <dt>Items</dt><dd>{{ b.subtotal | money }}</dd>
                <dt>Freight and charges</dt><dd>{{ b.freight_total | money }}</dd>
                @if (more(b.tax_total)) {<dt>Tax</dt><dd>{{ b.tax_total | money }}</dd>}
                <dt class="grand">Bill total</dt><dd class="grand">{{ b.total | money }}</dd>
                @if (more(b.wht_total)) {<dt>Withholding tax kept back</dt><dd>{{ b.wht_total | money }}</dd>}
              </dl>
            </erp-card>
            <erp-card title="Details">
              <erp-facts [facts]="facts()" />
              @if (receipts().length) {
                <ul class="links">@for (id of receipts(); track id; let i = $index) {<li><a class="text-link" [routerLink]="['/purchase/grns', id]">Goods receipt{{ receipts().length > 1 ? ' ' + (i + 1) : '' }}</a></li>}</ul>
              }
            </erp-card>
            <erp-attachments-card entity="purchase.bill" [entityId]="b.id" [canAdd]="canAttach" />
          </div>
        </div>

        @if (receipts().length) {
          <erp-card title="Check against order and receipt" [flush]="true">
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
              <div class="scroll"><table class="erp-table">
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
                      <td class="num">{{ r.order_price | money: 2 }}</td>
                      <td class="num">{{ r.bill_price | money: 2 }}</td>
                      <td class="num">{{ r.price_variance | money }} ({{ r.variance_pct }}%)</td>
                      <td><erp-badge [tone]="tone(r.status)">{{ label(r.status) }}</erp-badge></td>
                    </tr>
                  }
                </tbody>
              </table></div>
            }
          </erp-card>
        }
      </div>
    }

    <erp-landed-cost [bill]="id()" [(open)]="landOpen" (saved)="load()" />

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
    .scroll {
      overflow-x: auto;
    }
    .links {
      display: grid;
      gap: var(--sp-2);
      margin: var(--sp-3) 0 0;
      padding: 0;
      list-style: none;
    }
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
  protected readonly canLand = inject(AuthStore).can('inventory.landed_cost.create');
  protected readonly canPay = inject(AuthStore).can('acct.payment.create');
  protected readonly canAttach = inject(AuthStore).can('purchase.bill.edit');
  protected readonly landOpen = signal(false);
  protected readonly codes = unitCodes();
  private readonly places = warehouseNames();
  protected readonly pay = billPayState;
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
  protected readonly late = computed(() => {
    const b = this.bill.data();
    return !!b && b.status !== 'cancelled' && this.owes() && dateOnly(b.due_date) < today();
  });
  protected readonly returned = computed(() => (this.bill.data()?.lines ?? []).some((l) => dec(l.returned_qty || '0').gt(0)));
  /** The receipts the bill covers: one bill may cover several. */
  protected readonly receipts = computed(() => {
    const b = this.bill.data();
    return b ? [...new Set([b.grn_id, ...(b.lines ?? []).map((l) => l.grn_id)].filter((id) => hasId(id)))] : [];
  });
  protected readonly facts = computed<[string, string][]>(() => {
    const b = this.bill.data();
    if (!b) return [];
    return [
      ['Bill date', dateOnly(b.doc_date)],
      ['Their number', b.vendor_ref ?? ''],
      ['Received into', this.places()[b.warehouse_id] ?? ''],
      ['Came from', this.receipts().length ? 'Purchase order' : 'Quick purchase'],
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
      if (this.receipts().length || hasId(b.grn_id)) this.loadMatch();
    });
  }

  protected more(v: string | undefined): boolean {
    return dec(v || '0').gt(0);
  }

  /** What the line put into stock: its price with its share of freight and duty. */
  protected costOf(l: BillLine): string {
    return toFixed(dec(l.line_total).plus(dec(l.landed_cost || '0')), 2);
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
