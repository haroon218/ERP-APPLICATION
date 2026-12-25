import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { PrintService } from '../../shared/data/print.service';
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
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { hasId } from '../../shared/util/ids';
import { loadState, today } from '../../shared/util/load';
import { InstallmentsCard } from './installments.card';
import { SALE_KINDS, invoicePayState } from './invoice-list.page';
import { Invoice, InvoiceLine, SalesApi } from './sales.api';

/** What is left to return on a line, in base units. */
export function returnable(l: Pick<InvoiceLine, 'qty' | 'returned_qty'>): string {
  const left = dec(l.qty).minus(dec(l.returned_qty));
  return left.gt(0) ? left.toString() : '0';
}

/** One sale: who bought what, what was paid, what came back; return goods or cancel it from here. */
@Component({
  selector: 'erp-invoice-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DayPipe,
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
    InstallmentsCard,
  ],
  template: `
    @if (inv.error(); as err) {
      <erp-page-header title="Sales invoice" back="/sales/invoices" backLabel="Sales invoices" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!inv.data()) {
      <erp-page-header title="Sales invoice" back="/sales/invoices" backLabel="Sales invoices" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let v = inv.data()!;
      <erp-page-header [title]="'Invoice ' + v.doc_no" [subtitle]="(v.customer_name || 'Walk-in customer') + ', ' + (v.doc_date | day)" back="/sales/invoices" backLabel="Sales invoices">
        <erp-badge header-badge [tone]="state().tone">{{ state().label }}</erp-badge>
        @if (v.status === 'posted') {
          @if (canCancel) {
            <button erp-button variant="ghost" type="button" (click)="cancelOpen.set(true)">Cancel invoice</button>
          }
          @if (canReturn && anyLeft()) {
            <a erp-button routerLink="/sales/returns/new" [queryParams]="{ invoice: v.id }">Return goods</a>
          }
        }
        @if (canPrint) {
          <button erp-button type="button" [variant]="collect() ? 'secondary' : 'primary'" [loading]="print.busy()" (click)="print.print('sales.invoice', v.id)">Print</button>
          <button erp-button type="button" [disabled]="print.busy()" (click)="print.whatsapp('sales.invoice', v.id)">WhatsApp</button>
        }
        @if (collect()) {
          <a erp-button variant="primary" routerLink="/credit/receive" [queryParams]="{ party_id: v.customer_id }">Receive payment</a>
        }
      </erp-page-header>

      <erp-problem-note [problem]="cancelError()" />
      @if (v.status === 'cancelled') {
        <div class="note note-danger gap">This invoice was cancelled. Its stock, money and journal were reversed.</div>
      }
      <div class="kpis">
        <div><b>{{ v.total | money }}</b><span>Total</span></div>
        <div><b>{{ v.paid_amount | money }}</b><span>Paid at sale</span></div>
        <div [class.warn]="!isZero(v.open_amount)"><b>{{ v.open_amount ?? '0' | money }}</b><span>Still owed</span></div>
        @if (!isZero(returned())) {
          <div><b>{{ returned() | money }}</b><span>Goods returned</span></div>
        }
        @if (seeProfit) {
          <div [class.good]="!isZero(profitNow())"><b>{{ profitNow() | money }}</b><span>Profit after returns</span></div>
        }
      </div>

      <div class="two">
        <div class="doc-stack">
          <erp-card title="Items" [flush]="true">
            <div class="scroll">
              <table class="erp-table" aria-label="Items">
                <thead>
                  <tr>
                    <th>#</th><th>Item</th><th class="num">Qty</th><th class="num">Price</th>
                    @if (!isZero(v.discount_total)) {<th class="num">Discount</th>}
                    <th class="num">Amount</th>
                    @if (!isZero(returned())) {<th class="num">Returned</th>}
                    @if (seeProfit) {<th class="num">Cost</th><th class="num">Profit</th>}
                  </tr>
                </thead>
                <tbody>
                  @for (l of v.lines ?? []; track l.id) {
                    <tr>
                      <td>{{ l.line_no }}</td>
                      <td>
                        <strong>{{ l.item_name }}</strong>
                        @if (l.lot_no) {<span class="muted"> · batch {{ l.lot_no }}</span>}
                        @if (l.is_free) {<erp-badge tone="success">Free</erp-badge>}
                      </td>
                      <td class="num">{{ l.entered_qty | qty }} {{ l.uom_code }}</td>
                      <td class="num">{{ price(l.unit_price) }}</td>
                      @if (!isZero(v.discount_total)) {<td class="num">{{ l.discount | money }}</td>}
                      <td class="num">{{ l.line_total | money }}</td>
                      @if (!isZero(returned())) {<td class="num">{{ l.returned_qty | qty }}</td>}
                      @if (seeProfit) {<td class="num">{{ l.cost_total | money }}</td><td class="num">{{ l.profit | money }}</td>}
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <dl class="totals sums">
              <dt>Subtotal</dt><dd>{{ v.subtotal | money }}</dd>
              @if (!isZero(v.discount_total)) {<dt>Discount</dt><dd>−{{ v.discount_total | money }}</dd>}
              @if (!isZero(v.tax_total)) {<dt>Tax</dt><dd>{{ v.tax_total | money }}</dd>}
              @if (!isZero(v.rounding)) {<dt>Rounding</dt><dd>{{ v.rounding | money }}</dd>}
              <dt class="grand">Total</dt><dd class="grand">{{ v.total | money }}</dd>
            </dl>
          </erp-card>
          @if (v.status === 'posted' && hasCustomer() && canPlan) {
            <erp-installments-card [invoiceId]="v.id" [open]="v.open_amount ?? '0'" (changed)="load()" />
          }
        </div>
        <erp-card title="Details">
          @if (hasCustomer() && canSeeAccount) {
            <a card-actions [routerLink]="['/credit/customers', v.customer_id]">Customer account</a>
          }
          <erp-facts [facts]="facts()" />
        </erp-card>
      </div>
    }

    <erp-dialog title="Cancel this invoice?" [(visible)]="cancelOpen">
      <p>The sale, its stock, payments and journal are reversed with counter-entries. This cannot be undone.</p>
      <erp-form-field label="Reason" [required]="true">
        <erp-input [(value)]="reason" ariaLabel="Reason" />
      </erp-form-field>
      <erp-form-field label="Cancel on">
        <erp-input type="date" [(value)]="cancelDate" ariaLabel="Cancel date" />
      </erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="cancelOpen.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" [disabled]="!reason().trim()" [loading]="cancelling()" (click)="cancel()">Cancel invoice</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    a[card-actions] {
      color: var(--brand-500);
    }
    .gap {
      margin-bottom: var(--sp-4);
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
    .sums {
      max-width: 320px;
      margin-inline-start: auto;
      padding: var(--sp-4);
    }
    @media (max-width: 1200px) {
      .two {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
})
export class InvoiceDetailPage {
  private readonly api = inject(SalesApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();

  protected readonly canCancel = this.auth.can('sales.invoice.cancel');
  protected readonly canReturn = this.auth.can('sales.return.post');
  protected readonly print = inject(PrintService);
  protected readonly canPrint = ['sales.invoice.print', 'sales.quick_sale.print'].some((p) => this.auth.can(p));
  protected readonly canReceive = this.auth.can('acct.receipt.post');
  protected readonly canSeeAccount = this.auth.can('reports.credit.view') || this.auth.can('acct.receipt.view');
  protected readonly seeProfit = this.auth.can('sales.profit.view');
  protected readonly canPlan = this.auth.can('sales.installment_plan.view');
  protected readonly inv = loadState<Invoice>();
  protected readonly cancelOpen = signal(false);
  protected readonly reason = signal('');
  protected readonly cancelDate = signal(today());
  protected readonly cancelling = signal(false);
  protected readonly cancelError = signal<ProblemDetails | null>(null);

  protected readonly hasCustomer = computed(() => {
    const id = this.inv.data()?.customer_id;
    return hasId(id);
  });
  protected readonly anyLeft = computed(() => (this.inv.data()?.lines ?? []).some((l) => dec(returnable(l)).gt(0)));
  protected readonly state = computed(() => invoicePayState(this.inv.data()!));
  /** Money can be received: something is owed by a known customer. */
  protected readonly collect = computed(() => {
    const v = this.inv.data();
    return !!v && v.status === 'posted' && this.hasCustomer() && dec(v.open_amount).gt(0) && this.canReceive;
  });
  protected readonly returned = computed(() => toFixed(sum((this.inv.data()?.lines ?? []).map((l) => l.returned_amount)), 2));
  /** What the sale earns now: goods that came back take their profit with them. */
  protected readonly profitNow = computed(() => {
    const v = this.inv.data();
    const back = sum((v?.lines ?? []).map((l) => dec(l.returned_amount).minus(dec(l.returned_cost)).toString()));
    return toFixed(dec(v?.profit).minus(back), 2);
  });
  protected readonly facts = computed<[string, string][]>(() => {
    const v = this.inv.data();
    if (!v) return [];
    const facts: [string, string][] = [
      ['Customer', v.customer_name || 'Walk-in customer'],
      ['Date', dateOnly(v.doc_date)],
      ['Sold by', SALE_KINDS[v.kind] ?? v.kind],
      ['Warehouse', v.warehouse_name ?? ''],
    ];
    if (v.due_date) facts.push(['Due', dateOnly(v.due_date)]);
    if (this.seeProfit) {
      const back = sum((v.lines ?? []).map((l) => l.returned_cost));
      facts.push([dec(back).gt(0) ? 'Cost of goods kept' : 'Cost', formatMoney(toFixed(dec(v.cost_total).minus(back), 2))]);
    }
    if (v.notes) facts.push(['Note or job no.', v.notes]);
    return facts;
  });

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected isZero(v: string | null | undefined): boolean {
    return dec(v).eq(0);
  }

  /** Prices keep up to 4 decimals, but only the ones they have. */
  protected price(v: string): string {
    return formatMoney(v, dec(v).round(2).eq(dec(v)) ? 2 : 4);
  }

  protected load(): void {
    this.inv.run(this.api.invoice(this.id()));
  }

  protected cancel(): void {
    this.cancelling.set(true);
    this.cancelError.set(null);
    this.api.cancelInvoice(this.id(), this.reason().trim(), this.cancelDate()).subscribe({
      next: () => {
        this.cancelling.set(false);
        this.cancelOpen.set(false);
        this.toast.success('Invoice cancelled');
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
