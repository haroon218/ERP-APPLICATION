import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ApiClient } from '../../core/http/api-client';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { AuthStore } from '../../core/auth/auth.store';
import { LookupApi, Warehouse, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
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
  imports: [ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Day-end waste" subtitle="At closing, what is past its last selling day goes in the bin and is written off">
      @if (canWrite) {
        <button erp-button variant="primary" type="button" data-write-off-stale [loading]="busy()" [disabled]="!picked().length" (click)="asking.set(true)">{{ picked().length ? 'Write off ' + picked().length + (picked().length === 1 ? ' batch' : ' batches') : 'Write off' }}</button>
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
      <div class="kpis">
        <div><b>{{ rows().length }}</b><span>Batches past their day</span></div>
        <div [class.warn]="rows().length > 0"><b>{{ saleValue() }}</b><span>Would have sold for</span></div>
      </div>
      <erp-card [flush]="true">
        <div class="scroll"><table class="erp-table" aria-label="Stale stock">
          <thead><tr>@if (canWrite) {<th></th>}<th>Item</th><th>Batch</th><th>Made</th><th>Last selling day</th><th class="num">Left</th><th class="num">Sale value</th></tr></thead>
          <tbody>
            @for (r of rows(); track r.lot_id) {
              <tr>
                @if (canWrite) {<td class="tick"><input type="checkbox" [checked]="!skip().has(r.lot_id)" (change)="toggle(r.lot_id)" [attr.aria-label]="'Write off ' + r.name + ' ' + r.lot_no" /></td>}
                <td><strong>{{ r.name }}</strong>&ngsp;<span class="muted">{{ r.code }}</span></td>
                <td>{{ r.lot_no }}</td>
                <td>{{ r.made_on }}</td>
                <td>{{ r.expiry_date }}</td>
                <td class="num">{{ qty(r.qty) }} {{ r.uom }}</td>
                <td class="num">{{ lineValue(r) }}</td>
              </tr>
            } @empty {
              <tr><td colspan="7"><erp-empty-state title="Nothing is past its last selling day" message="Items with a shelf life get a sell-by date when they are baked." /></td></tr>
            }
          </tbody>
        </table></div>
      </erp-card>
    </div>
    <erp-dialog title="Write off the waste?" [(visible)]="asking">
      <p>{{ picked().length }} {{ picked().length === 1 ? 'batch leaves' : 'batches leave' }} the stock and the cost goes to waste. This cannot be undone.</p>
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="asking.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" data-confirm-waste [loading]="busy()" (click)="writeOff()">Write off</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .scroll { overflow-x: auto; }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    .tick { width: 44px; }
    .foot { display: flex; justify-content: flex-end; gap: var(--sp-2); }
    .kpis { margin: 0; }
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
  /** Batches the baker keeps out of the write-off (still being counted, or given away). */
  protected readonly skip = signal<ReadonlySet<string>>(new Set());
  protected readonly picked = computed(() => this.rows().filter((r) => !this.skip().has(r.lot_id)));
  protected readonly asking = signal(false);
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

  protected toggle(lot: string): void {
    this.skip.update((s) => {
      const n = new Set(s);
      if (!n.delete(lot)) n.add(lot);
      return n;
    });
  }

  protected lineValue(r: StaleRow): string {
    return formatMoney(staleSaleValue([r]));
  }

  protected load(): void {
    const wh = this.warehouseId();
    if (!wh) return;
    this.error.set(null);
    this.skip.set(new Set());
    this.api.stale(wh, this.date()).subscribe({ next: (r) => this.rows.set(r), error: (e: unknown) => this.error.set(toProblem(e)) });
  }

  protected writeOff(): void {
    const wh = this.warehouseId();
    if (!wh || this.busy() || !this.picked().length) return;
    this.busy.set(true);
    const body = {
      warehouse_id: wh,
      date: rfc3339(this.date()),
      reason_code: 'STALE',
      notes: 'Day-end waste',
      lines: this.picked().map((r) => ({ item_id: r.item_id, lot_id: r.lot_id, qty: r.qty })),
    };
    this.http.post<{ doc_no: string; total_value: string }>('/inventory/write-offs', body, { silent: true, idempotencyKey: this.key }).subscribe({
      next: (a) => {
        this.busy.set(false);
        this.asking.set(false);
        this.key = newIdempotencyKey();
        this.toast.success(`${a.doc_no} written off`, `Cost ${formatMoney(a.total_value.replace('-', ''))}.`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.asking.set(false);
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.key = newIdempotencyKey();
        this.error.set(p);
      },
    });
  }
}
