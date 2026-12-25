import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { DayPipe, MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState } from '../../shared/util/load';
import { LINKS } from '../reports/link-style';
import { AssemblyApi, CostingCard } from './assembly.api';
import { BY_VALUES, MakeApi, Recipe, RecipeLine, hasId, linesTitle, recipeLabel } from './make.api';
import { RecipeFormComponent } from './recipe-form';

/** One version of a recipe: its lines with their cost, by-products, substitutes, charges and the other versions. */
@Component({
  selector: 'erp-recipe-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayPipe, MoneyPipe, QtyPipe, BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent, RecipeFormComponent],
  template: `
    @if (recipe.error(); as err) {
      <erp-page-header title="Recipe" back="/make/recipes" backLabel="Recipes" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!recipe.data()) {
      <erp-page-header title="Recipe" back="/make/recipes" backLabel="Recipes" />
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    } @else {
      @let r = recipe.data()!;
      <erp-page-header [title]="r.item_name" [subtitle]="kindText(r.kind) + ' · ' + r.code + ' · version ' + r.version" back="/make/recipes" backLabel="Recipes">
        <erp-badge header-badge [tone]="current() ? 'success' : 'neutral'">{{ current() ? 'In use' : 'Older version' }}</erp-badge>
        @if (r.kind === 'assembly' && can('mfg.costing.view') && current()) {<a erp-button routerLink="/make/costing" [queryParams]="{ item_id: r.item_id }">Costing card</a>}
        @if (canVersion()) {<button erp-button type="button" (click)="editing.set(true)">New version</button>}
        @if (can('mfg.assembly.create') && current()) {
          @if (r.kind === 'assembly') {<a erp-button variant="primary" routerLink="/make/assembly" [queryParams]="{ item_id: r.item_id }">Make it</a>}
          @if (r.kind === 'disassembly') {<a erp-button variant="primary" routerLink="/make/disassemble" [queryParams]="{ item_id: r.item_id }">Take apart</a>}
        }
      </erp-page-header>
      @if (card.data(); as c) {
        <div class="kpis">
          <div><b>{{ c.unit_cost | money }}</b><span>Cost of one today</span></div>
          <div><b>{{ c.material_cost | money }}</b><span>Parts</span></div>
          <div><b>{{ c.charge_cost | money }}</b><span>Labour and charges</span></div>
          <div [class.bad]="negative(c.margin)"><b>{{ c.margin | money }}</b><span>Margin at the sale price</span></div>
        </div>
      }
      <div class="doc-split">
        <div class="doc-stack">
          <erp-card [title]="heading(r.kind)" [subtitle]="'For ' + trim(r.output_qty) + ' × ' + r.item_name" [flush]="true">
            <div class="wide">
              <table class="erp-table">
                <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Scrap</th>@if (card.data()) {<th class="num">Cost today</th>}<th></th></tr></thead>
                <tbody>
                  @for (l of r.lines ?? []; track l.id) {
                    <tr>
                      <td><a [routerLink]="['/items', l.item_id]">{{ l.item_name }}</a> <span class="muted">{{ l.item_code }}</span></td>
                      <td class="num">{{ l.qty | qty }} {{ l.uom }}</td>
                      <td class="num">{{ pct(l.scrap_pct) }}</td>
                      @if (card.data()) {<td class="num">{{ costs()[l.item_id] || '0' | money }}</td>}
                      <td class="tags">
                        @if (l.is_packing) {<erp-badge tone="info">Packing</erp-badge>}
                        @if (positive(l.potency_pct)) {<erp-badge tone="neutral">at {{ trim(l.potency_pct) }}%</erp-badge>}
                        @for (s of substitutesOf(l); track s.id) {<span class="muted">or {{ trim(s.qty) }} {{ s.uom }} {{ s.item_name }}</span>}
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </erp-card>
          @if ((r.byproducts ?? []).length) {
            <erp-card title="By-products" [subtitle]="methodText()" [flush]="true">
              <table class="erp-table">
                <thead><tr><th>Item</th><th class="num">Qty</th>@if (r.byproduct_method === 'manual') {<th class="num">Value each</th>}</tr></thead>
                <tbody>
                  @for (l of r.byproducts ?? []; track l.id) {
                    <tr>
                      <td><a [routerLink]="['/items', l.item_id]">{{ l.item_name }}</a> <span class="muted">{{ l.item_code }}</span></td>
                      <td class="num">{{ l.qty | qty }} {{ l.uom }}</td>
                      @if (r.byproduct_method === 'manual') {<td class="num">{{ l.byproduct_value | money }}</td>}
                    </tr>
                  }
                </tbody>
              </table>
            </erp-card>
          }
        </div>
        <div class="doc-stack">
          <erp-card title="Details" [flush]="true">
            <ul class="rows">
              <li><a [routerLink]="['/items', r.item_id]">Open the item</a><span class="muted">{{ r.item_code }}</span></li>
              @if (r.valid_from) {<li><span class="muted">Used from</span><b>{{ r.valid_from | day }}</b></li>}
              @if (r.valid_to) {<li><span class="muted">Used until</span><b>{{ r.valid_to | day }}</b></li>}
              @if (r.kind === 'assembly') {<li><span class="muted">Quality check</span><b>{{ r.qc_required ? 'Needed' : 'Not needed' }}</b></li>}
              @if (hasRouting()) {<li><span class="muted">Work order steps</span><a routerLink="/make/routings">Routing</a></li>}
            </ul>
          </erp-card>
          @if ((r.charges ?? []).length) {
            <erp-card title="Labour and charges" subtitle="For one unit" [flush]="true">
              <ul class="rows">@for (c of r.charges ?? []; track $index) {<li><span>{{ c.description || c.type }}</span><b>{{ c.amount_per_unit | money }}</b></li>}</ul>
            </erp-card>
          }
          @if (others().length) {
            <erp-card title="Other versions" [flush]="true">
              <ul class="rows">
                @for (v of others(); track v.id) {<li><a [routerLink]="['/make/recipes', v.id]">Version {{ v.version }}</a><span class="muted">{{ v.is_default && v.is_active ? 'In use' : span(v) }}</span></li>}
              </ul>
            </erp-card>
          }
        </div>
      </div>
      <erp-recipe-form [(open)]="editing" [base]="r" (saved)="show($event)" />
    }
  `,
  styles: [LINKS, `
    .wide { overflow-x: auto; }
    .tags { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; }
    .rows b { font-weight: 500; }
  `],
})
export class RecipeDetailPage {
  private readonly api = inject(MakeApi);
  private readonly costing = inject(AssemblyApi);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStore);
  readonly id = input.required<string>();

  protected readonly recipe = loadState<Recipe>();
  private readonly versions = loadState<Recipe[]>([]);
  /** Today's cost belongs to the version in use. */
  protected readonly card = loadState<CostingCard>();
  protected readonly editing = signal(false);
  protected readonly current = computed(() => !!this.recipe.data()?.is_default && !!this.recipe.data()?.is_active);
  protected readonly canVersion = computed(() => this.auth.can('mfg.bom.create') && ['assembly', 'disassembly'].includes(this.recipe.data()?.kind ?? ''));
  protected readonly others = computed(() => (this.versions.data() ?? []).filter((v) => v.id !== this.id() && (v.kind === 'disassembly') === (this.recipe.data()?.kind === 'disassembly')).sort((a, b) => b.version - a.version));
  protected readonly costs = computed<Record<string, string>>(() => Object.fromEntries((this.card.data()?.lines ?? []).map((l) => [l.item_id, l.cost])));
  protected readonly hasRouting = computed(() => hasId(this.recipe.data()?.routing_id));
  protected readonly methodText = computed(() => BY_VALUES.find((m) => m.value === this.recipe.data()?.byproduct_method)?.label ?? '');
  protected readonly kindText = recipeLabel;
  protected readonly heading = linesTitle;
  protected readonly trim = trimZeros;

  constructor() {
    effect(() => {
      this.id();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.card.set(null);
    this.recipe.run(this.api.recipe(this.id()), (r) => {
      this.versions.run(this.api.recipes({ item_id: r.item_id }, null).pipe(map((p) => p.data)));
      if (r.kind === 'assembly' && r.is_default && r.is_active && this.auth.can('mfg.costing.view')) this.card.run(this.costing.costingCard(r.item_id));
    });
  }

  protected show(r: Recipe): void {
    void this.router.navigate(['/make/recipes', r.id]);
  }

  protected can(p: string): boolean {
    return this.auth.can(p);
  }

  protected substitutesOf(l: RecipeLine): RecipeLine[] {
    return (this.recipe.data()?.substitutes ?? []).filter((s) => s.substitute_of === l.id);
  }

  protected pct(v: string): string {
    return this.positive(v) ? `${trimZeros(v)}%` : '';
  }

  protected positive(v: string): boolean {
    return dec(v || '0').gt(0);
  }

  protected negative(v: string): boolean {
    return dec(v || '0').lt(0);
  }

  protected span(v: Recipe): string {
    return v.valid_to ? `until ${dateOnly(v.valid_to)}` : 'older';
  }
}
