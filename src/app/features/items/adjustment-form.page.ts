import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, of, tap } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, Warehouse, itemDetail, itemLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import {
  ButtonComponent,
  CardComponent,
  FormActionsComponent,
  FormFieldComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { dec, formatQty } from '../../shared/util/decimal';
import { blankItemLine, defaultsFor, linePrecision, uomOptions } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { AdjustRow, ReasonCode, WriteOffApi, adjustBody, batchItem } from './write-off.api';

export const blankAdjust = (): AdjustRow => ({ ...blankItemLine(), way: 'in', cost: '' });

/** Stock → New adjustment: put a wrong stock figure right, by adding or taking out. */
@Component({
  selector: 'erp-adjustment-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, FormActionsComponent, FormFieldComponent, InputComponent, LineGridComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-page-header title="New adjustment" subtitle="Add stock that was found or take out stock that is not there" back="/inventory/adjustments" backLabel="Stock adjustments" />
    <div class="doc-stack">
      <erp-problem-note [problem]="submit.problem()" />
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Reason" [required]="true" [error]="submit.errors()['reason_code']"><erp-select [options]="reasonOptions()" [(value)]="reason" ariaLabel="Reason" /></erp-form-field>
          <erp-form-field label="Warehouse" [required]="true" [error]="submit.errors()['warehouse_id']"><erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" /></erp-form-field>
          <erp-form-field label="Date" [required]="true"><erp-input type="date" [(value)]="date" ariaLabel="Date" /></erp-form-field>
          <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Note" /></erp-form-field>
        </div>
      </erp-card>
      <erp-card title="Items" subtitle="An empty cost adds stock at the item's average cost" [flush]="true">
        <erp-line-grid [columns]="columns()" [rows]="rows()" (rowsChange)="rows.set($event)" [newRow]="newRow" (lookupPicked)="picked($event)" />
        @if (submit.errors()['lines']; as msg) {<p class="err" role="alert">{{ msg }}</p>}
      </erp-card>
      <erp-form-actions>
        <a erp-button routerLink="/inventory/adjustments">Cancel</a>
        <button erp-button type="button" data-save-draft [loading]="submit.saving()" (click)="save(true)">Save as draft</button>
        <button erp-button variant="primary" type="button" data-post-adjustment [loading]="submit.saving()" (click)="save(false)">Post adjustment <kbd>Ctrl S</kbd></button>
      </erp-form-actions>
    </div>
  `,
  styles: `
    .err {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class AdjustmentFormPage {
  private readonly api = inject(WriteOffApi);
  private readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly newRow = blankAdjust;
  protected readonly submit = submitState();
  private readonly warehouses = toSignal(
    this.lookups.warehouses().pipe(
      catchError(() => of([] as Warehouse[])),
      tap((w) => queueMicrotask(() => this.warehouseId() || this.warehouseId.set(warehouseOptionsFor(w, this.ctx.branchId())[0]?.value ?? null))),
    ),
    { initialValue: [] as Warehouse[] },
  );
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  private readonly reasons = toSignal(this.api.reasons().pipe(catchError(() => of([] as ReasonCode[]))), { initialValue: [] as ReasonCode[] });
  protected readonly reasonOptions = computed(() => this.reasons().map((r) => ({ value: r.code, label: r.name })));

  protected readonly reason = signal<string | null>(null);
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly date = signal(today());
  protected readonly notes = signal('');
  protected readonly rows = signal<AdjustRow[]>([blankAdjust()]);
  private readonly batches = computed(() => this.rows().some((r) => batchItem(r.item)));

  protected readonly columns = computed<LineColumn<AdjustRow>[]>(() => [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name, code or scan' },
    { key: 'way', header: 'Change', type: 'select', width: '120px', options: () => [{ value: 'in', label: 'Add' }, { value: 'out', label: 'Take out' }] },
    { key: 'qty', header: 'Quantity', type: 'decimal', width: '110px', precision: linePrecision, error: (_, i) => this.submit.errors()[`lines[${i}].qty`] },
    { key: 'uom_id', header: 'Unit', type: 'select', width: '100px', options: (r) => uomOptions(r.item) },
    { key: 'cost', header: 'Cost each', type: 'decimal', width: '110px', precision: 4, enabled: (r) => r.way === 'in' },
    ...(this.batches()
      ? [
          { key: 'lot_no', header: 'Batch', type: 'text' as const, width: '130px', enabled: (r: AdjustRow) => batchItem(r.item) },
          { key: 'expiry', header: 'Expiry', type: 'date' as const, width: '140px', enabled: (r: AdjustRow) => batchItem(r.item) && r.way === 'in' },
        ]
      : []),
    { key: 'stock', header: 'In stock', type: 'readonly', width: '110px', numeric: true, format: (r) => (r.item?.on_hand != null ? formatQty(r.item.on_hand, 3, r.item.base_uom_code) : '') },
  ]);

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Post the adjustment', handler: () => this.save(false) }]);
  }

  protected picked(e: { index: number }): void {
    const item = this.rows()[e.index]?.item;
    if (item) this.rows.update((l) => l.map((r, i) => (i === e.index ? { ...r, uom_id: defaultsFor(item, 'sales').uom_id } : r)));
  }

  protected save(draft: boolean): void {
    const errors: Record<string, string> = {};
    if (!this.reason()) errors['reason_code'] = 'Choose the reason.';
    if (!this.warehouseId()) errors['warehouse_id'] = 'Choose the warehouse.';
    if (!this.rows().some((r) => r.item)) errors['lines'] = 'Add the items whose stock is wrong.';
    this.rows().forEach((r, i) => {
      if (r.item && !dec(r.qty || '0').gt(0)) errors[`lines[${i}].qty`] = 'Enter how many.';
    });
    if (!this.submit.check(errors)) {
      this.toast.warning('Cannot save yet', Object.values(errors)[0]);
      return;
    }
    const body = adjustBody({ warehouseId: this.warehouseId()!, date: this.date(), reason: this.reason()!, notes: this.notes(), draft, lines: this.rows() });
    this.submit.run(
      (key) => this.api.adjust(body, key),
      (a) => {
        if (a.status === 'submitted') this.toast.warning(`${a.doc_no} is waiting for approval`, 'Stock changes once it is approved.');
        else this.toast.success(`${a.doc_no} ${a.status === 'draft' ? 'saved as a draft' : 'posted'}`);
        void this.router.navigate(['/inventory/adjustments', a.id]);
      },
    );
  }
}
