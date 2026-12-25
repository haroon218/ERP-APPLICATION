import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ContextStore } from '../../core/context/context.store';
import { toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, Warehouse, itemDetail, itemLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { ButtonComponent, CardComponent, FormFieldComponent, InputComponent, LineColumn, LineGridComponent, LineRow, PageHeaderComponent, SelectComponent, newRowId } from '../../shared/ui';
import { clean } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { dec, formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { openingProblem, openingTotal } from './stock-setup';

interface Row extends LineRow {
  item: ItemRef | null;
  qty: string;
  cost: string;
  lot: string;
  expiry: string;
}

const blank = (): Row => ({ _id: newRowId(), item: null, qty: '', cost: '', lot: '', expiry: '' });

/**
 * Stock → Opening Stock (C5): what is on the shelves on the day the company starts using the system. Each line
 * adds stock at its cost (Dr Inventory / Cr Opening Balance Equity). It can be used more than once.
 */
@Component({
  selector: 'erp-opening-stock-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, FormFieldComponent, InputComponent, LineGridComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Opening stock" subtitle="The stock you already have when you start: what, how much and what it cost you" />
    <div class="doc-stack">
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Warehouse" [required]="true"><erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" /></erp-form-field>
          <erp-form-field label="As of"><erp-input type="date" [(value)]="date" ariaLabel="As of" /></erp-form-field>
        </div>
      </erp-card>
      <erp-card title="Items" [flush]="true">
        <erp-line-grid [columns]="columns" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="newRow" />
      </erp-card>
      <div class="doc-split">
        <p class="muted">Batch number and expiry are only for items kept by batch. Stock bought after this day goes through Buy, not here.</p>
        <erp-card>
          <dl class="totals" data-opening-total><dt class="grand">Total value</dt><dd class="grand">{{ total() }}</dd></dl>
          @if (error()) {<p class="err" role="alert">{{ error() }}</p>}
          <button class="save" erp-button variant="primary" type="button" data-post-opening [loading]="busy()" (click)="post()">Save opening stock</button>
        </erp-card>
      </div>
    </div>
  `,
  styles: `
    p {
      margin: 0;
    }
    .err {
      margin-block-start: var(--sp-3);
      color: var(--danger);
    }
    .save {
      width: 100%;
      margin-block-start: var(--sp-4);
    }
  `,
})
export class OpeningStockPage {
  private readonly api = inject(ApiClient);
  private readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  protected readonly newRow = blank;
  protected readonly columns: LineColumn<Row>[] = [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name or code' },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '110px', precision: (r) => r.item?.base_uom_precision ?? 3 },
    { key: 'uom', header: 'Unit', type: 'readonly', width: '70px', format: (r) => r.item?.base_uom_code ?? '' },
    { key: 'cost', header: 'Cost each', type: 'decimal', width: '120px', precision: 4 },
    { key: 'lot', header: 'Batch no.', type: 'text', width: '130px', enabled: (r) => !r.item || r.item.tracking === 'lot' },
    { key: 'expiry', header: 'Expiry', type: 'date', width: '150px', enabled: (r) => !r.item || r.item.tracking === 'lot' },
    { key: 'value', header: 'Value', type: 'readonly', width: '120px', numeric: true, format: (r) => (r.qty && r.cost ? formatMoney(dec(r.qty).times(dec(r.cost))) : '') },
  ];

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly date = signal(today());
  protected readonly rows = signal<Row[]>([blank()]);
  protected readonly total = computed(() => formatMoney(openingTotal(this.rows().map((r) => ({ qty: r.qty, unit_cost: r.cost })))));
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private key = newIdempotencyKey();

  constructor() {
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
      },
      error: () => this.warehouses.set([]),
    });
  }

  /** A newly chosen item starts at its last cost. */
  protected setRows(rows: Row[]): void {
    this.rows.set(rows.map((r) => (r.item && r.cost === '' && dec(r.item.last_cost || '0').gt(0) ? { ...r, cost: trimZeros(r.item.last_cost) } : r)));
  }

  protected post(): void {
    const lines = this.rows()
      .filter((r) => r.item || r.qty)
      .map((r) => ({ item_id: r.item?.id, qty: r.qty, unit_cost: r.cost, lot_no: r.lot.trim(), expiry_date: rfc3339(r.expiry) }));
    const p = openingProblem(this.warehouseId(), lines);
    if (p) return this.error.set(p);
    this.busy.set(true);
    this.error.set('');
    this.api
      .post<{ doc_no: string; total_value: string }>('/inventory/opening-stock', clean({ warehouse_id: this.warehouseId(), date: rfc3339(this.date()), lines }), { silent: true, idempotencyKey: this.key })
      .subscribe({
        next: (a) => {
          this.busy.set(false);
          this.key = newIdempotencyKey();
          this.rows.set([blank()]);
          this.toast.success(`${a.doc_no} saved`, `Opening stock worth ${formatMoney(a.total_value)}`);
        },
        error: (e: unknown) => {
          this.busy.set(false);
          const pr = toProblem(e);
          if (pr.status >= 400 && pr.status < 500) this.key = newIdempotencyKey();
          this.error.set(pr.detail || pr.title);
        },
      });
  }
}
