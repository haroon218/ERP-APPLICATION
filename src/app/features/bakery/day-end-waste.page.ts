import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ApiClient } from '../../core/http/api-client';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { AuthStore } from '../../core/auth/auth.store';
import { LookupApi, Warehouse, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { ButtonComponent, CardComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { rfc3339 } from '../../shared/util/dates';
import { trimZeros } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { BakeryApi, StaleRow, staleSaleValue } from './bakery.api';

/**
 * Stock → Day-end Waste (bakery, X4, ADR-0053): at closing, the batches whose last selling day is today (or
 * earlier) and are still on the shelf. One click writes them off with the STALE reason (Past shelf life).
 */
@Component({
  selector: 'erp-day-end-waste-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Day-end waste" subtitle="At closing: what is past its last selling day goes in the bin and is written off.">
      @if (canWrite) {
        <button erp-button variant="primary" type="button" data-write-off-stale [loading]="busy()" [disabled]="!rows().length" (click)="writeOff()">Write off all</button>
      }
    </erp-page-header>
    <div class="doc-stack">
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Warehouse">
            <erp-select [options]="warehouseOptions()" [value]="warehouseId()" (valueChange)="warehouseId.set($event); load()" ariaLabel="Warehouse" />
          </erp-form-field>
          <erp-form-field label="Closing of">
            <erp-input type="date" [value]="date()" (valueChange)="date.set($event); load()" ariaLabel="Closing of" />
          </erp-form-field>
        </div>
      </erp-card>
      @if (error(); as p) {
        <div class="note note-danger" role="alert"><strong>{{ p.title }}</strong> @if (p.detail) {<span>{{ p.detail }}</span>}</div>
      }
      <erp-card [flush]="true">
        @if (rows().length) {
          <p class="sum muted">{{ rows().length }} {{ rows().length === 1 ? 'batch' : 'batches' }} · would have sold for <strong>{{ saleValue() }}</strong></p>
        }
        <table class="erp-table" aria-label="Stale stock">
          <thead><tr><th>Item</th><th>Batch</th><th>Made</th><th>Last selling day</th><th class="num">Left</th><th class="num">Sale value</th></tr></thead>
          <tbody>
            @for (r of rows(); track r.lot_id) {
              <tr>
                <td>{{ r.name }} <span class="muted">({{ r.code }})</span></td>
                <td>{{ r.lot_no }}</td>
                <td>{{ r.made_on }}</td>
                <td>{{ r.expiry_date }}</td>
                <td class="num">{{ qty(r.qty) }} {{ r.uom }}</td>
                <td class="num">{{ lineValue(r) }}</td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="muted">Nothing is past its last selling day. Items with a shelf life get a sell-by date when they are baked.</td></tr>
            }
          </tbody>
        </table>
      </erp-card>
    </div>
  `,
  styles: `
    .sum { margin: 0; padding: var(--sp-3) var(--sp-3) var(--sp-2); font-size: 13px; }
  `,
})
export class DayEndWastePage {
  private readonly api = inject(BakeryApi);
  private readonly http = inject(ApiClient);
  private readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  protected readonly canWrite = inject(AuthStore).can('inventory.adjustment.write_off');

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly date = signal(today());
  protected readonly rows = signal<StaleRow[]>([]);
  protected readonly saleValue = computed(() => formatMoney(staleSaleValue(this.rows())));
  protected readonly busy = signal(false);
  protected readonly error = signal<ProblemDetails | null>(null);
  private key = newIdempotencyKey();

  constructor() {
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
        this.load();
      },
      error: (e: unknown) => this.error.set(toProblem(e)),
    });
  }

  protected qty(v: string): string {
    return trimZeros(v);
  }

  protected lineValue(r: StaleRow): string {
    return formatMoney(staleSaleValue([r]));
  }

  protected load(): void {
    const wh = this.warehouseId();
    if (!wh) return;
    this.error.set(null);
    this.api.stale(wh, this.date()).subscribe({ next: (r) => this.rows.set(r), error: (e: unknown) => this.error.set(toProblem(e)) });
  }

  protected writeOff(): void {
    const wh = this.warehouseId();
    if (!wh || this.busy() || !this.rows().length) return;
    this.busy.set(true);
    const body = {
      warehouse_id: wh,
      date: rfc3339(this.date()),
      reason_code: 'STALE',
      notes: 'Day-end waste',
      lines: this.rows().map((r) => ({ item_id: r.item_id, lot_id: r.lot_id, qty: r.qty })),
    };
    this.http.post<{ doc_no: string; total_value: string }>('/inventory/write-offs', body, { silent: true, idempotencyKey: this.key }).subscribe({
      next: (a) => {
        this.busy.set(false);
        this.key = newIdempotencyKey();
        this.toast.success(`${a.doc_no} written off`, `Cost ${formatMoney(a.total_value.replace('-', ''))}.`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.key = newIdempotencyKey();
        this.error.set(p);
      },
    });
  }
}
