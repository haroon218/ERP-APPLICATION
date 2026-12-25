import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, Warehouse, itemDetail, itemLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import {
  ButtonComponent,
  CardComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, formatMoney } from '../../shared/util/decimal';
import { ItemLine, blankItemLine, defaultsFor, linePrecision, uomOptions } from '../../shared/util/doc-lines';
import { dateOnly } from '../../shared/util/dates';
import { today } from '../../shared/util/load';
import { ADJUSTMENT_STATUS, Adjustment, ReasonCode, WriteOffApi, batchItem, lossReasons, writeOffBody } from './write-off.api';

/**
 * Write Off: stock that is damaged, expired, stolen or wasted leaves the books at its cost, into the loss
 * account of its reason (Scenario 8). Batch items take the earliest expiry first unless a batch is named.
 */
@Component({
  selector: 'erp-write-off-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    ButtonComponent,
    CardComponent,
    DataGridComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    LineGridComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Write off" subtitle="Damaged, expired or missing stock leaves the books at its cost, as a loss">
      @if (canList) {<a erp-button routerLink="/inventory/adjustments">All adjustments</a>}
      <button erp-button type="button" (click)="reset()">Clear <kbd>Alt N</kbd></button>
      <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Write off <kbd>Ctrl S</kbd></button>
    </erp-page-header>

    @if (mastersError(); as err) {
      <erp-error-state [problem]="err" (retry)="loadMasters()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {
      <div class="doc-stack">
        @if (saveError(); as p) {
          <div class="note note-danger" role="alert">
            <strong>{{ p.title }}</strong>
            @if (p.detail) {
              <span>{{ p.detail }}</span>
            }
            @if (p.fix) {
              <span>{{ p.fix }}</span>
            }
          </div>
        }
        <erp-card>
          <div class="doc-head">
            <erp-form-field label="Reason" [required]="true" [error]="errors()['reason_code']">
              <erp-select [options]="reasonOptions()" [(value)]="reason" [invalid]="!!errors()['reason_code']" ariaLabel="Reason" />
            </erp-form-field>
            <erp-form-field label="Warehouse" [required]="true" [error]="errors()['warehouse_id']">
              <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
            </erp-form-field>
            <erp-form-field label="Date" [required]="true">
              <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
            </erp-form-field>
            <erp-form-field label="Note" hint="What happened, for the loss report.">
              <erp-input [(value)]="notes" ariaLabel="Note" />
            </erp-form-field>
          </div>
        </erp-card>

        <erp-card title="Items lost" [flush]="true">
          <erp-line-grid [columns]="columns()" [rows]="rows()" (rowsChange)="rows.set($event)" [newRow]="newRow" (lookupPicked)="onItemPicked($event)" />
          @if (errors()['lines']; as msg) {
            <p class="line-error" role="alert">{{ msg }}</p>
          }
          @if (hasBatches()) {
            <p class="muted hint">Leave the batch empty to take the batch that expires first.</p>
          }
        </erp-card>

        <erp-card title="Latest write-offs" [flush]="true">
          <erp-data-grid
            [columns]="recentColumns"
            [rows]="recent()"
            [loading]="recentLoading()"
            [error]="recentError()"
            scrollHeight="320px"
            emptyTitle="No write-offs yet"
            emptyMessage="Losses you write off show here with their value."
            (retry)="loadRecent()"
            (rowClick)="open($event)"
          />
        </erp-card>
      </div>
    }
  `,
  styles: `
    .hint {
      margin: 0;
      padding: var(--sp-2) var(--sp-3) var(--sp-3);
      font-size: 13px;
    }
    .line-error {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class WriteOffPage {
  private readonly api = inject(WriteOffApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  protected readonly canList = inject(AuthStore).can('inventory.adjustment.view');

  protected readonly newRow = blankItemLine;

  private readonly warehouses = signal<Warehouse[]>([]);
  private readonly reasons = signal<ReasonCode[]>([]);
  protected readonly ready = signal(false);
  protected readonly mastersError = signal<ProblemDetails | null>(null);

  protected readonly reason = signal<string | null>(null);
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly docDate = signal(today());
  protected readonly notes = signal('');
  protected readonly rows = signal<ItemLine[]>([blankItemLine()]);

  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  private idempotencyKey = newIdempotencyKey();

  protected readonly recent = signal<Adjustment[]>([]);
  protected readonly recentLoading = signal(false);
  protected readonly recentError = signal<ProblemDetails | null>(null);

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly reasonOptions = computed(() => this.reasons().map((r) => ({ value: r.code, label: r.name })));
  protected readonly hasBatches = computed(() => this.rows().some((l) => batchItem(l.item)));

  protected readonly columns = computed<LineColumn<ItemLine>[]>(() => [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name, code or scan', error: (_, i) => this.errors()[`lines[${i}].item_id`] },
    { key: 'uom_id', header: 'Unit', type: 'select', width: '110px', options: (r) => uomOptions(r.item) },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '120px', precision: linePrecision, error: (_, i) => this.errors()[`lines[${i}].qty`] },
    ...(this.hasBatches()
      ? [{ key: 'lot_no', header: 'Batch', type: 'text' as const, width: '140px', placeholder: 'First to expire', enabled: (r: ItemLine) => batchItem(r.item), error: (_: ItemLine, i: number) => this.errors()[`lines[${i}].lot_no`] }]
      : []),
    { key: 'stock', header: 'In stock', type: 'readonly', width: '110px', numeric: true, format: (r) => (r.item?.on_hand != null ? `${r.item.on_hand} ${r.item.base_uom_code}` : '') },
  ]);

  protected readonly recentColumns: GridColumn<Adjustment>[] = [
    { field: 'doc_no', header: 'No.', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '130px', format: (r) => dateOnly(r.doc_date) },
    { field: 'reason', header: 'Reason', format: (r) => this.reasonName(r.reason_code_id) },
    { field: 'notes', header: 'Note', format: (r) => r.notes ?? '' },
    { field: 'total_value', header: 'Value', type: 'money', width: '140px' },
    { field: 'status', header: 'Status', type: 'badge', width: '170px', format: (r) => ADJUSTMENT_STATUS[r.status]?.label ?? r.status, tone: (r) => ADJUSTMENT_STATUS[r.status]?.tone ?? 'neutral' },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Write off the items', handler: () => this.save() },
      { combo: 'alt+n', description: 'New write-off', handler: () => this.reset() },
    ]);
    this.loadMasters();
  }

  protected loadMasters(): void {
    this.mastersError.set(null);
    forkJoin([this.lookups.warehouses(), this.api.reasons()]).subscribe({
      next: ([w, reasons]) => {
        this.warehouses.set(w);
        this.reasons.set(lossReasons(reasons));
        this.ready.set(true);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
        if (!this.reason()) this.reason.set(this.reasons().find((r) => r.kind === 'damage')?.code ?? this.reasons()[0]?.code ?? null);
        this.loadRecent();
      },
      error: (e: unknown) => {
        this.lookups.reset();
        this.mastersError.set(toProblem(e));
      },
    });
  }

  protected loadRecent(): void {
    this.recentLoading.set(true);
    this.recentError.set(null);
    this.api.recent().subscribe({
      next: (list) => {
        this.recent.set(list);
        this.recentLoading.set(false);
      },
      error: (e: unknown) => {
        this.recentError.set(toProblem(e));
        this.recentLoading.set(false);
      },
    });
  }

  protected open(a: Adjustment): void {
    if (this.canList) void this.router.navigate(['/inventory/adjustments', a.id]);
  }

  private reasonName(id: string | null): string {
    return this.reasons().find((r) => r.id === id)?.name ?? '';
  }

  protected onItemPicked(e: { index: number; key: string; option: unknown }): void {
    const row = this.rows()[e.index];
    if (!row?.item) return;
    // Losses are counted in the unit the stock is kept in, not the purchase pack.
    const uom = defaultsFor(row.item, 'sales').uom_id;
    this.rows.update((list) => list.map((l, i) => (i === e.index ? { ...l, uom_id: uom } : l)));
  }

  private validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    if (!this.reason()) errors['reason_code'] = 'Choose why the stock is lost.';
    if (!this.warehouseId()) errors['warehouse_id'] = 'Choose the warehouse.';
    const lines = this.rows().filter((l) => l.item);
    if (!lines.length) errors['lines'] = 'Add the items that are lost.';
    this.rows().forEach((l, i) => {
      if (!l.item) return;
      if (l.qty === '' || dec(l.qty).lte(0)) errors[`lines[${i}].qty`] = 'Enter how many are lost.';
    });
    return errors;
  }

  protected save(): void {
    if (this.saving() || !this.ready()) return;
    const errors = this.validate();
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning('Cannot write off yet', Object.values(errors)[0]);
      return;
    }
    const body = writeOffBody({ warehouseId: this.warehouseId()!, date: this.docDate(), reason: this.reason()!, notes: this.notes(), lines: this.rows() });
    this.saving.set(true);
    this.api.writeOff(body, this.idempotencyKey).subscribe({
      next: (doc) => {
        if (doc.status === 'submitted') {
          this.toast.warning(`Write-off ${doc.doc_no} is waiting for approval`, `Value ${formatMoney(doc.total_value)}. Stock leaves the books once it is approved.`);
        } else {
          this.toast.success(`Write-off ${doc.doc_no} posted`, `Loss of ${formatMoney(doc.total_value)} booked.`);
        }
        this.reset();
        this.loadRecent();
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.idempotencyKey = newIdempotencyKey();
        this.saveError.set(p);
        this.errors.set(fieldErrors(p));
        this.saving.set(false);
      },
    });
  }

  protected reset(): void {
    this.idempotencyKey = newIdempotencyKey();
    this.notes.set('');
    this.rows.set([blankItemLine()]);
    this.errors.set({});
    this.saveError.set(null);
    this.saving.set(false);
  }
}
