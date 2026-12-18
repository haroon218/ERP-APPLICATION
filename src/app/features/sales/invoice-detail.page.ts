import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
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
    MoneyPipe,
    QtyPipe,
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
      <erp-page-header title="Sales invoice" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!inv.data()) {
      <erp-page-header title="Sales invoice" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let v = inv.data()!;
      <erp-page-header [title]="'Invoice ' + v.doc_no" [subtitle]="v.customer_name || 'Walk-in customer'">
        <a erp-button routerLink="/sales/invoices">All invoices</a>
        @if (hasCustomer() && canSeeKhata) {
          <a erp-button [routerLink]="['/credit/customers', v.customer_id]">Khata</a>
        }
        @if (v.status === 'posted' && canCancel) {
          <button erp-button variant="danger" type="button" (click)="cancelOpen.set(true)">Cancel invoice</button>
        }
        @if (v.status === 'posted' && canReturn && anyLeft()) {
          <a erp-button variant="primary" routerLink="/sales/returns/new" [queryParams]="{ invoice: v.id }">Return goods</a>
        }
      </erp-page-header>

      <div class="doc-stack">
        <erp-problem-note [problem]="cancelError()" />
        @if (v.status === 'cancelled') {
          <div class="note note-danger">This invoice was cancelled. Its stock, money and journal were reversed.</div>
        }
        <erp-card>
          <erp-facts [facts]="facts()" />
        </erp-card>
        <erp-card title="Items" [flush]="true">
          <table class="erp-table">
            <thead>
              <tr>
                <th>#</th><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Discount</th><th class="num">Amount</th><th class="num">Returned</th>
                @if (seeProfit) {
                  <th class="num">Cost</th><th class="num">Profit</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (l of v.lines ?? []; track l.id) {
                <tr>
                  <td>{{ l.line_no }}</td>
                  <td>
                    {{ l.item_name }}
                    @if (l.lot_no) {
                      <span class="muted"> · batch {{ l.lot_no }}</span>
                    }
                    @if (l.is_free) {
                      <span class="muted"> · free</span>
                    }
                  </td>
                  <td class="num">{{ l.entered_qty | qty }} {{ l.uom_code }}</td>
                  <td class="num">{{ l.unit_price | money: 4 }}</td>
                  <td class="num">{{ l.discount | money }}</td>
                  <td class="num">{{ l.line_total | money }}</td>
                  <td class="num">{{ l.returned_qty | qty }}</td>
                  @if (seeProfit) {
                    <td class="num">{{ l.cost_total | money }}</td>
                    <td class="num">{{ l.profit | money }}</td>
                  }
                </tr>
              }
            </tbody>
            <tfoot>
              <tr><th colspan="5">Subtotal</th><th class="num">{{ v.subtotal | money }}</th><th [attr.colspan]="seeProfit ? 3 : 1"></th></tr>
              @if (!isZero(v.discount_total)) {
                <tr><th colspan="5">Discount</th><th class="num">{{ v.discount_total | money }}</th><th [attr.colspan]="seeProfit ? 3 : 1"></th></tr>
              }
              @if (!isZero(v.tax_total)) {
                <tr><th colspan="5">Tax</th><th class="num">{{ v.tax_total | money }}</th><th [attr.colspan]="seeProfit ? 3 : 1"></th></tr>
              }
              @if (!isZero(v.rounding)) {
                <tr><th colspan="5">Rounding</th><th class="num">{{ v.rounding | money }}</th><th [attr.colspan]="seeProfit ? 3 : 1"></th></tr>
              }
              <tr><th colspan="5">Total</th><th class="num">{{ v.total | money }}</th><th [attr.colspan]="seeProfit ? 3 : 1"></th></tr>
            </tfoot>
          </table>
        </erp-card>
        @if (v.status === 'posted' && hasCustomer() && canPlan) {
          <erp-installments-card [invoiceId]="v.id" [open]="v.open_amount ?? '0'" />
        }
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
})
export class InvoiceDetailPage {
  private readonly api = inject(SalesApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();

  protected readonly canCancel = this.auth.can('sales.invoice.cancel');
  protected readonly canReturn = this.auth.can('sales.return.post');
  protected readonly canSeeKhata = this.auth.can('reports.credit.view') || this.auth.can('acct.receipt.view');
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
    return !!id && !/^0{8}-/.test(id);
  });
  protected readonly anyLeft = computed(() => (this.inv.data()?.lines ?? []).some((l) => dec(returnable(l)).gt(0)));
  protected readonly facts = computed<[string, string][]>(() => {
    const v = this.inv.data();
    if (!v) return [];
    const facts: [string, string][] = [
      ['Payment', invoicePayState(v).label],
      ['Date', dateOnly(v.doc_date)],
      ['Sold by', SALE_KINDS[v.kind] ?? v.kind],
      ['Warehouse', v.warehouse_name ?? ''],
      ['Total', formatMoney(v.total)],
      ['Paid at sale', formatMoney(v.paid_amount)],
      ['Still owed', formatMoney(v.open_amount ?? '0')],
    ];
    if (v.notes) facts.push(['Note or job no.', v.notes]);
    const lines = v.lines ?? [];
    const returned = sum(lines.map((l) => l.returned_amount));
    if (returned.gt(0)) facts.push(['Returned', formatMoney(toFixed(returned, 2))]);
    if (v.due_date) facts.push(['Due', dateOnly(v.due_date)]);
    if (this.seeProfit) {
      // What the sale earns now: goods that came back take their profit with them.
      const back = sum(lines.map((l) => dec(l.returned_amount).minus(dec(l.returned_cost)).toString()));
      facts.push(['Cost', formatMoney(toFixed(dec(v.cost_total).minus(sum(lines.map((l) => l.returned_cost))), 2))], ['Profit', formatMoney(toFixed(dec(v.profit).minus(back), 2))]);
    }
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
