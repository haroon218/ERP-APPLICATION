import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { ItemRef, LookupApi, LotRef, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { formatMoney, formatQty } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { CostBreakdown, MfgApi, TraceNode } from './mfg.api';

/** Indent of a trace row: deeper levels sit further right. */
export function traceIndent(n: Pick<TraceNode, 'depth'>): string {
  return `${Math.max(0, n.depth) * 20}px`;
}

/** Lot trace: where a lot came from (parts, vendors) or where it went, and what it cost. */
@Component({
  selector: 'erp-lot-trace-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MoneyPipe,
    QtyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Lot trace" subtitle="Where a lot came from, where it went, and what it cost" />
    <div class="doc-stack">
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Item" [required]="true">
            <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="item" placeholder="Type an item" ariaLabel="Item" />
          </erp-form-field>
          <erp-form-field label="Lot" [hint]="lotHint()">
            <erp-select [options]="lotOptions()" [(value)]="lotId" [clearable]="true" placeholder="All lots" ariaLabel="Lot" />
          </erp-form-field>
          <erp-form-field label="Direction">
            <erp-select [options]="directions" [(value)]="direction" ariaLabel="Direction" />
          </erp-form-field>
          <erp-form-field label="Quantity to cost" hint="Empty = the whole lot.">
            <erp-decimal-input [(value)]="qty" [precision]="6" ariaLabel="Quantity to cost" />
          </erp-form-field>
        </div>
        <button erp-button variant="primary" type="button" [disabled]="!item()" (click)="run()">Trace</button>
      </erp-card>

      @if (!asked()) {
        <erp-card><erp-empty-state icon="🔎" title="Choose an item and a lot" message="Trace backward to see the parts and vendors behind it, or forward to see what it was used in." /></erp-card>
      } @else {
        <erp-card [title]="direction() === 'backward' ? 'Made from' : 'Used in'" [flush]="true">
          @if (trace.error(); as err) {
            <erp-error-state [problem]="err" (retry)="run()" />
          } @else if (trace.loading()) {
            <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
          } @else if (!(trace.data() ?? []).length) {
            <erp-empty-state icon="📭" title="Nothing to trace" message="No assembly, break bulk or work order used this lot." />
          } @else {
            <table class="erp-table">
              <thead>
                <tr><th>Item</th><th>Lot</th><th>Document</th><th>Date</th><th class="num">Qty</th><th class="num">Cost</th></tr>
              </thead>
              <tbody>
                @for (n of trace.data() ?? []; track $index) {
                  <tr>
                    <td><span [style.padding-inline-start]="indent(n)">{{ n.item_name }}</span></td>
                    <td>{{ n.lot_no }}</td>
                    <td>{{ n.doc_no }} <span class="muted">{{ kind(n.kind) }}</span></td>
                    <td>{{ day(n.date) }}</td>
                    <td class="num">{{ n.qty | qty }}</td>
                    <td class="num">{{ n.cost | money }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </erp-card>

        <erp-card title="Cost of the lot" [flush]="true">
          @if (cost.error(); as err) {
            <erp-error-state [problem]="err" (retry)="run()" />
          } @else if (cost.loading() || !cost.data()) {
            <div class="pad"><erp-skeleton [lines]="3" height="20px" /></div>
          } @else {
            @let c = cost.data()!;
            <div class="pad"><erp-facts [facts]="costFacts()" /></div>
            @if ((c.sources ?? []).length) {
              <table class="erp-table">
                <thead>
                  <tr><th>Source</th><th>Lot</th><th>Vendor</th><th class="num">Qty</th><th class="num">Cost</th></tr>
                </thead>
                <tbody>
                  @for (s of c.sources ?? []; track $index) {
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
            }
          }
        </erp-card>
      }
    </div>
  `,
  styles: `
    .pad {
      padding: var(--sp-3) var(--sp-4);
    }
  `,
})
export class LotTracePage {
  private readonly api = inject(MfgApi);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly directions: { value: 'backward' | 'forward'; label: string }[] = [
    { value: 'backward', label: 'Backward: made from' },
    { value: 'forward', label: 'Forward: used in' },
  ];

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

  protected readonly lotOptions = computed(() =>
    this.lots().map((l) => ({ value: l.lot_id, label: `${l.lot_no} · ${formatQty(l.qty)}${l.expiry_date ? ` · exp ${l.expiry_date}` : ''}` })),
  );
  protected readonly lotHint = computed(() => {
    if (!this.item()) return '';
    if (this.lotsFailed()) return 'Lots could not be loaded; all lots are traced.';
    return this.lots().length ? '' : 'No lots in stock.';
  });
  protected readonly costFacts = computed<[string, string][]>(() => {
    const c = this.cost.data();
    if (!c) return [];
    return [
      ['Quantity', formatQty(c.qty)],
      ['Unit cost', formatMoney(c.unit_cost, 4)],
      ['Total cost', formatMoney(c.total_cost)],
    ];
  });

  constructor() {
    effect(() => {
      const i = this.item();
      this.lotId.set(null);
      this.lots.set([]);
      this.lotsFailed.set(false);
      this.asked.set(false);
      if (!i) return;
      this.lookups.itemLots(i.id).subscribe({ next: (l) => this.lots.set(l), error: () => this.lotsFailed.set(true) });
    });
  }

  protected run(): void {
    const i = this.item();
    if (!i) return;
    this.asked.set(true);
    this.trace.run(this.api.trace(this.direction() ?? 'backward', i.id, this.lotId()));
    this.cost.run(this.api.lotCost(i.id, this.lotId(), this.qty() || null));
  }
}
