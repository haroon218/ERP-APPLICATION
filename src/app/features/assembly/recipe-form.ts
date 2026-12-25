import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { forkJoin, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, LineColumn, LineGridComponent, ProblemNoteComponent, SelectComponent, newRowId } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec } from '../../shared/util/decimal';
import { trimZeros, uomOptions } from '../../shared/util/doc-lines';
import { submitState } from '../../shared/util/submit';
import { BY_VALUES, ByValue, MakeApi, Recipe, RecipeForm, RecipeLine, RecipeRole, RecipeRow, blankRecipeRow, hasId, recipeLabor, recipeProblem, recipeRequest } from './make.api';
import { Routing, ShopfloorApi } from './shopfloor.api';

/** Drawer for a recipe: a new one, or the next version of one that exists. Saving makes it the current version. */
@Component({
  selector: 'erp-recipe-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, LineGridComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-dialog [title]="base() ? 'New version of ' + base()!.item_name : kind() === 'assembly' ? 'New recipe' : 'New take-apart recipe'" [(visible)]="open" [side]="true" width="860px">
      <div class="stack">
        <erp-problem-note [problem]="submit.problem()" />
        @if (!base()) {
          <div class="seg" role="group" aria-label="Recipe kind">
            <button type="button" [attr.aria-pressed]="kind() === 'assembly'" (click)="kind.set('assembly')">Made from parts</button>
            <button type="button" [attr.aria-pressed]="kind() === 'disassembly'" (click)="kind.set('disassembly')">Comes apart</button>
          </div>
        }
        <div class="grid">
          <erp-form-field [label]="kind() === 'assembly' ? 'Item made' : 'Item taken apart'" [required]="true">
            <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="item()" (selectedChange)="pick($event)" [disabled]="!!base()" placeholder="Type name or code" ariaLabel="Recipe item" />
          </erp-form-field>
          <erp-form-field label="Written for" [required]="true" hint="The quantity these lines are for.">
            <erp-decimal-input [(value)]="out" [precision]="item()?.base_uom_precision ?? 3" [suffix]="item()?.base_uom_code ?? ''" ariaLabel="Written for" />
          </erp-form-field>
          <erp-form-field label="Used from" hint="Empty = from now on. The version before it ends the day before.">
            <erp-input type="date" [(value)]="from" ariaLabel="Used from" />
          </erp-form-field>
          <erp-form-field label="Labour for one unit">
            <erp-decimal-input [(value)]="labor" [precision]="2" ariaLabel="Labour for one unit" />
          </erp-form-field>
          @if (kind() === 'assembly' && routings().length) {
            <erp-form-field label="Routing" hint="The steps a work order follows.">
              <erp-select [options]="routingOptions()" [value]="routing()" (valueChange)="routing.set($event)" [clearable]="true" placeholder="No steps" ariaLabel="Routing" />
            </erp-form-field>
          }
        </div>
        <div>
          <h3>{{ kind() === 'assembly' ? 'Goes in' : 'Comes out' }}</h3>
          <erp-line-grid [columns]="columns()" [rows]="rows()" (rowsChange)="rows.set($event)" [newRow]="blank" (lookupPicked)="picked($event)" />
        </div>
        @if (hasBy()) {
          <erp-form-field label="By-products come into stock"><erp-select [options]="methods()" [value]="method()" (valueChange)="method.set($event ?? 'none')" ariaLabel="By-product value" /></erp-form-field>
        }
        @if (kind() === 'assembly' && canWork) {
          <label class="line"><button type="button" class="sw" role="switch" [attr.aria-checked]="qc()" aria-label="Check quality" (click)="qc.set(!qc())"><i></i></button><span>Work order output waits for a quality check<small>It cannot be sold or used until somebody passes it.</small></span></label>
        }
        @if (message()) {<div class="note note-danger" role="alert">{{ message() }}</div>}
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save recipe</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-4); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: var(--sp-3) var(--sp-4); }
    h3 { margin: 0 0 8px; font-size: 14px; }
    .line { display: flex; gap: 12px; align-items: flex-start; }
    .line small { display: block; color: var(--text-muted); }
    .seg { justify-self: start; }
  `,
})
export class RecipeFormComponent {
  private readonly api = inject(MakeApi);
  private readonly shop = inject(ShopfloorApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly blank = blankRecipeRow;
  protected readonly canWork = this.auth.can('mfg.work_order.view');

  readonly open = model(false);
  /** The version a new one starts from. */
  readonly base = input<Recipe | null>(null);
  /** Kind and item a new recipe starts with. */
  readonly startKind = input<'assembly' | 'disassembly'>('assembly');
  readonly startItem = input<ItemRef | null>(null);
  readonly saved = output<Recipe>();

  protected readonly kind = signal<'assembly' | 'disassembly'>('assembly');
  protected readonly item = signal<ItemRef | null>(null);
  protected readonly out = signal('1');
  protected readonly from = signal('');
  protected readonly labor = signal('');
  protected readonly method = signal<ByValue>('none');
  protected readonly qc = signal(false);
  protected readonly routing = signal<string | null>(null);
  protected readonly routings = signal<Routing[]>([]);
  protected readonly routingOptions = computed(() => this.routings().map((r) => ({ value: r.id, label: `${r.name || r.code}` })));
  protected readonly rows = signal<RecipeRow[]>([blankRecipeRow()]);
  protected readonly hasBy = computed(() => this.rows().some((r) => r.item && r.role === 'by'));
  protected readonly methods = computed(() => (this.kind() === 'disassembly' ? BY_VALUES.filter((m) => m.value !== 'share') : BY_VALUES));
  protected readonly message = signal('');
  protected readonly submit = submitState();

  protected readonly columns = computed<LineColumn<RecipeRow>[]>(() => {
    const making = this.kind() === 'assembly';
    const roles: { value: RecipeRole; label: string }[] = making
      ? [{ value: 'main', label: 'Part' }, { value: 'packing', label: 'Packing' }, { value: 'by', label: 'By-product' }]
      : [{ value: 'main', label: 'Main piece' }, { value: 'by', label: 'By-product' }];
    const cols: LineColumn<RecipeRow>[] = [
      { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name or code' },
      { key: 'qty', header: 'Qty', type: 'decimal', width: '110px', precision: 6 },
      { key: 'uom_id', header: 'Unit', type: 'select', width: '100px', options: (r) => uomOptions(r.item) },
      { key: 'role', header: 'Is a', type: 'select', width: '140px', options: () => roles },
    ];
    if (making) cols.push({ key: 'scrap', header: 'Scrap %', type: 'decimal', width: '90px', precision: 2 });
    if (this.hasBy() && this.method() === 'manual') cols.push({ key: 'value', header: 'Value each', type: 'decimal', width: '110px', precision: 4, enabled: (r) => r.role === 'by' });
    return cols;
  });

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.start());
    });
  }

  private start(): void {
    const b = this.base();
    this.submit.reset();
    this.message.set('');
    this.from.set('');
    this.kind.set(b ? (b.kind === 'disassembly' ? 'disassembly' : 'assembly') : this.startKind());
    this.out.set(b ? trimZeros(b.output_qty) : '1');
    this.labor.set(b ? recipeLabor(b) : '');
    this.method.set(b?.byproduct_method ?? 'none');
    this.qc.set(b?.qc_required ?? false);
    this.routing.set(null);
    this.rows.set([blankRecipeRow()]);
    this.pick(b ? null : this.startItem(), b?.routing_id);
    if (!b) return;
    const lines = [...(b.lines ?? []), ...(b.byproducts ?? [])];
    forkJoin([this.lookups.item(b.item_id), lines.length ? forkJoin(lines.map((l) => this.lookups.item(l.item_id))) : of([])]).subscribe({
      next: ([item, parts]) => {
        this.pick(item, b.routing_id);
        this.rows.set(lines.map((l, i) => this.rowOf(l, parts[i])));
      },
      error: () => this.message.set('The recipe could not be read. Close and try again.'),
    });
  }

  private rowOf(l: RecipeLine, item: ItemRef): RecipeRow {
    const uom = item.uoms.find((u) => u.code === l.uom)?.uom_id ?? item.base_uom_id;
    return {
      _id: newRowId(),
      item,
      qty: trimZeros(l.qty),
      uom_id: uom,
      scrap: dec(l.scrap_pct || '0').gt(0) ? trimZeros(l.scrap_pct) : '',
      role: l.is_byproduct ? 'by' : l.is_packing ? 'packing' : 'main',
      value: dec(l.byproduct_value || '0').gt(0) ? trimZeros(l.byproduct_value) : '',
      kept: { id: l.id, count_in_net_weight: l.count_in_net_weight, qty2: l.qty2, potency_pct: l.potency_pct },
    };
  }

  protected pick(item: ItemRef | null, routingId?: string): void {
    this.item.set(item);
    this.routings.set([]);
    this.routing.set(null);
    if (!item || !this.auth.can('mfg.routing.view')) return;
    this.shop.routings().subscribe({
      next: (r) => {
        if (this.item()?.id !== item.id) return;
        this.routings.set(r.filter((x) => x.item_id === item.id));
        this.routing.set(hasId(routingId) ? routingId : (this.routings().find((x) => x.is_default)?.id ?? null));
      },
      error: () => undefined,
    });
  }

  protected picked(e: { index: number }): void {
    this.rows.update((rows) => rows.map((r, i) => (i === e.index && r.item ? { ...r, uom_id: r.item.base_uom_id } : r)));
  }

  protected save(): void {
    const f: RecipeForm = { item: this.item(), kind: this.kind(), output: this.out(), method: this.method(), labor: this.labor(), from: dateOnly(this.from()), qc: this.qc(), routingId: this.routing() };
    const p = recipeProblem(f, this.rows());
    this.message.set(p ?? '');
    if (p) return;
    this.submit.run(
      (key) => this.api.saveRecipe(recipeRequest(f, this.rows(), this.base()), key),
      (r) => {
        this.open.set(false);
        this.toast.success(`Recipe ${r.code} saved`, 'It is the current version now.');
        this.saved.emit(r);
      },
    );
  }
}
