import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { PAYMENT_METHODS, PaymentMethod } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { dateOnly } from '../../shared/util/dates';
import { dec, div, formatMoney, mul, sum, toFixed, toMoneyString } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState, today } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { BillGrnRequest, Grn, GrnLine, Order, PurchaseApi } from './purchase.api';

export interface BillRow {
  line: GrnLine;
  item_name: string;
  /** Not billed yet, in the unit the goods were received in. */
  open: string;
  qty: string;
  price: string;
}

/** Bill rows of a receipt: each line with what is not billed yet, at the order price. */
export function billRows(grn: Grn, order: Order | null): BillRow[] {
  const byLine = new Map((order?.lines ?? []).map((l) => [l.id, l]));
  return (grn.lines ?? [])
    .map((line) => {
      const ol = byLine.get(line.po_line_id);
      // entered_qty is in the receipt unit, qty and qty_billed in the base unit.
      const ratio = dec(line.qty).gt(0) ? div(line.entered_qty, line.qty) : dec(1);
      const left = dec(line.qty).minus(dec(line.qty_billed));
      const open = left.gt(0) ? trimZeros(toFixed(mul(left, ratio), 6)) : '0';
      return { line, item_name: ol?.item_name ?? '', open, qty: open, price: ol ? trimZeros(ol.unit_price) : '' };
    })
    .filter((r) => dec(r.open).gt(0));
}

export interface BillForm {
  docDate: string;
  dueDate: string;
  vendorRef: string;
  /** False: bill everything not billed yet at the order price (no lines sent). */
  byLine: boolean;
  rows: BillRow[];
  acceptVariance: boolean;
  paidNow: string;
  method: PaymentMethod;
}

/** POST /purchase/grns/{id}/bill body. */
export function billBody(f: BillForm): BillGrnRequest {
  return {
    doc_date: f.docDate,
    due_date: opt(f.dueDate),
    vendor_ref: opt(f.vendorRef),
    lines: f.byLine
      ? f.rows
          .filter((r) => dec(r.qty).gt(0))
          .map((r) => ({ grn_line_id: r.line.id, entered_qty: r.qty, unit_price: r.price === '' ? undefined : toMoneyString(r.price) }))
      : undefined,
    accept_variance: f.acceptVariance || undefined,
    payment: dec(f.paidNow).gt(0) ? { method: f.method, amount: toMoneyString(f.paidNow) } : undefined,
  };
}

/** A goods receipt (GRN): what came in, and the vendor bill for it (3-way match: order, receipt, bill). */
@Component({
  selector: 'erp-grn-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    QtyPipe,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    @if (grn.error(); as err) {
      <erp-page-header title="Goods receipt" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!grn.data()) {
      <erp-page-header title="Goods receipt" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let g = grn.data()!;
      <erp-page-header [title]="'Goods receipt ' + g.doc_no" [subtitle]="order.data()?.vendor_name ?? ''">
        <a erp-button [routerLink]="['/purchase/orders', g.purchase_order_id]">Order {{ order.data()?.doc_no ?? '' }}</a>
        @if (canPutAway) {
          <a erp-button routerLink="/warehouse/putaway" [queryParams]="{ grn_id: g.id }">Put away</a>
        }
        @if (rows().length && canBill) {
          <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save bill</button>
        }
      </erp-page-header>

      <div class="doc-stack">
        <erp-card>
          <erp-facts [facts]="facts()" />
        </erp-card>

        @if (!rows().length) {
          <div class="note note-info">Everything on this receipt has been billed.</div>
        } @else if (canBill) {
          <erp-problem-note [problem]="submit.problem()" />
          @if (variance()) {
            <label class="note note-warning chk">
              <input type="checkbox" [checked]="acceptVariance()" (change)="acceptVariance.set($any($event.target).checked)" />
              The bill differs from the order price. Accept the difference and post the bill anyway.
            </label>
          }
          <erp-card title="Vendor bill for this receipt">
            <div class="doc-head">
              <erp-form-field label="Bill date" [required]="true" [error]="errors()['doc_date']">
                <erp-input type="date" [(value)]="docDate" ariaLabel="Bill date" />
              </erp-form-field>
              <erp-form-field label="Vendor bill no.">
                <erp-input [(value)]="vendorRef" ariaLabel="Vendor bill number" />
              </erp-form-field>
              <erp-form-field label="Pay by" hint="Empty = the vendor's credit days.">
                <erp-input type="date" [(value)]="dueDate" ariaLabel="Due date" />
              </erp-form-field>
              <erp-form-field label="Paid now" hint="Leave 0 to pay later.">
                <erp-decimal-input [(value)]="paidNow" [precision]="2" ariaLabel="Paid now" />
              </erp-form-field>
              @if (paying()) {
                <erp-form-field label="Paid by">
                  <erp-select [options]="methods" [(value)]="method" ariaLabel="Paid by" />
                </erp-form-field>
              }
            </div>
            <label class="chk">
              <input type="checkbox" [checked]="byLine()" (change)="byLine.set($any($event.target).checked)" />
              The vendor's bill has different quantities or prices
            </label>
          </erp-card>

          <erp-card title="Lines" [flush]="true">
            <table class="erp-table">
              <thead>
                <tr><th>Item</th><th class="num">Received</th><th class="num">Not billed</th><th class="num">Bill qty</th><th class="num">Bill price</th><th class="num">Amount</th></tr>
              </thead>
              <tbody>
                @for (r of rows(); track r.line.id; let i = $index) {
                  <tr>
                    <td>{{ r.item_name }}</td>
                    <td class="num">{{ r.line.entered_qty | qty }}</td>
                    <td class="num">{{ r.open | qty }}</td>
                    @if (byLine()) {
                      <td class="num cell"><erp-decimal-input [compact]="true" [value]="r.qty" (valueChange)="set(i, 'qty', $event)" [precision]="6" [ariaLabel]="'Bill quantity, ' + r.item_name" /></td>
                      <td class="num cell"><erp-decimal-input [compact]="true" [value]="r.price" (valueChange)="set(i, 'price', $event)" [precision]="4" [ariaLabel]="'Bill price, ' + r.item_name" /></td>
                    } @else {
                      <td class="num">{{ r.qty | qty }}</td>
                      <td class="num">{{ r.price | money: 4 }}</td>
                    }
                    <td class="num">{{ amount(r) | money }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr><th colspan="5">Bill total (before charges)</th><th class="num">{{ total() | money }}</th></tr>
              </tfoot>
            </table>
          </erp-card>
        }
      </div>
    }
  `,
  styles: `
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      margin-top: var(--sp-3);
      font-size: 13px;
    }
    .cell {
      width: 150px;
    }
  `,
})
export class GrnPage {
  private readonly api = inject(PurchaseApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  readonly id = input.required<string>();

  protected readonly canBill = inject(AuthStore).can('purchase.bill.create');
  /** Warehouse screens: make putaway tasks for the received goods. */
  protected readonly canPutAway = inject(AuthStore).can('wms.task.create');
  protected readonly methods = PAYMENT_METHODS;
  protected readonly grn = loadState<Grn>();
  protected readonly order = loadState<Order>();
  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;

  protected readonly rows = signal<BillRow[]>([]);
  protected readonly docDate = signal(today());
  protected readonly dueDate = signal('');
  protected readonly vendorRef = signal('');
  protected readonly byLine = signal(false);
  protected readonly acceptVariance = signal(false);
  protected readonly variance = signal(false);
  protected readonly paidNow = signal('');
  protected readonly method = signal<PaymentMethod | null>('cash');

  protected readonly paying = computed(() => dec(this.paidNow()).gt(0));
  protected readonly total = computed(() => toFixed(sum(this.rows().map((r) => this.amount(r))), 2));
  protected readonly facts = computed<[string, string][]>(() => {
    const g = this.grn.data();
    if (!g) return [];
    return [
      ['Status', statusLabel(g.status)],
      ['Received on', dateOnly(g.doc_date)],
      ['Stock value', formatMoney(g.total_value)],
      ['Order', this.order.data()?.doc_no ?? ''],
      ['Order status', statusLabel(g.order_status ?? this.order.data()?.status)],
    ];
  });

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.grn.run(this.api.grn(this.id()), (g) => {
      this.rows.set(billRows(g, null));
      this.order.run(this.api.order(g.purchase_order_id), (o) => this.rows.set(billRows(g, o)));
    });
  }

  protected amount(r: BillRow): string {
    return toFixed(mul(r.qty || '0', r.price || '0'), 2);
  }

  protected set(i: number, key: 'qty' | 'price', value: string): void {
    this.rows.update((list) => list.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  }

  protected save(): void {
    const errors: Record<string, string> = {};
    if (!this.docDate()) errors['doc_date'] = 'Enter the bill date.';
    if (this.byLine() && !this.rows().some((r) => dec(r.qty).gt(0))) errors['lines'] = 'Enter a quantity on at least one line.';
    if (!this.submit.check(errors)) {
      this.toast.warning('Cannot save yet', Object.values(errors)[0]);
      return;
    }
    const body = billBody({
      docDate: this.docDate(),
      dueDate: this.dueDate(),
      vendorRef: this.vendorRef(),
      byLine: this.byLine(),
      rows: this.rows(),
      acceptVariance: this.acceptVariance(),
      paidNow: this.paidNow(),
      method: this.method() ?? 'cash',
    });
    this.submit.run(
      (key) => this.api.billGrn(this.id(), body, key),
      (res) => {
        this.toast.success(`Bill ${res.doc_no} saved`, dec(res.open_amount).gt(0) ? `${formatMoney(res.open_amount)} to pay.` : 'Paid in full.');
        void this.router.navigate(['/purchase/bills', res.id]);
      },
      (p) => {
        if (p.code === 'match_out_of_tolerance') this.variance.set(true);
      },
    );
  }
}
