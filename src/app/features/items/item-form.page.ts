import { CustomFieldsCardComponent } from '../../shared/data/custom-fields';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Observable, forkJoin, map, of, switchMap } from 'rxjs';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi } from '../../shared/data/lookup.api';
import {
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import {
  FormField,
  ITEM_TYPES,
  ItemDetail,
  ItemFormSchema,
  ItemValues,
  ItemsApi,
  SECTION_TEXT,
  createRequest,
  patchRequest,
  SHELF_LIFE_INDUSTRIES,
  simpleItemSchema,
  toFormSchema,
  valuesOf,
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
import { recipeKind } from './recipe.api';

/** Validates values against the schema. Returns messages keyed by field. */
export function validateItem(
  schema: ItemFormSchema,
  values: ItemValues,
  editing = false,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const section of schema.sections) {
    for (const f of section.fields) {
      if (editing && f.createOnly) continue;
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
    RouterLink,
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
    <erp-page-header
      [title]="id() ? 'Edit item' : 'New item'"
      subtitle="Only the basics are needed. Switch on advanced options when an item needs them."
    >
      @if (id()) {
        <a erp-button [routerLink]="['/items', id(), 'story']">Item Story</a>
      }
      <a erp-button routerLink="/items">Cancel</a>
      <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">
        Save <kbd>Ctrl S</kbd>
      </button>
    </erp-page-header>

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!schema()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {
      <form class="doc-stack" (submit)="$event.preventDefault(); save()" novalidate>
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
        @for (section of schema()!.sections; track section.id) {
          <erp-card [title]="section.title">
            @if (section.note) {
              <p class="muted">{{ section.note }}</p>
            }
            @if (detail(); as it) {
              @if (section.id === 'multi_unit') {
                <erp-item-units [item]="it" (changed)="itemChanged($event)" />
              } @else if (section.id === 'dual_unit') {
                <erp-dual-unit [item]="it" (changed)="featureSaved($event)" />
              }
            }
            @if (section.fields.length) {
              <div class="grid">
                @for (f of section.fields; track f.key) {
                  <erp-form-field
                    [label]="f.label"
                    [required]="!!f.required && !locked(f)"
                    [hint]="locked(f) ? 'Set when the item was created.' : (f.hint ?? '')"
                    [error]="errors()[f.key]"
                  >
                    @switch (f.type) {
                      @case ('decimal') {
                        <erp-decimal-input
                          [value]="text(f)"
                          (valueChange)="set(f.key, $event)"
                          [precision]="f.precision ?? 2"
                          [disabled]="locked(f)"
                          [invalid]="!!errors()[f.key]"
                          [ariaLabel]="f.label"
                        />
                      }
                      @case ('select') {
                        <erp-select
                          [options]="f.options ?? []"
                          [value]="text(f) || null"
                          (valueChange)="set(f.key, $event)"
                          [disabled]="locked(f)"
                          [invalid]="!!errors()[f.key]"
                          [clearable]="!f.required"
                          [ariaLabel]="f.label"
                        />
                      }
                      @case ('bool') {
                        <input
                          type="checkbox"
                          [checked]="values()[f.key] === true"
                          [disabled]="locked(f)"
                          (change)="set(f.key, $any($event.target).checked)"
                          [attr.aria-label]="f.label"
                        />
                      }
                      @default {
                        <erp-input
                          [value]="text(f)"
                          (valueChange)="set(f.key, $event)"
                          [disabled]="locked(f)"
                          [invalid]="!!errors()[f.key]"
                          [ariaLabel]="f.label"
                        />
                      }
                    }
                  </erp-form-field>
                }
              </div>
            }
          </erp-card>
        }

        @if (dualSetup() && detail(); as it) {
          <erp-card title="Count and weight">
            <p class="muted">{{ dualText }}</p>
            <erp-dual-unit
              [item]="it"
              (changed)="featureSaved($event)"
              (cancelled)="dualSetup.set(false)"
            />
          </erp-card>
        }

        @if (!id()) {
          <erp-card title="Kind of item">
            <div class="kind">
              <erp-form-field
                label="This item is a"
                hint="Most items are stock items. A kit is put together from parts; a combo sells parts together."
              >
                <erp-select
                  [options]="itemTypes"
                  [value]="text({ key: 'item_type', label: '', type: 'select' }) || 'stockable'"
                  (valueChange)="set('item_type', $event)"
                  ariaLabel="Kind of item"
                />
              </erp-form-field>
            </div>
          </erp-card>
        }

        @if (recipeItem(); as it) {
          <erp-recipe-card [item]="it" />
        }

        @if (variantItem(); as it) {
          <erp-item-variants [item]="it" (changed)="costingChanged($event)" />
        }

        @if (detail(); as it) {
          <erp-item-brand-barcodes [item]="it" (changed)="costingChanged($event)" />
        }

        @if (detail(); as it) {
          <erp-custom-fields entity="item" [path]="'/inventory/items/' + it.id" [version]="it.version" [custom]="it.custom" (saved)="costingChanged($any($event))" />
        }

        @if (id()) {
          <erp-item-accessories [itemId]="id()" />
        }

        @if (pharmacy() && id()) {
          <erp-pharma-card [itemId]="id()" />
        }

        @if (stockItem(); as it) {
          <erp-costing-card [item]="it" (changed)="costingChanged($event)" />
        }

        @if (schema()!.available_features.length) {
          <erp-card title="Advanced options">
            <p class="muted">Off by default. Switch one on and its section appears above.</p>
            <ul class="features">
              @for (f of schema()!.available_features; track f.key) {
                <li>
                  <label>
                    <input
                      type="checkbox"
                      [checked]="f.enabled"
                      [disabled]="toggling() === f.key"
                      (change)="toggleFeature(f.key, $any($event.target))"
                    />
                    <span
                      ><strong>{{ f.label }}</strong
                      ><br /><span class="muted">{{ f.description }}</span></span
                    >
                  </label>
                </li>
              }
            </ul>
          </erp-card>
        } @else if (!id()) {
          <p class="muted">
            Batches, expiry, serial numbers, more units and recipes can be switched on after the
            item is saved.
          </p>
        }
      </form>
    }
  `,
  styles: `
    form {
      max-width: 880px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
      gap: var(--sp-4);
    }
    .kind {
      max-width: 420px;
    }
    .features {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
      gap: var(--sp-3);
    }
    .features label {
      display: flex;
      gap: var(--sp-2);
      align-items: flex-start;
      cursor: pointer;
    }
    p.muted {
      margin: 0 0 var(--sp-3);
      font-size: 13px;
    }
  `,
})
export class ItemFormPage {
  private readonly api = inject(ItemsApi);
  private readonly lookups = inject(LookupApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly context = inject(ContextStore);

  /** Route param; empty for a new item. */
  readonly id = input<string>('');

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
  protected readonly itemTypes = ITEM_TYPES;
  /** A saved kit or combo shows its parts. */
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
    queueMicrotask(() => this.load());
  }

  protected load(): void {
    this.loadError.set(null);
    this.schema.set(null);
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
            this.values.set({ item_type: 'stockable' });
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
        next: (s) => this.schema.set(s),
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

  /** The costing card saved: keep its version so the main form saves on top of it. */
  protected costingChanged(item: ItemDetail): void {
    this.detail.set(item);
    this.version = item.version;
  }

  /** A section card saved something on the item (a unit): keep its version so Save does not conflict. */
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

  protected save(): void {
    const schema = this.schema();
    if (!schema || this.saving()) return;
    const id = this.id();
    const errors = validateItem(schema, this.values(), !!id);
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning('Some fields need attention', Object.values(errors)[0]);
      return;
    }
    this.saving.set(true);
    const req = id
      ? this.api.update(id, patchRequest(this.version, this.values()))
      : this.api.create(createRequest(this.values()));
    req.subscribe({
      next: (item) => {
        if (!id && recipeKind(item.item_type)) {
          // A new kit or combo is not usable until it has parts: open it on its page.
          this.toast.success('Item created', `${item.name} · ${item.code}. Add its parts below.`);
          void this.router.navigate(['/items', item.id]);
          return;
        }
        this.toast.success(
          id ? 'Item saved' : 'Item created',
          id ? undefined : `${item.name} · ${item.code}`,
        );
        void this.router.navigateByUrl('/items');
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
