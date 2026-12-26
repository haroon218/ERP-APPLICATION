import { CustomFieldsCardComponent } from '../../shared/data/custom-fields';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { Observable, forkJoin, map, of, switchMap } from 'rxjs';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi } from '../../shared/data/lookup.api';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormActionsComponent,
  FormFieldComponent,
  FormSectionComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  TabsComponent,
} from '../../shared/ui';
import { HIDDEN, dec, formatMoney, formatQty, moneyOrDash, percent, sub } from '../../shared/util/decimal';
import { statusLabel } from '../../shared/util/status';
import {
  FormField,
  ITEM_TYPES,
  ItemDetail,
  ItemFormSchema,
  ItemValues,
  ItemsApi,
  SECTION_TEXT,
  StockDetailRow,
  groupFields,
  createRequest,
  patchRequest,
  SHELF_LIFE_INDUSTRIES,
  simpleItemSchema,
  toFormSchema,
  valuesOf,
  MATERIAL,
  kindName,
  unusedFields,
} from './items.api';
import { BrandBarcodesCardComponent } from './brand-barcodes-card';
import { CostingCardComponent } from './costing-card';
import { PharmaCardComponent } from './pharma-card';
import { ContextStore } from '../../core/context/context.store';
import { DualUnitComponent } from './dual-unit-card';
import { ItemUnitsComponent } from './units-card';
import { RecipeCardComponent } from './recipe-card';
import { VariantsCardComponent } from './variants-card';
import { AccessoriesCardComponent } from './accessories-card';
import { ItemBuyingTabComponent } from './item-buying-tab';
import { ItemStockTabComponent, stockTotals } from './item-stock-tab';
import { PriceCheckComponent } from './price-check';
import { RecipeApi, recipeKind } from './recipe.api';

/** The kinds of item in a restaurant's words. */
const FOOD_KINDS: Record<string, string> = {
  combo: 'Dish (cooked to order from its recipe)',
  material: 'Ingredient (you buy it and cook with it)',
  stockable: 'Ready item (you buy it and sell it as it is)',
};
const FOOD_HINTS: Record<string, string> = {
  combo: 'Like a burger or karahi. Next you add its recipe, and the recipe gives its cost.',
  material: 'Like flour, chicken or oil. You do not sell it, so there is no sale price.',
  stockable: 'Like a bottled drink. It has a cost and a sale price.',
};

/** Validates values against the schema. Returns messages keyed by field. */
export function validateItem(
  schema: ItemFormSchema,
  values: ItemValues,
  editing = false,
  unused: string[] = [],
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const section of schema.sections) {
    for (const f of section.fields) {
      if ((editing && f.createOnly) || unused.includes(f.key)) continue;
      const v = values[f.key];
      if (f.required && (v === undefined || v === null || v === ''))
        errors[f.key] = `${f.label} is required.`;
    }
  }
  return errors;
}

/**
 * Item form with progressive disclosure. A new item shows only name, barcode, unit, cost price,
 * sale price and category. For an existing item the server says which sections to show
 * (GET /inventory/items/{id}/form-schema), and advanced options are switched on one at a time.
 */
@Component({
  selector: 'erp-item-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CustomFieldsCardComponent,
    NgTemplateOutlet,
    RouterLink,
    BadgeComponent,
    DialogComponent,
    EmptyStateComponent,
    FormActionsComponent,
    FormSectionComponent,
    TabsComponent,
    ItemBuyingTabComponent,
    ItemStockTabComponent,
    PriceCheckComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
    RecipeCardComponent,
    VariantsCardComponent,
    AccessoriesCardComponent,
    CostingCardComponent,
    PharmaCardComponent,
    ItemUnitsComponent,
    DualUnitComponent,
    BrandBarcodesCardComponent,
  ],
  template: `
    <erp-page-header [title]="id() ? (detail()?.name ?? 'Item') : 'New item'" [subtitle]="subtitle()" back="/items" backLabel="Items">
      @if (detail(); as it) {
        <erp-badge header-badge [tone]="it.deleted_at ? 'danger' : it.status === 'active' ? 'success' : 'warning'">{{ it.deleted_at ? 'Deleted' : statusLabel(it.status) }}</erp-badge>
      }
      @if (detail(); as it) {
        @if (it.deleted_at) {
          @if (canDelete) {<button erp-button variant="primary" type="button" data-restore [loading]="removing()" (click)="restore()">Restore item</button>}
        } @else {
          @if (canStory) {<a erp-button [routerLink]="['/items', id(), 'story']">Story</a>}
          <button erp-button type="button" data-check-price (click)="priceOpen.set(true)">Check price</button>
          <a erp-button routerLink="/inventory/shelf-labels" [queryParams]="{ q: it.code }">Print labels</a>
          @if (canDelete) {<button erp-button variant="danger" type="button" data-delete (click)="deleteOpen.set(true)">Delete</button>}
        }
      }
    </erp-page-header>

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!schema()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {
      @if (detail(); as it) {
        <div class="kpis" data-item-kpis>
          @if (hasStock()) {
            <div [class.bad]="low()"><b>{{ onHand() }}</b><span>On hand{{ low() ? ', below the reorder level' : '' }}</span></div>
            <div><b>{{ stockValue() }}</b><span>Stock value</span></div>
          }
          @if (it.is_sold !== false) {<div><b>{{ money(it.sale_price) }}</b><span>Sale price per {{ it.base_uom }}</span></div>}
          @if (it.item_type !== 'combo') {
            <div><b>{{ money(it.last_cost) }}</b><span>Last cost per {{ it.base_uom }}</span></div>
            @if (it.is_sold !== false) {<div><b>{{ margin() }}</b><span>Margin</span></div>}
          } @else if (dishCost(); as cost) {
            <div><b>{{ money(cost) }}</b><span>Cost of its recipe today</span></div>
            <div><b>{{ dishMargin() }}</b><span>Margin</span></div>
          }
        </div>
        <erp-tabs [tabs]="tabs()" [active]="current()" (activeChange)="go($event)" />
      }

      <form class="doc-stack" [class.tabbed]="!!id()" (submit)="$event.preventDefault(); save()" novalidate>
        @if (saveError(); as p) {
          <div class="note note-danger" role="alert">
            <strong>{{ p.title }}</strong>
            @if (p.detail) {<span>{{ p.detail }}</span>}
            @if (p.fix) {<span>{{ p.fix }}</span>}
          </div>
        }

        @switch (current()) {
          @case ('details') {
            <erp-card>
              @for (g of groups(); track g.title) {
                <erp-form-section [title]="g.title" [help]="g.help">
                  @if (g.title === (food() ? 'Item' : 'Stock') && !id()) {<ng-container [ngTemplateOutlet]="kind" />}
                  @for (f of g.fields; track f.key) {
                    <ng-container [ngTemplateOutlet]="field" [ngTemplateOutletContext]="{ $implicit: f }" />
                  }
                  @if (g.title === 'Item' && id()) {
                    <erp-form-field label="Status" hint="A blocked or discontinued item cannot be bought or sold.">
                      <erp-select [options]="itemStates" [value]="text({ key: 'status', label: '', type: 'select' }) || detail()!.status" (valueChange)="set('status', $event)" ariaLabel="Status" />
                    </erp-form-field>
                    @if (stockItem()) {
                      <erp-form-field label="Do you sell it?" [hint]="sold() ? 'It is offered at the till.' : 'You only buy and use it. The till does not show it, and it needs no sale price.'">
                        <erp-select [options]="soldOptions()" [value]="sold() ? 'yes' : 'no'" (valueChange)="set('is_sold', $event !== 'no')" ariaLabel="Do you sell it?" />
                      </erp-form-field>
                    }
                  }
                </erp-form-section>
              }
              @if (!id()) {
                <details class="more">
                  <summary>More details</summary>
                  <erp-form-section title="Code" help="Your own number for the item.">
                    <erp-form-field label="Code" hint="Empty = the next number is given."><erp-input [value]="text({ key: 'code', label: '', type: 'text' })" (valueChange)="set('code', $event)" ariaLabel="Code" /></erp-form-field>
                  </erp-form-section>
                </details>
              }
            </erp-card>
            <erp-form-actions>
              @if (!id()) {<span form-info>Batches, expiry, serial numbers, more units and recipes can be switched on after the item is saved.</span>}
              <a erp-button routerLink="/items">Cancel</a>
              <button erp-button variant="primary" type="submit" [disabled]="!!detail()?.deleted_at || (!!id() && !canEdit)" [loading]="saving()">{{ id() ? 'Save changes' : 'Create item' }} <kbd>Ctrl S</kbd></button>
            </erp-form-actions>
            @if (detail(); as it) {
              <erp-custom-fields entity="item" [path]="'/inventory/items/' + it.id" [version]="it.version" [custom]="it.custom" (saved)="itemChanged($any($event))" />
              @if (pharmacy()) {<erp-pharma-card [itemId]="id()" />}
              <erp-item-accessories [itemId]="id()" />
            }
          }
          @case ('units') {
            @if (detail(); as it) {
              @for (section of sections(); track section.id) {
                @if (section.id === 'multi_unit') {
                  <erp-card [title]="section.title" [subtitle]="section.note ?? ''"><erp-item-units [item]="it" (changed)="itemChanged($event)" /></erp-card>
                } @else if (section.id === 'dual_unit') {
                  <erp-card [title]="section.title" [subtitle]="section.note ?? ''"><erp-dual-unit [item]="it" (changed)="featureSaved($event)" /></erp-card>
                }
              }
              @if (!it.features?.['multi_unit'] && hasStock()) {
                <erp-card>
                  <erp-empty-state title="One unit" [message]="'This item is bought and sold in ' + it.base_uom + '. Add a bag, carton or box to buy in one unit and sell in another.'">
                    @if (canEdit) {<button erp-button type="button" data-more-units [loading]="toggling() === 'multi_unit'" (click)="switchOn('multi_unit')">Add another unit</button>}
                  </erp-empty-state>
                </erp-card>
              }
              <erp-item-brand-barcodes [item]="it" (changed)="itemChanged($event)" />
            }
          }
          @case ('stock') {
            @if (detail(); as it) {<erp-item-stock-tab [item]="it" (changed)="loadStock()" />}
          }
          @case ('buying') {
            @if (detail(); as it) {<erp-item-buying-tab [item]="it" (changed)="reread()" />}
          }
          @case ('recipe') {
            @if (recipeItem(); as it) {<erp-recipe-card [item]="it" (saved)="priceDish()" />}
          }
          @case ('variants') {
            @if (variantItem(); as it) {<erp-item-variants [item]="it" (changed)="itemChanged($event)" />}
          }
          @case ('options') {
            @if (dualSetup() && detail(); as it) {
              <erp-card title="Count and weight" [subtitle]="dualText">
                <erp-dual-unit [item]="it" (changed)="featureSaved($event)" (cancelled)="dualSetup.set(false)" />
              </erp-card>
            }
            @if (schema()!.available_features.length) {
              <erp-card title="Advanced options" subtitle="Off by default. Switch on only what this item needs." [flush]="true">
                <ul class="features">
                  @for (f of schema()!.available_features; track f.key) {
                    <li>
                      <label>
                        <input type="checkbox" [checked]="f.enabled" [disabled]="toggling() === f.key" (change)="toggleFeature(f.key, $any($event.target))" />
                        <span><strong>{{ f.label }}</strong><span class="muted">{{ f.enabled && noteOf(f.key) ? noteOf(f.key) : f.description }}</span></span>
                      </label>
                    </li>
                  }
                </ul>
              </erp-card>
            }
            @if (stockItem(); as it) {<erp-costing-card [item]="it" (changed)="itemChanged($event)" />}
          }
        }
      </form>

      @if (detail(); as it) {
        <erp-price-check [item]="it" [(visible)]="priceOpen" />
        <erp-dialog title="Delete this item?" [(visible)]="deleteOpen">
          <p>{{ it.name }} disappears from lists and can no longer be bought or sold. Its past documents stay. You can restore it from Items, status Deleted.</p>
          <div dialog-footer>
            <button erp-button type="button" (click)="deleteOpen.set(false)">Keep it</button>
            <button erp-button variant="danger" type="button" data-confirm-delete [loading]="removing()" (click)="remove()">Delete item</button>
          </div>
        </erp-dialog>
      }
    }

    <ng-template #kind>
      <erp-form-field label="This item is a" [hint]="kindHint()">
        <erp-select [options]="itemTypes()" [value]="text({ key: 'item_type', label: '', type: 'select' }) || 'stockable'" (valueChange)="set('item_type', $event)" ariaLabel="Kind of item" />
      </erp-form-field>
    </ng-template>
    <ng-template #field let-f>
      <erp-form-field
        [label]="f.label"
        [required]="!!f.required && !locked(f)"
        [hint]="locked(f) ? 'Set when the item was created.' : (f.hint ?? '')"
        [error]="errors()[f.key]"
      >
        @switch (f.type) {
          @case ('decimal') {
            <erp-decimal-input [value]="text(f)" (valueChange)="set(f.key, $event)" [precision]="f.precision ?? 2" [disabled]="locked(f)" [invalid]="!!errors()[f.key]" [ariaLabel]="f.label" />
          }
          @case ('select') {
            <erp-select [options]="f.options ?? []" [value]="text(f) || null" (valueChange)="set(f.key, $event)" [disabled]="locked(f)" [invalid]="!!errors()[f.key]" [clearable]="!f.required" [ariaLabel]="f.label" />
          }
          @case ('bool') {
            <input type="checkbox" [checked]="values()[f.key] === true" [disabled]="locked(f)" (change)="set(f.key, $any($event.target).checked)" [attr.aria-label]="f.label" />
          }
          @default {
            <erp-input [value]="text(f)" (valueChange)="set(f.key, $event)" [disabled]="locked(f)" [invalid]="!!errors()[f.key]" [ariaLabel]="f.label" />
          }
        }
      </erp-form-field>
    </ng-template>
  `,
  styles: `
    .tabbed {
      margin-block-start: var(--sp-4);
    }
    .more > summary {
      padding: var(--sp-3) 0;
      font-weight: 550;
      cursor: pointer;
    }
    .features {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .features li {
      border-block-end: 1px solid var(--border);
    }
    .features li:last-child {
      border: 0;
    }
    .features label {
      display: flex;
      gap: var(--sp-3);
      align-items: center;
      padding: 12px 18px;
      cursor: pointer;
    }
    .features label > span {
      display: grid;
      gap: 2px;
    }
    .features .muted {
      font-size: 13px;
    }
    kbd {
      font-family: inherit;
      font-size: 11px;
      opacity: 0.8;
    }
  `,
})
export class ItemFormPage {
  private readonly api = inject(ItemsApi);
  private readonly lookups = inject(LookupApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly context = inject(ContextStore);
  private readonly recipes = inject(RecipeApi);
  private readonly auth = inject(AuthStore);

  /** Route param; empty for a new item. */
  readonly id = input<string>('');
  /** ?kind= of a new item: the restaurant's "Add your menu" step asks for a dish (combo). */
  readonly kind = input<string>();
  /** ?tab= : which part of an existing item is open. */
  readonly tab = input<string>('');

  protected readonly schema = signal<ItemFormSchema | null>(null);
  protected readonly values = signal<ItemValues>({});
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly saving = signal(false);
  protected readonly toggling = signal<string | null>(null);
  protected readonly editing = computed(() => !!this.id());
  /** Pharmacy companies keep drug details on each item (ADR-0048). */
  protected readonly pharmacy = computed(() => this.context.industry() === 'pharmacy');
  protected readonly detail = signal<ItemDetail | null>(null);
  /** Count and weight need a second unit before they can be switched on: this opens their setup. */
  protected readonly dualSetup = signal(false);
  protected readonly dualText = SECTION_TEXT['dual_unit'];
  protected readonly food = computed(() => this.context.industry() === 'restaurant');
  /** A restaurant's dish is a combo: it takes its ingredients out of stock when it is sold (ADR-0015). */
  protected readonly itemTypes = computed(() => (this.food() ? ITEM_TYPES.map((t) => ({ ...t, label: FOOD_KINDS[t.value] ?? t.label })) : ITEM_TYPES));
  protected readonly kindHint = computed(() =>
    this.food()
      ? (FOOD_HINTS[this.newKind()] ?? '')
      : 'Most items are stock items. A kit is put together from parts; a combo sells parts together.',
  );
  private readonly newKind = computed(() => String(this.values()['item_type'] || 'stockable'));
  protected readonly sold = computed(() => this.values()['is_sold'] !== false);
  protected readonly soldOptions = computed(() => [
    { value: 'yes', label: 'Yes' },
    { value: 'no', label: this.food() ? 'No, it is an ingredient' : 'No, it is a material' },
  ]);
  /** Fields this kind of item has no use for: not shown and not asked for. */
  private readonly unused = computed(() => (this.id() ? unusedFields(this.detail()?.item_type ?? '', this.sold()) : unusedFields(this.newKind())));
  protected readonly itemStates = ['active', 'blocked', 'discontinued'].map((s) => ({ value: s, label: statusLabel(s) }));
  protected readonly statusLabel = statusLabel;
  protected readonly money = moneyOrDash;
  protected readonly canEdit = this.auth.can('inventory.item.edit');
  protected readonly canDelete = this.auth.can('inventory.item.delete');
  protected readonly canStory = this.auth.can('reports.inventory.view');

  /** The basic fields of the form in their groups. */
  protected readonly groups = computed(() => {
    const unused = this.unused();
    const fields = (this.schema()?.sections.find((x) => x.id === 'basic')?.fields ?? []).filter((f) => !unused.includes(f.key));
    // A saved item's cost is in the figures above and its barcodes have their own tab.
    return groupFields(this.id() ? fields.filter((f) => f.key !== 'barcode' && f.key !== 'cost_price') : fields);
  });
  protected readonly sections = computed(() => this.schema()?.sections.filter((x) => x.id !== 'basic') ?? []);
  protected readonly subtitle = computed(() => {
    const d = this.detail();
    if (!this.id()) return this.newKind() === MATERIAL ? 'Only the name and unit are needed.' : 'Only the name, unit and sale price are needed.';
    if (!d) return '';
    const cat = this.options.categories.find((c) => c.value === d.category_id)?.label;
    return [d.code, kindName(d, this.food()) || statusLabel(d.item_type), cat].filter(Boolean).join(' · ');
  });
  /** A combo has no cost of its own: its recipe at today's stock cost (empty without a recipe). */
  protected readonly dishCost = signal('');
  protected readonly dishMargin = computed(() => {
    const d = this.detail();
    return d && dec(d.sale_price).gt(0) ? `${percent(sub(d.sale_price, this.dishCost()), d.sale_price, 1)}%` : HIDDEN;
  });
  private readonly dishShown = effect(() => {
    this.detail();
    untracked(() => this.priceDish());
  });
  protected priceDish(): void {
    const d = this.detail();
    this.dishCost.set('');
    if (d?.item_type !== 'combo' || !this.auth.can('mfg.costing.view')) return;
    this.recipes.dishCost(d.id).subscribe({ next: (c) => this.dishCost.set(c), error: () => undefined });
  }
  /** Services and combos have no stock of their own. */
  protected readonly hasStock = computed(() => !!this.detail() && !['service', 'combo'].includes(this.detail()!.item_type));
  protected readonly tabs = computed(() => [
    { id: 'details', label: 'Details' },
    { id: 'units', label: 'Units and barcodes' },
    ...(this.variantItem() ? [{ id: 'variants', label: 'Sizes and colours' }] : []),
    ...(this.recipeItem() ? [{ id: 'recipe', label: this.detail()!.item_type === 'combo' ? 'What is in it' : 'Parts' }] : []),
    ...(this.hasStock() ? [{ id: 'stock', label: 'Stock' }, { id: 'buying', label: 'Buying' }] : []),
    { id: 'options', label: 'Options and costing' },
  ]);
  /** The open tab; an unknown one, or one this item does not have, is Details. */
  protected readonly current = computed(() => (this.id() && this.tabs().some((t) => t.id === this.tab()) ? this.tab() : 'details'));

  private readonly stock = signal<StockDetailRow[] | null>(null);
  protected readonly onHand = computed(() => (this.stock() ? formatQty(stockTotals(this.stock()!).qty, 3, this.detail()?.base_uom) : HIDDEN));
  protected readonly stockValue = computed(() => {
    const t = this.stock() ? stockTotals(this.stock()!) : null;
    return !t || (dec(t.value).eq(0) && !dec(t.qty).eq(0)) ? HIDDEN : formatMoney(t.value);
  });
  protected readonly low = computed(() => {
    const level = this.detail()?.reorder_level;
    return !!this.stock() && !!level && dec(level).gt(0) && dec(stockTotals(this.stock()!).qty).lte(dec(level));
  });
  protected readonly margin = computed(() => {
    const d = this.detail();
    return d && dec(d.sale_price).gt(0) && dec(d.last_cost).gt(0) ? `${percent(sub(d.sale_price, d.last_cost), d.sale_price, 1)}%` : HIDDEN;
  });
  protected readonly priceOpen = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly removing = signal(false);

  /** Items that hold stock have a cost method; combos and services do not. */
  protected readonly stockItem = computed(() => {
    const d = this.detail();
    return d && (d.item_type === 'stockable' || d.item_type === 'stock' || d.item_type === 'kit')
      ? d
      : null;
  });
  /** An item with sizes and colours switched on (not itself a variant) lists and makes its variants. */
  protected readonly variantItem = computed(() => {
    const d = this.detail();
    return d && d.features?.['variants'] && !d.template_id ? d : null;
  });
  protected readonly recipeItem = computed(() => {
    const d = this.detail();
    // Kits and combos, and any item made from other items (the recipe section switched on, X8).
    return d && (recipeKind(d.item_type) || d.features?.['recipe']) ? d : null;
  });
  private version = 0;
  private options: {
    units: { value: string; label: string }[];
    categories: { value: string; label: string }[];
  } = { units: [], categories: [] };

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Save the item', handler: () => this.save() },
    ]);
    // The page stays when one item leads to another (a new item opens on its own page).
    effect(() => {
      this.id();
      untracked(() => this.load());
    });
  }

  protected go(tab: string): void {
    void this.router.navigate([], { queryParams: { tab: tab === 'details' ? null : tab }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  protected noteOf(key: string): string {
    return SECTION_TEXT[key] ?? '';
  }

  protected loadStock(): void {
    const id = this.id();
    if (!id || !this.hasStock() || this.detail()?.deleted_at) return;
    this.api.stockDetail(id).subscribe({ next: (r) => this.stock.set(r), error: () => this.stock.set(null) });
  }

  /** Something outside the form moved the item's version on. */
  protected reread(): void {
    this.api.get(this.id()).subscribe({ next: (it) => this.itemChanged(it), error: () => undefined });
  }

  protected remove(): void {
    this.removing.set(true);
    this.api.remove(this.id(), this.version).subscribe({
      next: () => {
        this.toast.success('Item deleted', this.detail()?.name);
        void this.router.navigateByUrl('/items');
      },
      error: (e: unknown) => {
        this.removing.set(false);
        this.deleteOpen.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }

  protected restore(): void {
    this.removing.set(true);
    this.api.restore(this.id()).subscribe({
      next: () => {
        this.removing.set(false);
        this.toast.success('Item restored');
        this.load();
      },
      error: (e: unknown) => {
        this.removing.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }

  protected load(): void {
    this.loadError.set(null);
    this.schema.set(null);
    this.detail.set(null);
    this.stock.set(null);
    this.saveError.set(null);
    this.saving.set(false);
    this.removing.set(false);
    const id = this.id();
    forkJoin([this.lookups.uoms(), this.lookups.categories()])
      .pipe(
        switchMap(([uoms, cats]) => {
          this.options = {
            units: uoms.map((u) => ({
              value: u.code,
              label: u.name ? `${u.name} (${u.code})` : u.code,
            })),
            categories: cats.map((c) => ({ value: c.id, label: c.name })),
          };
          if (!id) {
            const kind = this.kind();
            this.values.set({ item_type: kind && ITEM_TYPES.some((t) => t.value === kind) ? kind : this.context.company()?.default_item_type || 'stockable' });
            return of(simpleItemSchema(this.options.units, this.options.categories));
          }
          return this.api.get(id).pipe(
            switchMap((item) => {
              this.accept(item);
              return this.schemaFor(item);
            }),
          );
        }),
      )
      .subscribe({
        next: (s) => {
          this.schema.set(s);
          this.loadStock();
        },
        error: (e: unknown) => this.loadError.set(toProblem(e)),
      });
  }

  private accept(item: ItemDetail): void {
    this.detail.set(item);
    this.version = item.version;
    this.values.set(valuesOf(item));
  }

  private schemaFor(item: ItemDetail): Observable<ItemFormSchema> {
    return this.api
      .formSchema(item.id)
      .pipe(
        map((wire) =>
          toFormSchema(wire, this.options.units, this.options.categories, item.features,
            SHELF_LIFE_INDUSTRIES.includes(this.context.industry()) || item.shelf_life_days ? ['shelf_life_days'] : []),
        ),
      );
  }

  /** Create-only fields (unit, opening cost, barcode) are shown but locked on an existing item. */
  protected locked(f: FormField): boolean {
    return this.editing() && !!f.createOnly;
  }

  protected text(f: FormField): string {
    const v = this.values()[f.key];
    return typeof v === 'string' ? v : '';
  }

  protected set(key: string, value: string | boolean | null): void {
    this.values.update((v) => ({ ...v, [key]: value }));
    if (this.errors()[key]) this.errors.update(({ [key]: _, ...rest }) => rest);
  }

  /** A card saved something on the item (a unit, its costing): keep its version so Save does not conflict. */
  protected itemChanged(item: ItemDetail): void {
    this.detail.set(item);
    this.version = item.version;
  }

  /** A feature was switched on from its own card: take the item and show the sections the server now shows. */
  protected featureSaved(item: ItemDetail): void {
    this.itemChanged(item);
    this.dualSetup.set(false);
    this.schemaFor(item).subscribe({
      next: (s) => this.schema.set(s),
      error: (e: unknown) => this.toast.problem(toProblem(e)),
    });
  }

  /** Switches an advanced section on or off, then reloads the sections the server shows. */
  protected toggleFeature(key: string, box: HTMLInputElement): void {
    const id = this.id();
    const on = box.checked;
    if (!id || this.toggling()) return;
    if (key === 'dual_unit' && on) {
      // The server needs the second unit and the usual conversion first: ask for them in a card.
      box.checked = false;
      this.dualSetup.set(true);
      return;
    }
    this.toggling.set(key);
    this.api
      .setFeature(id, key, on)
      .pipe(
        switchMap((item) => {
          this.version = item.version;
          this.detail.set(item);
          return this.schemaFor(item);
        }),
      )
      .subscribe({
        next: (s) => {
          this.schema.set(s);
          this.toggling.set(null);
        },
        error: (e: unknown) => {
          this.toggling.set(null);
          box.checked = !on; // the server refused: show the option as it really is
          this.toast.problem(toProblem(e));
        },
      });
  }

  protected switchOn(key: string): void {
    const box = document.createElement('input');
    box.checked = true;
    this.toggleFeature(key, box);
  }

  protected save(): void {
    const schema = this.schema();
    if (!schema || this.saving()) return;
    const id = this.id();
    const errors = validateItem(schema, this.values(), !!id, this.unused());
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning('Some fields need attention', Object.values(errors)[0]);
      return;
    }
    this.saving.set(true);
    const req = id
      ? this.api.update(id, patchRequest(this.version, this.values(), this.detail()))
      : this.api.create(createRequest(this.values()));
    req.subscribe({
      next: (item) => {
        if (id) {
          this.saving.set(false);
          this.accept(item);
          this.toast.success('Item saved');
          return;
        }
        // A new kit or combo is not usable until it has parts: open them.
        const parts = recipeKind(item.item_type);
        this.toast.success('Item created', `${item.name} · ${item.code}${parts ? '. Add its parts.' : ''}`);
        void this.router.navigate(['/items', item.id], parts ? { queryParams: { tab: 'recipe' } } : {});
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        this.saveError.set(p);
        this.errors.set(fieldErrors(p));
        this.saving.set(false);
      },
    });
  }
}
