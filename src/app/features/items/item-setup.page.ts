import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { Category, LookupApi } from '../../shared/data/lookup.api';
import {
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
  TabsComponent,
} from '../../shared/ui';
import { clean } from '../../shared/util/body';
import { loadState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { COST_METHOD_LABELS } from './costing-card';

/** GET /inventory/categories row. */
export interface CategoryRow extends Category {
  parent_id: string | null;
  path: string;
  code: string;
  valuation_method: string | null;
  version: number;
}

interface Brand {
  id: string;
  name: string;
}

interface Attribute {
  id: string;
  code: string;
  name: string;
  values: string[] | null;
}

/** PUT /inventory/scale-barcode-formats: what the labels of a weighing scale mean. */
export interface ScaleFormat {
  name?: string;
  prefix: string;
  item_digits: number;
  value_digits: number;
  value_kind: string;
  decimals: number;
  has_check_digit: boolean;
}

/** Categories in tree order, each with how deep it sits and its full name. */
export function categoryTree(all: CategoryRow[]): (CategoryRow & { depth: number; full: string })[] {
  const ids = new Set(all.map((c) => c.id));
  const walk = (parent: string | null, depth: number, prefix: string): (CategoryRow & { depth: number; full: string })[] =>
    all
      .filter((c) => (parent === null ? !c.parent_id || !ids.has(c.parent_id) : c.parent_id === parent))
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap((c) => [{ ...c, depth, full: prefix + c.name }, ...walk(c.id, depth + 1, `${prefix}${c.name} / `)]);
  return walk(null, 0, '');
}

/** The category and everything below it: none of them may become its parent. */
export function branchOf(all: CategoryRow[], id: string): Set<string> {
  const out = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of all) if (c.parent_id && out.has(c.parent_id) && !out.has(c.id)) grew = !!out.add(c.id);
  }
  return out;
}

/** An example label of a scale format, digits marked by what they mean: 21 00123 01250 C. */
export function scaleExample(f: ScaleFormat): string {
  const value = '1250'.padStart(f.value_digits, '0').slice(-f.value_digits);
  return [f.prefix, '123'.padStart(f.item_digits, '0').slice(-f.item_digits), value, f.has_check_digit ? 'C' : ''].filter(Boolean).join(' ');
}

const TABS = [
  { id: 'categories', label: 'Categories' },
  { id: 'brands', label: 'Brands' },
  { id: 'attributes', label: 'Sizes and colours' },
  { id: 'scales', label: 'Scale labels' },
];

/** Stock → Categories and brands: the lists behind the item form. */
@Component({
  selector: 'erp-item-setup-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    IconComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    TabsComponent,
  ],
  template: `
    <erp-page-header title="Categories and brands" subtitle="The lists you choose from when you add an item" back="/items" backLabel="Items">
      @if (current() === 'categories' && canAdd) {<button erp-button variant="primary" type="button" data-new-category (click)="editCategory(null)"><erp-icon name="plus" [size]="16" />New category</button>}
      @if (current() === 'brands' && canItem) {<button erp-button variant="primary" type="button" data-new-brand (click)="openBrand()"><erp-icon name="plus" [size]="16" />New brand</button>}
    </erp-page-header>
    <erp-tabs [tabs]="tabs" [active]="current()" (activeChange)="go($event)" />

    <div class="body">
      @switch (current()) {
        @case ('categories') {
          <erp-card [flush]="true">
            @if (cats.error(); as e) {
              <erp-error-state [problem]="e" (retry)="loadCategories()" />
            } @else if (!cats.data()) {
              <div class="pad"><erp-skeleton [lines]="5" height="24px" /></div>
            } @else if (!tree().length) {
              <erp-empty-state title="No categories yet" message="Group items such as Grocery or Electronics; reports and price lists use the groups." />
            } @else {
              <div class="scroll">
                <table class="erp-table" data-categories>
                  <thead><tr><th>Category</th><th>Code</th><th>Cost method</th><th></th></tr></thead>
                  <tbody>
                    @for (c of tree(); track c.id) {
                      <tr>
                        <td [style.padding-inline-start.px]="16 + c.depth * 22">{{ c.name }}</td>
                        <td class="muted">{{ c.code }}</td>
                        <td>{{ c.valuation_method ? methods[c.valuation_method] : 'Company setting' }}</td>
                        <td class="acts">
                          @if (canEdit) {<button erp-button size="sm" type="button" (click)="editCategory(c)">Edit</button>}
                          @if (canDelete) {<button erp-button size="sm" variant="ghost" type="button" (click)="ask('category', c.id, c.name, c.version)">Delete</button>}
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </erp-card>
        }
        @case ('brands') {
          <erp-card [flush]="true">
            @if (brands.error(); as e) {
              <erp-error-state [problem]="e" (retry)="loadBrands()" />
            } @else if (!brands.data()) {
              <div class="pad"><erp-skeleton [lines]="5" height="24px" /></div>
            } @else if (!brands.data()!.length) {
              <erp-empty-state title="No brands yet" message="Add the makes you sell, then choose one on each item." />
            } @else {
              <ul class="rows" data-brands>
                @for (b of brands.data(); track b.id) {
                  <li><span>{{ b.name }}</span>@if (canItem) {<button class="last" erp-button size="sm" variant="ghost" type="button" (click)="ask('brand', b.id, b.name)">Delete</button>}</li>
                }
              </ul>
            }
          </erp-card>
        }
        @case ('attributes') {
          <erp-card subtitle="" [flush]="true">
            @if (attrs.error(); as e) {
              <erp-error-state [problem]="e" (retry)="loadAttributes()" />
            } @else if (!attrs.data()) {
              <div class="pad"><erp-skeleton [lines]="3" height="24px" /></div>
            } @else if (!attrs.data()!.length) {
              <erp-empty-state title="No sizes or colours yet" message="They are added when you make the sizes and colours of an item: open the item, Options and costing, then switch on Sizes and colours." />
            } @else {
              <ul class="rows">
                @for (a of attrs.data(); track a.id) {
                  <li><strong class="aname">{{ a.name }}</strong><span>{{ (a.values ?? []).join(', ') }}</span></li>
                }
              </ul>
            }
          </erp-card>
        }
        @case ('scales') {
          <erp-card title="Labels printed by a weighing scale" subtitle="The till reads the item and its weight or price from one barcode">
            <erp-problem-note [problem]="submit.problem()" />
            <div class="grid">
              <erp-form-field label="Starts with" [required]="true" hint="The digits every label of this scale begins with." [error]="submit.errors()['prefix']"><erp-input [(value)]="prefix" ariaLabel="Label prefix" /></erp-form-field>
              <erp-form-field label="Name"><erp-input [(value)]="scaleName" ariaLabel="Scale name" placeholder="Meat counter" /></erp-form-field>
              <erp-form-field label="Item code digits"><erp-decimal-input [(value)]="itemDigits" [precision]="0" ariaLabel="Item code digits" /></erp-form-field>
              <erp-form-field label="Then comes"><erp-select [options]="kinds" [(value)]="valueKind" ariaLabel="Value on the label" /></erp-form-field>
              <erp-form-field label="Its digits"><erp-decimal-input [(value)]="valueDigits" [precision]="0" ariaLabel="Value digits" /></erp-form-field>
              <erp-form-field label="Of which decimals"><erp-decimal-input [(value)]="decimals" [precision]="0" ariaLabel="Value decimals" /></erp-form-field>
            </div>
            <label class="chk"><input type="checkbox" [checked]="checkDigit()" (change)="checkDigit.set($any($event.target).checked)" /> The last digit is a check digit</label>
            <p class="muted">Example: <strong class="mono">{{ example() }}</strong></p>
            <p class="muted">Saving a format with the same first digits replaces it. The saved formats cannot be listed here yet.</p>
            @if (canItem) {<button erp-button variant="primary" type="button" data-save-scale [loading]="submit.saving()" (click)="saveScale()">Save label format</button>}
          </erp-card>
        }
      }
    </div>

    <erp-dialog [title]="editing() ? 'Edit category' : 'New category'" [(visible)]="catOpen" [side]="true" width="420px">
      <div class="fields">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Name" [required]="true" [error]="submit.errors()['name']"><erp-input [(value)]="name" ariaLabel="Category name" (enter)="saveCategory()" /></erp-form-field>
        <erp-form-field label="Inside"><erp-select [options]="parents()" [(value)]="parent" [clearable]="true" placeholder="Top level" ariaLabel="Parent category" /></erp-form-field>
        <erp-form-field label="Code" hint="Empty = made from the name."><erp-input [(value)]="code" ariaLabel="Category code" /></erp-form-field>
        <erp-form-field label="Cost method" hint="How items of this category take their cost when they have no method of their own."><erp-select [options]="methodOptions" [(value)]="method" ariaLabel="Category cost method" /></erp-form-field>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="catOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-category [loading]="submit.saving()" (click)="saveCategory()">Save category</button>
      </div>
    </erp-dialog>

    <erp-dialog title="New brand" [(visible)]="brandOpen" [side]="true" width="420px">
      <div class="fields">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Name" [required]="true" [error]="submit.errors()['name']"><erp-input [(value)]="name" ariaLabel="Brand name" (enter)="saveBrand()" /></erp-form-field>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="brandOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-brand [loading]="submit.saving()" (click)="saveBrand()">Save brand</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Delete ' + (doomed()?.name ?? '') + '?'" [(visible)]="deleteOpen">
      <erp-problem-note [problem]="submit.problem()" />
      <p>It can be deleted only while nothing uses it.</p>
      <div dialog-footer>
        <button erp-button type="button" (click)="deleteOpen.set(false)">Keep it</button>
        <button erp-button variant="danger" type="button" data-confirm-delete [loading]="submit.saving()" (click)="remove()">Delete</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .body {
      margin-block-start: var(--sp-4);
    }
    .pad {
      padding: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    .acts {
      text-align: end;
      white-space: nowrap;
    }
    .last {
      margin-inline-start: auto;
    }
    .aname {
      min-width: 120px;
    }
    .fields,
    .grid {
      display: grid;
      gap: var(--sp-4);
    }
    .grid {
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
      max-width: 760px;
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      margin-block-start: var(--sp-4);
    }
    .mono {
      font-variant-numeric: tabular-nums;
      letter-spacing: 0.06em;
    }
  `,
})
export class ItemSetupPage {
  private readonly api = inject(ApiClient);
  private readonly lookups = inject(LookupApi);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);

  readonly tab = input<string>('');
  protected readonly tabs = TABS;
  protected readonly current = computed(() => (TABS.some((t) => t.id === this.tab()) ? this.tab() : 'categories'));

  protected readonly canAdd = this.auth.can('inventory.category.create');
  protected readonly canEdit = this.auth.can('inventory.category.edit');
  protected readonly canDelete = this.auth.can('inventory.category.delete');
  protected readonly canItem = this.auth.can('inventory.item.edit');
  protected readonly methods = COST_METHOD_LABELS;
  protected readonly methodOptions = [{ value: '', label: 'Company setting' }, ...Object.entries(COST_METHOD_LABELS).map(([value, label]) => ({ value, label }))];

  protected readonly cats = loadState<CategoryRow[]>();
  protected readonly brands = loadState<Brand[]>();
  protected readonly attrs = loadState<Attribute[]>();
  protected readonly tree = computed(() => categoryTree(this.cats.data() ?? []));
  protected readonly submit = submitState();

  protected readonly editing = signal<CategoryRow | null>(null);
  protected readonly catOpen = signal(false);
  protected readonly brandOpen = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly doomed = signal<{ kind: 'category' | 'brand'; id: string; name: string; version?: number } | null>(null);
  protected readonly name = signal('');
  protected readonly code = signal('');
  protected readonly parent = signal<string | null>(null);
  protected readonly method = signal<string | null>('');
  protected readonly parents = computed(() => {
    const not = this.editing() ? branchOf(this.cats.data() ?? [], this.editing()!.id) : new Set<string>();
    return this.tree()
      .filter((c) => !not.has(c.id))
      .map((c) => ({ value: c.id, label: c.full }));
  });

  protected readonly kinds = [
    { value: 'weight', label: 'The weight' },
    { value: 'price', label: 'The price' },
  ];
  protected readonly prefix = signal('21');
  protected readonly scaleName = signal('');
  protected readonly itemDigits = signal('5');
  protected readonly valueDigits = signal('5');
  protected readonly decimals = signal('3');
  protected readonly valueKind = signal<string | null>('weight');
  protected readonly checkDigit = signal(true);
  private readonly scale = computed<ScaleFormat>(() => ({
    name: this.scaleName().trim() || undefined,
    prefix: this.prefix().trim(),
    item_digits: Number(this.itemDigits() || 0),
    value_digits: Number(this.valueDigits() || 0),
    value_kind: this.valueKind() ?? 'weight',
    decimals: Number(this.decimals() || 0),
    has_check_digit: this.checkDigit(),
  }));
  protected readonly example = computed(() => scaleExample(this.scale()));

  constructor() {
    this.loadCategories();
    this.loadBrands();
    this.loadAttributes();
  }

  protected go(tab: string): void {
    this.submit.reset();
    void this.router.navigate([], { queryParams: { tab: tab === 'categories' ? null : tab }, replaceUrl: true });
  }

  private all<T>(path: string) {
    return this.api.list<T>(path, { limit: 200 }, { silent: true });
  }

  protected loadCategories(): void {
    this.cats.run(this.pick(this.all<CategoryRow>('/inventory/categories')));
  }
  protected loadBrands(): void {
    this.brands.run(this.pick(this.all<Brand>('/inventory/brands')));
  }
  protected loadAttributes(): void {
    this.attrs.run(this.pick(this.all<Attribute>('/inventory/attributes')));
  }
  private pick = <T>(o: Observable<{ data: T[] }>): Observable<T[]> => o.pipe(map((p) => p.data));

  protected editCategory(c: CategoryRow | null): void {
    this.submit.reset();
    this.editing.set(c);
    this.name.set(c?.name ?? '');
    this.code.set(c?.code ?? '');
    this.parent.set(c?.parent_id ?? null);
    this.method.set(c?.valuation_method ?? '');
    this.catOpen.set(true);
  }

  protected saveCategory(): void {
    if (!this.submit.check(this.name().trim() ? {} : { name: 'Type a name.' })) return;
    const c = this.editing();
    const body = { name: this.name().trim(), code: this.code().trim() || undefined, valuation_method: this.method() || undefined, parent_id: this.parent() ?? undefined };
    this.submit.run(
      (key) =>
        c
          ? this.api.patch(`/inventory/categories/${c.id}`, { ...clean(body), version: c.version }, { silent: true })
          : this.api.post('/inventory/categories', clean(body), { silent: true, idempotencyKey: key }),
      () => {
        this.catOpen.set(false);
        this.toast.success('Category saved', body.name);
        this.lookups.reset();
        this.loadCategories();
      },
    );
  }

  protected openBrand(): void {
    this.submit.reset();
    this.name.set('');
    this.brandOpen.set(true);
  }

  protected saveBrand(): void {
    const name = this.name().trim();
    if (!this.submit.check(name ? {} : { name: 'Type a name.' })) return;
    this.submit.run(
      (key) => this.api.post('/inventory/brands', { name }, { silent: true, idempotencyKey: key }),
      () => {
        this.brandOpen.set(false);
        this.toast.success('Brand saved', name);
        this.loadBrands();
      },
    );
  }

  protected ask(kind: 'category' | 'brand', id: string, name: string, version?: number): void {
    this.submit.reset();
    this.doomed.set({ kind, id, name, version });
    this.deleteOpen.set(true);
  }

  protected remove(): void {
    const d = this.doomed();
    if (!d) return;
    this.submit.run(
      () => this.api.delete<void>(d.kind === 'brand' ? `/inventory/brands/${d.id}` : `/inventory/categories/${d.id}`, { silent: true }),
      () => {
        this.deleteOpen.set(false);
        this.toast.success(`${d.name} deleted`);
        if (d.kind === 'brand') this.loadBrands();
        else {
          this.lookups.reset();
          this.loadCategories();
        }
      },
    );
  }

  protected saveScale(): void {
    const f = this.scale();
    if (!this.submit.check(/^\d+$/.test(f.prefix) ? {} : { prefix: 'Type one or more digits.' })) return;
    this.submit.run(
      () => this.api.put('/inventory/scale-barcode-formats', clean({ ...f, company_id: this.ctx.companyId() ?? undefined }), { silent: true }),
      () => this.toast.success('Label format saved', `The till now reads labels that start with ${f.prefix}.`),
    );
  }
}
