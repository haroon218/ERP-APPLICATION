import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PartyRef, Warehouse, itemDetail, itemLabel, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { dec, formatMoney, sum, toFixed, toMoneyString } from '../../shared/util/decimal';
import { ItemLine, blankItemLine, defaultsFor, isFilled, linePrecision, lineUnit, priceIn, reconcileLines, uomOf, uomOptions } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { lineDiscount } from './line-discount';
import { DocLine, SalesDocsApi } from './orders.api';

/** Lines for a quotation or order; a blank price is left for the server (the customer's price list). */
export function docLines(rows: ItemLine[]): DocLine[] {
  return rows
    .filter((l) => l.item)
    .map((l) => {
      const u = lineUnit(l);
      return { item_id: l.item!.id, qty: l.qty, uom_id: u.id, uom: u.code, unit_price: l.price === '' ? undefined : toMoneyString(l.price), discount: lineDiscount(l) ? toMoneyString(lineDiscount(l)) : undefined };
    });
}

/**
 * Sell → new quotation or new sales order (route data `mode`). A quotation reserves nothing and posts
 * nothing; an order reserves stock in its warehouse until it is delivered or cancelled.
 */
@Component({
  selector: 'erp-sales-doc-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MoneyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    LineGridComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header [title]="isOrder() ? 'New sales order' : 'New quotation'" [subtitle]="isOrder() ? 'Stock is reserved for the customer until it is delivered.' : 'Prices offered to a customer. Nothing is reserved or posted.'" [back]="isOrder() ? '/sales/orders' : '/sales/quotations'" [backLabel]="isOrder() ? 'Sales orders' : 'Quotations'" />

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <div class="doc-split">
        <div class="doc-stack">
          <erp-problem-note [problem]="submit.problem()" />
          <erp-card>
            <div class="doc-head">
              <erp-form-field label="Customer" [required]="true" [error]="errors()['customer_id']">
                <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" [invalid]="!!errors()['customer_id']" placeholder="Type a customer name" ariaLabel="Customer" />
              </erp-form-field>
              <erp-form-field label="Date" [required]="true" [error]="errors()['date']">
                <erp-input type="date" [(value)]="date" ariaLabel="Date" />
              </erp-form-field>
              @if (isOrder()) {
                <erp-form-field label="Deliver from" [required]="true" [error]="errors()['warehouse_id']">
                  <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
                </erp-form-field>
                <erp-form-field label="Deliver by" [error]="errors()['until']">
                  <erp-input type="date" [(value)]="until" ariaLabel="Deliver by" />
                </erp-form-field>
              } @else {
                <erp-form-field label="Valid until" [error]="errors()['until']">
                  <erp-input type="date" [(value)]="until" ariaLabel="Valid until" />
                </erp-form-field>
              }
              <erp-form-field label="Notes">
                <erp-input [(value)]="notes" ariaLabel="Notes" />
              </erp-form-field>
            </div>
            @if (isOrder()) {
              <label class="chk"><input type="checkbox" [checked]="backorder()" (change)="backorder.set($any($event.target).checked)" /> Take the order even if stock is short (what is free is reserved)</label>
            }
          </erp-card>
          <erp-card title="Items" [flush]="true">
            <erp-line-grid [columns]="columns" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="newRow" (lookupPicked)="onItemPicked($event)" />
            @if (errors()['lines']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }
          </erp-card>
        </div>
        <erp-card title="Total">
          <div class="doc-stack">
            <dl class="totals">
              <dt>{{ filled() === 1 ? '1 item' : filled() + ' items' }}</dt>
              <dd>{{ gross() | money }}</dd>
              @if (hasDiscount()) {
                <dt>Discount</dt>
                <dd>−{{ discount() | money }}</dd>
              }
              <dt class="grand">Before tax</dt>
              <dd class="grand">{{ total() | money: 2 : ctx.currency() }}</dd>
            </dl>
            <p class="muted small">Tax is added by the item's tax group when saved. A blank price takes the customer's price list.</p>
            <button erp-button variant="primary" size="lg" type="button" [loading]="submit.saving()" (click)="save()">{{ isOrder() ? 'Save order' : 'Save quotation' }} <kbd>Ctrl S</kbd></button>
          </div>
        </erp-card>
      </div>
    }
  `,
  styles: `
    .line-error {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
    .chk {
      display: block;
      margin-top: var(--sp-3);
      font-size: 13px;
    }
    .small {
      font-size: 12px;
      margin: 0;
    }
  `,
})
export class SalesDocFormPage {
  private readonly api = inject(SalesDocsApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);

  /** `?customer_id=`: the customer the document starts with. */
  readonly customer_id = input<string>('');
  readonly mode = input<'quotation' | 'order'>('quotation');
  protected readonly isOrder = computed(() => this.mode() === 'order');

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly newRow = blankItemLine;
  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;
  protected readonly loadError = signal<ProblemDetails | null>(null);

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly date = signal(today());
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly until = signal('');
  protected readonly notes = signal('');
  protected readonly backorder = signal(false);
  protected readonly rows = signal<ItemLine[]>([blankItemLine()]);

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly filled = computed(() => this.rows().filter(isFilled).length);
  protected readonly gross = computed(() => toFixed(sum(this.rows().filter(isFilled).map((l) => l.amount || '0')), 2));
  protected readonly discount = computed(() => toFixed(sum(this.rows().filter(isFilled).map(lineDiscount)), 2));
  protected readonly hasDiscount = computed(() => dec(this.discount()).gt(0));
  protected readonly total = computed(() => toFixed(dec(this.gross()).minus(dec(this.discount())), 2));
  private readonly canDiscount = inject(AuthStore).can('sales.discount.apply');

  protected readonly columns: LineColumn<ItemLine>[] = [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name, code or scan', error: (_, i) => this.errors()[`lines[${i}].item_id`] },
    { key: 'uom_id', header: 'Unit', type: 'select', width: '84px', options: (r) => uomOptions(r.item) },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '84px', precision: linePrecision, error: (_, i) => this.errors()[`lines[${i}].qty`] },
    { key: 'price', header: 'Price', type: 'decimal', width: '100px', precision: 4 },
    ...(this.canDiscount
      ? [{ key: 'discount', header: 'Discount', type: 'decimal' as const, width: '90px', precision: 2, enabled: (r: ItemLine) => !!r.item, error: (_: ItemLine, i: number) => this.errors()[`lines[${i}].discount`] }]
      : []),
    { key: 'amount', header: 'Amount', type: 'readonly', width: '110px', numeric: true, format: (r) => (r.amount ? formatMoney(dec(r.amount).minus(dec(lineDiscount(r)))) : '') },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save', handler: () => this.save() }]);
    effect(() => {
      const id = this.customer_id();
      if (id) untracked(() => this.lookups.party(id).subscribe({ next: (p) => this.customer.set(p), error: () => undefined }));
    });
    this.load();
  }

  protected load(): void {
    this.loadError.set(null);
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
      },
      error: (e: unknown) => this.loadError.set(toProblem(e)),
    });
  }

  protected setRows(next: ItemLine[]): void {
    const prev = this.rows();
    const repriced = next.map((l) => {
      const p = prev.find((x) => x._id === l._id);
      const uom = uomOf(l.item, l.uom_id);
      return p && l.item && uom && p.item === l.item && p.uom_id !== l.uom_id ? { ...l, price: priceIn(l.item, uom, 'sales') } : l;
    });
    this.rows.set(reconcileLines(prev, repriced, false));
  }

  protected onItemPicked(e: { index: number; key: string; option: unknown }): void {
    const row = this.rows()[e.index];
    if (!row?.item) return;
    const d = defaultsFor(row.item, 'sales');
    this.setRows(this.rows().map((l, i) => (i === e.index ? { ...l, uom_id: d.uom_id, price: d.price === '0' ? '' : d.price } : l)));
  }

  private validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    if (!this.customer()) errors['customer_id'] = 'Choose the customer.';
    if (!this.date()) errors['date'] = 'Enter the date.';
    if (this.isOrder() && !this.warehouseId()) errors['warehouse_id'] = 'Choose the warehouse.';
    if (this.until() && this.until() < this.date()) errors['until'] = 'This is before the date.';
    if (!this.rows().some((l) => l.item)) errors['lines'] = 'Add at least one item.';
    this.rows().forEach((l, i) => {
      if (l.item && (l.qty === '' || dec(l.qty).lte(0))) errors[`lines[${i}].qty`] = 'Enter a quantity.';
      if (l.item && l.amount && dec(lineDiscount(l)).gt(dec(l.amount))) errors[`lines[${i}].discount`] = 'More than the line is worth.';
    });
    return errors;
  }

  protected save(): void {
    if (this.submit.saving()) return;
    if (!this.submit.check(this.validate())) {
      this.toast.warning('Cannot save yet', Object.values(this.errors())[0]);
      return;
    }
    const common = { customer_id: this.customer()!.id, date: this.date(), lines: docLines(this.rows()), notes: opt(this.notes()) };
    if (this.isOrder()) {
      this.submit.run(
        (key) => this.api.createOrder({ ...common, warehouse_id: this.warehouseId()!, expected_date: opt(this.until()), allow_backorder: this.backorder() || undefined }, key),
        (r) => {
          this.toast.success(`Order ${r.doc_no} saved`, r.warnings?.includes('stock_short') ? 'Stock is short: only what is free was reserved.' : 'Stock is reserved for the customer.');
          void this.router.navigate(['/sales/orders', r.id]);
        },
      );
    } else {
      this.submit.run(
        (key) => this.api.createQuotation({ ...common, valid_until: opt(this.until()) }, key),
        (r) => {
          this.toast.success(`Quotation ${r.doc_no} saved`, `Total ${formatMoney(r.total)} with tax.`);
          void this.router.navigate(['/sales/quotations']);
        },
      );
    }
  }
}
