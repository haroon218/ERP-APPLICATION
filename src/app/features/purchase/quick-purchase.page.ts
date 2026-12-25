import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { translator } from '../../core/i18n/translator';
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
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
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
  baseHint,
  baseQty,
  blankItemLine,
  defaultsFor,
  isFilled,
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
import { today } from '../../shared/util/load';
import { opt } from '../../shared/util/body';
import { PrintButtonComponent } from './doc-bits';
import { PurchaseApi, PurchaseResult, QuickPurchaseRequest } from './purchase.api';

export interface PurchaseTotals {
  subtotal: string;
  charges: string;
  total: string;
  paid: string;
  payable: string;
}

/** Totals of a Quick Purchase. Paying more than the bill is not allowed (it would be a vendor advance). */
export function computePurchaseTotals(lineAmounts: string[], charges: string, paidNow: string): PurchaseTotals {
  const subtotal = sum(lineAmounts);
  const total = subtotal.plus(dec(charges));
  const paid = dec(paidNow);
  return {
    subtotal: toFixed(subtotal, 2),
    charges: toFixed(charges, 2),
    total: toFixed(total, 2),
    paid: toFixed(paid, 2),
    payable: toFixed(total.minus(paid), 2),
  };
}

export type ChargeShare = 'value' | 'weight' | 'qty';

export interface QuickPurchaseForm {
  vendorId: string;
  docDate: string;
  warehouseId: string;
  vendorRef: string;
  lines: ItemLine[];
  charges: string;
  /** How the charges are spread over the lines; value when left out. */
  chargeShare?: ChargeShare;
  paidNow: string;
  method: PaymentMethod;
  payRef: string;
  dueDate: string;
}

/** The POST /purchase/quick-purchases body (quickBody in purchase/http.go), empty optionals left out. */
export function quickPurchaseBody(f: QuickPurchaseForm): QuickPurchaseRequest {
  return {
    vendor_id: f.vendorId,
    warehouse_id: f.warehouseId,
    doc_date: f.docDate,
    due_date: opt(f.dueDate),
    vendor_ref: opt(f.vendorRef),
    lines: f.lines
      .filter((l) => l.item)
      .map((l) => {
        const u = lineUnit(l);
        const lot = l.item!.tracking === 'lot';
        return {
          item_id: l.item!.id,
          entered_qty: l.qty,
          entered_uom_id: u.id,
          uom: u.code,
          unit_price: toMoneyString(l.price),
          lot_no: lot ? opt(String(l['lot_no'] ?? '').trim()) : undefined,
          expiry_date: lot ? opt(String(l['expiry_date'] ?? '')) : undefined,
          ...sampleOf(l),
          serials: serialLine(l) ? serialList(l['serials']) : undefined,
        };
      }),
    charges: dec(f.charges).gt(0) ? [{ charge_type: 'freight', amount: toMoneyString(f.charges), alloc_method: f.chargeShare ?? 'value' }] : undefined,
    payment: dec(f.paidNow).gt(0) ? { method: f.method, amount: toMoneyString(f.paidNow), reference: opt(f.payRef) } : undefined,
  };
}

/** True when a line's item is kept in two measures (pieces of goods bought by weight). */
export function dualLine(l: ItemLine): boolean {
  return l.item?.track_mode === 'dual';
}

/** The sample counted on a dual line, when both numbers are there. */
function sampleOf(l: ItemLine): { sample_qty?: string; sample_weight?: string } {
  const q = String(l['sample_qty'] ?? '');
  const w = String(l['sample_weight'] ?? '');
  return dualLine(l) && dec(q || '0').gt(0) && dec(w || '0').gt(0) ? { sample_qty: q, sample_weight: w } : {};
}

/** Pieces a dual line holds: from the sample (20 pcs weigh 200 g → 10 g each), else the item's standard. */
export function estimatedCount(l: ItemLine): string {
  if (!dualLine(l) || !l.qty) return '';
  const s = sampleOf(l);
  const per = s.sample_qty ? dec(s.sample_qty).div(dec(s.sample_weight!)) : dec(l.item!.std_qty2_per_qty || '0');
  return per.gt(0) ? trimZeros(toFixed(dec(baseQty(l)).times(per), 3)) : '';
}

/** True when a line's item keeps stock by batch; then the line takes a batch number and maybe an expiry date. */
export function lotLine(l: ItemLine): boolean {
  return l.item?.tracking === 'lot';
}

/** True when a line's item needs an expiry date on every receipt. */
export function expiryLine(l: ItemLine): boolean {
  return lotLine(l) && !!l.item?.has_expiry;
}

/** Quick Purchase: one screen for bill + stock in + optional payment (Scenario 1). */
@Component({
  selector: 'erp-quick-purchase-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [provideTranslocoScope('purchase')],
  imports: [
    RouterLink,
    TranslocoPipe,
    PrintButtonComponent,
    MoneyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    LineGridComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="'purchase.quick.title' | transloco" [subtitle]="'purchase.quick.subtitle' | transloco">
      <button erp-button type="button" (click)="reset()">{{ 'purchase.quick.new' | transloco }} <kbd>Alt N</kbd></button>
    </erp-page-header>

    @if (mastersError(); as err) {
      <erp-error-state [problem]="err" (retry)="loadMasters()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {
      <div class="doc-split">
        <div class="doc-stack">
          @if (saved(); as r) {
            <div class="note note-info saved" data-saved-purchase role="status">
              <strong>{{ 'purchase.quick.saved' | transloco: { no: r.doc_no } }}</strong>
              <span>{{ 'purchase.quick.savedTotal' | transloco: { total: (r.total | money), open: (r.open_amount | money) } }}</span>
              <span class="links">
                @if (canOpen) {<a [routerLink]="['/purchase/bills', r.id]">{{ 'purchase.quick.open' | transloco }}</a>}
                <erp-print-button doc="purchase.vendor_bill" [id]="r.id" [label]="'purchase.quick.print' | transloco" />
              </span>
            </div>
          }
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
              <erp-form-field [label]="'purchase.quick.vendor' | transloco" [required]="true" [error]="errors()['vendor_id']">
                <erp-autocomplete
                  #vendorBox
                  [search]="lookups.searchVendors"
                  [display]="partyLabel"
                  [detail]="partyDetail"
                  [(selected)]="vendor"
                  [invalid]="!!errors()['vendor_id']"
                  [placeholder]="'purchase.quick.vendorPlaceholder' | transloco"
                  [ariaLabel]="'purchase.quick.vendor' | transloco"
                />
              </erp-form-field>
              <erp-form-field [label]="'purchase.quick.date' | transloco" [required]="true" [error]="errors()['doc_date']">
                <erp-input type="date" [(value)]="docDate" [ariaLabel]="'purchase.quick.date' | transloco" />
              </erp-form-field>
              <erp-form-field [label]="'purchase.quick.receiveInto' | transloco" [required]="true" [error]="errors()['warehouse_id']">
                <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" [ariaLabel]="'purchase.quick.warehouse' | transloco" />
              </erp-form-field>
              <erp-form-field [label]="'purchase.quick.vendorRef' | transloco" [hint]="'purchase.quick.vendorRefHint' | transloco">
                <erp-input [(value)]="vendorRef" [ariaLabel]="'purchase.quick.vendorRefAria' | transloco" />
              </erp-form-field>
            </div>
          </erp-card>

          <erp-card [title]="'purchase.quick.items' | transloco" [flush]="true">
            <erp-line-grid #grid [columns]="columns()" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="newRow" (lookupPicked)="onItemPicked($event)" />
            @if (errors()['lines']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }
          </erp-card>
        </div>

        <erp-card [title]="'purchase.quick.total' | transloco">
          <div class="doc-stack">
            <erp-form-field [label]="'purchase.quick.charges' | transloco" [hint]="'purchase.quick.chargesHint' | transloco">
              <erp-decimal-input [(value)]="charges" [precision]="2" [ariaLabel]="'purchase.quick.charges' | transloco" />
            </erp-form-field>
            @if (totals().charges !== '0.00') {
              <erp-form-field [label]="'purchase.quick.shareBy' | transloco">
                <erp-select [options]="shareOptions()" [(value)]="chargeShare" [ariaLabel]="'purchase.quick.shareBy' | transloco" />
              </erp-form-field>
            }
            <dl class="totals">
              <dt>{{ 'purchase.quick.items' | transloco }}</dt>
              <dd>{{ totals().subtotal | money }}</dd>
              <dt>{{ 'purchase.quick.chargesShort' | transloco }}</dt>
              <dd>{{ totals().charges | money }}</dd>
              @if (taxed(); as x) {
                <dt>{{ 'purchase.quick.tax' | transloco }}</dt>
                <dd data-purchase-tax>{{ x.tax | money }}</dd>
              }
              <dt class="grand">{{ 'purchase.quick.billTotal' | transloco }}</dt>
              <dd class="grand">{{ total() | money: 2 : currency() }}</dd>
            </dl>
            <erp-form-field [label]="'purchase.quick.paidNow' | transloco" [hint]="'purchase.quick.paidNowHint' | transloco" [error]="errors()['payment.amount']">
              <erp-decimal-input [(value)]="paidNow" [precision]="2" [invalid]="!!errors()['payment.amount']" [ariaLabel]="'purchase.quick.paidNow' | transloco" />
            </erp-form-field>
            @if (hasPayment()) {
              <erp-form-field [label]="'purchase.quick.paidBy' | transloco" [required]="true" [error]="errors()['payment.method']">
                <erp-select [options]="methods()" [(value)]="method" [invalid]="!!errors()['payment.method']" [ariaLabel]="'purchase.quick.paidBy' | transloco" />
              </erp-form-field>
              @if (method() !== 'cash') {
                <erp-form-field [label]="'purchase.quick.payRef' | transloco" [hint]="'purchase.quick.payRefHint' | transloco">
                  <erp-input [(value)]="payRef" [ariaLabel]="'purchase.quick.payRef' | transloco" />
                </erp-form-field>
              }
            }
            <dl class="totals">
              <dt>{{ 'purchase.quick.youOwe' | transloco }}</dt>
              <dd class="grand">{{ payable() | money }}</dd>
            </dl>
            @if (owes()) {
              <erp-form-field [label]="'purchase.quick.payBy' | transloco" [error]="errors()['due_date']">
                <erp-input type="date" [(value)]="dueDate" [ariaLabel]="'purchase.quick.dueDate' | transloco" />
              </erp-form-field>
            }
            <button erp-button variant="primary" size="lg" type="button" [loading]="saving()" (click)="save()">{{ 'purchase.quick.savePurchase' | transloco }} <kbd>Ctrl S</kbd></button>
          </div>
        </erp-card>
      </div>
    }
  `,
  styles: `
    .saved .links {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-3);
      align-items: center;
    }
    .line-error {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class QuickPurchasePage {
  private readonly api = inject(PurchaseApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('purchase');

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly newRow = blankItemLine;
  protected readonly currency = this.ctx.currency;

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly ready = signal(false);
  protected readonly mastersError = signal<ProblemDetails | null>(null);

  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly docDate = signal(today());
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly vendorRef = signal('');
  protected readonly rows = signal<ItemLine[]>([blankItemLine()]);
  protected readonly charges = signal('');
  protected readonly chargeShare = signal<ChargeShare | null>('value');
  protected readonly shareOptions = computed(() => {
    const t = this.t();
    return (['value', 'weight', 'qty'] as const).map((v) => ({ value: v, label: t(`purchase.quick.share.${v}`) }));
  });
  protected readonly paidNow = signal('');
  protected readonly method = signal<PaymentMethod | null>('cash');
  protected readonly payRef = signal('');
  protected readonly methods = computed(() => {
    const t = this.t();
    return PAYMENT_METHODS.map((m) => ({ value: m.value, label: t(`common.method.${m.value}`) }));
  });
  protected readonly dueDate = signal('');

  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  private idempotencyKey = newIdempotencyKey();

  private readonly grid = viewChild<LineGridComponent<ItemLine>>('grid');
  private readonly vendorBox = viewChild<AutocompleteComponent<PartyRef>>('vendorBox');

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));

  protected readonly totals = computed(() =>
    computePurchaseTotals(
      this.rows()
        .filter(isFilled)
        .map((l) => l.amount || '0'),
      this.charges(),
      this.paidNow(),
    ),
  );
  protected readonly hasPayment = computed(() => dec(this.paidNow()).gt(0));
  /** Tax as the server works it out (an item may carry a tax); null while unknown or when there is none. */
  protected readonly taxed = signal<{ tax: string; total: string; payable: string } | null>(null);
  protected readonly total = computed(() => this.taxed()?.total ?? this.totals().total);
  protected readonly payable = computed(() => toFixed(dec(this.taxed()?.payable ?? this.totals().total).minus(dec(this.totals().paid)), 2));
  protected readonly owes = computed(() => dec(this.payable()).gt(0));
  /** The purchase just saved, shown above the next one. */
  protected readonly saved = signal<PurchaseResult | null>(null);
  protected readonly canOpen = inject(AuthStore).can('purchase.bill.view');

  /** Batch and expiry columns appear only when a line needs them (pharmacy, food), so a plain shop sees five columns. */
  private readonly batches = computed(() => this.rows().some(lotLine));
  private readonly duals = computed(() => this.rows().some(dualLine));
  private readonly serials = computed(() => this.rows().some(serialLine));

  protected readonly columns = computed<LineColumn<ItemLine>[]>(() => {
    const t = this.t();
    const lots: LineColumn<ItemLine>[] = this.batches()
      ? [
          { key: 'lot_no', header: t('purchase.quick.col.batch'), type: 'text', width: '130px', placeholder: t('purchase.quick.col.batchAuto'), enabled: lotLine, error: (_, i) => this.errors()[`lines[${i}].lot_no`] },
          { key: 'expiry_date', header: t('purchase.quick.col.expiry'), type: 'date', width: '150px', enabled: expiryLine, error: (_, i) => this.errors()[`lines[${i}].expiry_date`] },
        ]
      : [];
    const sample: LineColumn<ItemLine>[] = this.duals()
      ? [
          { key: 'sample_qty', header: t('purchase.quick.col.sampleQty'), type: 'decimal', width: '110px', precision: 0, enabled: dualLine },
          { key: 'sample_weight', header: t('purchase.quick.col.sampleWeight'), type: 'decimal', width: '120px', precision: 3, enabled: dualLine },
          { key: 'count', header: t('purchase.quick.col.count'), type: 'readonly', width: '110px', numeric: true, format: estimatedCount, sub: (r) => (dualLine(r) && r.item ? t('purchase.quick.col.sampleUnit', { uom: r.item.base_uom_code }) : '') },
        ]
      : [];
    return [
      { key: 'item', header: t('purchase.quick.col.item'), type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: t('purchase.quick.col.itemPlaceholder'), error: (_, i) => this.errors()[`lines[${i}].item_id`] },
      { key: 'uom_id', header: t('purchase.quick.col.unit'), type: 'select', width: '110px', options: (r) => uomOptions(r.item) },
      ...lots,
      ...sample,
      ...(this.serials()
        ? [{ key: 'serials', header: t('purchase.quick.col.serials'), type: 'text' as const, width: '240px', placeholder: t('purchase.quick.col.serialsHint'), enabled: serialLine, error: (_: ItemLine, i: number) => this.errors()[`lines[${i}].serials`] }]
        : []),
      { key: 'qty', header: t('purchase.quick.col.qty'), type: 'decimal', width: '120px', precision: linePrecision, error: (_, i) => this.errors()[`lines[${i}].entered_qty`] },
      { key: 'price', header: t('purchase.quick.col.cost'), type: 'decimal', width: '130px', precision: 4, error: (_, i) => this.errors()[`lines[${i}].unit_price`] },
      { key: 'amount', header: t('purchase.quick.col.amount'), type: 'readonly', width: '130px', numeric: true, format: (r) => (r.amount ? formatMoney(r.amount) : ''), sub: baseHint },
    ];
  });

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Save the purchase', handler: () => this.save() },
      { combo: 'alt+n', description: 'New purchase', handler: () => this.reset() },
    ]);
    this.loadMasters();
    // Once the typing stops, the server says what the bill comes to with tax.
    effect((onCleanup) => {
      const body = this.priced();
      this.taxed.set(null);
      if (!body) return;
      let sub: Subscription | undefined;
      const timer = setTimeout(() => {
        sub = this.api.previewPurchase(body).subscribe({
          next: (r) => {
            const tax = r.tax_total ?? '0';
            if (dec(tax).gt(0) || dec(r.withholding_total || '0').gt(0)) this.taxed.set({ tax, total: toFixed(r.total, 2), payable: toFixed(r.payable ?? r.total, 2) });
          },
          error: () => undefined,
        });
      }, 500);
      onCleanup(() => {
        clearTimeout(timer);
        sub?.unsubscribe();
      });
    });
  }

  /** The purchase as far as prices go, once there is enough to ask the server; without payment and serials. */
  private readonly priced = computed(() => {
    const lines = this.rows().filter((l) => l.item);
    const vendor = this.vendor();
    const warehouse = this.warehouseId();
    if (!vendor || !warehouse || !this.docDate() || !lines.length || lines.some((l) => serialLine(l) || l.price === '' || !dec(l.qty || '0').gt(0) || (expiryLine(l) && !l['expiry_date']))) return null;
    return quickPurchaseBody({
      vendorId: vendor.id,
      docDate: this.docDate(),
      warehouseId: warehouse,
      vendorRef: '',
      lines,
      charges: this.charges(),
      chargeShare: this.chargeShare() ?? 'value',
      paidNow: '',
      method: 'cash',
      payRef: '',
      dueDate: '',
    });
  });

  protected loadMasters(): void {
    this.mastersError.set(null);
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.ready.set(true);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
        setTimeout(() => this.vendorBox()?.focus());
      },
      error: (e: unknown) => this.mastersError.set(toProblem(e)),
    });
  }

  protected setRows(next: ItemLine[]): void {
    const prev = this.rows();
    // A unit change re-prices the line from the item's cost in the new unit.
    const repriced = next.map((l) => {
      const p = prev.find((x) => x._id === l._id);
      const uom = uomOf(l.item, l.uom_id);
      return p && l.item && uom && p.item === l.item && p.uom_id !== l.uom_id ? { ...l, price: priceIn(l.item, uom, 'purchase') } : l;
    });
    this.rows.set(reconcileLines(prev, repriced, false));
  }

  protected onItemPicked(e: { index: number; key: string; option: unknown }): void {
    const row = this.rows()[e.index];
    if (!row?.item) return;
    const d = defaultsFor(row.item, 'purchase');
    this.setRows(this.rows().map((l, i) => (i === e.index ? { ...l, uom_id: d.uom_id, price: d.price === '0' ? '' : d.price } : l)));
  }

  private validate(): Record<string, string> {
    const tr = this.t();
    const errors: Record<string, string> = {};
    if (!this.vendor()) errors['vendor_id'] = tr('purchase.quick.err.vendor');
    if (!this.docDate()) errors['doc_date'] = tr('purchase.quick.err.date');
    if (!this.warehouseId()) errors['warehouse_id'] = tr('purchase.quick.err.warehouse');
    const lines = this.rows().filter((l) => l.item);
    if (!lines.length) errors['lines'] = tr('purchase.quick.err.noItems');
    this.rows().forEach((l, i) => {
      if (!l.item) return;
      if (l.qty === '' || dec(l.qty).lte(0)) errors[`lines[${i}].entered_qty`] = tr('purchase.quick.err.qty');
      if (l.price === '') errors[`lines[${i}].unit_price`] = tr('purchase.quick.err.cost');
      if (expiryLine(l) && !l['expiry_date']) errors[`lines[${i}].expiry_date`] = tr('purchase.quick.err.expiry');
      if (!serialsMatch(l)) errors[`lines[${i}].serials`] = tr('purchase.quick.err.serials');
    });
    const t = this.totals();
    if (dec(t.paid).gt(dec(this.taxed()?.payable ?? t.total))) errors['payment.amount'] = tr('purchase.quick.err.overpaid');
    if (this.hasPayment() && !this.method()) errors['payment.method'] = tr('purchase.quick.err.method');
    return errors;
  }

  protected save(): void {
    if (this.saving() || !this.ready()) return;
    const errors = this.validate();
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning(this.t()('purchase.quick.cannotSave'), Object.values(errors)[0]);
      return;
    }
    const body = quickPurchaseBody({
      vendorId: this.vendor()!.id,
      docDate: this.docDate(),
      warehouseId: this.warehouseId()!,
      vendorRef: this.vendorRef(),
      lines: this.rows(),
      charges: this.charges(),
      chargeShare: this.chargeShare() ?? 'value',
      paidNow: this.hasPayment() ? this.paidNow() : '',
      method: this.method() ?? 'cash',
      payRef: this.payRef(),
      dueDate: this.owes() ? this.dueDate() : '',
    });
    this.saving.set(true);
    this.api.quickPurchase(body, this.idempotencyKey).subscribe({
      next: (res) => {
        const tr = this.t();
        this.toast.success(
          tr('purchase.quick.saved', { no: res.doc_no }),
          dec(res.open_amount).gt(0)
            ? tr('purchase.quick.savedCredit', { open: formatMoney(res.open_amount), balance: formatMoney(res.vendor_balance) })
            : tr('purchase.quick.savedPaid'),
        );
        this.reset();
        this.saved.set(res);
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        // A rejected request was not saved: the corrected one is a new request. A lost reply keeps its key.
        if (p.status >= 400 && p.status < 500) this.idempotencyKey = newIdempotencyKey();
        this.saveError.set(p);
        this.errors.set(fieldErrors(p));
        this.saving.set(false);
      },
    });
  }

  protected reset(): void {
    this.idempotencyKey = newIdempotencyKey();
    this.saved.set(null);
    this.vendor.set(null);
    this.vendorRef.set('');
    this.rows.set([blankItemLine()]);
    this.charges.set('');
    this.chargeShare.set('value');
    this.paidNow.set('');
    this.dueDate.set('');
    this.payRef.set('');
    this.errors.set({});
    this.saveError.set(null);
    this.saving.set(false);
    setTimeout(() => this.vendorBox()?.focus());
  }
}
