import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { forkJoin, map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRow, itemDetail, itemLabel, LookupApi, toItemRef } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, LineColumn, LineGridComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { trimZeros } from '../../shared/util/doc-lines';
import { Routing, ShopfloorApi } from '../assembly/shopfloor.api';
import { dec } from '../../shared/util/decimal';
import { ItemDetail, ItemsApi } from './items.api';
import { ContextStore } from '../../core/context/context.store';
import { Bom, ByRow, ByproductMethod, PartRow, RecipeApi, blankBy, blankPart, laborOf, recipeBody, recipeCost } from './recipe.api';

/**
 * The parts of a kit or combo, on the item's page. A kit is assembled and kept in stock; a combo is sold
 * as a bundle and takes its parts out of stock when sold (Scenarios 1, 4, 5). Saving makes a new recipe
 * version; documents already posted keep the version they used.
 */
const NIL = '00000000-0000-0000-0000-000000000000';

@Component({
  selector: 'erp-recipe-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, LineGridComponent, SelectComponent, SkeletonComponent],
  template: `
    <erp-card [title]="combo() ? 'What is in the combo' : item().item_type === 'kit' ? 'Parts of one kit' : 'Recipe: parts of one unit'" [flush]="true">
      @if (loadError(); as p) {
        <div class="pad">
          <div class="note note-danger" role="alert">
            <strong>{{ p.title }}</strong>
            <span>{{ p.detail }}</span>
            <button erp-button size="sm" type="button" (click)="load()">Try again</button>
          </div>
        </div>
      } @else if (loading()) {
        <div class="pad"><erp-skeleton [lines]="3" height="32px" /></div>
      } @else {
        <p class="muted intro">
          @if (combo()) {
            A combo has no stock of its own. Selling one takes these parts out of stock and books their cost.
          } @else {
            Assembly uses these parts for each kit it makes. Packing material is left out of the kit's net weight.
          }
          @if (version()) {
            <span> Recipe version {{ version() }}.</span>
          }
        </p>
        <erp-line-grid [columns]="columns()" [rows]="rows()" (rowsChange)="rows.set($event)" [newRow]="newRow" />
        @if (process()) {
          <div class="also" data-byproducts>
            <h4>Also comes out of a batch</h4>
            <p class="muted">By-products for one unit made, such as pulp, husk or offcuts. Leave empty when there are none.</p>
            <erp-line-grid [columns]="byColumns" [rows]="byRows()" (rowsChange)="byRows.set($event)" [newRow]="newBy" />
            <erp-form-field label="Their cost" class="method">
              <erp-select [options]="methodOptions" [value]="method()" (valueChange)="method.set($any($event) || 'none')" [disabled]="!canEdit()" ariaLabel="By-product cost" />
            </erp-form-field>
          </div>
        }
        @if (error(); as msg) {
          <p class="line-error" role="alert">{{ msg }}</p>
        }
        <div class="foot">
          @if (!combo()) {
            <erp-form-field [label]="item().item_type === 'kit' ? 'Labor per kit' : 'Labor per unit'" [hint]="item().item_type === 'kit' ? 'Paid work to put one kit together.' : 'Paid work to make one unit, when no routing charges it.'">
              <erp-decimal-input [(value)]="labor" [precision]="2" [disabled]="!canEdit()" ariaLabel="Labor per kit" />
            </erp-form-field>
          }
          <dl class="totals">
            <dt>Parts</dt>
            <dd>{{ cost().parts | money }}</dd>
            @if (!combo()) {
              <dt>Labor</dt>
              <dd>{{ labor() || '0' | money }}</dd>
            }
            <dt class="grand">Estimated cost</dt>
            <dd class="grand">{{ cost().total | money }}</dd>
            <dt>Sale price</dt>
            <dd>{{ item().sale_price | money }}</dd>
            <dt>Margin</dt>
            <dd [class.neg]="negative()">{{ cost().margin | money }}@if (cost().marginPct) {<span class="muted"> ({{ cost().marginPct }}%)</span>}</dd>
          </dl>
          @if (!combo() && routings().length) {
            <div class="make" data-make>
              <erp-form-field label="Routing" hint="The steps work orders follow (Make → Routings).">
                <erp-select [options]="routingOptions()" [value]="routingId() ?? ''" (valueChange)="routingId.set($event || null)" [disabled]="!canEdit()" ariaLabel="Routing" />
              </erp-form-field>
              <label class="chk"><input type="checkbox" [checked]="qc()" [disabled]="!canEdit()" (change)="qc.set($any($event.target).checked)" /> Hold what is made for a quality check</label>
            </div>
          }
          @if (canEdit()) {
            <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Save parts</button>
          }
        </div>
        @if (saveError(); as p) {
          <div class="pad">
            <div class="note note-danger" role="alert">
              <strong>{{ p.title }}</strong>
              @if (p.detail) {
                <span>{{ p.detail }}</span>
              }
            </div>
          </div>
        }
      }
    </erp-card>
  `,
  styles: `
    .pad {
      padding: var(--sp-3);
    }
    .intro {
      margin: 0;
      padding: var(--sp-3) var(--sp-3) var(--sp-2);
      font-size: 13px;
    }
    .foot {
      display: grid;
      grid-template-columns: 220px minmax(0, 1fr) auto;
      gap: var(--sp-4);
      align-items: end;
      padding: var(--sp-3);
      border-top: 1px solid var(--border);
    }
    .totals {
      max-width: 320px;
      margin: 0 0 0 auto;
    }
    .neg {
      color: var(--danger);
    }
    .make {
      display: grid;
      gap: var(--sp-2);
      grid-column: 1 / -1;
      max-width: 420px;
    }
    .also {
      border-top: 1px solid var(--border);
    }
    .also h4,
    .also p {
      margin: 0;
      padding: var(--sp-3) var(--sp-3) 0;
    }
    .also p {
      padding-top: var(--sp-1);
      padding-bottom: var(--sp-2);
      font-size: 13px;
    }
    .method {
      display: block;
      max-width: 420px;
      padding: var(--sp-3);
    }
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
    }
    .line-error {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
    @media (max-width: 800px) {
      .foot {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
})
export class RecipeCardComponent {
  private readonly api = inject(RecipeApi);
  private readonly items = inject(ItemsApi);
  private readonly lookups = inject(LookupApi);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);

  readonly item = input.required<ItemDetail>();
  private readonly shop = inject(ShopfloorApi);
  /** Manufacturing (X8): the product's routings, the one its work orders follow, and QC on their output. */
  protected readonly routings = signal<Routing[]>([]);
  protected readonly routingOptions = computed(() => [{ value: '', label: 'No routing' }, ...this.routings().map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` }))]);
  protected readonly routingId = signal<string | null>(null);
  protected readonly qc = signal(false);

  /** Process formulas (X9): strengths and by-products show in a process company, or once a recipe has them. */
  private readonly ctx = inject(ContextStore);
  private readonly hasProcess = signal(false);
  protected readonly process = computed(() => !this.combo() && (this.ctx.industry() === 'process_manufacturing' || this.hasProcess()));
  protected readonly newBy = blankBy;
  protected readonly byRows = signal<ByRow[]>([blankBy()]);
  protected readonly method = signal<ByproductMethod>('none');
  protected readonly methodOptions = [
    { value: 'none', label: 'No cost: the product carries all of it' },
    { value: 'net_realisable', label: 'Their sale price: the product carries the rest' },
    { value: 'share', label: 'Co-products: share the cost by what each sells for' },
  ];

  protected readonly newRow = blankPart;
  protected readonly rows = signal<PartRow[]>([blankPart()]);
  protected readonly labor = signal('');
  protected readonly version = signal<number | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly error = signal('');

  protected readonly combo = computed(() => this.item().item_type === 'combo');
  protected readonly canEdit = computed(() => this.auth.can('mfg.bom.create'));
  protected readonly cost = computed(() => recipeCost(this.rows(), this.combo() ? '' : this.labor(), this.item().sale_price));
  protected readonly negative = computed(() => dec(this.cost().margin).lt(0));

  /** Parts are other stock items: not the item itself, and not services or combos. */
  private readonly searchParts = (q: string) =>
    this.lookups.searchItems(q).pipe(map((list) => list.filter((i) => i.id !== this.item().id && i.item_type !== 'service' && i.item_type !== 'combo')));

  protected readonly columns = computed<LineColumn<PartRow>[]>(() => [
    { key: 'item', header: 'Part', type: 'lookup', search: this.searchParts, display: itemLabel, detail: itemDetail, placeholder: 'Type name, code or scan' },
    { key: 'qty', header: 'Qty per unit', type: 'decimal', width: '140px', precision: (r) => r.item?.base_uom_precision ?? 3 },
    { key: 'uom', header: 'Unit', type: 'readonly', width: '80px', format: (r) => r.item?.base_uom_code ?? '' },
    ...(this.process() ? [{ key: 'strength', header: 'Strength %', type: 'decimal' as const, width: '120px', precision: 2 }] : []),
    ...(this.combo() ? [] : [{ key: 'packing', header: 'Packing?', type: 'select' as const, width: '110px', options: () => [{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }] }]),
    { key: 'cost', header: 'Cost', type: 'readonly', width: '120px', numeric: true, format: (r) => (r.item && r.qty ? dec(r.qty).times(dec(r.item.last_cost || '0')).toFixed(2) : '') },
  ]);

  protected readonly byColumns: LineColumn<ByRow>[] = [
    { key: 'item', header: 'By-product', type: 'lookup', search: this.searchParts, display: itemLabel, detail: itemDetail, placeholder: 'Type name, code or scan' },
    { key: 'qty', header: 'Out per unit', type: 'decimal', width: '140px', precision: (r) => r.item?.base_uom_precision ?? 3 },
    { key: 'uom', header: 'Unit', type: 'readonly', width: '80px', format: (r) => r.item?.base_uom_code ?? '' },
  ];

  constructor() {
    effect(() => {
      const id = this.item().id;
      untracked(() => this.load(id));
      if (this.auth.can('mfg.routing.view')) untracked(() => this.shop.routings(id).subscribe({ next: (r) => this.routings.set(r), error: () => this.routings.set([]) }));
    });
  }

  protected load(id = this.item().id): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.api.current(id).subscribe({
      next: (bom) => this.fill(bom),
      error: (e: unknown) => {
        this.loadError.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  /** Loads each part's item so the cost estimate uses its last cost. */
  private fill(bom: Bom | null): void {
    this.version.set(bom?.version ?? null);
    this.labor.set(laborOf(bom));
    this.routingId.set(bom?.routing_id && bom.routing_id !== NIL ? bom.routing_id : null);
    this.qc.set(!!bom?.qc_required);
    const lines = bom?.lines ?? [];
    const by = bom?.byproducts ?? [];
    this.method.set(bom?.byproduct_method ?? 'none');
    this.hasProcess.set(by.length > 0 || lines.some((l) => dec(l.potency_pct || '0').gt(0)));
    this.byRows.set([blankBy()]);
    if (!lines.length) {
      this.rows.set([blankPart()]);
      this.loading.set(false);
      return;
    }
    forkJoin([...lines, ...by].map((l) => this.items.get(l.item_id))).subscribe({
      next: (parts) => {
        const ref = (i: number) => toItemRef(parts[i] as unknown as ItemRow);
        this.rows.set(
          lines.map((l, i) => ({ ...blankPart(), item: ref(i), qty: trimZeros(l.qty), packing: l.is_packing ? 'yes' : 'no', strength: dec(l.potency_pct || '0').gt(0) ? trimZeros(l.potency_pct!) : '' })),
        );
        if (by.length) this.byRows.set(by.map((l, i) => ({ ...blankBy(), item: ref(lines.length + i), qty: trimZeros(l.qty) })));
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loadError.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected save(): void {
    if (this.saving()) return;
    const item = this.item();
    const filled = this.rows().filter((r) => r.item);
    this.error.set('');
    if (!filled.length) return this.error.set('Add at least one part.');
    if (filled.some((r) => r.item!.id === item.id)) return this.error.set('An item cannot be a part of itself.');
    if (filled.some((r) => r.qty === '' || dec(r.qty).lte(0))) return this.error.set('Every part needs a quantity.');
    if (this.combo() && filled.some((r) => r.item!.item_type === 'combo' || r.item!.item_type === 'service')) {
      return this.error.set('A combo is made of stock items, not other combos or services.');
    }
    if (filled.some((r) => dec(r.strength || '0').gt(100))) return this.error.set('A strength is at most 100 percent.');
    const by = this.process() ? this.byRows().filter((b) => b.item) : [];
    if (by.some((b) => b.item!.id === item.id || filled.some((r) => r.item!.id === b.item!.id))) return this.error.set('A by-product is another item: not the product and not one of its parts.');
    if (by.some((b) => !dec(b.qty || '0').gt(0))) return this.error.set('Every by-product needs a quantity.');
    this.saving.set(true);
    this.saveError.set(null);
    this.api.save(recipeBody(item.id, item.item_type, this.rows(), this.labor(), { routingId: this.routingId(), qc: this.qc(), byproducts: by, method: this.method() })).subscribe({
      next: (bom) => {
        this.saving.set(false);
        this.toast.success('Parts saved', `Recipe version ${bom.version} is used from now on.`);
        this.version.set(bom.version);
      },
      error: (e: unknown) => {
        this.saving.set(false);
        this.saveError.set(toProblem(e));
      },
    });
  }
}

