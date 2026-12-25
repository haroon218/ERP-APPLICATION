import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { dec, formatMoney, formatQty } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState } from '../../shared/util/load';
import { AssemblyApi, CostingCard } from './assembly.api';

/** Costing card: what one unit costs to make from its recipe at today's costs, and the margin. */
@Component({
  selector: 'erp-costing-card-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, QtyPipe, AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Costing card" subtitle="What one unit costs to make from its recipe at today's part costs">
      @if (item() && card.data()) {
        @if (canRecipe) {<a erp-button [routerLink]="['/make/recipes', card.data()!.bom_id]">Open recipe</a>}
        @if (canMake) {<a erp-button variant="primary" routerLink="/make/assembly" [queryParams]="{ item_id: item()!.id }">Make it</a>}
      }
    </erp-page-header>
    <div class="doc-stack">
      <erp-card>
        <div class="pick">
          <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="item" placeholder="Type a made item" ariaLabel="Item" />
        </div>
      </erp-card>

      @if (!item()) {
        <erp-card><erp-empty-state title="Choose an item" message="Its recipe, part costs and margin appear here." /></erp-card>
      } @else if (card.error(); as err) {
        @if (err.code === 'no_recipe' || err.status === 404) {
          <erp-card><erp-empty-state title="No recipe" message="This item has no recipe yet, so there is nothing to cost.">
            @if (canRecipe) {<a erp-button variant="primary" routerLink="/make/recipes">Go to recipes</a>}
          </erp-empty-state></erp-card>
        } @else {
          <erp-card><erp-error-state [problem]="err" (retry)="load()" /></erp-card>
        }
      } @else if (card.loading() || !card.data()) {
        <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
      } @else {
        @let c = card.data()!;
        <div class="kpis">
          <div><b>{{ c.unit_cost | money }}</b><span>Cost of one unit</span></div>
          <div><b>{{ c.sale_price | money }}</b><span>Sale price</span></div>
          <div [class.bad]="losing()" [class.good]="!losing()"><b>{{ c.margin | money }}</b><span>Margin{{ c.margin_pct ? ' · ' + trim(c.margin_pct) + '%' : '' }}</span></div>
          <div><b>{{ c.current_avg_cost | money }}</b><span>Average cost in stock</span></div>
        </div>
        <div class="doc-split">
          <erp-card title="Where the cost comes from" [subtitle]="'Recipe for ' + trim(c.recipe_output_qty) + ' ' + (item()!.base_uom_code || 'unit(s)')" [flush]="true">
            <div class="wide">
              <table class="erp-table">
                <thead><tr><th>Part</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Cost</th><th class="share">Share</th></tr></thead>
                <tbody>
                  @for (l of c.lines ?? []; track l.item_id) {
                    <tr>
                      <td>{{ l.name }} @if (l.is_packing) {<erp-badge tone="info">Packing</erp-badge>}</td>
                      <td class="num">{{ l.qty | qty: 3 : l.uom }}</td>
                      <td class="num">{{ l.unit_cost | money: 2 }}</td>
                      <td class="num">{{ l.cost | money: 2 }}</td>
                      <td class="share"><span class="bar"><i [style.width.%]="share(l.cost)"></i></span>{{ share(l.cost) }}%</td>
                    </tr>
                  }
                  @for (ch of c.charges ?? []; track $index) {
                    <tr>
                      <td>{{ ch.description || ch.type }} <erp-badge tone="neutral">Charge</erp-badge></td>
                      <td class="num"></td><td class="num"></td>
                      <td class="num">{{ perRecipe(ch.amount_per_unit) | money: 2 }}</td>
                      <td class="share"><span class="bar"><i [style.width.%]="share(perRecipe(ch.amount_per_unit))"></i></span>{{ share(perRecipe(ch.amount_per_unit)) }}%</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </erp-card>
          <div class="doc-stack">
            <erp-card title="One unit">
              <dl class="totals">
                <dt>Parts</dt><dd>{{ c.material_cost | money: 2 }}</dd>
                <dt>Labour and charges</dt><dd>{{ c.charge_cost | money: 2 }}</dd>
                <dt class="grand">Cost</dt><dd class="grand">{{ c.unit_cost | money: 2 }}</dd>
              </dl>
            </erp-card>
            <erp-card title="Stock and weight" [flush]="true"><ul class="rows">@for (f of facts(); track f[0]) {<li><span class="muted">{{ f[0] }}</span><b>{{ f[1] }}</b></li>}</ul></erp-card>
          </div>
        </div>
      }
    </div>
  `,
  styles: `
    .rows b { margin-inline-start: auto; font-weight: 500; }
    .pick { max-width: 420px; }
    .wide { overflow-x: auto; }
    .share { width: 150px; white-space: nowrap; font-variant-numeric: tabular-nums; color: var(--text-muted); }
    .bar { display: inline-block; width: 80px; height: 6px; margin-inline-end: 8px; border-radius: 3px; background: var(--border); vertical-align: middle; }
    .bar i { display: block; height: 100%; border-radius: 3px; background: var(--brand-500); }
  `,
})
export class CostingCardPage {
  private readonly api = inject(AssemblyApi);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  /** Optional `?item_id=` to open a card directly. */
  readonly item_id = input<string>('');

  protected readonly item = signal<ItemRef | null>(null);
  protected readonly card = loadState<CostingCard>();
  protected readonly facts = computed<[string, string][]>(() => {
    const c = this.card.data();
    if (!c) return [];
    const facts: [string, string][] = [
      ['On hand', formatQty(c.qty_on_hand)],
      ['Stock value', formatMoney(c.value_on_hand)],
    ];
    if (dec(c.net_weight_g).gt(0)) {
      facts.push(['Net weight', `${formatQty(c.net_weight_g, 1)} g`], ['Cost per kg', formatMoney(c.cost_per_kg)], ['Margin per kg', `${formatMoney(c.margin_per_kg)} (${c.margin_pct_per_kg}%)`]);
    }
    return facts;
  });

  protected readonly canRecipe = inject(AuthStore).can('mfg.bom.view');
  protected readonly canMake = inject(AuthStore).can('mfg.assembly.create');
  protected readonly trim = trimZeros;
  protected readonly losing = computed(() => dec(this.card.data()?.margin || '0').lt(0));

  /** Charges are written for one unit, the table for the recipe quantity. */
  protected perRecipe(perUnit: string): string {
    return dec(perUnit || '0').times(dec(this.card.data()?.recipe_output_qty || '1')).toString();
  }

  /** Part of the recipe's cost, in whole percent. */
  protected share(cost: string): number {
    const c = this.card.data();
    const total = dec(c?.unit_cost || '0').times(dec(c?.recipe_output_qty || '1'));
    return total.gt(0) ? Number(dec(cost || '0').div(total).times(100).toFixed(0)) : 0;
  }

  constructor() {
    effect(() => {
      const id = this.item_id();
      if (id && !this.item()) this.lookups.item(id).subscribe({ next: (i) => this.item.set(i), error: () => undefined });
    });
    effect(() => {
      if (this.item()) this.load();
      else this.card.set(null);
    });
  }

  protected load(): void {
    const i = this.item();
    if (i) this.card.run(this.api.costingCard(i.id));
  }
}
