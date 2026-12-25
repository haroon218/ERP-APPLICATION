import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PartyRef, Warehouse, itemDetail, itemLabel, partyDetail, partyLabel, toItemRef, warehouseOptionsFor } from '../../shared/data/lookup.api';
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
  SkeletonComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { dateOnly } from '../../shared/util/dates';
import { dec, formatMoney, sum, toFixed, toMoneyString } from '../../shared/util/decimal';
import { ItemLine, blankItemLine, defaultsFor, isFilled, linePrecision, lineUnit, priceIn, reconcileLines, trimZeros, uomOf, uomOptions } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { Order, OrderRequest, PurchaseApi } from './purchase.api';

/** The POST /purchase/orders (and PUT) body (orderBody), empty optionals left out. */
export function orderBody(vendorId: string, warehouseId: string, docDate: string, expected: string, notes: string, lines: ItemLine[]): OrderRequest {
  return {
    vendor_id: vendorId,
    warehouse_id: warehouseId,
    doc_date: docDate,
    expected_date: opt(expected),
    notes: opt(notes),
    lines: lines
      .filter((l) => l.item)
      .map((l) => {
        const u = lineUnit(l);
        return { item_id: l.item!.id, entered_qty: l.qty, entered_uom_id: u.id, uom: u.code, unit_price: toMoneyString(l.price) };
      }),
  };
}

/** New or draft purchase order. */
@Component({
  selector: 'erp-order-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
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
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="id() ? 'Edit purchase order' : 'New purchase order'" subtitle="Saved as a draft, then approved and received" [back]="id() ? ['/purchase/orders', id()] : '/purchase/orders'" [backLabel]="id() ? 'Purchase order' : 'Purchase orders'" />

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {
      <div class="doc-split">
        <div class="doc-stack">
          <erp-problem-note [problem]="submit.problem()" />
          <erp-card>
            <div class="doc-head">
              <erp-form-field label="Vendor" [required]="true" [error]="errors()['vendor_id']">
                <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" [invalid]="!!errors()['vendor_id']" placeholder="Type a vendor name" ariaLabel="Vendor" />
              </erp-form-field>
              <erp-form-field label="Order date" [required]="true" [error]="errors()['doc_date']">
                <erp-input type="date" [(value)]="docDate" ariaLabel="Order date" />
              </erp-form-field>
              <erp-form-field label="Deliver to" [required]="true" [error]="errors()['warehouse_id']">
                <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
              </erp-form-field>
              <erp-form-field label="Expected on" [error]="errors()['expected_date']">
                <erp-input type="date" [(value)]="expected" ariaLabel="Expected date" />
              </erp-form-field>
              <erp-form-field label="Notes">
                <erp-input [(value)]="notes" ariaLabel="Notes" />
              </erp-form-field>
            </div>
          </erp-card>
          <erp-card title="Items" subtitle="The price starts at the last cost" [flush]="true">
            <erp-line-grid [columns]="columns" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="newRow" (lookupPicked)="onItemPicked($event)" />
            @if (errors()['lines']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }
          </erp-card>
        </div>
        <erp-card title="Total">
          <div class="doc-stack">
            <dl class="totals">
              <dt>Items</dt>
              <dd>{{ filled() }}</dd>
              <dt class="grand">Before tax</dt>
              <dd class="grand">{{ total() | money: 2 : ctx.currency() }}</dd>
            </dl>
            <button erp-button variant="primary" size="lg" type="button" data-save-order [loading]="submit.saving()" (click)="save()">Save order <kbd>Ctrl S</kbd></button>
            <a erp-button [routerLink]="id() ? ['/purchase/orders', id()] : '/purchase/orders'">Cancel</a>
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
  `,
})
export class OrderFormPage {
  private readonly api = inject(PurchaseApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);

  readonly id = input<string>('');

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly newRow = blankItemLine;
  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly ready = signal(false);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  private version = 0;

  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly docDate = signal(today());
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly expected = signal('');
  protected readonly notes = signal('');
  protected readonly rows = signal<ItemLine[]>([blankItemLine()]);

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly filled = computed(() => this.rows().filter(isFilled).length);
  protected readonly total = computed(() => toFixed(sum(this.rows().filter(isFilled).map((l) => l.amount || '0')), 2));

  protected readonly columns: LineColumn<ItemLine>[] = [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name, code or scan', error: (_, i) => this.errors()[`lines[${i}].item_id`] },
    { key: 'uom_id', header: 'Unit', type: 'select', width: '110px', options: (r) => uomOptions(r.item) },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '120px', precision: linePrecision, error: (_, i) => this.errors()[`lines[${i}].entered_qty`] },
    { key: 'price', header: 'Price', type: 'decimal', width: '130px', precision: 4, error: (_, i) => this.errors()[`lines[${i}].unit_price`] },
    { key: 'amount', header: 'Amount', type: 'readonly', width: '130px', numeric: true, format: (r) => (r.amount ? formatMoney(r.amount) : '') },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save the order', handler: () => this.save() }]);
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.loadError.set(null);
    this.ready.set(false);
    const id = this.id();
    forkJoin([this.lookups.warehouses(), id ? this.api.order(id) : of(null)]).subscribe({
      next: ([w, order]) => {
        this.warehouses.set(w);
        if (order) this.fill(order);
        else if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
        this.ready.set(true);
      },
      error: (e: unknown) => this.loadError.set(toProblem(e)),
    });
  }

  /** Loads a draft for editing. Order lines carry the item name only, so the pickers start from that. */
  private fill(o: Order): void {
    this.version = o.version;
    this.vendor.set({ id: o.vendor_id, code: '', name: o.vendor_name, is_customer: false, is_vendor: true });
    this.docDate.set(dateOnly(o.doc_date));
    this.warehouseId.set(o.warehouse_id);
    this.expected.set(dateOnly(o.expected_date));
    this.notes.set(o.notes ?? '');
    const lines = (o.lines ?? []).map((l) => {
      const item = toItemRef({ id: l.item_id, code: '', name: l.item_name, base_uom_id: l.entered_uom_id });
      return { ...blankItemLine(), item, uom_id: l.entered_uom_id, qty: trimZeros(l.entered_qty), price: trimZeros(l.unit_price) };
    });
    this.rows.set(reconcileLines([], lines.length ? lines : [blankItemLine()], false));
  }

  protected setRows(next: ItemLine[]): void {
    const prev = this.rows();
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
    const errors: Record<string, string> = {};
    if (!this.vendor()) errors['vendor_id'] = 'Choose the vendor.';
    if (!this.docDate()) errors['doc_date'] = 'Enter the date.';
    if (!this.warehouseId()) errors['warehouse_id'] = 'Choose where the goods are delivered.';
    if (this.expected() && this.expected() < this.docDate()) errors['expected_date'] = 'Expected date is before the order date.';
    if (!this.rows().some((l) => l.item)) errors['lines'] = 'Add at least one item.';
    this.rows().forEach((l, i) => {
      if (!l.item) return;
      if (l.qty === '' || dec(l.qty).lte(0)) errors[`lines[${i}].entered_qty`] = 'Enter a quantity.';
      if (l.price === '') errors[`lines[${i}].unit_price`] = 'Enter the price.';
    });
    return errors;
  }

  protected save(): void {
    if (this.submit.saving() || !this.ready()) return;
    if (!this.submit.check(this.validate())) {
      this.toast.warning('Cannot save yet', Object.values(this.errors())[0]);
      return;
    }
    const body = orderBody(this.vendor()!.id, this.warehouseId()!, this.docDate(), this.expected(), this.notes(), this.rows());
    const id = this.id();
    this.submit.run(
      (key) => (id ? this.api.updateOrder(id, this.version, body) : this.api.createOrder(body, key)),
      (o) => {
        this.toast.success(`Order ${o.doc_no} saved`, 'It is a draft until you submit it.');
        void this.router.navigate(['/purchase/orders', o.id]);
      },
    );
  }
}
