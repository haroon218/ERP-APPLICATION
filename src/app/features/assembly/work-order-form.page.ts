import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ItemRef, LookupApi, Warehouse, itemDetail, itemLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { dec, toQtyString } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { MfgApi, WorkOrderRequest } from './mfg.api';

export interface WorkOrderForm {
  warehouseId: string;
  date: string;
  itemId: string;
  qty: string;
  manualIssue: boolean;
  plannedStart: string;
  plannedEnd: string;
  notes: string;
}

/** POST /mfg/work-orders body: dates RFC 3339, the recipe and routing are the item's defaults. */
export function workOrderBody(f: WorkOrderForm): WorkOrderRequest {
  return {
    warehouse_id: f.warehouseId,
    date: rfc3339(f.date),
    item_id: f.itemId,
    qty: toQtyString(f.qty),
    manual_issue: f.manualIssue || undefined,
    planned_start: rfc3339(f.plannedStart) || undefined,
    planned_end: rfc3339(f.plannedEnd) || undefined,
    notes: opt(f.notes),
  };
}

/** New work order: what to make, how many, and where. Parts come from the item's recipe. */
@Component({
  selector: 'erp-work-order-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="New work order" subtitle="Parts and steps come from the item's recipe">
      <a erp-button routerLink="/make/work-orders">All work orders</a>
      <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save <kbd>Ctrl S</kbd></button>
    </erp-page-header>
    <div class="doc-stack">
      <erp-problem-note [problem]="submit.problem()" />
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Item to make" [required]="true" [error]="errors()['item_id']">
            <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="item" [invalid]="!!errors()['item_id']" placeholder="Type the finished item" ariaLabel="Item to make" />
          </erp-form-field>
          <erp-form-field label="Quantity" [required]="true" [error]="errors()['qty']" [hint]="item()?.base_uom_code ?? ''">
            <erp-decimal-input [(value)]="qty" [precision]="precision()" [invalid]="!!errors()['qty']" ariaLabel="Quantity" (enter)="save()" />
          </erp-form-field>
          <erp-form-field label="Warehouse" [required]="true" [error]="errors()['warehouse_id']">
            <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
          </erp-form-field>
          <erp-form-field label="Date" [required]="true" [error]="errors()['date']">
            <erp-input type="date" [(value)]="date" ariaLabel="Date" />
          </erp-form-field>
          <erp-form-field label="Planned start">
            <erp-input type="date" [(value)]="plannedStart" ariaLabel="Planned start" />
          </erp-form-field>
          <erp-form-field label="Planned end" [error]="errors()['planned_end']">
            <erp-input type="date" [(value)]="plannedEnd" ariaLabel="Planned end" />
          </erp-form-field>
          <erp-form-field label="Notes">
            <erp-input [(value)]="notes" ariaLabel="Notes" />
          </erp-form-field>
          <erp-form-field label="Parts" hint="Off: parts are taken from stock automatically when output is recorded.">
            <label class="chk"><input type="checkbox" [checked]="manualIssue()" (change)="manualIssue.set($any($event.target).checked)" /> Issue parts by hand</label>
          </erp-form-field>
        </div>
      </erp-card>
    </div>
  `,
  styles: `
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
      min-height: 36px;
    }
  `,
})
export class WorkOrderFormPage {
  private readonly api = inject(MfgApi);
  private readonly ctx = inject(ContextStore);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;
  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));

  protected readonly item = signal<ItemRef | null>(null);
  protected readonly qty = signal('');
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly date = signal(today());
  protected readonly plannedStart = signal('');
  protected readonly plannedEnd = signal('');
  protected readonly notes = signal('');
  protected readonly manualIssue = signal(false);
  protected readonly precision = computed(() => this.item()?.base_uom_precision ?? 3);

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save the work order', handler: () => this.save() }]);
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
      },
      error: () => this.warehouses.set([]),
    });
  }

  private validate(): Record<string, string> {
    const e: Record<string, string> = {};
    if (!this.item()) e['item_id'] = 'Choose the item to make.';
    if (this.qty() === '' || dec(this.qty()).lte(0)) e['qty'] = 'Enter how many to make.';
    if (!this.warehouseId()) e['warehouse_id'] = 'Choose the warehouse.';
    if (!this.date()) e['date'] = 'Enter the date.';
    if (this.plannedStart() && this.plannedEnd() && this.plannedEnd() < this.plannedStart()) e['planned_end'] = 'The end is before the start.';
    return e;
  }

  protected save(): void {
    if (!this.submit.check(this.validate())) {
      this.toast.warning('Cannot save yet', Object.values(this.errors())[0]);
      return;
    }
    const body = workOrderBody({
      warehouseId: this.warehouseId()!,
      date: this.date(),
      itemId: this.item()!.id,
      qty: this.qty(),
      manualIssue: this.manualIssue(),
      plannedStart: this.plannedStart(),
      plannedEnd: this.plannedEnd(),
      notes: this.notes(),
    });
    this.submit.run(
      (key) => this.api.createWorkOrder(body, key),
      (wo) => {
        this.toast.success(`Work order ${wo.doc_no} created`);
        void this.router.navigate(['/make/work-orders', wo.id]);
      },
    );
  }
}
