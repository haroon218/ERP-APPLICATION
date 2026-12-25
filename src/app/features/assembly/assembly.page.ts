import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ItemRef, LookupApi, Warehouse, itemDetail, itemLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, EmptyStateComponent, ErrorStateComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, LineColumn, LineGridComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { dec, formatMoney, formatQty, mul, toFixed, toMoneyString } from '../../shared/util/decimal';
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
import { submitState } from '../../shared/util/submit';
import { AssembleRequest, AssemblyApi, ChargeLine, CostingCard, MixRequest, TransformResult, estimateUnitCost, scaleCard } from './assembly.api';
import { MadeNoteComponent, RecentMadeComponent } from './made-strip';
import { hasId } from './make.api';

export interface AssemblyForm {
  warehouseId: string;
  docDate: string;
  itemId: string;
  qty: string;
  lotNo: string;
  charges: string;
  expiry?: string;
  notes?: string;
}

function chargeLines(amount: string): ChargeLine[] | undefined {
  return dec(amount).gt(0) ? [{ type: 'labor', amount: toMoneyString(amount) }] : undefined;
}

/** POST /mfg/assemblies body: the parts come from the recipe. */
export function assembleBody(f: AssemblyForm, bomId: string): AssembleRequest {
  return {
    warehouse_id: f.warehouseId,
    date: rfc3339(f.docDate),
    item_id: f.itemId,
    bom_id: opt(bomId),
    qty: f.qty,
    lot_no: opt(f.lotNo),
    expiry_date: rfc3339(f.expiry ?? '') || undefined,
    extra_charges: chargeLines(f.charges),
    notes: opt(f.notes ?? ''),
  };
}

/** POST /mfg/mixes body: an item without a recipe, made from the parts typed in. */
export function mixBody(f: AssemblyForm, parts: ItemLine[]): MixRequest {
  return {
    warehouse_id: f.warehouseId,
    date: rfc3339(f.docDate),
    inputs: parts
      .filter((l) => l.item)
      .map((l) => ({ item_id: l.item!.id, qty: l.qty, uom: uomOf(l.item, l.uom_id)?.code || l.item!.base_uom_code || undefined })),
    output: { item_id: f.itemId, qty: f.qty, lot_no: opt(f.lotNo), expiry_date: rfc3339(f.expiry ?? '') || undefined },
    charges: chargeLines(f.charges),
    notes: opt(f.notes ?? ''),
  };
}

/** Assembly: parts go out of stock, the made item comes in at the cost of the parts plus charges (Scenario 2). */
@Component({
  selector: 'erp-assembly-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, ErrorStateComponent, FormFieldComponent, InputComponent, LineGridComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent, FormActionsComponent, FormSectionComponent, MadeNoteComponent, RecentMadeComponent, EmptyStateComponent, RouterLink],
  template: `
    <erp-page-header title="Assembly" subtitle="Make an item from its parts. Stock and cost move in one step." />

    @if (mastersError(); as err) {
      <erp-error-state [problem]="err" (retry)="loadMasters()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {

      <div class="doc-split">
        <div class="doc-stack">
          @if (done(); as d) {<erp-made-note title="Assembly" [result]="d" />}
          <erp-problem-note [problem]="submit.problem()" />
          <erp-card [flush]="true">
            <erp-form-section title="Make" help="The parts leave the warehouse and the item comes in.">
              <erp-form-field label="Item to make" [required]="true" [error]="errors()['item_id']">
                <erp-autocomplete #outBox [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="output" [invalid]="!!errors()['item_id']" placeholder="Type the finished item" ariaLabel="Item to make" />
              </erp-form-field>
              <erp-form-field label="Quantity to make" [required]="true" [error]="errors()['qty']" [hint]="makeable()">
                <erp-decimal-input [(value)]="qty" [precision]="output()?.base_uom_precision ?? 3" [suffix]="output()?.base_uom_code ?? ''" [invalid]="!!errors()['qty']" ariaLabel="Quantity to make" />
              </erp-form-field>
              <erp-form-field label="Warehouse" [required]="true" [error]="errors()['warehouse_id']">
                <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
              </erp-form-field>
              <erp-form-field label="Date" [required]="true">
                <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
              </erp-form-field>
              @if (output()?.tracking === 'lot') {
                <erp-form-field label="Batch (lot) number" hint="Empty = numbered automatically.">
                  <erp-input [(value)]="lotNo" ariaLabel="Lot number" />
                </erp-form-field>
                @if (output()?.has_expiry) {
                  <erp-form-field label="Expiry date"><erp-input type="date" [(value)]="expiry" ariaLabel="Expiry date" /></erp-form-field>
                }
              }
              <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Note" /></erp-form-field>
            </erp-form-section>
          </erp-card>

          @if (cardLoading()) {
            <erp-card title="Parts used"><erp-skeleton [lines]="3" height="22px" /></erp-card>
          } @else if (cardError(); as p) {
            <erp-card title="Parts used"><erp-error-state [problem]="p" (retry)="loadCard()" /></erp-card>
          } @else if (card(); as c) {
            <erp-card title="Parts used" subtitle="Parts come from the item's recipe, scaled to the quantity you make." [flush]="true">
              @if (canRecipe && hasRecipe()) {<a card-actions class="lnk" [routerLink]="['/make/recipes', c.bom_id]">Open recipe</a>}
              <div class="wide">
                <table class="erp-table">
                  <thead><tr><th>Part</th><th class="num">Qty</th><th>Unit</th><th class="num">Cost (estimate)</th></tr></thead>
                  <tbody>
                    @for (p of recipeParts(); track $index) {
                      <tr><td>{{ p.name }}</td><td class="num">{{ p.qty }}</td><td>{{ p.uom }}</td><td class="num">{{ p.cost | money }}</td></tr>
                    } @empty {
                      <tr><td colspan="4" class="muted">The recipe has no parts.</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            </erp-card>
          } @else if (output()) {
            <erp-card title="Parts used" subtitle="This item has no recipe. Add the parts used." [flush]="true">
              <erp-line-grid [columns]="columns" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="newRow" (lookupPicked)="onItemPicked($event)" />
              @if (errors()['inputs']; as msg) {<p class="line-error" role="alert">{{ msg }}</p>}
            </erp-card>
          } @else {
            <erp-card><erp-empty-state title="Choose the item to make" message="Its recipe fills in the parts and their cost. Without a recipe you list the parts yourself." /></erp-card>
          }
        </div>

        <erp-card title="Cost">
          <div class="doc-stack">
            <erp-form-field label="Extra labour and charges" hint="On top of the recipe. Added to the cost of what you make.">
              <erp-decimal-input [(value)]="charges" [precision]="2" ariaLabel="Labour and other charges" />
            </erp-form-field>
            <dl class="totals">
              <dt>{{ card() ? 'Recipe cost (estimate)' : 'Parts (estimate)' }}</dt>
              <dd>{{ partsCost() | money }}</dd>
              <dt>Extra charges</dt>
              <dd>{{ charges() || '0' | money }}</dd>
              <dt class="grand">Total cost</dt>
              <dd class="grand">{{ estimate().total | money }}</dd>
              <dt>Cost per {{ output()?.base_uom_code ?? 'unit' }}</dt>
              <dd>{{ estimate().perUnit ? (estimate().perUnit | money: 2) : '—' }}</dd>
            </dl>
            <p class="muted small">An estimate from today's costs. The saved cost comes from the stock really used.</p>
          </div>
        </erp-card>
      </div>
      <erp-form-actions>
        <span form-info>Total cost <strong>{{ estimate().total | money }}</strong></span>
        <button erp-button type="button" (click)="reset()">Clear <kbd>Alt N</kbd></button>
        <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save assembly <kbd>Ctrl S</kbd></button>
      </erp-form-actions>
      <div class="recent"><erp-recent-made kind="assemble" [after]="done()" /></div>
    }
  `,
  styles: `
    .small { margin: 0; font-size: 12px; }
    .wide { overflow-x: auto; }
    .recent { margin-block-start: var(--sp-4); }
    .lnk { color: var(--brand-500); font-weight: 500; text-decoration: none; }
    .line-error { margin: 0; padding: 8px 18px; color: var(--danger); font-size: 13px; }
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
  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly ready = signal(false);
  protected readonly mastersError = signal<ProblemDetails | null>(null);

  protected readonly output = signal<ItemRef | null>(null);
  protected readonly qty = signal('1');
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly docDate = signal(today());
  protected readonly lotNo = signal('');
  protected readonly expiry = signal('');
  protected readonly notes = signal('');
  protected readonly done = signal<TransformResult | null>(null);
  /** `?item_id=` from a recipe or a costing card. */
  readonly item_id = input('');
  protected readonly canRecipe = inject(AuthStore).can('mfg.bom.view');
  protected readonly hasRecipe = computed(() => hasId(this.card()?.bom_id));
  protected readonly makeable = computed(() => (this.output()?.on_hand ? `${formatQty(this.output()!.on_hand!)} in stock now` : ''));
  protected readonly card = signal<CostingCard | null>(null);
  protected readonly cardLoading = signal(false);
  protected readonly cardError = signal<ProblemDetails | null>(null);
  protected readonly rows = signal<ItemLine[]>([blankItemLine()]);
  protected readonly charges = signal('');

  private readonly outBox = viewChild<AutocompleteComponent<ItemRef>>('outBox');

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly recipeParts = computed(() => {
    const c = this.card();
    return c ? scaleCard(c, this.qty() || '0') : [];
  });
  protected readonly partsCost = computed(() => {
    const c = this.card();
    if (c) {
      // Recipe charges (per unit) are part of the recipe cost; extra charges are added on top.
      const out = dec(c.recipe_output_qty);
      const perUnit = out.gt(0) ? dec(c.unit_cost) : dec(0);
      return toFixed(mul(perUnit, this.qty() || '0'), 2);
    }
    return estimateUnitCost(this.rows().map((l) => l.amount || '0'), 0, 1).total;
  });
  protected readonly estimate = computed(() => estimateUnitCost([this.partsCost()], this.charges(), this.qty()));

  protected readonly columns: LineColumn<ItemLine>[] = [
    { key: 'item', header: 'Part', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name or code', error: (_, i) => this.errors()[`inputs[${i}].item_id`] },
    { key: 'uom_id', header: 'Unit', type: 'select', width: '110px', options: (r) => uomOptions(r.item) },
    { key: 'qty', header: 'Qty used', type: 'decimal', width: '130px', precision: linePrecision, error: (_, i) => this.errors()[`inputs[${i}].qty`] },
    { key: 'price', header: 'Last cost', type: 'readonly', width: '120px', numeric: true, format: (r) => (r.price ? formatMoney(r.price) : '') },
    { key: 'amount', header: 'Cost', type: 'readonly', width: '130px', numeric: true, format: (r) => (r.amount ? formatMoney(r.amount) : '') },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Save the assembly', handler: () => this.save() },
      { combo: 'alt+n', description: 'New assembly', handler: () => this.reset() },
    ]);
    // Load the recipe and its costs when the finished item changes.
    effect(() => {
      this.output();
      this.loadCard();
    });
    effect(() => {
      const id = this.item_id();
      if (id) untracked(() => this.lookups.item(id).subscribe({ next: (i) => this.output.set(i), error: () => undefined }));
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
        setTimeout(() => this.outBox()?.focus());
      },
      error: (e: unknown) => this.mastersError.set(toProblem(e)),
    });
  }

  protected loadCard(): void {
    const item = this.output();
    this.card.set(null);
    this.cardError.set(null);
    if (!item) return;
    this.cardLoading.set(true);
    this.api.costingCard(item.id).subscribe({
      next: (c) => {
        this.card.set(c);
        this.cardLoading.set(false);
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        this.cardLoading.set(false);
        // No recipe: the parts are typed in and the item is made with a mix.
        if (p.code !== 'no_recipe' && p.status !== 404) this.cardError.set(p);
      },
    });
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
    if (!out) errors['item_id'] = 'Choose the item to make.';
    if (this.qty() === '' || dec(this.qty()).lte(0)) errors['qty'] = 'Enter how many to make.';
    if (!this.warehouseId()) errors['warehouse_id'] = 'Choose the warehouse.';
    if (out && !this.card()) {
      if (this.cardLoading() || this.cardError()) errors['item_id'] = 'Wait for the recipe to load.';
      else if (!this.rows().some((l) => l.item)) errors['inputs'] = 'Add at least one part.';
      this.rows().forEach((l, i) => {
        if (!l.item) return;
        if (l.item.id === out.id) errors[`inputs[${i}].item_id`] = 'An item cannot be a part of itself.';
        if (l.qty === '' || dec(l.qty).lte(0)) errors[`inputs[${i}].qty`] = 'Enter the quantity used.';
      });
    }
    return errors;
  }

  protected save(): void {
    if (this.submit.saving() || !this.ready()) return;
    if (!this.submit.check(this.validate())) {
      this.toast.warning('Cannot save yet', Object.values(this.errors())[0]);
      return;
    }
    const form: AssemblyForm = {
      warehouseId: this.warehouseId()!,
      docDate: this.docDate(),
      itemId: this.output()!.id,
      qty: this.qty(),
      lotNo: this.lotNo(),
      charges: this.charges(),
      expiry: this.expiry(),
      notes: this.notes(),
    };
    const card = this.card();
    this.submit.run(
      (key) => (card ? this.api.assemble(assembleBody(form, card.bom_id), key) : this.api.mix(mixBody(form, this.rows()), key)),
      (res) => {
        const unit = res.outputs.find((o) => !o.is_waste)?.unit_cost;
        this.toast.success(`Assembly ${res.doc_no} saved`, unit ? `Cost per unit ${formatMoney(unit)}.` : undefined);
        this.reset();
        this.done.set(res);
      },
    );
  }

  protected reset(): void {
    this.submit.reset();
    this.done.set(null);
    this.output.set(null);
    this.expiry.set('');
    this.notes.set('');
    this.qty.set('1');
    this.lotNo.set('');
    this.rows.set([blankItemLine()]);
    this.charges.set('');
    setTimeout(() => this.outBox()?.focus());
  }
}
