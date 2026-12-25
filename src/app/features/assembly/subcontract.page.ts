import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DayPipe } from '../../shared/pipes/format.pipes';
import { LINKS } from '../reports/link-style';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, PartyRef, Warehouse, itemDetail, itemLabel, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, InputComponent, LineColumn, LineGridComponent, LineRow, PageHeaderComponent, SelectComponent, SkeletonComponent, newRowId } from '../../shared/ui';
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
  imports: [AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, LineGridComponent, PageHeaderComponent, SelectComponent, InputComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent, DayPipe, RouterLink],
  template: `
    <erp-page-header title="Subcontracting" subtitle="Material sent to a vendor who makes or finishes the goods for a fee">
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-sc (click)="start()">Send to a vendor</button>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <div class="seg" role="group" aria-label="Status">
          @for (o of statuses; track o.value) {<button type="button" [attr.aria-pressed]="status() === o.value" (click)="status.set(o.value)">{{ o.label }}</button>}
        </div>
      </div>
      @if (error(); as p) {
        <erp-error-state [problem]="p" (retry)="load()" />
      } @else if (loading()) {
        <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
      } @else if (!rows().length) {
        <erp-empty-state [title]="status() ? 'Nothing in this view' : 'Nothing sent out'" message="Use this when a vendor polishes, paints, stitches or assembles for you: the material stays yours until the goods come back.">
          @if (canCreate) {<button erp-button type="button" (click)="start()">Send to a vendor</button>}
        </erp-empty-state>
      } @else {
        <div class="wide">
          <table class="erp-table" aria-label="Subcontract orders">
            <thead><tr><th>No.</th><th>Date</th><th>Vendor</th><th>Comes back</th><th class="num">Ordered</th><th class="num">Back</th><th class="num">Fee / unit</th><th class="num">Fee in all</th><th>Status</th><th></th></tr></thead>
            <tbody>
              @for (o of rows(); track o.id) {
                <tr>
                  <td><strong>{{ o.doc_no }}</strong></td>
                  <td>{{ o.date | day }}</td>
                  <td><a [routerLink]="['/parties/vendors', o.vendor_id]">{{ o.vendor_name }}</a></td>
                  <td><a [routerLink]="['/items', o.item_id]">{{ o.item_name }}</a> <span class="muted">{{ o.item_code }}</span></td>
                  <td class="num">{{ qty(o.qty_ordered) }}</td>
                  <td class="num">{{ qty(o.qty_received) }}</td>
                  <td class="num">{{ money(o.fee_per_unit) }}</td>
                  <td class="num">{{ money(feeOf(o)) }}</td>
                  <td><erp-badge [tone]="o.status === 'received' ? 'success' : o.status === 'cancelled' ? 'neutral' : 'warning'">{{ statusText(o) }}</erp-badge></td>
                  <td>@if (canReceive && (o.status === 'sent' || o.status === 'partially_received')) {<button erp-button size="sm" type="button" [attr.data-receive]="o.doc_no" (click)="openReceive(o)">Receive</button>}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </erp-card>

    <erp-dialog title="Send to a vendor" [(visible)]="formOpen" [side]="true" width="720px">
      <div class="stack">
        <div class="grid">
          <erp-form-field label="Vendor" [required]="true"><erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="Who does the work" ariaLabel="Vendor" /></erp-form-field>
          <erp-form-field label="Comes back as" [required]="true"><erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="product" placeholder="The finished item" ariaLabel="Comes back as" /></erp-form-field>
          <erp-form-field label="How many" [required]="true"><erp-decimal-input [(value)]="fQty" [precision]="3" [suffix]="product()?.base_uom_code ?? ''" ariaLabel="How many come back" /></erp-form-field>
          <erp-form-field label="Fee per unit" hint="Owed to the vendor when the goods come back."><erp-decimal-input [(value)]="fFee" [precision]="2" ariaLabel="Fee per unit" /></erp-form-field>
          <erp-form-field label="From warehouse"><erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" /></erp-form-field>
          <erp-form-field label="Date"><erp-input type="date" [(value)]="fDate" ariaLabel="Date sent" /></erp-form-field>
          <erp-form-field class="all" label="Note"><erp-input [(value)]="fNotes" placeholder="e.g. Matt black, ready by Friday" ariaLabel="Note" /></erp-form-field>
        </div>
        <div>
          <h3>Material you send</h3>
          <erp-line-grid [columns]="columns" [rows]="mats()" (rowsChange)="mats.set($event)" [newRow]="newMat" />
        </div>
        @if (fError()) {<div class="note note-danger" role="alert">{{ fError() }}</div>}
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="formOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-send-sc [loading]="busy()" (click)="send()">Send material</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Receive ' + (shown()?.doc_no ?? '')" [(visible)]="receiveOpen" [side]="true" width="460px">
      <div class="stack">
        @if (shown(); as o) {<p class="muted">{{ o.item_name }} from {{ o.vendor_name }}: {{ qty(o.qty_received) }} of {{ qty(o.qty_ordered) }} back so far.</p>}
        <erp-form-field label="Back now" [required]="true"><erp-decimal-input [(value)]="rQty" [precision]="3" ariaLabel="Back now" /></erp-form-field>
        <erp-form-field label="Date"><erp-input type="date" [(value)]="rDate" ariaLabel="Date received" /></erp-form-field>
        <label class="line"><button type="button" class="sw" role="switch" [attr.aria-checked]="rFinal()" aria-label="Last receipt" (click)="rFinal.set(!rFinal())"><i></i></button><span>Nothing more will come back<small>Settles the material that is still at the vendor.</small></span></label>
        @if (rFinal()) {
          <erp-form-field label="Material the vendor still holds" hint="Material not used and not returned."><erp-select [options]="shortages" [(value)]="rShortage" ariaLabel="Shortage" /></erp-form-field>
        }
        @if (feeNow(); as f) {<p class="muted">The vendor is owed {{ f }} for these.</p>}
        @if (fError()) {<div class="note note-danger" role="alert">{{ fError() }}</div>}
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="receiveOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-confirm-receive [loading]="busy()" (click)="receive()">Receive</button>
      </div>
    </erp-dialog>
  `,
  styles: [LINKS, `
    .pad { padding: 12px 18px; }
    .wide { overflow-x: auto; }
    .stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-4); }
    .stack p { margin: 0; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: var(--sp-3) var(--sp-4); }
    .all { grid-column: 1 / -1; }
    h3 { margin: 0 0 8px; font-size: 14px; }
    .line { display: flex; gap: 12px; align-items: flex-start; }
    .line small { display: block; color: var(--text-muted); }
  `],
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
  protected readonly loading = signal(true);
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
  protected readonly fDate = signal(today());
  protected readonly fNotes = signal('');
  protected readonly mats = signal<MatRow[]>([blankMat()]);
  private key = newIdempotencyKey();

  protected readonly receiveOpen = signal(false);
  protected readonly shown = signal<SubcontractOrder | null>(null);
  protected readonly rQty = signal('');
  protected readonly rDate = signal(today());
  protected readonly feeNow = computed(() => {
    const fee = dec(this.shown()?.fee_per_unit || '0').times(dec(this.rQty() || '0'));
    return fee.gt(0) ? formatMoney(fee.toString()) : '';
  });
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
    this.api.subcontracts(this.status()).subscribe({ 
      next: (r) => {
        this.rows.set(r);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected qty(v: string): string {
    return trimZeros(v);
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected feeOf(o: SubcontractOrder): string {
    return dec(o.fee_per_unit || '0').times(dec(o.qty_ordered || '0')).toString();
  }

  protected statusText(o: SubcontractOrder): string {
    return STATUS[o.status] ?? o.status;
  }

  protected start(): void {
    this.vendor.set(null);
    this.product.set(null);
    this.fQty.set('');
    this.fFee.set('');
    this.fNotes.set('');
    this.fDate.set(today());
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
          date: rfc3339(this.fDate()),
          notes: this.fNotes().trim() || undefined,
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
    this.rDate.set(today());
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
      .receiveSubcontract(o.id, { date: rfc3339(this.rDate()), qty: this.rQty(), final: this.rFinal(), shortage: this.rFinal() ? (this.rShortage() ?? 'absorb') : undefined }, this.key)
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
