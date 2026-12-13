import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { addDays, dateOnly } from '../../shared/util/dates';
import { trimZeros } from '../../shared/util/doc-lines';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { listState, loadState, today } from '../../shared/util/load';
import { returnable } from './invoice-detail.page';
import { Invoice, InvoiceLine, InvoiceRow, RefundMethod, ReturnRequest, ReturnResult, ReturnState, SalesApi } from './sales.api';

export interface ReturnForm {
  date: string;
  toState: ReturnState;
  refund: RefundMethod;
  reason: string;
}

/** True when the sale has a customer (a walk-in sale carries the zero id). */
export function hasCustomer(inv: Pick<Invoice, 'customer_id'>): boolean {
  return !!inv.customer_id && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(inv.customer_id);
}

/** What the goods coming back are worth at the price they were sold for (the server works out tax). */
export function lineReturnValue(l: Pick<InvoiceLine, 'qty' | 'line_total'>, qty: string | null | undefined): string {
  const q = dec(qty);
  if (q.lte(0) || dec(l.qty).lte(0)) return '0.00';
  return toFixed(dec(l.line_total).times(q).div(dec(l.qty)), 2);
}

/** Why the return cannot be saved yet, or null. */
export function returnProblem(inv: Pick<Invoice, 'lines'>, qtys: Record<string, string>): string | null {
  let any = false;
  for (const l of inv.lines ?? []) {
    const q = dec(qtys[l.id]);
    if (q.lt(0)) return `The quantity for ${l.item_name} cannot be below zero.`;
    if (q.gt(dec(returnable(l)))) return `Only ${trimZeros(returnable(l))} of ${l.item_name} can still come back.`;
    if (q.gt(0)) any = true;
  }
  return any ? null : 'Enter how many of at least one item came back.';
}

/** POST /sales/returns body: only the lines that have something coming back. */
export function returnBody(inv: Pick<Invoice, 'id' | 'lines'>, qtys: Record<string, string>, f: ReturnForm): ReturnRequest {
  return {
    invoice_id: inv.id,
    date: f.date,
    lines: (inv.lines ?? []).filter((l) => dec(qtys[l.id]).gt(0)).map((l) => ({ invoice_line_id: l.id, qty: trimZeros(dec(qtys[l.id]).toString()) })),
    refund_method: f.refund,
    to_state: f.toState,
    reason: f.reason.trim() || undefined,
  };
}

/** "SR-000001 saved. 3,500.00 taken off what Ali owes." from the server's answer. */
export function returnSavedText(r: ReturnResult, customer: string): string {
  const parts = [`Return ${r.doc_no} saved.`];
  if (dec(r.invoice_reduced).gt(0)) parts.push(`${formatMoney(r.invoice_reduced)} taken off what ${customer} owes.`);
  if (dec(r.credit_kept).gt(0)) parts.push(`${formatMoney(r.credit_kept)} kept as credit for ${customer}.`);
  if (dec(r.refunded).gt(0)) parts.push(`${formatMoney(r.refunded)} paid back.`);
  return parts.join(' ');
}

/** Goods a customer brings back against their sale: pick the sale, say what came back and what happens to the money. */
@Component({
  selector: 'erp-return-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    QtyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DataGridComponent,
    DecimalInputComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Return goods" subtitle="Goods a customer brings back against their sale">
      <a erp-button routerLink="/sales/returns">All returns</a>
      @if (inv.data()) {
        <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Save return <kbd>Ctrl S</kbd></button>
      }
    </erp-page-header>

    @if (!invoice()) {
      <erp-card title="Which sale?" [flush]="true">
        <div class="bar">
          <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" placeholder="Any customer" ariaLabel="Customer" />
          <erp-input type="date" [(value)]="from" ariaLabel="From date" />
          <erp-input type="date" [(value)]="to" ariaLabel="To date" />
        </div>
        <erp-data-grid
          [columns]="saleColumns"
          [rows]="sales()"
          [loading]="list.loading()"
          [error]="list.error()"
          [hasMore]="list.hasMore()"
          emptyTitle="No sales found"
          emptyMessage="Choose the customer, or widen the dates, to find the sale the goods came from."
          (loadMore)="list.more()"
          (retry)="list.reload()"
          (rowClick)="pick($event)"
        />
      </erp-card>
    } @else if (inv.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!inv.data()) {
      <erp-card><erp-skeleton [lines]="5" height="24px" /></erp-card>
    } @else {
      @let v = inv.data()!;
      <div class="doc-stack">
        <erp-card [title]="'Sale ' + v.doc_no + ' · ' + customerName() + ' · ' + date(v.doc_date)" [flush]="true">
          <table class="erp-table">
            <thead>
              <tr>
                <th>Item</th>
                <th class="num">Sold</th>
                <th class="num">Already back</th>
                <th class="num w">Coming back</th>
                <th class="num">Price</th>
                <th class="num">Value</th>
              </tr>
            </thead>
            <tbody>
              @for (l of v.lines ?? []; track l.id) {
                <tr>
                  <td>
                    {{ l.item_name }}
                    @if (l.lot_no) {
                      <span class="muted"> · batch {{ l.lot_no }}</span>
                    }
                  </td>
                  <td class="num">{{ l.qty | qty }} {{ l.base_uom_code }}</td>
                  <td class="num">{{ l.returned_qty | qty }}</td>
                  <td class="num">
                    <erp-decimal-input [value]="qtys()[l.id] || ''" (valueChange)="setQty(l.id, $event)" [precision]="6" [compact]="true" [disabled]="isZero(left(l))" [ariaLabel]="'Coming back ' + l.item_name" />
                  </td>
                  <td class="num">{{ l.unit_price | money: 4 }}</td>
                  <td class="num">{{ value(l) | money }}</td>
                </tr>
              }
            </tbody>
          </table>
          <div class="opts">
            <button erp-button size="sm" type="button" (click)="all()">Everything came back</button>
            <erp-form-field label="Date">
              <erp-input type="date" [(value)]="retDate" ariaLabel="Return date" />
            </erp-form-field>
            <erp-form-field label="Goods go">
              <erp-select [options]="states" [(value)]="toState" ariaLabel="Goods go" />
            </erp-form-field>
            <erp-form-field label="Money" [hint]="refundHint()">
              <erp-select [options]="refunds()" [(value)]="refund" ariaLabel="Money" />
            </erp-form-field>
            <erp-form-field label="Reason">
              <erp-input [(value)]="reason" placeholder="e.g. wrong size" ariaLabel="Reason" />
            </erp-form-field>
          </div>
          <div class="foot">
            <a erp-button variant="ghost" routerLink="/sales/returns/new">Choose another sale</a>
            <span>Coming back <strong>{{ total() | money }}</strong>&nbsp;<span class="muted">before tax</span></span>
          </div>
          @if (saveError(); as p) {
            <div class="pad">
              <div class="note note-danger" role="alert">
                <strong>{{ p.title }}</strong>
                @if (p.detail) {
                  <span>{{ p.detail }}</span>
                }
              </div>
            </div>
          } @else if (problem()) {
            <p class="line-error" role="alert">{{ problem() }}</p>
          }
        </erp-card>
      </div>
    }
  `,
  styles: `
    .bar {
      display: grid;
      grid-template-columns: minmax(0, 300px) 160px 160px;
      gap: var(--sp-3);
      padding: var(--sp-3);
    }
    .w {
      width: 140px;
    }
    .opts {
      display: grid;
      grid-template-columns: auto 160px 200px 260px minmax(0, 1fr);
      gap: var(--sp-3);
      align-items: start;
      padding: var(--sp-3);
      border-top: 1px solid var(--border);
    }
    .opts > button {
      margin-top: 26px;
    }
    .foot {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: var(--sp-3);
      padding: var(--sp-3);
      border-top: 1px solid var(--border);
      font-size: 13px;
    }
    .pad {
      padding: 0 var(--sp-3) var(--sp-3);
    }
    .line-error {
      margin: 0;
      padding: 0 var(--sp-3) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
    @media (max-width: 1000px) {
      .opts,
      .bar {
        grid-template-columns: minmax(0, 1fr);
      }
      .opts > button {
        margin-top: 0;
      }
    }
  `,
})
export class ReturnPage {
  private readonly api = inject(SalesApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;

  /** ?invoice=<id>: the sale to return against (from the invoice screen or a pick below). */
  readonly invoice = input<string | undefined>();

  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly from = signal(addDays(today(), -90));
  protected readonly to = signal(today());
  protected readonly list = listState<InvoiceRow>(() => this.api.invoices({ customer_id: this.customer()?.id, from: this.from(), to: this.to() }));
  protected readonly sales = computed(() => this.list.rows().filter((r) => r.status === 'posted'));
  protected readonly saleColumns: GridColumn<InvoiceRow>[] = [
    { field: 'doc_no', header: 'Invoice', width: '130px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'customer_name', header: 'Customer', format: (r) => r.customer_name || 'Walk-in' },
    { field: 'total', header: 'Total', type: 'money' },
  ];

  protected readonly inv = loadState<Invoice>();
  protected readonly qtys = signal<Record<string, string>>({});
  protected readonly retDate = signal(today());
  protected readonly toState = signal<string | null>('available');
  protected readonly refund = signal<string | null>('credit_account');
  protected readonly reason = signal('');
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly problem = signal<string | null>(null);
  private idempotencyKey = newIdempotencyKey();

  protected readonly states = [
    { value: 'available', label: 'Back on the shelf' },
    { value: 'damaged', label: 'Damaged, keep aside' },
  ];
  protected readonly customerName = computed(() => this.inv.data()?.customer_name || 'Walk-in customer');
  protected readonly refunds = computed(() => {
    const inv = this.inv.data();
    const back = [
      { value: 'cash', label: 'Pay back in cash' },
      { value: 'bank', label: 'Pay back by bank' },
    ];
    return inv && hasCustomer(inv) ? [{ value: 'credit_account', label: 'Keep on their account' }, ...back] : back;
  });
  protected readonly refundHint = computed(() => {
    const inv = this.inv.data();
    if (!inv || !hasCustomer(inv)) return 'A walk-in sale is always paid back.';
    return 'It first comes off what they still owe on this sale.';
  });
  protected readonly total = computed(() => {
    const q = this.qtys();
    return toFixed(sum((this.inv.data()?.lines ?? []).map((l) => lineReturnValue(l, q[l.id]))), 2);
  });

  constructor() {
    effect(() => {
      this.customer();
      this.from();
      this.to();
      this.ctx.companyId();
      if (!this.invoice()) untracked(() => this.list.reload());
    });
    effect(() => {
      const id = this.invoice();
      untracked(() => {
        this.qtys.set({});
        this.saveError.set(null);
        this.problem.set(null);
        this.idempotencyKey = newIdempotencyKey();
        if (id) this.load();
      });
    });
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save return', handler: () => this.save() }]);
  }

  protected date(d: string): string {
    return dateOnly(d);
  }

  protected isZero(v: string): boolean {
    return dec(v).lte(0);
  }

  protected left(l: InvoiceLine): string {
    return returnable(l);
  }

  protected value(l: InvoiceLine): string {
    return lineReturnValue(l, this.qtys()[l.id]);
  }

  protected load(): void {
    const id = this.invoice();
    if (!id) return;
    this.inv.run(this.api.invoice(id), (inv) => this.refund.set(hasCustomer(inv) ? 'credit_account' : 'cash'));
  }

  protected pick(r: InvoiceRow): void {
    void this.router.navigate([], { queryParams: { invoice: r.id } });
  }

  protected setQty(lineId: string, v: string | null): void {
    this.qtys.update((q) => ({ ...q, [lineId]: v ?? '' }));
    this.problem.set(null);
  }

  protected all(): void {
    const q: Record<string, string> = {};
    for (const l of this.inv.data()?.lines ?? []) q[l.id] = trimZeros(returnable(l));
    this.qtys.set(q);
    this.problem.set(null);
  }

  protected save(): void {
    const inv = this.inv.data();
    if (!inv || this.saving()) return;
    if (inv.status !== 'posted') {
      this.problem.set(`Invoice ${inv.doc_no} is ${inv.status}; goods cannot be returned against it.`);
      return;
    }
    const why = returnProblem(inv, this.qtys());
    this.problem.set(why);
    this.saveError.set(null);
    if (why) return;
    const form: ReturnForm = {
      date: this.retDate(),
      toState: (this.toState() as ReturnState) ?? 'available',
      refund: (this.refund() as RefundMethod) ?? 'cash',
      reason: this.reason(),
    };
    this.saving.set(true);
    this.api.returnGoods(returnBody(inv, this.qtys(), form), this.idempotencyKey).subscribe({
      next: (r) => {
        this.saving.set(false);
        this.toast.success(returnSavedText(r, this.customerName()));
        void this.router.navigate(['/sales/invoices', inv.id]);
      },
      error: (e: unknown) => {
        this.saving.set(false);
        this.saveError.set(toProblem(e));
      },
    });
  }
}
