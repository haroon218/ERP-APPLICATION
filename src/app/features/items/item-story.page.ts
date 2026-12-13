import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { DayPipe, MoneyOrDashPipe, MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  InputComponent,
  PageHeaderComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { HIDDEN, dec, formatMoney, formatQty, moneyOrDash, percent, sum, toFixed } from '../../shared/util/decimal';
import { listState, loadState } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { ItemDetail, ItemStory, ItemsApi, StockDetailRow, StockMove, storySections } from './items.api';

export interface StoryTile {
  label: string;
  value: string;
  note?: string;
  tone?: 'pos' | 'neg';
}

/**
 * Story tiles. The server sends cost figures as 0 when the caller may not see them, so they are
 * shown as "—" from the caller's permissions, never as 0.
 */
export function storyTiles(st: ItemStory, seeCost: boolean, seeProfit: boolean): StoryTile[] {
  const t = st.totals;
  const uom = st.item.base_uom_code;
  const cost = (v: string): string => (seeCost ? formatMoney(v) : HIDDEN);
  const profit = dec(t.profit);
  return [
    { label: 'Bought', value: formatQty(t.bought_qty, 6, uom), note: seeCost ? `for ${formatMoney(t.bought_value)}` : undefined },
    { label: 'Made', value: formatQty(t.made_qty, 6, uom), note: seeCost ? `cost ${formatMoney(t.made_value)}` : undefined },
    { label: 'Sold (after returns)', value: formatQty(t.sold_qty, 6, uom) },
    { label: 'Sales', value: formatMoney(t.revenue) },
    { label: 'Cost of sales', value: cost(t.cost_of_sales) },
    {
      label: 'Profit',
      value: seeCost && seeProfit ? formatMoney(t.profit) : HIDDEN,
      // Scenario 0: 2,100 on 9,600 of sales is 21.88%.
      ...(seeCost && seeProfit && dec(t.revenue).gt(0) ? { note: `${percent(t.profit, t.revenue)}% of sales` } : {}),
      tone: seeCost && seeProfit ? (profit.gt(0) ? 'pos' : profit.lt(0) ? 'neg' : undefined) : undefined,
    },
    { label: 'Left now', value: formatQty(t.left_qty, 6, uom), note: seeCost ? `worth ${formatMoney(t.left_value)}` : undefined },
  ];
}

/** Item story: bought → made → sold → profit → what is left, then the stock and every move. */
@Component({
  selector: 'erp-item-story-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DayPipe,
    MoneyPipe,
    MoneyOrDashPipe,
    QtyPipe,
    ButtonComponent,
    CardComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    InputComponent,
    PageHeaderComponent,
    SkeletonComponent,
    DataGridComponent,
  ],
  template: `
    <erp-page-header [title]="story.data()?.item?.name ?? item.data()?.name ?? 'Item story'" subtitle="Where it came from, where it went, what it earned and what is left">
      <a erp-button routerLink="/items">All items</a>
      <a erp-button [routerLink]="['/items', id()]">Edit item <kbd>F2</kbd></a>
    </erp-page-header>

    <div class="doc-stack">
      @if (canStory) {
        <erp-card>
          <div class="bar">
            <erp-input type="date" [(value)]="from" ariaLabel="From date" />
            <erp-input type="date" [(value)]="to" ariaLabel="To date" />
            <span class="muted">{{ from() || to() ? 'Only this period' : 'Since the item was created' }}</span>
            @if (from() || to()) {
              <button erp-button size="sm" variant="ghost" type="button" (click)="allTime()">All time</button>
            }
          </div>
        </erp-card>

        @if (story.error(); as err) {
          <erp-card><erp-error-state [problem]="err" (retry)="loadStory()" /></erp-card>
        } @else if (story.loading() && !story.data()) {
          <section class="tiles">
            @for (i of [1, 2, 3, 4]; track i) {
              <erp-card><erp-skeleton [lines]="2" height="20px" /></erp-card>
            }
          </section>
        } @else if (story.data(); as st) {
          <section class="tiles" aria-label="Summary">
            @for (t of tiles(); track t.label) {
              <erp-card>
                <p class="lbl">{{ t.label }}</p>
                <p class="val num" [class.pos]="t.tone === 'pos'" [class.neg]="t.tone === 'neg'">{{ t.value }}</p>
                @if (t.note) {
                  <p class="note">{{ t.note }}</p>
                }
              </erp-card>
            }
          </section>

          @for (s of sections(); track s.key) {
            <erp-card [title]="s.title" [flush]="true">
              <table class="erp-table">
                <thead>
                  <tr>
                    <th>Date</th><th>Document</th><th>From / to</th><th>Lot</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th>
                    @if (s.sale) {
                      <th class="num">Cost</th><th class="num">Profit</th>
                    }
                  </tr>
                </thead>
                <tbody>
                  @for (l of s.lines; track $index) {
                    <tr>
                      <td>{{ l.date | day }}</td>
                      <td>{{ l.doc_no }} <span class="muted">{{ label(l.doc_type) }}</span></td>
                      <td>{{ l.party_name ?? l.description }}</td>
                      <td>{{ l.lot_no ?? '' }}</td>
                      <td class="num">{{ l.qty | qty: 6 : l.uom }}</td>
                      <td class="num">{{ l.unit_price | moneyOrDash }}</td>
                      <td class="num">{{ s.sale || seeCost ? (l.amount | money) : dash }}</td>
                      @if (s.sale) {
                        <td class="num">{{ l.cost | moneyOrDash }}</td>
                        <td class="num" [class.neg]="isLoss(l.profit)">{{ l.profit | moneyOrDash }}</td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            </erp-card>
          } @empty {
            <erp-card><erp-empty-state icon="📭" title="Nothing happened yet" message="This item has not been bought, made or sold in this period." /></erp-card>
          }
        }
      }

      <erp-card title="Stock now" [flush]="true">
        @if (detail.error(); as err) {
          <erp-error-state [problem]="err" (retry)="loadStock()" />
        } @else if (detail.loading() || !detail.data()) {
          <div class="pad"><erp-skeleton [lines]="3" height="22px" /></div>
        } @else if (!places().length) {
          <erp-empty-state icon="📦" title="None in stock" message="This item has no stock in any warehouse." />
        } @else {
          <table class="erp-table">
            <thead>
              <tr><th>Warehouse</th><th>Lot</th><th>Expiry</th><th>State</th><th class="num">Quantity</th><th class="num">Reserved</th><th class="num">Value</th></tr>
            </thead>
            <tbody>
              @for (r of places(); track $index) {
                <tr>
                  <td>{{ r.warehouse }}</td>
                  <td>{{ r.lot_no ?? '' }}</td>
                  <td>{{ r.expiry_date | day }}</td>
                  <td>{{ label(r.state) }}</td>
                  <td class="num">{{ r.display || (r.qty | qty) }}</td>
                  <td class="num">{{ r.reserved | qty }}</td>
                  <td class="num">{{ seeCost ? (r.value | money) : dash }}</td>
                </tr>
              }
            </tbody>
            <tfoot>
              <tr><th colspan="6">Total value</th><th class="num">{{ seeCost ? (totalValue() | money) : dash }}</th></tr>
            </tfoot>
          </table>
        }
      </erp-card>

      <erp-card title="Stock moves" [flush]="true">
        @if (showMoves()) {
          <erp-data-grid
            [columns]="columns"
            [rows]="moves.rows()"
            [loading]="moves.loading()"
            [error]="moves.error()"
            [hasMore]="moves.hasMore()"
            scrollHeight="480px"
            emptyTitle="No movement yet"
            emptyMessage="This item has not been bought, made or sold."
            (loadMore)="moves.more()"
            (retry)="moves.reload()"
          />
        } @else {
          <div class="pad"><button erp-button type="button" (click)="openMoves()">Show every stock move</button></div>
        }
      </erp-card>
    </div>
  `,
  styles: `
    .pad {
      padding: var(--sp-4);
    }
    .bar {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-3);
      align-items: center;
    }
    .tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
      gap: var(--sp-3);
    }
    .lbl {
      margin: 0;
      color: var(--text-muted);
      font-size: 12px;
    }
    .val {
      margin: var(--sp-1) 0 0;
      font-size: 20px;
      font-weight: 600;
    }
    .note {
      margin: var(--sp-1) 0 0;
      color: var(--text-muted);
      font-size: 12px;
    }
    .pos {
      color: var(--success, #15803d);
    }
    .neg {
      color: var(--danger, #b91c1c);
    }
  `,
})
export class ItemStoryPage {
  private readonly api = inject(ItemsApi);
  private readonly auth = inject(AuthStore);
  readonly id = input.required<string>();

  protected readonly canStory = this.auth.can('reports.inventory.view');
  protected readonly seeCost = this.auth.can('inventory.cost.view');
  protected readonly seeProfit = this.auth.can('sales.profit.view');
  protected readonly dash = HIDDEN;
  protected readonly label = statusLabel;

  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly item = loadState<ItemDetail>();
  protected readonly story = loadState<ItemStory>();
  protected readonly detail = loadState<StockDetailRow[]>();
  protected readonly showMoves = signal(false);
  protected readonly moves = listState<StockMove>((cursor) => this.api.moves(this.id(), cursor));
  protected readonly tiles = computed(() => {
    const st = this.story.data();
    return st ? storyTiles(st, this.seeCost, this.seeProfit) : [];
  });
  protected readonly sections = computed(() => storySections(this.story.data()));
  protected readonly places = computed(() => this.detail.data() ?? []);
  protected readonly totalValue = computed(() => toFixed(sum(this.places().map((r) => r.value)), 2));

  protected readonly columns: GridColumn<StockMove>[] = [
    { field: 'move_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'move_type', header: 'Move', format: (r) => statusLabel(r.move_type) },
    { field: 'source_type', header: 'From', format: (r) => statusLabel(r.source_type.replace('.', ' ')) },
    { field: 'qty', header: 'Qty', type: 'qty' },
    { field: 'unit_cost', header: 'Unit cost', type: 'money', format: (r) => (this.seeCost ? moneyOrDash(r.unit_cost) : HIDDEN) },
    { field: 'value', header: 'Value', type: 'money', format: (r) => (this.seeCost ? moneyOrDash(r.value) : HIDDEN) },
    { field: 'balance', header: 'Balance', type: 'qty' },
    { field: 'balance_value', header: 'Balance value', type: 'money', format: (r) => (this.seeCost ? moneyOrDash(r.balance_value) : HIDDEN) },
  ];

  constructor() {
    effect(() => {
      const id = this.id();
      this.item.run(this.api.get(id));
      this.loadStock();
      if (this.showMoves()) this.moves.reload();
    });
    effect(() => {
      this.id();
      this.from();
      this.to();
      this.loadStory();
    });
  }

  protected loadStory(): void {
    if (!this.canStory) return;
    const from = this.from();
    const to = this.to();
    // A half-typed range waits; the server wants from ≤ to.
    if (from && to && to < from) return;
    this.story.run(this.api.story(this.id(), from, to));
  }

  protected loadStock(): void {
    this.detail.run(this.api.stockDetail(this.id()));
  }

  protected allTime(): void {
    this.from.set('');
    this.to.set('');
  }

  protected openMoves(): void {
    this.showMoves.set(true);
    this.moves.reload();
  }

  protected isLoss(v: string | null | undefined): boolean {
    return v !== null && v !== undefined && dec(v).lt(0);
  }
}
