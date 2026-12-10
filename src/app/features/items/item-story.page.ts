import { ChangeDetectionStrategy, Component, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  PageHeaderComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { loadState } from '../../shared/util/load';
import { ItemStory, ItemsApi, StoryLine } from './items.api';

/** Item Story: where it came from, where it went, what it earned, what is left. */
@Component({
  selector: 'erp-item-story-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    <erp-page-header [title]="state.data()?.item?.name ?? 'Item Story'" subtitle="Bought → made → sold → profit → left">
      <a erp-button routerLink="/items">All items</a>
      <a erp-button [routerLink]="['/items', id()]">Edit item <kbd>F2</kbd></a>
    </erp-page-header>

    @if (state.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (state.loading() || !state.data()) {
      <erp-card><erp-skeleton [lines]="8" height="20px" /></erp-card>
    } @else {
      @let s = state.data()!;
      <div class="doc-stack">
        <div class="tiles">
          <div class="tile"><span>Bought</span><strong>{{ s.totals.bought_qty }} {{ s.item.base_uom_code }}</strong><em>{{ s.totals.bought_value | money }}</em></div>
          <div class="tile"><span>Sold</span><strong>{{ s.totals.sold_qty }} {{ s.item.base_uom_code }}</strong><em>{{ s.totals.revenue | money }}</em></div>
          <div class="tile"><span>Cost of what was sold</span><strong>{{ s.totals.cost_of_sales | money }}</strong></div>
          <div class="tile" [class.loss]="s.totals.profit.startsWith('-')"><span>Profit</span><strong>{{ s.totals.profit | money }}</strong></div>
          <div class="tile"><span>Left</span><strong>{{ s.totals.left_qty }} {{ s.item.base_uom_code }}</strong><em>{{ s.totals.left_value | money }}</em></div>
        </div>

        @for (sec of sections(s); track sec.title) {
          @if (sec.lines.length) {
            <erp-card [title]="sec.title" [flush]="true">
              <table class="erp-table">
                <thead>
                  <tr><th>Date</th><th>Document</th><th>Party</th><th>What</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr>
                </thead>
                <tbody>
                  @for (l of sec.lines; track $index) {
                    <tr>
                      <td>{{ l.date }}</td>
                      <td>{{ l.doc_no }}</td>
                      <td>{{ l.party_name ?? '' }}</td>
                      <td>{{ l.description }}</td>
                      <td class="num">{{ l.qty }} {{ l.uom }}</td>
                      <td class="num">{{ l.unit_price ? (l.unit_price | money) : '' }}</td>
                      <td class="num">{{ l.amount | money }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </erp-card>
          }
        }
        @if (isEmpty(s)) {
          <erp-card><erp-empty-state title="No movement yet" message="This item has not been bought, made or sold." /></erp-card>
        }
      </div>
    }
  `,
  styles: `
    .tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
      gap: var(--sp-3);
    }
    .tile {
      display: grid;
      gap: 2px;
      padding: var(--sp-4);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
    }
    .tile span,
    .tile em {
      color: var(--text-muted);
      font-size: 13px;
      font-style: normal;
    }
    .tile strong {
      font-size: 20px;
      font-variant-numeric: tabular-nums;
    }
    .tile.loss strong {
      color: var(--danger);
    }
  `,
})
export class ItemStoryPage {
  private readonly api = inject(ItemsApi);
  readonly id = input.required<string>();
  protected readonly state = loadState<ItemStory>();

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.state.run(this.api.story(this.id()));
  }

  protected sections(s: ItemStory): { title: string; lines: StoryLine[] }[] {
    return [
      { title: 'Bought', lines: s.bought },
      { title: 'Made', lines: s.made },
      { title: 'Used to make other items', lines: s.used_in },
      { title: 'Sold', lines: s.sold },
      { title: 'Returned', lines: s.returned },
    ];
  }

  protected isEmpty(s: ItemStory): boolean {
    return !(s.bought.length || s.made.length || s.used_in.length || s.sold.length || s.returned.length);
  }
}
