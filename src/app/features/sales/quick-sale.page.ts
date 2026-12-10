import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import {
  LookupApi,
  PAYMENT_METHODS,
  PartyRef,
  PaymentMethod,
  Warehouse,
  itemDetail,
  itemLabel,
  partyDetail,
  partyLabel,
  warehouseOptionsFor,
} from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dec, formatMoney, toMoneyString } from '../../shared/util/decimal';
import {
  ItemLine,
  blankItemLine,
  defaultsFor,
  linePrecision,
  lineUnit,
  priceIn,
  reconcileLines,
  uomOf,
  uomOptions,
} from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { LineInput, computeSaleTotals, creditCheck } from '../../shared/util/totals';
import { opt } from '../../shared/util/body';
import { CREDIT_BLOCK_CODES, Outstanding, SaleRequest, SalesApi } from './sales.api';

interface PaymentRow {
  _id: number;
  method: PaymentMethod | null;
  amount: string;
}

let paySeq = 0;

/** Lines of the grid as inputs of the totals calculation. Unfinished lines are skipped. */
export function saleLineInputs(lines: ItemLine[]): LineInput[] {
  return lines
    .filter((l) => l.item && l.price !== '' && (l.by_amount ? l.amount !== '' : l.qty !== ''))
    .map((l) =>
      l.by_amount
        ? { qty: 0, unitPrice: l.price, amount: l.amount, qtyPrecision: linePrecision(l) }
        : { qty: l.qty, unitPrice: l.price, qtyPrecision: linePrecision(l) },
    );
}

/** YYYY-MM-DD plus `days`. */
export function addDays(date: string, days: number): string {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + days));
  return d.toISOString().slice(0, 10);
}

const CREDIT_WARNINGS: Record<string, string> = {
  credit_limit_exceeded: 'The customer is now over the credit limit.',
  credit_overdue: 'The customer has overdue bills.',
};

export interface QuickSaleForm {
  customerId: string;
  warehouseId: string;
  docDate: string;
  dueDate: string;
  lines: ItemLine[];
  payments: { method: PaymentMethod | null; amount: string }[];
  /** Total actually received (cash above the total is change and is not recorded). */
  paid: string;
  override: boolean;
}

/** The POST /sales/quick-sales body (SaleInput), empty optionals left out. */
export function quickSaleBody(f: QuickSaleForm): SaleRequest {
  let left = dec(f.paid);
  const payments = f.payments
    .filter((p) => p.method && dec(p.amount).gt(0))
    .map((p) => {
      const take = dec(p.amount).gt(left) ? left : dec(p.amount);
      left = left.minus(take);
      return { method: p.method!, amount: toMoneyString(take) };
    })
    .filter((p) => dec(p.amount).gt(0));
  return {
    kind: 'quick',
    customer_id: opt(f.customerId),
    warehouse_id: f.warehouseId,
    date: f.docDate,
    due_date: opt(f.dueDate),
    lines: f.lines
      .filter((l) => l.item)
      .map((l) => {
        const u = lineUnit(l);
        return {
          item_id: l.item!.id,
          ...(l.by_amount ? { amount: toMoneyString(l.amount) } : { qty: l.qty }),
          uom_id: u.id,
          uom: u.code,
          unit_price: toMoneyString(l.price),
        };
      }),
    payments,
    override_credit: f.override || undefined,
  };
}

/** Quick Sale: invoice + stock out + payment, with the unpaid part going to the customer's account. */
@Component({
  selector: 'erp-quick-sale-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    LineGridComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Quick Sale" subtitle="Sell for cash, on credit, or part of each">
      <button erp-button type="button" (click)="reset()">New <kbd>Alt N</kbd></button>
      <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Save <kbd>Ctrl S</kbd></button>
    </erp-page-header>

    @if (mastersError(); as err) {
      <erp-error-state [problem]="err" (retry)="loadMasters()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {
      <div class="doc-split">
        <div class="doc-stack">
          @if (saveError(); as p) {
            <div class="note note-danger" role="alert">
              <strong>{{ p.title }}</strong>
              @if (p.detail) {
                <span>{{ p.detail }}</span>
              }
              @if (p.fix) {
                <span>{{ p.fix }}</span>
              }
            </div>
          }
          <erp-card>
            <div class="doc-head">
              <erp-form-field label="Customer" hint="Leave empty for a walk-in cash sale." [error]="errors()['customer_id']">
                <erp-autocomplete #customerBox [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" [invalid]="!!errors()['customer_id']" placeholder="Walk-in customer" ariaLabel="Customer" />
              </erp-form-field>
              <erp-form-field label="Date" [required]="true">
                <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
              </erp-form-field>
              <erp-form-field label="Sell from" [required]="true" [error]="errors()['warehouse_id']">
                <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
              </erp-form-field>
            </div>
            @if (customer(); as c) {
              <div class="credit" aria-live="polite">
                @if (creditLoading()) {
                  <erp-skeleton [lines]="1" height="18px" />
                } @else if (credit(); as cr) {
                  <span>Owes now <strong>{{ cr.balance | money }}</strong></span>
                  <span>Limit <strong>{{ hasLimit() ? (cr.credit_limit | money) : 'none' }}</strong></span>
                  @if (overdue()) {
                    <erp-badge tone="danger">Overdue {{ cr.overdue | money }}</erp-badge>
                  }
                  @if (hasAdvance()) {
                    <erp-badge tone="info">Advance {{ cr.unused_credit | money }}</erp-badge>
                  }
                  <a [routerLink]="['/credit/customers', c.id]">Open khata</a>
                } @else {
                  <span class="muted">Credit details are not available right now.</span>
                }
              </div>
            }
          </erp-card>

          <erp-card title="Items" [flush]="true">
            <erp-line-grid [columns]="columns" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="newRow" (lookupPicked)="onItemPicked($event)" />
            <p class="tip muted">Type a quantity, or type the amount the customer wants to spend and the quantity is worked out.</p>
            @if (errors()['lines']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }
          </erp-card>
        </div>

        <erp-card title="Payment">
          <div class="doc-stack">
            <dl class="totals">
              <dt>Items</dt>
              <dd>{{ totals().subtotal | money }}</dd>
              @if (hasRounding()) {
                <dt>Rounding</dt>
                <dd>{{ totals().rounding | money }}</dd>
              }
              <dt class="grand">Total</dt>
              <dd class="grand">{{ totals().total | money: 2 : currency() }}</dd>
            </dl>

            @for (p of payments(); track p._id; let i = $index) {
              <div class="pay">
                <erp-select [options]="methods" [value]="p.method" (valueChange)="setPayment(i, { method: $event })" [compact]="true" [ariaLabel]="'Payment ' + (i + 1) + ' method'" />
                <erp-decimal-input [value]="p.amount" (valueChange)="setPayment(i, { amount: $event })" [precision]="2" [compact]="true" [ariaLabel]="'Payment ' + (i + 1) + ' amount'" (enter)="save()" />
                @if (payments().length > 1) {
                  <button type="button" class="x" (click)="removePayment(i)" [attr.aria-label]="'Remove payment ' + (i + 1)">×</button>
                }
              </div>
            }
            <div class="pay-actions">
              <button erp-button size="sm" variant="ghost" type="button" (click)="payFull()">Paid in full <kbd>F8</kbd></button>
              <button erp-button size="sm" variant="ghost" type="button" (click)="addPayment()">+ Another payment</button>
            </div>
            @if (errors()['payments']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }

            <dl class="totals">
              <dt>Paid now</dt>
              <dd>{{ totals().paid | money }}</dd>
              @if (hasChange()) {
                <dt>Change to give back</dt>
                <dd>{{ totals().change | money }}</dd>
              }
              <dt>Goes on credit</dt>
              <dd class="grand" [class.warn]="onCredit()">{{ totals().onCredit | money }}</dd>
            </dl>

            @if (onCredit()) {
              @if (!customer()) {
                <div class="note note-warning" role="alert">Choose a customer to sell on credit, or take the full amount now.</div>
              } @else {
                <erp-form-field label="Customer will pay by">
                  <erp-input type="date" [(value)]="dueDate" ariaLabel="Due date" />
                </erp-form-field>
                @if (check(); as ck) {
                  <div class="note" [class.note-danger]="ck.over" [class.note-info]="!ck.over">
                    <span>After this sale the customer owes <strong>{{ ck.newBalance | money }}</strong>.</span>
                    @if (ck.over) {
                      <span>That is {{ ck.overBy | money }} over the credit limit.</span>
                    }
                  </div>
                }
              }
            }
            <button erp-button variant="primary" size="lg" type="button" [loading]="saving()" (click)="save()">Save sale</button>
          </div>
        </erp-card>
      </div>
    }

    <erp-dialog title="Over the credit limit" [(visible)]="confirmOpen">
      <p>{{ confirmText() }}</p>
      @if (!canOverride) {
        <p class="muted">You are not allowed to sell over the limit. Take more money now, or ask a manager.</p>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="confirmOpen.set(false)">Go back</button>
        @if (canOverride) {
          <button erp-button variant="danger" type="button" (click)="save(true)">Sell anyway</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .credit {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-4);
      align-items: center;
      margin-top: var(--sp-3);
      padding-top: var(--sp-3);
      border-top: 1px solid var(--border);
      font-size: 13px;
    }
    .pay {
      display: grid;
      grid-template-columns: 1fr 120px auto;
      gap: var(--sp-2);
      align-items: center;
    }
    .pay-actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-2);
    }
    .x {
      border: 0;
      background: none;
      font-size: 18px;
      color: var(--text-muted);
      cursor: pointer;
      width: 28px;
      height: 28px;
    }
    .tip,
    .line-error {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      font-size: 13px;
    }
    .line-error {
      color: var(--danger);
    }
    .warn {
      color: var(--warning);
    }
  `,
})
export class QuickSalePage {
  private readonly api = inject(SalesApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly newRow = blankItemLine;
  protected readonly currency = this.ctx.currency;
  protected readonly canOverride = inject(AuthStore).can('sales.credit.override_limit');

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly methods = PAYMENT_METHODS;
  protected readonly ready = signal(false);
  protected readonly mastersError = signal<ProblemDetails | null>(null);

  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly credit = signal<Outstanding | null>(null);
  protected readonly creditLoading = signal(false);
  protected readonly docDate = signal(today());
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly rows = signal<ItemLine[]>([blankItemLine()]);
  protected readonly payments = signal<PaymentRow[]>([{ _id: ++paySeq, method: 'cash', amount: '' }]);
  protected readonly dueDate = signal('');

  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly confirmOpen = signal(false);
  protected readonly confirmText = signal('');
  private idempotencyKey = newIdempotencyKey();

  private readonly customerBox = viewChild<AutocompleteComponent<PartyRef>>('customerBox');

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));

  protected readonly totals = computed(() =>
    computeSaleTotals(
      saleLineInputs(this.rows()),
      this.payments().map((p) => p.amount),
    ),
  );
  protected readonly onCredit = computed(() => dec(this.totals().onCredit).gt(0));
  protected readonly hasChange = computed(() => dec(this.totals().change).gt(0));
  protected readonly hasRounding = computed(() => !dec(this.totals().rounding).eq(0));
  protected readonly hasLimit = computed(() => dec(this.credit()?.credit_limit).gt(0));
  protected readonly overdue = computed(() => dec(this.credit()?.overdue).gt(0));
  protected readonly hasAdvance = computed(() => dec(this.credit()?.unused_credit).gt(0));
  protected readonly check = computed(() => {
    const cr = this.credit();
    return cr ? creditCheck(cr.balance, this.totals().onCredit, cr.credit_limit) : null;
  });

  protected readonly columns: LineColumn<ItemLine>[] = [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name, code or scan', error: (_, i) => this.errors()[`lines[${i}].item_id`] },
    { key: 'uom_id', header: 'Unit', type: 'select', width: '110px', options: (r) => uomOptions(r.item) },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '120px', precision: linePrecision, error: (_, i) => this.errors()[`lines[${i}].entered_qty`] },
    { key: 'price', header: 'Price', type: 'decimal', width: '130px', precision: 2, error: (_, i) => this.errors()[`lines[${i}].unit_price`] },
    { key: 'amount', header: 'Amount', type: 'decimal', width: '140px', precision: 2, error: (_, i) => this.errors()[`lines[${i}].amount`] },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Save the sale', handler: () => this.save() },
      { combo: 'alt+n', description: 'New sale', handler: () => this.reset() },
      { combo: 'f8', description: 'Paid in full', handler: () => this.payFull() },
    ]);
    // Credit position of the chosen customer.
    effect((onCleanup) => {
      const c = this.customer();
      this.credit.set(null);
      if (!c) return;
      this.creditLoading.set(true);
      this.dueDate.set(addDays(this.docDate(), c.customer?.credit_days || 0));
      const sub = this.api.outstanding(c.id).subscribe({
        next: (cr) => {
          this.credit.set(cr);
          this.creditLoading.set(false);
        },
        error: () => this.creditLoading.set(false),
      });
      onCleanup(() => sub.unsubscribe());
    });
    this.loadMasters();
  }

  protected loadMasters(): void {
    this.mastersError.set(null);
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.ready.set(true);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
        setTimeout(() => this.customerBox()?.focus());
      },
      error: (e: unknown) => this.mastersError.set(toProblem(e)),
    });
  }

  protected setRows(next: ItemLine[]): void {
    const prev = this.rows();
    const repriced = next.map((l) => {
      const p = prev.find((x) => x._id === l._id);
      const uom = uomOf(l.item, l.uom_id);
      return p && l.item && uom && p.item === l.item && p.uom_id !== l.uom_id ? { ...l, price: priceIn(l.item, uom, 'sales') } : l;
    });
    this.rows.set(reconcileLines(prev, repriced, true));
  }

  protected onItemPicked(e: { index: number; key: string; option: unknown }): void {
    const row = this.rows()[e.index];
    if (!row?.item) return;
    const d = defaultsFor(row.item, 'sales');
    this.setRows(this.rows().map((l, i) => (i === e.index ? { ...l, uom_id: d.uom_id, price: d.price === '0' ? '' : d.price } : l)));
  }

  protected setPayment(index: number, patch: Partial<PaymentRow>): void {
    this.payments.update((list) => list.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  }

  protected addPayment(): void {
    const used = new Set(this.payments().map((p) => p.method));
    const other = PAYMENT_METHODS.find((m) => !used.has(m.value))?.value ?? 'cash';
    this.payments.update((list) => [...list, { _id: ++paySeq, method: other, amount: '' }]);
  }

  protected removePayment(index: number): void {
    this.payments.update((list) => list.filter((_, i) => i !== index));
  }

  /** Puts the whole remaining amount on the first payment line. */
  protected payFull(): void {
    const others = this.payments()
      .slice(1)
      .reduce((acc, p) => acc.plus(dec(p.amount)), dec(0));
    const rest = dec(this.totals().total).minus(others);
    this.setPayment(0, { amount: rest.gt(0) ? rest.toFixed(2) : '' });
  }

  private validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    if (!this.warehouseId()) errors['warehouse_id'] = 'Choose where the stock comes from.';
    if (!this.rows().some((l) => l.item)) errors['lines'] = 'Add at least one item.';
    this.rows().forEach((l, i) => {
      if (!l.item) return;
      if (l.price === '' || dec(l.price).lte(0)) errors[`lines[${i}].unit_price`] = 'Enter the price.';
      if (l.qty === '' || dec(l.qty).lte(0)) errors[`lines[${i}].entered_qty`] = 'Enter a quantity or an amount.';
    });
    if (this.payments().some((p) => dec(p.amount).gt(0) && !p.method)) errors['payments'] = 'Choose how each payment was made.';
    if (this.onCredit() && !this.customer()) errors['customer_id'] = 'Choose a customer to sell on credit.';
    return errors;
  }

  protected save(confirmCredit = false): void {
    if (this.saving() || !this.ready()) return;
    const errors = this.validate();
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning('Cannot save yet', Object.values(errors)[0]);
      return;
    }
    const t = this.totals();
    const body = quickSaleBody({
      customerId: this.customer()?.id ?? '',
      warehouseId: this.warehouseId()!,
      docDate: this.docDate(),
      dueDate: this.onCredit() ? this.dueDate() : '',
      lines: this.rows(),
      payments: this.payments(),
      paid: t.paid,
      override: confirmCredit,
    });
    this.confirmOpen.set(false);
    this.saving.set(true);
    this.api.quickSale(body, this.idempotencyKey).subscribe({
      next: (res) => {
        const detail = dec(res.credit_amount).gt(0) ? `${formatMoney(res.paid_amount)} received, ${formatMoney(res.credit_amount)} on credit.` : 'Paid in full.';
        this.toast.success(`Sale ${res.doc_no} saved`, detail);
        if (this.hasChange()) this.toast.info(`Give back ${formatMoney(t.change)} change`);
        for (const w of res.warnings ?? []) this.toast.warning(CREDIT_WARNINGS[w] ?? w);
        this.reset();
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.idempotencyKey = newIdempotencyKey();
        this.saving.set(false);
        if ((p.status === 409 || p.status === 422) && CREDIT_BLOCK_CODES.includes(p.code)) {
          this.confirmText.set(p.detail ?? 'This sale breaks the customer\'s credit terms.');
          this.confirmOpen.set(true);
          return;
        }
        this.saveError.set(p);
        this.errors.set(fieldErrors(p));
      },
    });
  }

  protected reset(): void {
    this.idempotencyKey = newIdempotencyKey();
    this.customer.set(null);
    this.rows.set([blankItemLine()]);
    this.payments.set([{ _id: ++paySeq, method: 'cash', amount: '' }]);
    this.dueDate.set('');
    this.errors.set({});
    this.saveError.set(null);
    this.saving.set(false);
    this.confirmOpen.set(false);
    setTimeout(() => this.customerBox()?.focus());
  }
}
