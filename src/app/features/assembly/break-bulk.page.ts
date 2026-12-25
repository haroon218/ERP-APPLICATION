import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal, viewChild } from '@angular/core';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ItemRef, LookupApi, Warehouse, itemDetail, itemLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, ErrorStateComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, LineColumn, LineGridComponent, LineRow, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent, newRowId } from '../../shared/ui';
import { dec, mul, toFixed } from '../../shared/util/decimal';
import { defaultsFor, itemUoms, trimZeros, uomOf, uomOptions } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { rfc3339 } from '../../shared/util/dates';
import { AllocMethod, AssemblyApi, TransformResult, BreakBulkRequest, breakBulkDifference } from './assembly.api';
import { MadeNoteComponent, RecentMadeComponent } from './made-strip';

export interface OutRow extends LineRow {
  item: ItemRef | null;
  qty: string;
  waste: 'no' | 'yes';
}

const blankOut = (): OutRow => ({ _id: newRowId(), item: null, qty: '', waste: 'no' });

/** POST /mfg/break-bulks body (BreakBulkInput). Units go by code; outputs are in their base unit. */
export function breakBulkBody(
  warehouseId: string,
  docDate: string,
  source: ItemRef,
  qty: string,
  uomId: string | null,
  rows: OutRow[],
  allocMethod: AllocMethod,
  waste = '',
  labor = '',
  notes = '',
): BreakBulkRequest {
  const unit = source.base_uom_code || undefined;
  return {
    warehouse_id: warehouseId,
    date: rfc3339(docDate),
    input: { item_id: source.id, qty, uom: uomOf(source, uomId ?? '')?.code || source.base_uom_code || undefined },
    outputs: rows
      .filter((r) => r.item)
      .map((r) => ({ item_id: r.item!.id, qty: r.qty, uom: r.item!.base_uom_code || undefined, is_waste: r.waste === 'yes' || undefined }))
      .concat(dec(waste || '0').gt(0) ? [{ item_id: '', qty: waste, uom: unit, is_waste: true }] : []),
    alloc_method: allocMethod,
    charges: dec(labor || '0').gt(0) ? [{ type: 'labor', amount: labor }] : undefined,
    notes: notes.trim() || undefined,
  };
}

/** Break Bulk: open a big pack and put the contents into stock as smaller items (Scenario 3). */
@Component({
  selector: 'erp-break-bulk-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, ErrorStateComponent, FormFieldComponent, InputComponent, LineGridComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, FormActionsComponent, FormSectionComponent, ProblemNoteComponent, MadeNoteComponent, RecentMadeComponent],
  template: `
    <erp-page-header title="Break Bulk" subtitle="Open a big pack and stock what comes out of it. The cost follows the goods." />

    @if (mastersError(); as err) {
      <erp-error-state [problem]="err" (retry)="loadMasters()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {

      <div class="doc-stack form">
        @if (done(); as d) {<erp-made-note title="Break bulk" [result]="d" />}
        <erp-problem-note [problem]="saveError()" />
        <erp-card [flush]="true">
          <erp-form-section title="What you open" help="The pack leaves stock. Its cost goes to what comes out.">
            <erp-form-field label="Item" [required]="true" [error]="errors()['source']">
              <erp-autocomplete #srcBox [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="source()" (selectedChange)="setSource($event)" [invalid]="!!errors()['source']" placeholder="Type the item you open" ariaLabel="Item to open" />
            </erp-form-field>
            <div class="pair">
              <erp-form-field label="Quantity" [required]="true" [error]="errors()['qty']">
                <erp-decimal-input [(value)]="qty" [precision]="sourcePrecision()" [invalid]="!!errors()['qty']" ariaLabel="Quantity opened" />
              </erp-form-field>
              <erp-form-field label="Unit" [required]="true">
                <erp-select [options]="sourceUoms()" [(value)]="uomId" ariaLabel="Unit" />
              </erp-form-field>
            </div>
            <erp-form-field label="Warehouse" [required]="true" [error]="errors()['warehouse_id']">
              <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
            </erp-form-field>
            <erp-form-field label="Date" [required]="true">
              <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
            </erp-form-field>
            @if (source(); as s) {
              <p class="muted all">That is <b>{{ sourceBase() }} {{ s.base_uom_code }}</b>@if (s.on_hand) {<span> of {{ s.on_hand }} {{ s.base_uom_code }} in stock</span>}.</p>
            }
          </erp-form-section>
        </erp-card>

        <erp-card title="What comes out" subtitle="One line for each item, in its own unit." [flush]="true">
          <erp-line-grid [columns]="columns" [(rows)]="rows" [newRow]="newRow" />
          @if (errors()['outputs']; as msg) {<p class="line-error" role="alert">{{ msg }}</p>}
          @if (difference(); as d) {
            <div class="pad" aria-live="polite">
              <div class="note" [class.note-info]="d.sign === 0" [class.note-warning]="d.sign > 0" [class.note-danger]="d.sign < 0">
                @if (d.sign === 0) {
                  <span>Everything is accounted for.</span>
                } @else if (d.sign > 0) {
                  <span>{{ d.text }} {{ source()!.base_uom_code }} is not accounted for. Give it as waste below, or its cost goes to the good outputs without a trace.</span>
                } @else {
                  <span>The outputs are {{ d.text }} {{ source()!.base_uom_code }} more than what you opened.</span>
                }
              </div>
            </div>
          }
        </erp-card>
        <erp-card [flush]="true">
          <erp-form-section title="Waste and cost" help="Waste takes no cost: the good outputs carry it.">
            <erp-form-field [label]="'Waste, thrown away' + (source() ? ' (' + source()!.base_uom_code + ')' : '')" hint="Broken, spilled or lost.">
              <erp-decimal-input [(value)]="waste" [precision]="sourcePrecision()" ariaLabel="Waste thrown away" />
            </erp-form-field>
            <erp-form-field label="Share the cost between outputs">
              <erp-select [options]="allocOptions" [(value)]="allocMethod" ariaLabel="Cost sharing" />
            </erp-form-field>
            <erp-form-field label="Labour"><erp-decimal-input [(value)]="labor" [precision]="2" ariaLabel="Labour" /></erp-form-field>
            <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Note" /></erp-form-field>
          </erp-form-section>
        </erp-card>
        <erp-form-actions>
          <span form-info>{{ source() ? sourceBase() + ' ' + source()!.base_uom_code + ' opened' : 'Choose the item you open' }}</span>
          <button erp-button type="button" (click)="reset()">Clear <kbd>Alt N</kbd></button>
          <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Save break bulk <kbd>Ctrl S</kbd></button>
        </erp-form-actions>
        <erp-recent-made kind="break_bulk" [after]="done()" />
      </div>
    }
  `,
  styles: `
    .form { max-width: 1040px; }
    .pad { margin: 0; padding: 12px 18px; font-size: 13px; }
    .line-error { margin: 0; padding: 8px 18px; color: var(--danger); font-size: 13px; }

    .pair { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-3); }
    .all { grid-column: 1 / -1; margin: 0; font-size: 13px; }
  `,
})
export class BreakBulkPage {
  private readonly api = inject(AssemblyApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);

  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly newRow = blankOut;
  protected readonly allocOptions = [
    { value: 'qty' as const, label: 'By quantity' },
    { value: 'sales_value' as const, label: 'By sale value' },
    { value: 'weight' as const, label: 'By weight' },
  ];

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly ready = signal(false);
  protected readonly mastersError = signal<ProblemDetails | null>(null);

  protected readonly source = signal<ItemRef | null>(null);
  protected readonly qty = signal('1');
  protected readonly uomId = signal<string | null>(null);
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly docDate = signal(today());
  protected readonly rows = signal<OutRow[]>([blankOut()]);
  protected readonly waste = signal('');
  protected readonly allocMethod = signal<AllocMethod | null>('qty');

  protected readonly labor = signal('');
  protected readonly notes = signal('');
  protected readonly done = signal<TransformResult | null>(null);

  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  private idempotencyKey = newIdempotencyKey();
  private readonly srcBox = viewChild<AutocompleteComponent<ItemRef>>('srcBox');

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly sourceUoms = computed(() => uomOptions(this.source()));
  protected readonly sourcePrecision = computed(() => uomOf(this.source(), this.uomId() ?? '')?.precision ?? 3);
  /** Quantity opened, in the source item's base unit. */
  protected readonly sourceBase = computed(() => {
    const factor = uomOf(this.source(), this.uomId() ?? '')?.factor ?? '1';
    return trimZeros(toFixed(mul(this.qty(), factor), 6));
  });

  /** Only meaningful when every output is measured in the source's base unit. */
  protected readonly difference = computed(() => {
    const s = this.source();
    const outs = this.rows().filter((r) => r.item && r.qty !== '');
    if (!s || !outs.length || outs.some((r) => r.item!.base_uom_id !== s.base_uom_id)) return null;
    const diff = breakBulkDifference(this.sourceBase(), [...outs.map((r) => r.qty), this.waste() || '0']);
    const d = dec(diff);
    return { sign: d.eq(0) ? 0 : d.gt(0) ? 1 : -1, text: trimZeros(toFixed(d.abs(), 6)) };
  });

  protected readonly columns: LineColumn<OutRow>[] = [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name or code', error: (_, i) => this.errors()[`outputs[${i}].item_id`] },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '140px', precision: (r) => r.item?.base_uom_precision ?? 3, error: (_, i) => this.errors()[`outputs[${i}].qty`] },
    { key: 'uom', header: 'Unit', type: 'readonly', width: '90px', format: (r) => r.item?.base_uom_code ?? '' },
    { key: 'waste', header: 'Waste?', type: 'select', width: '110px', options: () => [{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }] },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Save the break bulk', handler: () => this.save() },
      { combo: 'alt+n', description: 'New break bulk', handler: () => this.reset() },
    ]);
    this.loadMasters();
  }

  protected loadMasters(): void {
    this.mastersError.set(null);
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.ready.set(true);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
        setTimeout(() => this.srcBox()?.focus());
      },
      error: (e: unknown) => {
        this.lookups.reset();
        this.mastersError.set(toProblem(e));
      },
    });
  }

  protected setSource(item: ItemRef | null): void {
    this.source.set(item);
    // What was bought is what gets opened: the buying unit, else the biggest pack (not "ton" for a gram item
    // whose list holds every weight unit).
    const uoms = itemUoms(item);
    const pick = uoms.find((u) => u.is_purchase_default) ?? [...uoms].sort((a, b) => dec(b.factor).cmp(dec(a.factor)))[0];
    this.uomId.set(item ? (pick?.uom_id ?? defaultsFor(item, 'purchase').uom_id) : null);
  }

  private validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    const s = this.source();
    if (!s) errors['source'] = 'Choose the item you open.';
    if (this.qty() === '' || dec(this.qty()).lte(0)) errors['qty'] = 'Enter how many you open.';
    if (!this.warehouseId()) errors['warehouse_id'] = 'Choose the warehouse.';
    const outs = this.rows().filter((r) => r.item);
    if (!outs.length) errors['outputs'] = 'Add at least one item that comes out.';
    else if (outs.every((r) => r.waste === 'yes')) errors['outputs'] = 'At least one output must not be waste.';
    this.rows().forEach((r, i) => {
      if (!r.item) return;
      if (s && r.item.id === s.id) errors[`outputs[${i}].item_id`] = 'The output must be a different item.';
      if (r.qty === '' || dec(r.qty).lte(0)) errors[`outputs[${i}].qty`] = 'Enter a quantity.';
    });
    const d = this.difference();
    if (d && d.sign < 0) errors['outputs'] = 'The outputs add up to more than what you opened.';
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
    const body = breakBulkBody(this.warehouseId()!, this.docDate(), this.source()!, this.qty(), this.uomId(), this.rows(), this.allocMethod() ?? 'qty', this.waste(), this.labor(), this.notes());
    this.saving.set(true);
    this.api.breakBulk(body, this.idempotencyKey).subscribe({
      next: (res) => {
        this.toast.success(`Break bulk ${res.doc_no} saved`, `Yield ${trimZeros(toFixed(res.yield_pct, 2))}%.`);
        this.reset();
        this.done.set(res);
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
    this.setSource(null);
    this.qty.set('1');
    this.rows.set([blankOut()]);
    this.waste.set('');
    this.labor.set('');
    this.notes.set('');
    this.done.set(null);
    this.errors.set({});
    this.saveError.set(null);
    this.saving.set(false);
    setTimeout(() => this.srcBox()?.focus());
  }
}
