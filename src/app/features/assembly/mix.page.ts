import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ItemRef, LookupApi, Warehouse, itemDetail, itemLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { ButtonComponent, CardComponent, DecimalInputComponent, ErrorStateComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, LineColumn, LineGridComponent, LineRow, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent, newRowId } from '../../shared/ui';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { trimZeros, uomOf, uomOptions } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { rfc3339 } from '../../shared/util/dates';
import { AllocMethod, AssemblyApi, MixRequest, RepackRequest, TransformResult } from './assembly.api';
import { RecentMadeComponent } from './made-strip';

export type CombineKind = 'mix' | 'repack';

export interface InRow extends LineRow {
  item: ItemRef | null;
  qty: string;
  uom_id: string;
}

export interface MadeRow extends LineRow {
  item: ItemRef | null;
  qty: string;
  waste: 'no' | 'yes';
}

const blankIn = (): InRow => ({ _id: newRowId(), item: null, qty: '', uom_id: '' });
const blankMade = (): MadeRow => ({ _id: newRowId(), item: null, qty: '', waste: 'no' });

const TEXT: Record<CombineKind, { title: string; subtitle: string; verb: string }> = {
  mix: { title: 'Mix', subtitle: 'Blend several items into one. The new item carries their combined cost.', verb: 'Mix' },
  repack: { title: 'Repack', subtitle: 'Pack stock into another form, with its packing material. The cost moves to the packs.', verb: 'Repack' },
};

/** Inputs as the API takes them: unit by code (empty = the base unit). */
function inputsOf(rows: InRow[]) {
  return rows
    .filter((r) => r.item)
    .map((r) => ({ item_id: r.item!.id, qty: r.qty, uom: uomOf(r.item, r.uom_id)?.code || r.item!.base_uom_code || undefined }));
}

function outputOf(r: MadeRow) {
  return { item_id: r.item!.id, qty: r.qty, uom: r.item!.base_uom_code || undefined };
}

/** POST /mfg/mixes or /mfg/repacks body. A mix has exactly one good output; the rest is waste. */
export function combineBody(kind: CombineKind, warehouseId: string, docDate: string, ins: InRow[], made: MadeRow[], alloc: AllocMethod, labor = '', notes = ''): MixRequest | RepackRequest {
  const outs = made.filter((r) => r.item);
  const head = { warehouse_id: warehouseId, date: rfc3339(docDate), inputs: inputsOf(ins), charges: dec(labor || '0').gt(0) ? [{ type: 'labor' as const, amount: labor }] : undefined, notes: notes.trim() || undefined };
  if (kind === 'mix') {
    const good = outs.find((r) => r.waste === 'no')!;
    const waste = outs.filter((r) => r.waste === 'yes').map(outputOf);
    return { ...head, output: outputOf(good), waste: waste.length ? waste : undefined };
  }
  return { ...head, outputs: outs.map((r) => ({ ...outputOf(r), is_waste: r.waste === 'yes' || undefined })), alloc_method: alloc };
}

/** "30000 g Jewelry Mix cost 40,000.00 (1.3333 per g)" for each good output of a saved mix or repack. */
export function madeText(res: TransformResult, made: MadeRow[]): string[] {
  return res.outputs
    .filter((o) => !o.is_waste)
    .map((o) => {
      const item = made.find((r) => r.item?.id === o.item_id)?.item;
      const unit = item?.base_uom_code ?? '';
      return `${trimZeros(o.qty)} ${unit} ${item?.name ?? ''} cost ${formatMoney(o.cost)} (${formatMoney(o.unit_cost, 4)} per ${unit})`;
    });
}

/** Mix and Repack (Scenario 10e): many inputs into one item, or stock + packing into packs. */
@Component({
  selector: 'erp-mix-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, LineGridComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, FormActionsComponent, FormSectionComponent, ProblemNoteComponent, DecimalInputComponent, RecentMadeComponent, RouterLink, MoneyPipe],
  template: `
    <erp-page-header [title]="text().title" [subtitle]="text().subtitle" />

    @if (mastersError(); as err) {
      <erp-error-state [problem]="err" (retry)="loadMasters()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {

      <div class="doc-stack form">
        @if (last(); as l) {
          <div class="note note-success" role="status" data-made>
            <strong>{{ l.title }}</strong>
            @for (line of l.lines; track $index) {<span>{{ line }}</span>}
            <a [routerLink]="['/make/history', l.id]">Open the record</a>
          </div>
        }
        <erp-problem-note [problem]="saveError()" />
        <erp-card [flush]="true">
          <erp-form-section [title]="text().title" help="Where the goods leave and come back in.">
            <erp-form-field label="Warehouse" [required]="true" [error]="errors()['warehouse_id']">
              <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
            </erp-form-field>
            <erp-form-field label="Date" [required]="true">
              <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
            </erp-form-field>
          </erp-form-section>
        </erp-card>
        <erp-card title="What goes in" [subtitle]="kind() === 'repack' ? 'The loose stock and the packing material.' : 'Every item that is blended.'" [flush]="true">
          <erp-line-grid [columns]="inColumns" [rows]="ins()" (rowsChange)="ins.set($event)" [newRow]="newIn" (lookupPicked)="inPicked($event)" />
          @if (errors()['inputs']; as msg) {<p class="line-error" role="alert">{{ msg }}</p>}
        </erp-card>
        <erp-card title="What comes out" [subtitle]="kind() === 'repack' ? 'One line for each pack.' : 'The one item the blend becomes, and any waste.'" [flush]="true">
          <erp-line-grid [columns]="madeColumns" [(rows)]="made" [newRow]="newMade" />
          @if (errors()['outputs']; as msg) {<p class="line-error" role="alert">{{ msg }}</p>}
        </erp-card>
        <erp-card [flush]="true">
          <erp-form-section title="Cost" help="Labour is added to the cost of the goods that went in.">
            @if (kind() === 'repack') {
              <erp-form-field label="Share the cost between outputs">
                <erp-select [options]="allocOptions" [(value)]="allocMethod" ariaLabel="Cost sharing" />
              </erp-form-field>
            }
            <erp-form-field label="Labour"><erp-decimal-input [(value)]="labor" [precision]="2" ariaLabel="Labour" /></erp-form-field>
            <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Note" /></erp-form-field>
          </erp-form-section>
        </erp-card>
        <erp-form-actions>
          <span form-info>About <strong>{{ cost() | money }}</strong> goes in, at last costs</span>
          <button erp-button type="button" (click)="reset()">Clear <kbd>Alt N</kbd></button>
          <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Save {{ text().title.toLowerCase() }} <kbd>Ctrl S</kbd></button>
        </erp-form-actions>
        <erp-recent-made [kind]="kind()" [after]="last()" />
      </div>
    }
  `,
  styles: `
    .form { max-width: 1040px; }
    .line-error { margin: 0; padding: 8px 18px; color: var(--danger); font-size: 13px; }

    .note-success { display: flex; flex-wrap: wrap; gap: 4px 14px; background: var(--success-bg); border-color: color-mix(in srgb, var(--success) 35%, transparent); color: var(--text); }
    .note-success a { margin-inline-start: auto; color: var(--brand-500); font-weight: 550; text-decoration: none; }
  `,
})
export class MixPage {
  /** From the route data. */
  readonly kind = input<CombineKind>('mix');

  private readonly api = inject(AssemblyApi);
  private readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);

  protected readonly text = computed(() => TEXT[this.kind()]);
  protected readonly newIn = blankIn;
  protected readonly newMade = blankMade;
  protected readonly allocOptions = [
    { value: 'qty' as const, label: 'By quantity' },
    { value: 'weight' as const, label: 'By weight' },
    { value: 'sales_value' as const, label: 'By sale value' },
  ];

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly ready = signal(false);
  protected readonly mastersError = signal<ProblemDetails | null>(null);
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly docDate = signal(today());
  protected readonly ins = signal<InRow[]>([blankIn()]);
  protected readonly made = signal<MadeRow[]>([blankMade()]);
  protected readonly allocMethod = signal<AllocMethod | null>('qty');
  protected readonly labor = signal('');
  protected readonly notes = signal('');
  /** Value of what goes in, from last costs: the server uses the stock really taken. */
  protected readonly cost = computed(() => toFixed(sum(this.ins().filter((r) => r.item && r.qty !== '').map((r) => dec(r.qty).times(dec(uomOf(r.item, r.uom_id)?.factor || '1')).times(dec(r.item!.last_cost || '0')))).plus(dec(this.labor() || '0')), 2));
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly last = signal<{ id: string; title: string; lines: string[] } | null>(null);
  private idempotencyKey = newIdempotencyKey();

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));

  protected readonly inColumns: LineColumn<InRow>[] = [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name or code', error: (_, i) => this.errors()[`inputs[${i}].item_id`] },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '140px', precision: (r) => uomOf(r.item, r.uom_id)?.precision ?? 3, error: (_, i) => this.errors()[`inputs[${i}].qty`] },
    { key: 'uom_id', header: 'Unit', type: 'select', width: '110px', options: (r) => uomOptions(r.item) },
  ];

  protected readonly madeColumns: LineColumn<MadeRow>[] = [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name or code', error: (_, i) => this.errors()[`outputs[${i}].item_id`] },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '140px', precision: (r) => r.item?.base_uom_precision ?? 3, error: (_, i) => this.errors()[`outputs[${i}].qty`] },
    { key: 'uom', header: 'Unit', type: 'readonly', width: '90px', format: (r) => r.item?.base_uom_code ?? '' },
    { key: 'waste', header: 'Waste?', type: 'select', width: '110px', options: () => [{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }] },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Save', handler: () => this.save() },
      { combo: 'alt+n', description: 'Start a new one', handler: () => this.reset() },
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
      },
      error: (e: unknown) => {
        this.lookups.reset();
        this.mastersError.set(toProblem(e));
      },
    });
  }

  /** A picked input starts in its base unit. */
  protected inPicked(e: { index: number }): void {
    this.ins.update((rows) => rows.map((r, i) => (i === e.index && r.item ? { ...r, uom_id: r.item.base_uom_id } : r)));
  }

  private validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    if (!this.warehouseId()) errors['warehouse_id'] = 'Choose the warehouse.';
    const ins = this.ins().filter((r) => r.item);
    const outs = this.made().filter((r) => r.item);
    if (!ins.length) errors['inputs'] = 'Add at least one item that goes in.';
    const good = outs.filter((r) => r.waste === 'no').length;
    if (!good) errors['outputs'] = 'Add the item that comes out.';
    else if (this.kind() === 'mix' && good > 1) errors['outputs'] = 'A mix makes one item. Use Repack for several.';
    this.ins().forEach((r, i) => {
      if (r.item && (r.qty === '' || dec(r.qty).lte(0))) errors[`inputs[${i}].qty`] = 'Enter a quantity.';
    });
    this.made().forEach((r, i) => {
      if (!r.item) return;
      if (r.qty === '' || dec(r.qty).lte(0)) errors[`outputs[${i}].qty`] = 'Enter a quantity.';
      if (ins.some((x) => x.item!.id === r.item!.id)) errors[`outputs[${i}].item_id`] = 'The output must differ from the inputs.';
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
    const kind = this.kind();
    const made = this.made();
    const body = combineBody(kind, this.warehouseId()!, this.docDate(), this.ins(), made, this.allocMethod() ?? 'qty', this.labor(), this.notes());
    this.saving.set(true);
    const call = kind === 'mix' ? this.api.mix(body as MixRequest, this.idempotencyKey) : this.api.repack(body as RepackRequest, this.idempotencyKey);
    call.subscribe({
      next: (res) => {
        const title = `${this.text().verb} ${res.doc_no} saved`;
        this.toast.success(title, `Cost ${formatMoney(res.output_cost)}.`);
        this.reset();
        this.last.set({ id: res.id, title: `${title} · yield ${trimZeros(toFixed(res.yield_pct, 2))}%`, lines: madeText(res, made) });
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
    this.ins.set([blankIn()]);
    this.made.set([blankMade()]);
    this.labor.set('');
    this.notes.set('');
    this.errors.set({});
    this.saveError.set(null);
    this.saving.set(false);
    this.last.set(null);
  }
}
