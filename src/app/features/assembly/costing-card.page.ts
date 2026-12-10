import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, FactsComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { dec, formatMoney, formatQty } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { AssemblyApi, CostingCard } from './assembly.api';

/** Costing card: what one unit costs to make from its recipe at today's costs, and the margin. */
@Component({
  selector: 'erp-costing-card-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, QtyPipe, AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, FactsComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Costing card" subtitle="Cost of one unit from its recipe at today's part costs">
      <a erp-button routerLink="/make/assembly">Quick Assembly</a>
    </erp-page-header>
    <div class="doc-stack">
      <erp-card>
        <div class="pick">
          <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="item" placeholder="Type a made item" ariaLabel="Item" />
        </div>
      </erp-card>

      @if (!item()) {
        <erp-card><erp-empty-state icon="🧾" title="Choose an item" message="Its recipe, part costs and margin appear here." /></erp-card>
      } @else if (card.error(); as err) {
        @if (err.code === 'no_recipe' || err.status === 404) {
          <erp-card><erp-empty-state icon="📭" title="No recipe" message="This item has no recipe yet, so there is nothing to cost." /></erp-card>
        } @else {
          <erp-card><erp-error-state [problem]="err" (retry)="load()" /></erp-card>
        }
      } @else if (card.loading() || !card.data()) {
        <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
      } @else {
        @let c = card.data()!;
        <erp-card>
          <erp-facts [facts]="facts()" />
        </erp-card>
        <erp-card [title]="'Recipe for ' + (c.recipe_output_qty | qty) + ' unit(s)'" [flush]="true">
          <table class="erp-table">
            <thead>
              <tr><th>Part</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Cost</th><th class="num">Weight (g)</th><th></th></tr>
            </thead>
            <tbody>
              @for (l of c.lines ?? []; track l.item_id) {
                <tr>
                  <td>{{ l.name }}</td>
                  <td class="num">{{ l.qty | qty: 3 : l.uom }}</td>
                  <td class="num">{{ l.unit_cost | money: 4 }}</td>
                  <td class="num">{{ l.cost | money: 4 }}</td>
                  <td class="num">{{ l.weight_g | qty: 1 }}</td>
                  <td>
                    @if (l.is_packing) {
                      <erp-badge tone="info">Packing</erp-badge>
                    }
                  </td>
                </tr>
              }
              @for (ch of c.charges ?? []; track $index) {
                <tr>
                  <td>{{ ch.description || ch.type }}</td>
                  <td class="num"></td>
                  <td class="num"></td>
                  <td class="num">{{ ch.amount_per_unit | money: 4 }}</td>
                  <td></td>
                  <td><erp-badge tone="neutral">Charge</erp-badge></td>
                </tr>
              }
            </tbody>
            <tfoot>
              <tr><th colspan="3">Parts</th><th class="num">{{ c.material_cost | money: 4 }}</th><th colspan="2"></th></tr>
              <tr><th colspan="3">Labour and charges</th><th class="num">{{ c.charge_cost | money: 4 }}</th><th colspan="2"></th></tr>
              <tr><th colspan="3">Cost of one unit</th><th class="num">{{ c.unit_cost | money: 4 }}</th><th colspan="2"></th></tr>
            </tfoot>
          </table>
        </erp-card>
      }
    </div>
  `,
  styles: `
    .pick {
      max-width: 420px;
    }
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
      ['Cost of one unit', formatMoney(c.unit_cost, 4)],
      ['Sale price', formatMoney(c.sale_price)],
      ['Margin', `${formatMoney(c.margin)} (${c.margin_pct}%)`],
      ['Average cost now', formatMoney(c.current_avg_cost, 4)],
      ['On hand', formatQty(c.qty_on_hand)],
      ['Stock value', formatMoney(c.value_on_hand)],
    ];
    if (dec(c.net_weight_g).gt(0)) {
      facts.push(['Net weight', `${formatQty(c.net_weight_g, 1)} g`], ['Cost per kg', formatMoney(c.cost_per_kg)], ['Margin per kg', `${formatMoney(c.margin_per_kg)} (${c.margin_pct_per_kg}%)`]);
    }
    return facts;
  });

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
