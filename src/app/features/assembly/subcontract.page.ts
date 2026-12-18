import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, PartyRef, Warehouse, itemDetail, itemLabel, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  FormFieldComponent,
  LineColumn,
  LineGridComponent,
  LineRow,
  PageHeaderComponent,
  SelectComponent,
  newRowId,
} from '../../shared/ui';
import { rfc3339 } from '../../shared/util/dates';
import { dec, formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { ShopfloorApi, SubcontractOrder } from './shopfloor.api';

interface MatRow extends LineRow {
  item: ItemRef | null;
  qty: string;
}

const blankMat = (): MatRow => ({ _id: newRowId(), item: null, qty: '' });

const STATUS: Record<SubcontractOrder['status'], string> = {
  draft: 'Draft',
  sent: 'At the vendor',
  partially_received: 'Part back',
  received: 'Back',
  cancelled: 'Cancelled',
};

/** What stops a subcontract order from being sent, or null. */
export function subcontractProblem(vendor: boolean, item: boolean, qty: string, materials: { item: unknown; qty: string }[]): string | null {
  if (!vendor) return 'Choose the vendor who does the work.';
  if (!item) return 'Choose what comes back.';
  if (!qty || dec(qty).lte(0)) return 'Give how many come back.';
  const m = materials.filter((r) => r.item);
  if (!m.length) return 'Add the material you send.';
  if (m.some((r) => !r.qty || dec(r.qty).lte(0))) return 'Every material needs a quantity.';
  return null;
}

/**
 * Make → Subcontracting (X8, ADR-0054): send material to a vendor who makes or finishes the goods for a fee per
 * unit. The material leaves stock for the vendor; what comes back carries the material's cost plus the fee (owed to
 * the vendor). The last receipt settles material left at the vendor.
 */
@Component({
  selector: 'erp-subcontract-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, LineGridComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Subcontracting" subtitle="Material sent to a vendor who makes or finishes the goods for a fee.">
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-sc (click)="start()">Send to a vendor</button>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar"><erp-select [options]="statuses" [value]="status()" (valueChange)="status.set($event ?? '')" ariaLabel="Status" /></div>
      @if (error(); as p) {<p class="err" role="alert">{{ p.detail || p.title }}</p>}
      <table class="erp-table" aria-label="Subcontract orders">
        <thead><tr><th>No.</th><th>Date</th><th>Vendor</th><th>Comes back</th><th class="num">Ordered</th><th class="num">Back</th><th class="num">Fee / unit</th><th>Status</th><th></th></tr></thead>
        <tbody>
          @for (o of rows(); track o.id) {
            <tr>
              <td>{{ o.doc_no }}</td>
              <td>{{ o.date | date: 'mediumDate' }}</td>
              <td>{{ o.vendor_name }}</td>
              <td>{{ o.item_name }} <span class="muted">({{ o.item_code }})</span></td>
              <td class="num">{{ qty(o.qty_ordered) }}</td>
              <td class="num">{{ qty(o.qty_received) }}</td>
              <td class="num">{{ money(o.fee_per_unit) }}</td>
              <td><erp-badge [tone]="o.status === 'received' ? 'success' : o.status === 'cancelled' ? 'neutral' : 'warning'">{{ statusText(o) }}</erp-badge></td>
              <td>@if (canReceive && (o.status === 'sent' || o.status === 'partially_received')) {<button erp-button size="sm" type="button" [attr.data-receive]="o.doc_no" (click)="openReceive(o)">Receive</button>}</td>
            </tr>
          } @empty {
            <tr><td colspan="9" class="muted">Nothing sent out. Use this when a vendor polishes, paints, stitches or assembles for you.</td></tr>
          }
        </tbody>
      </table>
    </erp-card>

    <erp-dialog title="Send to a vendor" [(visible)]="formOpen" width="760px">
      <div class="doc-head">
        <erp-form-field label="Vendor" [required]="true">
          <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" ariaLabel="Vendor" />
        </erp-form-field>
        <erp-form-field label="Comes back as" [required]="true">
          <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="product" ariaLabel="Comes back as" />
        </erp-form-field>
        <erp-form-field label="How many" [required]="true"><erp-decimal-input [(value)]="fQty" [precision]="3" ariaLabel="How many come back" /></erp-form-field>
        <erp-form-field label="Fee per unit"><erp-decimal-input [(value)]="fFee" [precision]="2" ariaLabel="Fee per unit" /></erp-form-field>
        <erp-form-field label="Warehouse"><erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" /></erp-form-field>
      </div>
      <p class="muted">Material you send:</p>
      <erp-line-grid [columns]="columns" [rows]="mats()" (rowsChange)="mats.set($event)" [newRow]="newMat" />
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="formOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-send-sc [loading]="busy()" (click)="send()">Send</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Receive ' + (shown()?.doc_no ?? '')" [(visible)]="receiveOpen">
      @if (shown(); as o) {<p>{{ o.item_name }} from {{ o.vendor_name }}: {{ qty(o.qty_received) }} of {{ qty(o.qty_ordered) }} back so far.</p>}
      <div class="doc-head">
        <erp-form-field label="Back now"><erp-decimal-input [(value)]="rQty" [precision]="3" ariaLabel="Back now" /></erp-form-field>
        <erp-form-field label="Last receipt">
          <label class="chk"><input type="checkbox" [checked]="rFinal()" (change)="rFinal.set($any($event.target).checked)" /> Nothing more will come back</label>
        </erp-form-field>
        @if (rFinal()) {
          <erp-form-field label="Material the vendor still holds" hint="Material not used and not returned.">
            <erp-select [options]="shortages" [(value)]="rShortage" ariaLabel="Shortage" />
          </erp-form-field>
        }
      </div>
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="receiveOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-confirm-receive [loading]="busy()" (click)="receive()">Receive</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .bar { max-width: 260px; padding: var(--sp-3); }
    .err { color: var(--danger); margin: var(--sp-2) var(--sp-3); }
    .chk { display: inline-flex; gap: var(--sp-2); align-items: center; font-size: 13px; min-height: 36px; }
  `,
})
export class SubcontractPage {
  private readonly api = inject(ShopfloorApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('mfg.subcontract.create');
  protected readonly canReceive = this.auth.can('mfg.subcontract.post');
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly newMat = blankMat;
  protected readonly statuses = [
    { value: '', label: 'All' },
    { value: 'sent', label: 'At the vendor' },
    { value: 'partially_received', label: 'Part back' },
    { value: 'received', label: 'Back' },
  ];
  protected readonly shortages = [
    { value: 'absorb', label: 'Add its cost to the goods' },
    { value: 'write_off', label: 'Write it off as a loss' },
    { value: 'charge_back', label: 'Charge the vendor (debit note)' },
  ];
  protected readonly columns: LineColumn<MatRow>[] = [
    { key: 'item', header: 'Material', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name or code' },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '140px', precision: 3 },
    { key: 'uom', header: 'Unit', type: 'readonly', width: '80px', format: (r) => r.item?.base_uom_code ?? '' },
  ];

  protected readonly status = signal('');
  protected readonly rows = signal<SubcontractOrder[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly busy = signal(false);
  protected readonly fError = signal('');
  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly warehouseId = signal<string | null>(null);

  protected readonly formOpen = signal(false);
  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly product = signal<ItemRef | null>(null);
  protected readonly fQty = signal('');
  protected readonly fFee = signal('');
  protected readonly mats = signal<MatRow[]>([blankMat()]);
  private key = newIdempotencyKey();

  protected readonly receiveOpen = signal(false);
  protected readonly shown = signal<SubcontractOrder | null>(null);
  protected readonly rQty = signal('');
  protected readonly rFinal = signal(true);
  protected readonly rShortage = signal<string | null>('absorb');

  constructor() {
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
      },
      error: () => this.warehouses.set([]),
    });
    effect(() => {
      this.status();
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.error.set(null);
    this.api.subcontracts(this.status()).subscribe({ next: (r) => this.rows.set(r), error: (e: unknown) => this.error.set(toProblem(e)) });
  }

  protected qty(v: string): string {
    return trimZeros(v);
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected statusText(o: SubcontractOrder): string {
    return STATUS[o.status] ?? o.status;
  }

  protected start(): void {
    this.vendor.set(null);
    this.product.set(null);
    this.fQty.set('');
    this.fFee.set('');
    this.mats.set([blankMat()]);
    this.fError.set('');
    this.key = newIdempotencyKey();
    this.formOpen.set(true);
  }

  protected send(): void {
    const p = subcontractProblem(!!this.vendor(), !!this.product(), this.fQty(), this.mats());
    if (p) return this.fError.set(p);
    if (!this.warehouseId()) return this.fError.set('Choose the warehouse.');
    this.busy.set(true);
    this.api
      .sendSubcontract(
        {
          warehouse_id: this.warehouseId()!,
          date: rfc3339(today()),
          vendor_id: this.vendor()!.id,
          item_id: this.product()!.id,
          qty: this.fQty(),
          fee_per_unit: this.fFee() || '0',
          materials: this.mats().filter((m) => m.item).map((m) => ({ item_id: m.item!.id, qty: m.qty })),
        },
        this.key,
      )
      .subscribe({
        next: (o) => {
          this.busy.set(false);
          this.formOpen.set(false);
          this.toast.success(`${o.doc_no} sent`, 'The material is at the vendor until the goods come back.');
          this.load();
        },
        error: (e: unknown) => this.failed(e),
      });
  }

  protected openReceive(o: SubcontractOrder): void {
    this.shown.set(o);
    const left = dec(o.qty_ordered).minus(dec(o.qty_received));
    this.rQty.set(left.gt(0) ? trimZeros(left.toString()) : '');
    this.rFinal.set(true);
    this.rShortage.set('absorb');
    this.fError.set('');
    this.key = newIdempotencyKey();
    this.receiveOpen.set(true);
  }

  protected receive(): void {
    const o = this.shown();
    if (!o) return;
    if (!this.rQty() || dec(this.rQty()).lte(0)) return this.fError.set('Give how many came back.');
    this.busy.set(true);
    this.api
      .receiveSubcontract(o.id, { date: rfc3339(today()), qty: this.rQty(), final: this.rFinal(), shortage: this.rFinal() ? (this.rShortage() ?? 'absorb') : undefined }, this.key)
      .subscribe({
        next: (r) => {
          this.busy.set(false);
          this.receiveOpen.set(false);
          this.toast.success(`${o.doc_no}: ${trimZeros(this.rQty())} received`, `Cost ${formatMoney(r.output_cost)}.`);
          this.load();
        },
        error: (e: unknown) => this.failed(e),
      });
  }

  private failed(e: unknown): void {
    this.busy.set(false);
    const p = toProblem(e);
    if (p.status >= 400 && p.status < 500) this.key = newIdempotencyKey();
    this.fError.set(p.detail || p.title);
  }
}
