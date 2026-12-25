import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ItemRef, LookupApi, LotRef, Warehouse, itemDetail, itemLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, EmptyStateComponent, ErrorStateComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { dec, formatQty } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { TransformResult } from './assembly.api';
import { MadeNoteComponent, RecentMadeComponent } from './made-strip';
import { MakeApi, Recipe, piecesFor } from './make.api';
import { RecipeFormComponent } from './recipe-form';

/** Take one item apart into the pieces of its take-apart recipe: a carcass into cuts, a log into planks. */
@Component({
  selector: 'erp-disassemble-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, EmptyStateComponent, ErrorStateComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent, MadeNoteComponent, RecentMadeComponent, RecipeFormComponent],
  template: `
    <erp-page-header title="Disassemble" subtitle="Take one item apart into its pieces: a carcass into cuts, a log into planks" />
    @if (warehouses.error(); as err) {
      <erp-error-state [problem]="err" (retry)="start()" />
    } @else if (!warehouses.data()) {
      <erp-card><erp-skeleton [lines]="5" height="36px" /></erp-card>
    } @else {
      <div class="doc-stack form">
        @if (done(); as d) {<erp-made-note title="Disassembly" [result]="d" />}
        <erp-problem-note [problem]="submit.problem()" />
        <erp-card [flush]="true">
          <erp-form-section title="Take apart" help="The item needs a take-apart recipe: what comes out of it and how much.">
            <erp-form-field label="Item" [required]="true" [error]="submit.errors()['item_id']">
              <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="item()" (selectedChange)="pick($event)" placeholder="Type name or code" ariaLabel="Item to take apart" />
            </erp-form-field>
            <erp-form-field label="Quantity" [required]="true" [error]="submit.errors()['qty']" [hint]="stock()">
              <erp-decimal-input [(value)]="qty" [precision]="item()?.base_uom_precision ?? 3" [suffix]="item()?.base_uom_code ?? ''" ariaLabel="Quantity" />
            </erp-form-field>
            @if (lots().length) {
              <erp-form-field label="Lot" hint="Empty = the oldest first."><erp-select [options]="lotOptions()" [value]="lot()" (valueChange)="lot.set($event)" [clearable]="true" placeholder="Oldest first" ariaLabel="Lot" /></erp-form-field>
            }
            <erp-form-field label="Warehouse" [required]="true" [error]="submit.errors()['warehouse_id']"><erp-select [options]="warehouseOptions()" [(value)]="warehouse" ariaLabel="Warehouse" /></erp-form-field>
            <erp-form-field label="Date" [required]="true"><erp-input type="date" [(value)]="date" ariaLabel="Date" /></erp-form-field>
          </erp-form-section>
          <erp-form-section title="Cost" help="Added to the cost of the item and shared by the pieces.">
            <erp-form-field label="Labour"><erp-decimal-input [(value)]="labor" [precision]="2" ariaLabel="Labour" /></erp-form-field>
            <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Note" /></erp-form-field>
          </erp-form-section>
        </erp-card>
        @if (item()) {
          <erp-card title="What comes out" [flush]="true">
            @if (recipe.error(); as err) {
              <erp-error-state [problem]="err" (retry)="readRecipe()" />
            } @else if (recipe.loading()) {
              <div class="pad"><erp-skeleton [lines]="3" height="22px" /></div>
            } @else if (recipe.data(); as r) {
              <table class="erp-table">
                <thead><tr><th>Piece</th><th class="num">Qty</th><th></th></tr></thead>
                <tbody>
                  @for (p of pieces(); track p.id) {<tr><td>{{ p.name }} <span class="muted">{{ p.code }}</span></td><td class="num">{{ p.qty }} {{ p.uom }}</td><td>@if (p.by) {<erp-badge tone="neutral">By-product</erp-badge>}</td></tr>}
                </tbody>
              </table>
              <p class="pad muted">Recipe {{ r.code }}. The pieces share the cost by what each sells for.</p>
            } @else {
              <erp-empty-state title="No take-apart recipe" message="Say once what comes out of this item. Every disassembly then follows it.">
                @if (canRecipe) {<button erp-button variant="primary" type="button" (click)="adding.set(true)">Write the recipe</button>}
              </erp-empty-state>
            }
          </erp-card>
        }
        <erp-form-actions>
          <span form-info>{{ info() }}</span>
          <button erp-button type="button" (click)="clear()">Clear</button>
          <button erp-button variant="primary" type="button" [disabled]="!recipe.data()" [loading]="submit.saving()" (click)="save()">Take apart <kbd>Ctrl S</kbd></button>
        </erp-form-actions>
        <erp-recent-made kind="disassemble" [after]="done()" />
      </div>
      <erp-recipe-form [(open)]="adding" startKind="disassembly" [startItem]="item()" (saved)="readRecipe()" />
    }
  `,
  styles: `
    .form { max-width: 1040px; }
    .pad { margin: 0; padding: 12px 18px; font-size: 13px; }
  `,
})
export class DisassemblePage {
  private readonly api = inject(MakeApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly canRecipe = inject(AuthStore).can('mfg.bom.create');
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  /** `?item_id=` from a recipe. */
  readonly item_id = input('');

  protected readonly warehouses = loadState<Warehouse[]>();
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses.data() ?? [], this.ctx.branchId()));
  protected readonly warehouse = signal<string | null>(null);
  protected readonly item = signal<ItemRef | null>(null);
  protected readonly lots = signal<LotRef[]>([]);
  protected readonly lotOptions = computed(() => this.lots().map((l) => ({ value: l.lot_id, label: `${l.lot_no} · ${formatQty(l.qty)}` })));
  protected readonly lot = signal<string | null>(null);
  protected readonly qty = signal('1');
  protected readonly date = signal(today());
  protected readonly labor = signal('');
  protected readonly notes = signal('');
  protected readonly recipe = loadState<Recipe | null>();
  protected readonly pieces = computed(() => (this.recipe.data() ? piecesFor(this.recipe.data()!, this.qty()) : []));
  protected readonly stock = computed(() => (this.item()?.on_hand ? `${formatQty(this.item()!.on_hand!)} ${this.item()!.base_uom_code} in stock` : ''));
  protected readonly info = computed(() => (this.pieces().length ? `${this.pieces().length} ${this.pieces().length === 1 ? 'piece' : 'pieces'} come into stock` : 'Choose the item to take apart'));
  protected readonly adding = signal(false);
  protected readonly done = signal<TransformResult | null>(null);
  protected readonly submit = submitState();

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Take the item apart', handler: () => this.save() },
      { combo: 'alt+n', description: 'Start again', handler: () => this.clear() },
    ]);
    this.start();
    effect(() => {
      const id = this.item_id();
      if (id) untracked(() => this.lookups.item(id).subscribe({ next: (i) => this.pick(i), error: () => undefined }));
    });
  }

  protected start(): void {
    this.warehouses.run(this.lookups.warehouses(), () => this.warehouse.set(this.warehouseOptions()[0]?.value ?? null));
  }

  protected pick(i: ItemRef | null): void {
    this.item.set(i);
    this.lots.set([]);
    this.lot.set(null);
    this.recipe.set(null);
    if (!i) return;
    if (i.tracking === 'lot') this.lookups.itemLots(i.id).subscribe({ next: (l) => this.lots.set(l), error: () => undefined });
    this.readRecipe();
  }

  protected readRecipe(): void {
    const i = this.item();
    if (i) this.recipe.run(this.api.recipes({ item_id: i.id, kind: 'disassembly', status: 'active' }, null, 1).pipe(map((p) => p.data[0] ?? null)));
  }

  protected save(): void {
    const i = this.item();
    const errors: Record<string, string> = {};
    if (!i) errors['item_id'] = 'Choose the item you take apart.';
    if (!dec(this.qty() || '0').gt(0)) errors['qty'] = 'Enter how much you take apart.';
    if (!this.warehouse()) errors['warehouse_id'] = 'Choose the warehouse.';
    if (!this.submit.check(errors) || !this.recipe.data()) return;
    this.submit.run(
      (key) =>
        this.api.disassemble(
          {
            warehouse_id: this.warehouse()!,
            date: rfc3339(this.date()),
            item_id: i!.id,
            lot_id: this.lot() ?? undefined,
            qty: this.qty(),
            charges: dec(this.labor() || '0').gt(0) ? [{ type: 'labor', amount: this.labor() }] : undefined,
            notes: opt(this.notes()),
          },
          key,
        ),
      (r) => {
        this.toast.success(`Disassembly ${r.doc_no} saved`, 'The pieces are in stock.');
        this.clear();
        this.done.set(r);
      },
    );
  }

  protected clear(): void {
    this.submit.reset();
    this.done.set(null);
    this.pick(null);
    this.qty.set('1');
    this.labor.set('');
    this.notes.set('');
  }
}
