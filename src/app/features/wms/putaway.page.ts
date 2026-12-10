import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, LotRef, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  EmptyStateComponent,
  FormFieldComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { newRowId } from '../../shared/ui/line-grid';
import { dec, toQtyString } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { submitState } from '../../shared/util/submit';
import { Bin, PutawayRequest, WmsApi, WmsTask, WmsWarehouse } from './wms.api';

export interface PutawayRow {
  _id: number;
  item: ItemRef | null;
  lots: LotRef[];
  lotId: string | null;
  qty: string;
}

/** POST /putaway-tasks body: rows with an item and a quantity. */
export function putawayBody(warehouseId: string, fromBinId: string | null, grnId: string | null, rows: PutawayRow[]): PutawayRequest {
  return {
    warehouse_id: warehouseId,
    from_bin_id: fromBinId ?? undefined,
    source_type: grnId ? 'purchase.grn' : undefined,
    source_id: grnId ?? undefined,
    lines: rows
      .filter((r) => r.item && r.qty !== '' && dec(r.qty).gt(0))
      .map((r) => ({ item_id: r.item!.id, lot_id: r.lotId ?? undefined, qty: toQtyString(r.qty) })),
  };
}

const blankRow = (): PutawayRow => ({ _id: newRowId(), item: null, lots: [], lotId: null, qty: '' });

/** Putaway: make tasks that move received stock from the dock to storage bins. */
@Component({
  selector: 'erp-wms-putaway-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    EmptyStateComponent,
    FormFieldComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Putaway" subtitle="Tasks that move received goods to storage bins">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      <a erp-button routerLink="/warehouse/tasks">Tasks</a>
    </erp-page-header>

    <div class="doc-stack">
      <erp-problem-note [problem]="submit.problem()" />
      @if (grnNo()) {
        <div class="note">Lines from goods receipt {{ grnNo() }}.</div>
      }
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Goods are now in" hint="The receiving bin. Leave empty if the stock is in no bin yet.">
            <erp-select [options]="binOptions()" [(value)]="fromBinId" [clearable]="true" placeholder="No bin" ariaLabel="From bin" />
          </erp-form-field>
        </div>
      </erp-card>
      <erp-card title="Lines" [flush]="true">
        <table class="erp-table">
          <thead>
            <tr><th>Item</th><th>Lot</th><th class="num">Quantity</th><th></th></tr>
          </thead>
          <tbody>
            @for (r of rows(); track r._id; let i = $index) {
              <tr>
                <td class="wide">
                  <erp-autocomplete [compact]="true" [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="r.item" (selectedChange)="setItem(i, $event)" placeholder="Type an item" [ariaLabel]="'Item ' + (i + 1)" />
                </td>
                <td>
                  <erp-select [compact]="true" [options]="lotOptions(r)" [value]="r.lotId" (valueChange)="patch(i, { lotId: $event })" [clearable]="true" placeholder="Any lot" [ariaLabel]="'Lot ' + (i + 1)" />
                </td>
                <td class="num"><erp-decimal-input [compact]="true" [precision]="6" [value]="r.qty" (valueChange)="patch(i, { qty: $event })" [ariaLabel]="'Quantity ' + (i + 1)" /></td>
                <td><button erp-button size="sm" variant="ghost" type="button" (click)="remove(i)" [attr.aria-label]="'Remove line ' + (i + 1)">✕</button></td>
              </tr>
            }
          </tbody>
        </table>
        <div class="pad foot">
          <button erp-button size="sm" type="button" (click)="add()">Add line</button>
          <button erp-button variant="primary" type="button" [loading]="submit.saving()" [disabled]="!wh.id()" (click)="save()">Make putaway tasks</button>
        </div>
      </erp-card>

      @if (made(); as tasks) {
        <erp-card title="Tasks made" [flush]="true">
          @if (!tasks.length) {
            <erp-empty-state icon="📭" title="No task was needed" message="The goods may already be in a storage bin." />
          } @else {
            <table class="erp-table">
              <thead>
                <tr><th>Item</th><th class="num">Qty</th><th>Suggested bin</th></tr>
              </thead>
              <tbody>
                @for (t of tasks; track t.id) {
                  <tr>
                    <td>{{ itemName(t.item_id) }}</td>
                    <td class="num">{{ t.qty | qty }}</td>
                    <td>{{ binCode(t.suggested_bin_id || t.to_bin_id) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </erp-card>
      }
    </div>
  `,
  styles: `
    .pad {
      padding: var(--sp-3) var(--sp-4);
    }
    .foot {
      display: flex;
      justify-content: space-between;
    }
    .wide {
      min-width: 260px;
    }
  `,
})
export class WmsPutawayPage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly wh = inject(WmsWarehouse);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  /** Optional `?grn_id=`: start from the lines of a goods receipt. */
  readonly grn_id = input<string>('');

  protected readonly bins = signal<Bin[]>([]);
  protected readonly binOptions = computed(() => this.bins().map((b) => ({ value: b.id, label: `${b.code} · ${b.bin_type}` })));
  protected readonly fromBinId = signal<string | null>(null);
  protected readonly rows = signal<PutawayRow[]>([blankRow()]);
  protected readonly grnNo = signal('');
  protected readonly submit = submitState();
  protected readonly made = signal<WmsTask[] | null>(null);

  constructor() {
    this.wh.load();
    effect(() => {
      const id = this.wh.id();
      this.fromBinId.set(null);
      this.bins.set([]);
      if (id) this.api.bins(id).subscribe({ next: (b) => this.bins.set(b), error: () => this.bins.set([]) });
    });
    effect(() => {
      const grn = this.grn_id();
      if (grn) this.fromReceipt(grn);
    });
  }

  private fromReceipt(id: string): void {
    this.api.goodsReceipt(id).subscribe({
      next: (g) => {
        this.grnNo.set(g.doc_no);
        if (g.warehouse_id) this.wh.choose(g.warehouse_id);
        const ids = [...new Set(g.lines.map((l) => l.item_id))];
        forkJoin(ids.map((i) => this.lookups.item(i))).subscribe({
          next: (items) => {
            const byId = new Map(items.map((i) => [i.id, i]));
            this.rows.set(g.lines.map((l) => ({ _id: newRowId(), item: byId.get(l.item_id) ?? null, lots: [], lotId: l.lot_id || null, qty: trimZeros(l.qty) })));
          },
          error: () => this.toast.warning('Items could not be loaded', 'Enter the lines by hand.'),
        });
      },
      error: () => this.toast.warning('Goods receipt not found', 'Enter the lines by hand.'),
    });
  }

  protected lotOptions(r: PutawayRow): { value: string; label: string }[] {
    const opts = r.lots.map((l) => ({ value: l.lot_id, label: l.lot_no }));
    if (r.lotId && !opts.some((o) => o.value === r.lotId)) opts.push({ value: r.lotId, label: 'Lot of the receipt' });
    return opts;
  }

  protected patch(i: number, change: Partial<PutawayRow>): void {
    this.rows.update((rows) => rows.map((r, j) => (j === i ? { ...r, ...change } : r)));
  }

  protected setItem(i: number, item: ItemRef | null): void {
    this.patch(i, { item, lots: [], lotId: null });
    if (item && item.tracking !== 'none') {
      this.lookups.itemLots(item.id).subscribe({ next: (lots) => this.patch(i, { lots }), error: () => undefined });
    }
  }

  protected add(): void {
    this.rows.update((rows) => [...rows, blankRow()]);
  }

  protected remove(i: number): void {
    this.rows.update((rows) => (rows.length > 1 ? rows.filter((_, j) => j !== i) : [blankRow()]));
  }

  protected itemName(id: string): string {
    return this.rows().find((r) => r.item?.id === id)?.item?.name ?? '';
  }

  protected binCode(id: string): string {
    return this.bins().find((b) => b.id === id)?.code ?? '—';
  }

  protected save(): void {
    const wh = this.wh.id();
    if (!wh) return;
    const body = putawayBody(wh, this.fromBinId(), this.grn_id() || null, this.rows());
    if (!this.submit.check(body.lines.length ? {} : { lines: 'Add an item and a quantity.' })) {
      this.toast.warning('Nothing to put away', 'Add an item and a quantity.');
      return;
    }
    this.submit.run(
      (key) => this.api.putaway(body, key),
      (tasks) => {
        this.made.set(tasks);
        this.toast.success(`${tasks.length} putaway task(s) made`);
      },
    );
  }
}
