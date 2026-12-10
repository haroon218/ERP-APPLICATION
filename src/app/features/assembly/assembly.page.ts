import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ItemRef, LookupApi, Warehouse, itemDetail, itemLabel } from '../../shared/data/lookup.api';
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
import { dec, formatMoney, toMoneyString } from '../../shared/util/decimal';
import {
  ItemLine,
  blankItemLine,
  defaultsFor,
  linePrecision,
  priceIn,
  reconcileLines,
  uomOf,
  uomOptions,
} from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { AssemblyApi, AssemblyRequest, Bom, estimateUnitCost, scaleBomQty } from './assembly.api';

/** Assembly: parts go out of stock, the made item comes in at the cost of the parts plus charges (Scenario 2). */
@Component({
  selector: 'erp-assembly-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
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
    <erp-page-header title="Assembly" subtitle="Make an item from its parts. Stock and cost move in one step.">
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
              <erp-form-field label="Item to make" [required]="true" [error]="errors()['output']">
                <erp-autocomplete #outBox [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="output" [invalid]="!!errors()['output']" placeholder="Type the finished item" ariaLabel="Item to make" />
              </erp-form-field>
              <erp-form-field label="Quantity to make" [required]="true" [error]="errors()['qty']">
                <erp-decimal-input [(value)]="qty" [precision]="output()?.base_uom_precision ?? 3" [suffix]="output()?.base_uom_code ?? ''" [invalid]="!!errors()['qty']" ariaLabel="Quantity to make" (blurred)="rescale()" />
              </erp-form-field>
              <erp-form-field label="Warehouse" [required]="true" [error]="errors()['warehouse_id']">
                <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
              </erp-form-field>
              <erp-form-field label="Date" [required]="true">
                <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
              </erp-form-field>
            </div>
            @if (bomLoading()) {
              <p class="muted bom">Looking for the recipe…</p>
            } @else if (bom(); as b) {
              <p class="muted bom">Parts filled from recipe <strong>{{ b.name }}</strong>. You can change them for this batch.</p>
            } @else if (output()) {
              <p class="muted bom">This item has no recipe. Add the parts used below.</p>
            }
          </erp-card>

          <erp-card title="Parts used" [flush]="true">
            <erp-line-grid [columns]="columns" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="newRow" (lookupPicked)="onItemPicked($event)" />
            @if (errors()['inputs']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }
          </erp-card>
        </div>

        <erp-card title="Cost">
          <div class="doc-stack">
            <erp-form-field label="Labour and other charges" hint="Added to the cost of what you make.">
              <erp-decimal-input [(value)]="charges" [precision]="2" ariaLabel="Labour and other charges" />
            </erp-form-field>
            <dl class="totals">
              <dt>Parts (estimate)</dt>
              <dd>{{ partsCost() | money }}</dd>
              <dt>Charges</dt>
              <dd>{{ charges() || '0' | money }}</dd>
              <dt class="grand">Total cost</dt>
              <dd class="grand">{{ estimate().total | money }}</dd>
              <dt>Cost per {{ output()?.base_uom_code ?? 'unit' }}</dt>
              <dd>{{ estimate().perUnit ? (estimate().perUnit | money: 2) : '—' }}</dd>
            </dl>
            <p class="muted small">An estimate from the last purchase costs. The saved cost comes from the actual stock used.</p>
            <button erp-button variant="primary" size="lg" type="button" [loading]="saving()" (click)="save()">Save assembly</button>
          </div>
        </erp-card>
      </div>
    }
  `,
  styles: `
    .bom {
      margin: var(--sp-3) 0 0;
      font-size: 13px;
    }
    .small {
      margin: 0;
      font-size: 12px;
    }
    .line-error {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class AssemblyPage {
  private readonly api = inject(AssemblyApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);

  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly newRow = blankItemLine;

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly ready = signal(false);
  protected readonly mastersError = signal<ProblemDetails | null>(null);

  protected readonly output = signal<ItemRef | null>(null);
  protected readonly qty = signal('1');
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly docDate = signal(today());
  protected readonly bom = signal<Bom | null>(null);
  protected readonly bomLoading = signal(false);
  protected readonly rows = signal<ItemLine[]>([blankItemLine()]);
  protected readonly charges = signal('');

  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  private idempotencyKey = newIdempotencyKey();
  private readonly outBox = viewChild<AutocompleteComponent<ItemRef>>('outBox');

  protected readonly warehouseOptions = computed(() => {
    const branch = this.ctx.branchId();
    const list = this.warehouses();
    const mine = list.filter((w) => !branch || w.branch_id === branch);
    return (mine.length ? mine : list).map((w) => ({ value: w.id, label: w.name }));
  });

  protected readonly partsCost = computed(() => estimateUnitCost(this.rows().map((l) => l.amount || '0'), 0, 1).total);
  protected readonly estimate = computed(() =>
    estimateUnitCost(this.rows().map((l) => l.amount || '0'), this.charges(), this.qty()),
  );

  protected readonly columns: LineColumn<ItemLine>[] = [
    { key: 'item', header: 'Part', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name or code', error: (_, i) => this.errors()[`inputs[${i}].item_id`] },
    { key: 'uom_id', header: 'Unit', type: 'select', width: '110px', options: (r) => uomOptions(r.item) },
    { key: 'qty', header: 'Qty used', type: 'decimal', width: '130px', precision: linePrecision, error: (_, i) => this.errors()[`inputs[${i}].entered_qty`] },
    { key: 'price', header: 'Last cost', type: 'readonly', width: '120px', numeric: true, format: (r) => (r.price ? formatMoney(r.price) : '') },
    { key: 'amount', header: 'Cost', type: 'readonly', width: '130px', numeric: true, format: (r) => (r.amount ? formatMoney(r.amount) : '') },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Save the assembly', handler: () => this.save() },
      { combo: 'alt+n', description: 'New assembly', handler: () => this.reset() },
    ]);
    // Load the recipe when the finished item changes.
    effect((onCleanup) => {
      const item = this.output();
      this.bom.set(null);
      if (!item) return;
      this.bomLoading.set(true);
      const sub = this.api.bomFor(item.id).subscribe({
        next: (b) => {
          this.bom.set(b);
          this.bomLoading.set(false);
          if (b) this.fillFromBom(b);
        },
        error: () => this.bomLoading.set(false),
      });
      onCleanup(() => sub.unsubscribe());
    });
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.ready.set(true);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
        setTimeout(() => this.outBox()?.focus());
      },
      error: (e: unknown) => this.mastersError.set(toProblem(e)),
    });
  }

  protected loadMasters(): void {
    this.mastersError.set(null);
    this.lookups.reset();
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.ready.set(true);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
      },
      error: (e: unknown) => this.mastersError.set(toProblem(e)),
    });
  }

  /** Fills the parts grid from the recipe, scaled to the quantity being made. */
  private fillFromBom(b: Bom): void {
    const make = this.qty() || '1';
    const lines = b.lines.map((bl) => {
      const base: ItemLine = { ...blankItemLine(), item: bl.item, uom_id: bl.uom_id };
      const uom = uomOf(bl.item, bl.uom_id);
      return {
        ...base,
        qty: scaleBomQty(bl.qty, b.output_qty, make, uom?.precision ?? 3),
        price: uom ? priceIn(bl.item, uom, 'purchase') : '',
      };
    });
    this.rows.set(reconcileLines([], lines.length ? lines : [blankItemLine()], false));
  }

  /** Re-scales recipe parts after the quantity to make changes. */
  protected rescale(): void {
    const b = this.bom();
    if (b) this.fillFromBom(b);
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
    this.setRows(this.rows().map((l, i) => (i === e.index ? { ...l, uom_id: d.uom_id, price: d.price } : l)));
  }

  private validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    const out = this.output();
    if (!out) errors['output'] = 'Choose the item to make.';
    if (this.qty() === '' || dec(this.qty()).lte(0)) errors['qty'] = 'Enter how many to make.';
    if (!this.warehouseId()) errors['warehouse_id'] = 'Choose the warehouse.';
    if (!this.rows().some((l) => l.item)) errors['inputs'] = 'Add at least one part.';
    this.rows().forEach((l, i) => {
      if (!l.item) return;
      if (out && l.item.id === out.id) errors[`inputs[${i}].item_id`] = 'An item cannot be a part of itself.';
      if (l.qty === '' || dec(l.qty).lte(0)) errors[`inputs[${i}].entered_qty`] = 'Enter the quantity used.';
    });
    return errors;
  }

  protected save(): void {
    if (this.saving() || !this.ready()) return;
    const errors = this.validate();
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning('Cannot save yet', Object.values(errors)[0]);
      return;
    }
    const body: AssemblyRequest = {
      kind: 'assemble',
      doc_date: this.docDate(),
      bom_id: this.bom()?.id,
      warehouse_id: this.warehouseId()!,
      inputs: this.rows()
        .filter((l) => l.item)
        .map((l) => ({ item_id: l.item!.id, entered_qty: l.qty, entered_uom_id: l.uom_id })),
      outputs: [{ item_id: this.output()!.id, qty: this.qty() }],
      charges: dec(this.charges()).gt(0) ? [{ charge_type: 'labour', amount: toMoneyString(this.charges()) }] : [],
      alloc_method: 'qty',
    };
    this.saving.set(true);
    this.api.create(body, this.idempotencyKey).subscribe({
      next: (res) => {
        const unit = res.outputs[0]?.unit_cost;
        this.toast.success(`Assembly ${res.doc_no} saved`, unit ? `Cost per unit ${formatMoney(unit)}.` : undefined);
        for (const w of res.warnings ?? []) this.toast.warning(w.message);
        this.reset();
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.idempotencyKey = newIdempotencyKey();
        this.saveError.set(p);
        this.errors.set(fieldErrors(p));
        this.saving.set(false);
      },
    });
  }

  protected reset(): void {
    this.idempotencyKey = newIdempotencyKey();
    this.output.set(null);
    this.qty.set('1');
    this.rows.set([blankItemLine()]);
    this.charges.set('');
    this.errors.set({});
    this.saveError.set(null);
    this.saving.set(false);
    setTimeout(() => this.outBox()?.focus());
  }
}
