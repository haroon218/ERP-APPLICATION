import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PartyRef, Warehouse, itemDetail, itemLabel, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { addDays, dateOnly } from '../../shared/util/dates';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { ItemLine, blankItemLine, defaultsFor, linePrecision, priceIn, reconcileLines, uomOf, uomOptions } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { ApprovalApi, approvalBody } from './approval.api';

/** Give goods on approval: they leave the shelf but stay the company's stock until the customer decides. */
@Component({
  selector: 'erp-approval-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, LineGridComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-page-header title="Give goods on approval" subtitle="The customer takes them home to decide. Nothing is owed until they keep something." back="/sales/approval" backLabel="On approval" />
    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <div class="doc-split">
        <div class="doc-stack">
          <erp-problem-note [problem]="submit.problem()" />
          <erp-card>
            <div class="doc-head">
              <erp-form-field label="Customer" [required]="true" [error]="errors()['customer_id']">
                <erp-autocomplete #customerBox [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" [invalid]="!!errors()['customer_id']" placeholder="Type the customer's name or phone" ariaLabel="Customer" />
              </erp-form-field>
              <erp-form-field label="Date" [required]="true"><erp-input type="date" [(value)]="docDate" ariaLabel="Date" /></erp-form-field>
              <erp-form-field label="Return by" hint="After this date the list shows it as late." [error]="errors()['return_by']"><erp-input type="date" [(value)]="returnBy" ariaLabel="Return by" /></erp-form-field>
              <erp-form-field label="From" [required]="true" [error]="errors()['warehouse_id']">
                <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
              </erp-form-field>
              <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Note" /></erp-form-field>
            </div>
          </erp-card>
          <erp-card title="Items" [flush]="true">
            <erp-line-grid [columns]="columns" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="newRow" (lookupPicked)="onItemPicked($event)" />
            @if (errors()['lines']; as msg) {<p class="line-error" role="alert">{{ msg }}</p>}
          </erp-card>
        </div>
        <erp-card title="Total">
          <div class="doc-stack">
            <dl class="totals">
              <dt class="grand">Value at sale price</dt>
              <dd class="grand">{{ giveValue() | money }}</dd>
            </dl>
            <p class="muted small">The price is what the customer pays for anything they keep.</p>
            <button erp-button variant="primary" size="lg" type="button" [loading]="submit.saving()" (click)="save()">Give on approval <kbd>Ctrl S</kbd></button>
          </div>
        </erp-card>
      </div>
    }
  `,
  styles: `
    .small {
      margin: 0;
      font-size: 12.5px;
    }
    .line-error {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class ApprovalFormPage {
  private readonly api = inject(ApprovalApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  /** `?customer_id=`: the customer who takes the goods. */
  readonly customer_id = input<string>('');

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly newRow = blankItemLine;
  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;
  protected readonly loadError = signal<ProblemDetails | null>(null);
  private readonly warehouses = signal<Warehouse[]>([]);

  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly docDate = signal(today());
  protected readonly returnBy = signal(addDays(today(), 7));
  protected readonly notes = signal('');
  protected readonly rows = signal<ItemLine[]>([blankItemLine()]);
  private readonly customerBox = viewChild<AutocompleteComponent<PartyRef>>('customerBox');

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly giveValue = computed(() =>
    toFixed(sum(this.rows().filter((l) => l.item && l.qty && l.price).map((l) => dec(l.qty).times(l.price).toFixed(2))), 2),
  );

  protected readonly columns: LineColumn<ItemLine>[] = [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name, code or scan', error: (_, i) => this.errors()[`lines[${i}].item_id`] },
    { key: 'uom_id', header: 'Unit', type: 'select', width: '84px', options: (r) => uomOptions(r.item) },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '84px', precision: linePrecision, error: (_, i) => this.errors()[`lines[${i}].qty`] },
    { key: 'price', header: 'Price', type: 'decimal', width: '100px', precision: 2 },
    { key: 'value', header: 'Value', type: 'readonly', width: '100px', numeric: true, format: (r) => (r.item && r.qty && r.price ? formatMoney(dec(r.qty).times(r.price)) : '') },
    { key: 'stock', header: 'In stock', type: 'readonly', width: '96px', numeric: true, format: (r) => (r.item?.on_hand != null ? `${r.item.on_hand} ${r.item.base_uom_code}` : '') },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Give the goods on approval', handler: () => this.save() }]);
    effect(() => {
      const id = this.customer_id();
      if (id) untracked(() => this.lookups.party(id).subscribe({ next: (p) => this.customer.set(p), error: () => undefined }));
    });
    this.load();
    setTimeout(() => this.customerBox()?.focus());
  }

  protected load(): void {
    this.loadError.set(null);
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
      },
      error: (e: unknown) => {
        this.lookups.reset();
        this.loadError.set(toProblem(e));
      },
    });
  }

  protected setRows(next: ItemLine[]): void {
    const prev = this.rows();
    const repriced = next.map((l) => {
      const p = prev.find((x) => x._id === l._id);
      const uom = uomOf(l.item, l.uom_id);
      return p && l.item && uom && p.item === l.item && p.uom_id !== l.uom_id ? { ...l, price: priceIn(l.item, uom, 'sales') } : l;
    });
    this.rows.set(reconcileLines(prev, repriced, false));
  }

  protected onItemPicked(e: { index: number; key: string; option: unknown }): void {
    const row = this.rows()[e.index];
    if (!row?.item) return;
    const d = defaultsFor(row.item, 'sales');
    this.setRows(this.rows().map((l, i) => (i === e.index ? { ...l, uom_id: d.uom_id, price: d.price === '0' ? '' : d.price } : l)));
  }

  private validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    if (!this.customer()) errors['customer_id'] = 'Choose who takes the goods.';
    if (!this.warehouseId()) errors['warehouse_id'] = 'Choose the warehouse.';
    if (!this.rows().some((l) => l.item)) errors['lines'] = 'Add the items the customer takes.';
    this.rows().forEach((l, i) => {
      if (l.item && (l.qty === '' || dec(l.qty).lte(0))) errors[`lines[${i}].qty`] = 'Enter how many.';
    });
    if (this.returnBy() && this.returnBy() < this.docDate()) errors['return_by'] = 'This is before the date.';
    return errors;
  }

  protected save(): void {
    if (this.submit.saving()) return;
    if (!this.submit.check(this.validate())) {
      this.toast.warning('Cannot give on approval yet', Object.values(this.errors())[0]);
      return;
    }
    const who = this.customer()!;
    const body = approvalBody({ customerId: who.id, warehouseId: this.warehouseId()!, date: this.docDate(), returnBy: this.returnBy(), notes: this.notes(), lines: this.rows() });
    this.submit.run(
      (key) => this.api.issue(body, key),
      (note) => {
        this.toast.success(`${note.doc_no}: goods out on approval`, `${who.name} has them until ${this.returnBy() ? dateOnly(this.returnBy()) : 'they decide'}. Nothing is owed yet.`);
        void this.router.navigateByUrl('/sales/approval');
      },
    );
  }
}
