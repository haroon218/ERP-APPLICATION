import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import {
  LookupApi,
  LotRef,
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
import { PrintService } from '../../shared/data/print.service';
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
import { dec, formatMoney, sum, toFixed, toMoneyString } from '../../shared/util/decimal';
import {
  ItemLine,
  blankItemLine,
  defaultsFor,
  linePrecision,
  lineUnit,
  priceIn,
  reconcileLines,
  trimZeros,
  uomOf,
  uomOptions,
  serialLine,
  serialList,
  serialsMatch,
} from '../../shared/util/doc-lines';
import { addDays } from '../../shared/util/dates';
import { today } from '../../shared/util/load';
import { LineInput, computeSaleTotals, creditCheck } from '../../shared/util/totals';
import { opt } from '../../shared/util/body';
import { lineDiscount } from './line-discount';
import { SavedBarComponent } from './saved-bar';
import { CREDIT_BLOCK_CODES, Outstanding, SaleRequest, SalesApi, SalesRoute, SchemeLine, SchemeQuote } from './sales.api';

interface PaymentRow {
  _id: number;
  method: PaymentMethod | null;
  amount: string;
}

let paySeq = 0;

/** Lines of the grid as inputs of the totals calculation. Unfinished lines are skipped. */
export function saleLineInputs(lines: ItemLine[], discounts: Record<number, string> = {}): LineInput[] {
  return lines
    .map((l, i) => ({ l, d: discounts[i] ?? lineDiscount(l) }))
    .filter(({ l }) => l.item && l.price !== '' && (l.by_amount ? l.amount !== '' : l.qty !== ''))
    .map(({ l, d }) =>
      l.by_amount
        ? { qty: 0, unitPrice: l.price, amount: l.amount, qtyPrecision: linePrecision(l) }
        : { qty: l.qty, unitPrice: l.price, qtyPrecision: linePrecision(l), ...(d ? { discount: d } : {}) },
    );
}

/** The lines a scheme quote asks about (sold by quantity) and the grid row of each. */
export function schemeQuoteLines(lines: ItemLine[]): { rows: number[]; lines: { item_id: string; qty: string; uom_id?: string; unit_price: string }[] } {
  const rows: number[] = [];
  const out: { item_id: string; qty: string; uom_id?: string; unit_price: string }[] = [];
  lines.forEach((l, i) => {
    if (!l.item || l.by_amount || l.price === '' || !dec(l.qty).gt(0)) return;
    rows.push(i);
    out.push({ item_id: l.item.id, qty: String(l.qty), uom_id: lineUnit(l).id, unit_price: toMoneyString(l.price) });
  });
  return { rows, lines: out };
}

/** A scheme quote by grid row: the discount, or the free goods, of each row. */
export function schemesByRow(rows: number[], q: SchemeQuote | null): Record<number, SchemeLine> {
  const out: Record<number, SchemeLine> = {};
  (q?.lines ?? []).forEach((s, k) => {
    if (k < rows.length && (dec(s.discount).gt(0) || dec(s.free_qty).gt(0))) out[rows[k]] = s;
  });
  return out;
}

export { addDays } from '../../shared/util/dates';

/** Sale warnings the screen explains (keys under sales.quick.warning). */
const CREDIT_WARNINGS = ['credit_limit_exceeded', 'credit_overdue'];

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
  /** A van sale on this route (X2). */
  routeId?: string;
  /** Give the customer's trade schemes (X2). */
  applySchemes?: boolean;
  notes?: string;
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
          ...(lineDiscount(l) ? { discount: toMoneyString(lineDiscount(l)) } : {}),
          // A batch chosen on the line; empty = the server takes the first to expire.
          ...(typeof l['lot_id'] === 'string' && l['lot_id'] ? { lot_id: l['lot_id'] as string } : {}),
          ...(serialLine(l) ? { serials: serialList(l['serials']) } : {}),
        };
      }),
    payments,
    override_credit: f.override || undefined,
    notes: opt(f.notes ?? ''),
    route_id: opt(f.routeId ?? ''),
    apply_schemes: (f.applySchemes && !!f.customerId) || undefined,
  };
}

/** Quick Sale: invoice + stock out + payment, with the unpaid part going to the customer's account. */
@Component({
  selector: 'erp-quick-sale-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [provideTranslocoScope('sales')],
  imports: [
    TranslocoPipe,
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
    SavedBarComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="'sales.quick.title' | transloco" [subtitle]="'sales.quick.subtitle' | transloco">
      <button erp-button type="button" (click)="reset()">{{ 'sales.quick.new' | transloco }} <kbd>Alt N</kbd></button>
    </erp-page-header>

    @if (saved(); as s) {
      <erp-saved-bar [title]="s.title" [detail]="s.detail" [closeLabel]="'sales.quick.close' | transloco" (closed)="saved.set(null)">
        @if (canPrint) {
          <button erp-button size="sm" type="button" [loading]="print.busy()" (click)="print.print('sales.invoice', s.id)">{{ 'sales.quick.print' | transloco }}</button>
          <button erp-button type="button" size="sm" [disabled]="print.busy()" (click)="print.whatsapp('sales.invoice', s.id)">WhatsApp</button>
        }
        @if (canOpen) {
          <a erp-button size="sm" [routerLink]="['/sales/invoices', s.id]">{{ 'sales.quick.open' | transloco }}</a>
        }
      </erp-saved-bar>
    }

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
              <erp-form-field [label]="'sales.quick.customer' | transloco" [hint]="'sales.quick.customerHint' | transloco" [error]="errors()['customer_id']">
                <erp-autocomplete
                  #customerBox
                  [search]="lookups.searchCustomers"
                  [display]="partyLabel"
                  [detail]="partyDetail"
                  [(selected)]="customer"
                  [invalid]="!!errors()['customer_id']"
                  [placeholder]="'sales.quick.walkIn' | transloco"
                  [ariaLabel]="'sales.quick.customer' | transloco"
                />
              </erp-form-field>
              <erp-form-field [label]="'sales.quick.date' | transloco" [required]="true">
                <erp-input type="date" [(value)]="docDate" [ariaLabel]="'sales.quick.date' | transloco" />
              </erp-form-field>
              <erp-form-field [label]="'sales.quick.sellFrom' | transloco" [required]="true" [error]="errors()['warehouse_id']">
                <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" [ariaLabel]="'sales.quick.warehouse' | transloco" />
              </erp-form-field>
              <erp-form-field [label]="'sales.quick.note' | transloco">
                <erp-input [(value)]="notes" [ariaLabel]="'sales.quick.note' | transloco" />
              </erp-form-field>
              @if (routes().length) {
                <erp-form-field [label]="'sales.quick.route' | transloco" [hint]="'sales.quick.routeHint' | transloco">
                  <erp-select data-route [options]="routeOptions()" [value]="routeId() ?? ''" (valueChange)="routeId.set($event || null)" [ariaLabel]="'sales.quick.route' | transloco" />
                </erp-form-field>
              }
            </div>
            @if (customer(); as c) {
              <div class="credit" aria-live="polite">
                @if (creditLoading()) {
                  <erp-skeleton [lines]="1" height="18px" />
                } @else if (credit(); as cr) {
                  <span>{{ 'sales.quick.owesNow' | transloco }} <strong>{{ cr.balance | money }}</strong></span>
                  <span>{{ 'sales.quick.limit' | transloco }} <strong>{{ hasLimit() ? (cr.credit_limit | money) : ('sales.quick.noLimit' | transloco) }}</strong></span>
                  @if (overdue()) {
                    <erp-badge tone="danger">{{ 'sales.quick.overdue' | transloco }} {{ cr.overdue | money }}</erp-badge>
                  }
                  @if (hasAdvance()) {
                    <erp-badge tone="info">{{ 'sales.quick.advance' | transloco }} {{ cr.unused_credit | money }}</erp-badge>
                  }
                  <a [routerLink]="['/credit/customers', c.id]">{{ 'sales.quick.openKhata' | transloco }}</a>
                } @else {
                  <span class="muted">{{ 'sales.quick.creditUnavailable' | transloco }}</span>
                }
              </div>
            }
          </erp-card>

          <erp-card [title]="'sales.quick.items' | transloco" [flush]="true">
            <erp-line-grid [columns]="columns()" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="newRow" (lookupPicked)="onItemPicked($event)" />
            <p class="tip muted">{{ 'sales.quick.tip' | transloco }}</p>
            @if (customer()) {
              <div class="schemes" data-schemes>
                <label><input type="checkbox" [checked]="applySchemes()" (change)="applySchemes.set($any($event.target).checked)" /> {{ 'sales.quick.applySchemes' | transloco }}</label>
                @for (n of schemeNotes(); track n.row) {
                  <erp-badge tone="success">
                    @if (hasFree(n.scheme.free_qty)) {
                      {{ 'sales.quick.schemeFree' | transloco: { item: n.item, scheme: n.scheme.name, qty: n.scheme.free_qty } }}
                    } @else {
                      {{ 'sales.quick.schemeOff' | transloco: { item: n.item, scheme: n.scheme.name, amount: (n.scheme.discount | money) } }}
                    }
                  </erp-badge>
                }
              </div>
            }
            @if (errors()['lines']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }
          </erp-card>
        </div>

        <erp-card [title]="'sales.quick.payment' | transloco">
          <div class="doc-stack">
            <dl class="totals">
              <dt>{{ 'sales.quick.items' | transloco }}</dt>
              <dd>{{ beforeDiscount() | money }}</dd>
              @if (hasFree(discount())) {
                <dt>{{ 'sales.quick.discount' | transloco }}</dt>
                <dd>−{{ discount() | money }}</dd>
              }
              @if (hasRounding()) {
                <dt>{{ 'sales.quick.rounding' | transloco }}</dt>
                <dd>{{ totals().rounding | money }}</dd>
              }
              <dt class="grand">{{ 'sales.quick.total' | transloco }}</dt>
              <dd class="grand">{{ totals().total | money: 2 : currency() }}</dd>
            </dl>

            @for (p of payments(); track p._id; let i = $index) {
              <div class="pay">
                <erp-select [options]="methods()" [value]="p.method" (valueChange)="setPayment(i, { method: $event })" [compact]="true" [ariaLabel]="'sales.quick.paymentMethod' | transloco: { n: i + 1 }" />
                <erp-decimal-input [value]="p.amount" (valueChange)="setPayment(i, { amount: $event })" [precision]="2" [compact]="true" [ariaLabel]="'sales.quick.paymentAmount' | transloco: { n: i + 1 }" (enter)="save()" />
                @if (payments().length > 1) {
                  <button type="button" class="x" (click)="removePayment(i)" [attr.aria-label]="'sales.quick.removePayment' | transloco: { n: i + 1 }">×</button>
                }
              </div>
            }
            <div class="pay-actions">
              <button erp-button size="sm" variant="ghost" type="button" (click)="payFull()">{{ 'sales.quick.paidInFull' | transloco }} <kbd>F8</kbd></button>
              <button erp-button size="sm" variant="ghost" type="button" (click)="addPayment()">+ {{ 'sales.quick.anotherPayment' | transloco }}</button>
            </div>
            @if (errors()['payments']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }

            <dl class="totals">
              <dt>{{ 'sales.quick.paidNow' | transloco }}</dt>
              <dd>{{ totals().paid | money }}</dd>
              @if (hasChange()) {
                <dt>{{ 'sales.quick.change' | transloco }}</dt>
                <dd>{{ totals().change | money }}</dd>
              }
              <dt>{{ 'sales.quick.onCredit' | transloco }}</dt>
              <dd class="grand" [class.warn]="onCredit()">{{ totals().onCredit | money }}</dd>
            </dl>

            @if (onCredit()) {
              @if (!customer()) {
                <div class="note note-warning" role="alert">{{ 'sales.quick.creditNeedsCustomer' | transloco }}</div>
              } @else {
                <erp-form-field [label]="'sales.quick.payBy' | transloco">
                  <erp-input type="date" [(value)]="dueDate" [ariaLabel]="'sales.quick.dueDate' | transloco" />
                </erp-form-field>
                @if (check(); as ck) {
                  <div class="note" [class.note-danger]="ck.over" [class.note-info]="!ck.over">
                    <span>{{ 'sales.quick.afterSale' | transloco: { amount: (ck.newBalance | money) } }}</span>
                    @if (ck.over) {
                      <span>{{ 'sales.quick.overBy' | transloco: { amount: (ck.overBy | money) } }}</span>
                    }
                  </div>
                }
              }
            }
            <button erp-button variant="primary" size="lg" type="button" [loading]="saving()" (click)="save()">{{ 'sales.quick.saveSale' | transloco }} <kbd>Ctrl S</kbd></button>
          </div>
        </erp-card>
      </div>
    }

    <erp-dialog [title]="'sales.quick.overLimitTitle' | transloco" [(visible)]="confirmOpen">
      <p>{{ confirmText() }}</p>
      @if (!canOverride) {
        <p class="muted">{{ 'sales.quick.cannotOverride' | transloco }}</p>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="confirmOpen.set(false)">{{ 'sales.quick.goBack' | transloco }}</button>
        @if (canOverride) {
          <button erp-button variant="danger" type="button" (click)="save(true)">{{ 'sales.quick.sellAnyway' | transloco }}</button>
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
    .schemes {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-2);
      align-items: center;
      padding: 0 var(--sp-3) var(--sp-3);
      font-size: 13px;
    }
  `,
})
export class QuickSalePage {
  private readonly api = inject(SalesApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('sales');

  protected readonly print = inject(PrintService);

  /** `?customer_id=`: the customer the sale starts with (from their account). */
  readonly customer_id = input<string>('');
  /** `?route_id=`: the van route the sale starts on. */
  readonly route_id = input<string>('');

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly newRow = blankItemLine;
  protected readonly currency = this.ctx.currency;
  protected readonly canOverride = this.auth.can('sales.credit.override_limit');
  protected readonly canPrint = ['sales.invoice.print', 'sales.quick_sale.print'].some((p) => this.auth.can(p));
  protected readonly canOpen = this.auth.can('sales.invoice.view');
  protected readonly canDiscount = this.auth.can('sales.discount.apply');
  private readonly canRoutes = this.auth.can('sales.route.view');

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly methods = computed(() => {
    const t = this.t();
    return PAYMENT_METHODS.map((m) => ({ value: m.value, label: t(`common.method.${m.value}`) }));
  });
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
  protected readonly notes = signal('');
  /** The sale just saved, until the next one is saved or it is closed. */
  protected readonly saved = signal<{ id: string; title: string; detail: string } | null>(null);
  /** Routes and van sales, trade schemes (X2, ADR-0049). */
  protected readonly routes = signal<SalesRoute[]>([]);
  protected readonly routeId = signal<string | null>(null);
  protected readonly routeOptions = computed(() => [
    { value: '', label: this.t()('sales.quick.noRoute') },
    ...this.routes()
      .filter((r) => r.is_active)
      .map((r) => ({ value: r.id, label: r.code + ' · ' + r.name })),
  ]);
  protected readonly applySchemes = signal(true);
  private readonly schemeQuote = signal<{ rows: number[]; quote: SchemeQuote } | null>(null);
  protected readonly schemes = computed(() => {
    const q = this.schemeQuote();
    return q && this.applySchemes() && this.customer() ? schemesByRow(q.rows, q.quote) : {};
  });
  protected readonly schemeNotes = computed(() =>
    Object.entries(this.schemes()).map(([i, s]) => ({ row: Number(i), item: this.rows()[Number(i)]?.item?.name ?? '', scheme: s })),
  );
  private schemeTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly hasFree = (q: string) => dec(q).gt(0);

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
      saleLineInputs(this.rows(), Object.fromEntries(Object.entries(this.schemes()).map(([i, s]) => [i, s.discount]))),
      this.payments().map((p) => p.amount),
    ),
  );
  protected readonly discount = computed(() =>
    toFixed(sum(this.rows().map((l, i) => (l.item && !l.by_amount ? (this.schemes()[i]?.discount ?? lineDiscount(l)) : ''))), 2),
  );
  protected readonly beforeDiscount = computed(() => toFixed(dec(this.totals().subtotal).plus(dec(this.discount())), 2));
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

  /** Batches with stock in the chosen warehouse, per item (lot items only). */
  private readonly lots = signal<Record<string, LotRef[]>>({});
  protected readonly hasLots = computed(() => this.rows().some((l) => l.item?.tracking === 'lot'));

  protected lotOptions(r: ItemLine): { value: string; label: string }[] {
    const t = this.t();
    const list = (r.item && this.lots()[r.item.id]) || [];
    return [{ value: '', label: t('sales.quick.col.batchAuto') }, ...list.map((l) => ({ value: l.lot_id, label: `${l.lot_no} · ${trimZeros(l.qty)}` }))];
  }

  private loadLots(itemId: string): void {
    const wh = this.warehouseId();
    if (!wh) return;
    this.lookups.itemLots(itemId, wh).subscribe({
      next: (list) => this.lots.update((m) => ({ ...m, [itemId]: list })),
      error: () => undefined,
    });
  }

  protected readonly columns = computed<LineColumn<ItemLine>[]>(() => {
    const t = this.t();
    return [
      { key: 'item', header: t('sales.quick.col.item'), type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: t('sales.quick.col.itemPlaceholder'), error: (_, i) => this.errors()[`lines[${i}].item_id`] },
      { key: 'uom_id', header: t('sales.quick.col.unit'), type: 'select', width: '84px', options: (r) => uomOptions(r.item) },
      { key: 'qty', header: t('sales.quick.col.qty'), type: 'decimal', width: '84px', precision: linePrecision, error: (_, i) => this.errors()[`lines[${i}].entered_qty`] },
      ...(this.hasLots()
        ? [{ key: 'lot_id', header: t('sales.quick.col.batch'), type: 'select' as const, width: '180px', enabled: (r: ItemLine) => r.item?.tracking === 'lot', options: (r: ItemLine) => this.lotOptions(r) }]
        : []),
      ...(this.rows().some(serialLine)
        ? [{ key: 'serials', header: t('sales.quick.col.serials'), type: 'text' as const, width: '240px', placeholder: t('sales.quick.col.serialsHint'), enabled: serialLine, error: (_: ItemLine, i: number) => this.errors()[`lines[${i}].serials`] }]
        : []),
      { key: 'price', header: t('sales.quick.col.price'), type: 'decimal', width: '92px', precision: 2, error: (_, i) => this.errors()[`lines[${i}].unit_price`] },
      { key: 'amount', header: t('sales.quick.col.amount'), type: 'decimal', width: '100px', precision: 2, error: (_, i) => this.errors()[`lines[${i}].amount`] },
      ...(this.canDiscount
        ? [{ key: 'discount', header: t('sales.quick.col.discount'), type: 'decimal' as const, width: '90px', precision: 2, enabled: (r: ItemLine) => !!r.item && !r.by_amount, error: (_: ItemLine, i: number) => this.errors()[`lines[${i}].discount`] }]
        : []),
    ];
  });

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Save the sale', handler: () => this.save() },
      { combo: 'alt+n', description: 'New sale', handler: () => this.reset() },
      { combo: 'f8', description: 'Paid in full', handler: () => this.payFull() },
    ]);
    // Credit position of the chosen customer.
    // Batches are per warehouse: a new warehouse reloads them and clears batches already chosen.
    effect(() => {
      const wh = this.warehouseId();
      untracked(() => {
        this.lots.set({});
        const ids = [...new Set(this.rows().filter((l) => l.item?.tracking === 'lot').map((l) => l.item!.id))];
        if (!wh || !ids.length) return;
        ids.forEach((id) => this.loadLots(id));
        this.rows.update((list) => list.map((l) => (l['lot_id'] ? { ...l, lot_id: '' } : l)));
      });
    });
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
    // Trade schemes follow the customer and the lines: ask the server a moment after they change.
    effect((onCleanup) => {
      const c = this.customer();
      const on = this.applySchemes();
      const q = schemeQuoteLines(this.rows());
      const date = this.docDate();
      clearTimeout(this.schemeTimer);
      if (!c || !on || !q.lines.length) {
        untracked(() => this.schemeQuote.set(null));
        return;
      }
      this.schemeTimer = setTimeout(() => {
        const sub = this.api.quoteSchemes({ customer_id: c.id, date, lines: q.lines }).subscribe({
          next: (quote) => this.schemeQuote.set({ rows: q.rows, quote }),
          error: () => this.schemeQuote.set(null),
        });
        onCleanup(() => sub.unsubscribe());
      }, 300);
    });
    // A route's van is where its sales come from.
    effect(() => {
      const id = this.routeId();
      const r = untracked(() => this.routes()).find((x) => x.id === id);
      if (r?.warehouse_id) untracked(() => this.warehouseId.set(r.warehouse_id));
    });
    effect(() => {
      const id = this.customer_id();
      if (id) untracked(() => this.lookups.party(id).subscribe({ next: (p) => this.customer.set(p), error: () => undefined }));
    });
    this.loadMasters();
  }

  protected loadMasters(): void {
    this.mastersError.set(null);
    if (this.canRoutes) {
      this.api.routes().subscribe({ next: (r) => {
          this.routes.set(r);
          if (this.route_id()) this.routeId.set(this.route_id());
        }, error: () => undefined });
    }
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
    this.setRows(this.rows().map((l, i) => (i === e.index ? { ...l, uom_id: d.uom_id, price: d.price === '0' ? '' : d.price, lot_id: '' } : l)));
    if (row.item.tracking === 'lot') this.loadLots(row.item.id);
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
    const t = this.t();
    const errors: Record<string, string> = {};
    if (!this.warehouseId()) errors['warehouse_id'] = t('sales.quick.err.warehouse');
    if (!this.rows().some((l) => l.item)) errors['lines'] = t('sales.quick.err.noItems');
    this.rows().forEach((l, i) => {
      if (!l.item) return;
      if (l.price === '' || dec(l.price).lte(0)) errors[`lines[${i}].unit_price`] = t('sales.quick.err.price');
      if (l.qty === '' || dec(l.qty).lte(0)) errors[`lines[${i}].entered_qty`] = t('sales.quick.err.qty');
      if (dec(lineDiscount(l)).gt(dec(l.amount))) errors[`lines[${i}].discount`] = t('sales.quick.err.discount');
      if (!serialsMatch(l)) errors[`lines[${i}].serials`] = t('sales.quick.err.serials');
    });
    if (this.payments().some((p) => dec(p.amount).gt(0) && !p.method)) errors['payments'] = t('sales.quick.err.method');
    if (this.onCredit() && !this.customer()) errors['customer_id'] = t('sales.quick.err.creditCustomer');
    return errors;
  }

  protected save(confirmCredit = false): void {
    if (this.saving() || !this.ready()) return;
    const errors = this.validate();
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning(this.t()('sales.quick.cannotSave'), Object.values(errors)[0]);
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
      routeId: this.routeId() ?? '',
      applySchemes: this.applySchemes(),
      notes: this.notes(),
    });
    this.confirmOpen.set(false);
    this.saving.set(true);
    this.api.quickSale(body, this.idempotencyKey).subscribe({
      next: (res) => {
        const tr = this.t();
        const change = this.hasChange() ? tr('sales.quick.giveChange', { amount: formatMoney(t.change) }) : '';
        const detail = dec(res.credit_amount).gt(0)
          ? tr('sales.quick.savedSplit', { paid: formatMoney(res.paid_amount), credit: formatMoney(res.credit_amount) })
          : tr('sales.quick.savedPaid');
        for (const w of res.warnings ?? []) this.toast.warning(CREDIT_WARNINGS.includes(w) ? tr(`sales.quick.warning.${w}`) : w);
        this.reset();
        this.saved.set({ id: res.id, title: `${tr('sales.quick.saved', { no: res.doc_no })}, ${formatMoney(res.total)}`, detail: [detail, change].filter(Boolean).join(' ') });
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.idempotencyKey = newIdempotencyKey();
        this.saving.set(false);
        if ((p.status === 409 || p.status === 422) && CREDIT_BLOCK_CODES.includes(p.code)) {
          this.confirmText.set(p.detail ?? this.t()('sales.quick.breaksTerms'));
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
    this.notes.set('');
    this.saved.set(null);
    this.errors.set({});
    this.saveError.set(null);
    this.saving.set(false);
    this.confirmOpen.set(false);
    setTimeout(() => this.customerBox()?.focus());
  }
}
