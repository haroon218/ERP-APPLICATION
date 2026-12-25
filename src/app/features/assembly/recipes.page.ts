import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatQty } from '../../shared/util/decimal';
import { listState } from '../../shared/util/load';
import { RECIPE_KINDS, MakeApi, Recipe, recipeLabel } from './make.api';
import { RecipeFormComponent } from './recipe-form';

/** Recipes (bills of materials): what each product is made from, or comes apart into. */
@Component({
  selector: 'erp-recipes-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, CardComponent, PageHeaderComponent, SelectComponent, DataGridComponent, RecipeFormComponent],
  template: `
    <erp-page-header title="Recipes" subtitle="What each product is made from, or comes apart into">
      @if (canCreate) {<button erp-button variant="primary" type="button" (click)="adding.set(true)">New recipe</button>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <div class="seg" role="group" aria-label="Versions">
          <button type="button" [attr.aria-pressed]="status() === 'active'" (click)="status.set('active')">In use</button>
          <button type="button" [attr.aria-pressed]="status() === 'inactive'" (click)="status.set('inactive')">Older versions</button>
        </div>
        <erp-autocomplete class="search" [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="item" placeholder="Any product" ariaLabel="Product" />
        <erp-select class="filter" [options]="kinds" [value]="kind()" (valueChange)="kind.set($event)" [clearable]="true" placeholder="Every kind" ariaLabel="Kind" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="status() === 'active' ? 'No recipes yet' : 'No older versions'"
        emptyMessage="A recipe lists the parts of one product. Assembly, work orders and costing all use it."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
    <erp-recipe-form [(open)]="adding" (saved)="open($event)" />
  `,
})
export class RecipesPage {
  private readonly api = inject(MakeApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly canCreate = inject(AuthStore).can('mfg.bom.create');
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly kinds = RECIPE_KINDS;

  protected readonly status = signal<'active' | 'inactive'>('active');
  protected readonly item = signal<ItemRef | null>(null);
  protected readonly kind = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly list = listState<Recipe>((c) => this.api.recipes({ status: this.status(), kind: this.kind(), item_id: this.item()?.id }, c));

  protected readonly columns: GridColumn<Recipe>[] = [
    { field: 'item_name', header: 'Product', format: (r) => `${r.item_name} (${r.item_code})` },
    { field: 'kind', header: 'Kind', width: '150px', format: (r) => recipeLabel(r.kind) },
    { field: 'version', header: 'Version', type: 'qty', width: '90px' },
    { field: 'output_qty', header: 'Written for', type: 'qty', width: '110px', format: (r) => formatQty(r.output_qty) },
    { field: 'lines', header: 'Lines', type: 'qty', width: '80px', format: (r) => String((r.lines ?? []).length + (r.byproducts ?? []).length) },
    { field: 'code', header: 'Parts', format: (r) => (r.lines ?? []).map((l) => l.item_name).join(', ') },
  ];

  constructor() {
    effect(() => {
      this.status();
      this.item();
      this.kind();
      this.ctx.companyId();
      untracked(() => this.list.reload());
    });
  }

  protected open(r: Recipe): void {
    void this.router.navigate(['/make/recipes', r.id]);
  }
}
