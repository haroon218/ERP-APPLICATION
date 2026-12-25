import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ItemRef, LookupApi, LotRef, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { formatMoney, formatQty } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { CostBreakdown, MfgApi, TraceNode } from './mfg.api';
import { LINKS } from '../reports/link-style';
import { hasId, madeLabel } from './make.api';

/** Indent of a trace row: deeper levels sit further right. */
export function traceIndent(n: Pick<TraceNode, 'depth'>): string {
  return `${Math.max(0, n.depth) * 20}px`;
}

/** Lot trace: where a lot came from (parts, vendors) or where it went, and what it cost. */
@Component({
  selector: 'erp-lot-trace-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, QtyPipe, AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, RouterLink],
  template: `
    <erp-page-header title="Lot trace" subtitle="Where a lot came from, where it went, and what it cost" />
    <div class="doc-stack">
      <erp-card [flush]="true">
        <div class="toolbar">
          <erp-autocomplete class="search" [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="item" placeholder="Type an item" ariaLabel="Item" />
          <erp-select class="filter" [options]="lotOptions()" [value]="lotId()" (valueChange)="lotId.set($event)" [clearable]="true" placeholder="All lots" ariaLabel="Lot" />
          <div class="seg" role="group" aria-label="Direction">
            <button type="button" [attr.aria-pressed]="direction() === 'backward'" (click)="turn('backward')">Made from</button>
            <button type="button" [attr.aria-pressed]="direction() === 'forward'" (click)="turn('forward')">Used in</button>
          </div>
          <span class="muted end">{{ lotHint() }}</span>
          <erp-decimal-input class="qty" [(value)]="qty" [precision]="6" placeholder="Whole lot" ariaLabel="Quantity to cost" />
          <button erp-button variant="primary" type="button" [disabled]="!item()" (click)="run()">Trace</button>
        </div>
      </erp-card>

      @if (!asked()) {
        <erp-card><erp-empty-state title="Choose an item and a lot" message="Trace backward to see the parts and vendors behind it, or forward to see what it was used in, for example in a recall." /></erp-card>
      } @else {
        @if (cost.data(); as c) {
          <div class="kpis">
            <div><b>{{ c.qty | qty }}</b><span>Quantity costed</span></div>
            <div><b>{{ c.unit_cost | money: 2 }}</b><span>Unit cost</span></div>
            <div><b>{{ c.total_cost | money }}</b><span>Total cost</span></div>
          </div>
        }
        <erp-card [title]="direction() === 'backward' ? 'Made from' : 'Used in'" [flush]="true">
          @if (trace.error(); as err) {
            <erp-error-state [problem]="err" (retry)="run()" />
          } @else if (trace.loading()) {
            <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
          } @else if (!(trace.data() ?? []).length) {
            <erp-empty-state title="Nothing to trace" [message]="direction() === 'backward' ? 'It was not made here: no assembly, break bulk or work order produced it.' : 'No assembly, break bulk or work order used it.'" />
          } @else {
            <div class="wide">
              <table class="erp-table">
                <thead><tr><th>Item</th><th>Lot</th><th>Document</th><th>Date</th><th class="num">Qty</th><th class="num">Cost</th></tr></thead>
                <tbody>
                  @for (n of trace.data() ?? []; track $index) {
                    <tr>
                      <td><span [style.padding-inline-start]="indent(n)">{{ n.item_name }}</span></td>
                      <td>@if (n.lot_no) {<a routerLink="/make/trace" [queryParams]="{ item_id: n.item_id, lot_id: n.lot_id }">{{ n.lot_no }}</a>}</td>
                      <td>@if (real(n.transformation_id)) {<a [routerLink]="['/make/history', n.transformation_id]">{{ n.doc_no }}</a>} @else {{{ n.doc_no }}} <span class="muted">{{ made(n.kind) }}</span></td>
                      <td>{{ day(n.date) }}</td>
                      <td class="num">{{ n.qty | qty }}</td>
                      <td class="num">{{ n.cost | money }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </erp-card>

        @if (cost.error(); as err) {
          <erp-card title="Cost of the lot"><erp-error-state [problem]="err" (retry)="run()" /></erp-card>
        } @else if ((cost.data()?.sources ?? []).length) {
          <erp-card title="Where the cost comes from" [flush]="true">
            <div class="wide">
              <table class="erp-table">
                <thead><tr><th>Source</th><th>Lot</th><th>Vendor</th><th class="num">Qty</th><th class="num">Cost</th></tr></thead>
                <tbody>
                  @for (s of cost.data()?.sources ?? []; track $index) {
                    <tr>
                      <td>{{ s.item_name || kind(s.kind) }}</td>
                      <td>{{ s.lot_no }}</td>
                      <td>{{ s.vendor_name }}</td>
                      <td class="num">{{ s.qty | qty }}</td>
                      <td class="num">{{ s.cost | money }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </erp-card>
        }
      }
    </div>
  `,
  styles: [LINKS, `
    .pad { padding: 12px 18px; }
    .wide { overflow-x: auto; }
    .qty { width: 130px; }
  `],
})
export class LotTracePage {
  private readonly api = inject(MfgApi);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  /** `?item_id=&lot_id=` from a record, a work order or another lot. */
  readonly item_id = input('');
  readonly lot_id = input('');

  protected readonly item = signal<ItemRef | null>(null);
  protected readonly lots = signal<LotRef[]>([]);
  protected readonly lotsFailed = signal(false);
  protected readonly lotId = signal<string | null>(null);
  protected readonly direction = signal<'backward' | 'forward' | null>('backward');
  protected readonly qty = signal('');
  protected readonly asked = signal(false);
  protected readonly trace = loadState<TraceNode[]>();
  protected readonly cost = loadState<CostBreakdown>();
  protected readonly indent = traceIndent;
  protected readonly day = dateOnly;
  protected readonly kind = statusLabel;
  protected readonly made = madeLabel;
  protected readonly real = hasId;

  /** A lot that is used up is not in stock any more, but a link may still point at it. */
  protected readonly lotOptions = computed(() => {
    const list = this.lots().map((l) => ({ value: l.lot_id, label: `${l.lot_no} · ${formatQty(l.qty)}${l.expiry_date ? ` · exp ${l.expiry_date}` : ''}` }));
    const id = this.lotId();
    return id && !list.some((o) => o.value === id) ? [{ value: id, label: 'Lot used up' }, ...list] : list;
  });
  protected readonly lotHint = computed(() => {
    if (!this.item()) return '';
    if (this.lotsFailed()) return 'Lots could not be loaded; all lots are traced.';
    return this.lots().length ? '' : 'No lots in stock.';
  });
  constructor() {
    effect(() => {
      const i = this.item();
      const fromLink = i?.id === untracked(this.item_id) ? untracked(this.lot_id) : '';
      untracked(() => this.lots.set([]));
      this.lotId.set(fromLink || null);
      this.lotsFailed.set(false);
      this.asked.set(false);
      if (!i) return;
      this.lookups.itemLots(i.id).subscribe({ next: (l) => this.lots.set(l), error: () => this.lotsFailed.set(true) });
      if (fromLink || i.id === untracked(this.item_id)) untracked(() => this.run());
    });
    effect(() => {
      const id = this.item_id();
      const lot = this.lot_id();
      untracked(() => {
        if (!id) return;
        if (this.item()?.id !== id) this.lookups.item(id).subscribe({ next: (i) => this.item.set(i), error: () => undefined });
        else {
          this.lotId.set(lot || null);
          this.run();
        }
      });
    });
  }

  protected turn(d: 'backward' | 'forward'): void {
    this.direction.set(d);
    if (this.asked()) this.run();
  }

  protected run(): void {
    const i = this.item();
    if (!i) return;
    this.asked.set(true);
    this.trace.run(this.api.trace(this.direction() ?? 'backward', i.id, this.lotId()));
    this.cost.run(this.api.lotCost(i.id, this.lotId(), this.qty() || null));
  }
}
