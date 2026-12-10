import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { newRowId } from '../../shared/ui/line-grid';
import { opt } from '../../shared/util/body';
import { dec, toQtyString } from '../../shared/util/decimal';
import { listState, loadState } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { Bin, PackRequest, PackageResult, PickPlan, PickRequest, PickStop, PickStrategy, ShipRequest, ShipmentRow, WmsApi, WmsWarehouse } from './wms.api';

export interface ShipLine {
  _id: number;
  item: ItemRef | null;
  qty: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the text is a UUID (an order id pasted from its screen). */
export function isUuid(v: string): boolean {
  return UUID.test(v.trim());
}

function lineBodies(lines: ShipLine[]): { item_id: string; qty: string }[] {
  return lines.filter((l) => l.item && l.qty !== '' && dec(l.qty).gt(0)).map((l) => ({ item_id: l.item!.id, qty: toQtyString(l.qty) }));
}

/** POST /picks body for one order. */
export function pickBody(warehouseId: string, strategy: PickStrategy, stagingBinId: string | null, sourceType: string, sourceId: string, lines: ShipLine[]): PickRequest {
  return {
    warehouse_id: warehouseId,
    strategy,
    staging_bin_id: stagingBinId ?? undefined,
    orders: [{ source_type: sourceType, source_id: sourceId.trim(), lines: lineBodies(lines) }],
  };
}

/** POST /packages body: one carton of the order. */
export function packBody(warehouseId: string, sourceType: string, sourceId: string, waveId: string | null, binId: string | null, carton: string, weight: string, lines: ShipLine[]): PackRequest {
  return {
    warehouse_id: warehouseId,
    source_type: sourceType,
    source_id: sourceId.trim(),
    wave_id: waveId ?? undefined,
    bin_id: binId ?? undefined,
    carton_type: opt(carton),
    weight: weight !== '' ? weight : undefined,
    lines: lineBodies(lines),
  };
}

const blank = (): ShipLine => ({ _id: newRowId(), item: null, qty: '' });

/** Shipping: pick an order, pack it into cartons, ship the cartons and record delivery. */
@Component({
  selector: 'erp-wms-shipping-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    DataGridComponent,
  ],
  template: `
    <erp-page-header title="Shipping" subtitle="Pick, pack and ship an order">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      <a erp-button routerLink="/warehouse/tasks">Tasks</a>
    </erp-page-header>

    <div class="doc-stack">
      <erp-card title="1. The order">
        <div class="doc-head">
          <erp-form-field label="Order type">
            <erp-select [options]="sourceTypes" [(value)]="sourceType" ariaLabel="Order type" />
          </erp-form-field>
          <erp-form-field label="Order id" [required]="true" hint="Paste the id of the sales order or transfer." [error]="sourceIdError()">
            <erp-input [(value)]="sourceId" ariaLabel="Order id" />
          </erp-form-field>
          <erp-form-field label="Staging bin" hint="Where pickers drop the goods.">
            <erp-select [options]="binOptions()" [(value)]="stagingBinId" [clearable]="true" placeholder="No bin" ariaLabel="Staging bin" />
          </erp-form-field>
        </div>
        <table class="erp-table">
          <thead>
            <tr><th>Item</th><th class="num">Quantity</th><th></th></tr>
          </thead>
          <tbody>
            @for (l of lines(); track l._id; let i = $index) {
              <tr>
                <td class="wide"><erp-autocomplete [compact]="true" [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="l.item" (selectedChange)="patch(i, { item: $event })" placeholder="Type an item" [ariaLabel]="'Item ' + (i + 1)" /></td>
                <td class="num"><erp-decimal-input [compact]="true" [precision]="6" [value]="l.qty" (valueChange)="patch(i, { qty: $event })" [ariaLabel]="'Quantity ' + (i + 1)" /></td>
                <td><button erp-button size="sm" variant="ghost" type="button" (click)="remove(i)" [attr.aria-label]="'Remove line ' + (i + 1)">✕</button></td>
              </tr>
            }
          </tbody>
        </table>
        <div class="foot">
          <button erp-button size="sm" type="button" (click)="add()">Add line</button>
        </div>
      </erp-card>

      @if (canPick) {
        <erp-card title="2. Pick">
          <erp-problem-note [problem]="pickSubmit.problem()" />
          <div class="row">
            <erp-form-field label="How to pick">
              <erp-select [options]="strategies" [(value)]="strategy" ariaLabel="Pick strategy" />
            </erp-form-field>
            <button erp-button variant="primary" type="button" [loading]="pickSubmit.saving()" (click)="pick()">Make pick tasks</button>
          </div>
          @if (plan(); as p) {
            <p class="muted">{{ (p.tasks ?? []).length }} pick task(s) made.</p>
            @for (s of p.shortages ?? []; track $index) {
              <div class="note note-warning">Short: {{ s.qty | qty }} of an item could not be found in stock.</div>
            }
            @for (w of p.waves ?? []; track w.id) {
              <div class="wave">
                <span>Wave {{ w.doc_no }} <erp-badge [tone]="tone(w.status)">{{ label(w.status) }}</erp-badge></span>
                <button erp-button size="sm" type="button" (click)="showPickList(w.id)">Pick list</button>
                @if (w.status === 'planned' && canRelease) {
                  <button erp-button size="sm" variant="primary" type="button" [loading]="releasing() === w.id" (click)="release(w.id)">Release to pickers</button>
                }
              </div>
            }
          }
          @if (pickListFor()) {
            @if (pickList.error(); as err) {
              <erp-error-state [problem]="err" (retry)="showPickList(pickListFor()!)" />
            } @else if (pickList.loading()) {
              <erp-skeleton [lines]="3" height="20px" />
            } @else {
              <table class="erp-table">
                <thead>
                  <tr><th>#</th><th>Bin</th><th>Item</th><th class="num">Qty</th></tr>
                </thead>
                <tbody>
                  @for (s of pickList.data() ?? []; track $index) {
                    <tr><td>{{ s.pick_sequence }}</td><td>{{ s.bin_code }}</td><td>{{ s.item_name }} <span class="muted">{{ s.item_code }}</span></td><td class="num">{{ s.qty | qty }}</td></tr>
                  }
                </tbody>
              </table>
            }
          }
        </erp-card>
      }

      @if (canPack) {
        <erp-card title="3. Pack a carton">
          <erp-problem-note [problem]="packSubmit.problem()" />
          <p class="muted">The carton holds the lines above. Change them first if this carton holds only part of the order.</p>
          <div class="doc-head">
            <erp-form-field label="Carton type">
              <erp-input [(value)]="carton" ariaLabel="Carton type" />
            </erp-form-field>
            <erp-form-field label="Gross weight (kg)" hint="Empty = the items' weight.">
              <erp-decimal-input [(value)]="weight" [precision]="3" ariaLabel="Gross weight" />
            </erp-form-field>
          </div>
          <button erp-button type="button" [loading]="packSubmit.saving()" (click)="pack()">Pack carton</button>
          @if (packages().length) {
            <p>Cartons packed: @for (p of packages(); track p.id) { <erp-badge tone="info">{{ p.doc_no }}</erp-badge> }</p>
          }
        </erp-card>
      }

      @if (canShip) {
        <erp-card title="4. Ship">
          <erp-problem-note [problem]="shipSubmit.problem()" />
          <div class="doc-head">
            <erp-form-field label="Carrier"><erp-input [(value)]="carrier" ariaLabel="Carrier" /></erp-form-field>
            <erp-form-field label="Vehicle number"><erp-input [(value)]="vehicle" ariaLabel="Vehicle number" /></erp-form-field>
            <erp-form-field label="Tracking number"><erp-input [(value)]="tracking" ariaLabel="Tracking number" /></erp-form-field>
          </div>
          <button erp-button variant="primary" type="button" [disabled]="!packages().length" [loading]="shipSubmit.saving()" (click)="ship()">Ship {{ packages().length }} carton(s)</button>
        </erp-card>
      }

      <erp-card title="Shipments" [flush]="true">
        <erp-problem-note [problem]="deliverError()" />
        <erp-data-grid
          [columns]="columns"
          [rows]="shipments.rows()"
          [loading]="shipments.loading()"
          [error]="shipments.error()"
          [hasMore]="shipments.hasMore()"
          scrollHeight="320px"
          emptyTitle="No shipments"
          emptyMessage="Shipped cartons appear here until they are delivered."
          (loadMore)="shipments.more()"
          (retry)="shipments.reload()"
          (rowClick)="openDelivered($event)"
        />
      </erp-card>
    </div>

    <erp-dialog title="Delivered" [(visible)]="deliverOpen">
      @if (delivering(); as s) {
        <p>Shipment {{ s.doc_no }} reached the customer.</p>
        <erp-form-field label="Received by"><erp-input [(value)]="receivedBy" ariaLabel="Received by" /></erp-form-field>
        <erp-form-field label="Proof of delivery" hint="Signed note number or photo reference."><erp-input [(value)]="podRef" ariaLabel="Proof of delivery" /></erp-form-field>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="deliverOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [disabled]="!receivedBy().trim() && !podRef().trim()" [loading]="delivBusy()" (click)="delivered()">Mark delivered</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .wide {
      min-width: 260px;
    }
    .foot {
      padding-top: var(--sp-2);
    }
    .row {
      display: flex;
      gap: var(--sp-3);
      align-items: end;
    }
    .wave {
      display: flex;
      gap: var(--sp-3);
      align-items: center;
      padding: var(--sp-2) 0;
    }
  `,
})
export class WmsShippingPage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly wh = inject(WmsWarehouse);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;

  protected readonly canPick = this.auth.can('wms.wave.create');
  protected readonly canRelease = this.auth.can('wms.wave.post');
  protected readonly canPack = this.auth.can('wms.package.create');
  protected readonly canShip = this.auth.can('wms.shipment.create');
  private readonly canDeliver = this.auth.can('wms.shipment.edit');

  protected readonly sourceTypes = [
    { value: 'sales.order', label: 'Sales order' },
    { value: 'sales.invoice', label: 'Sales invoice' },
    { value: 'inventory.transfer', label: 'Transfer' },
  ];
  protected readonly strategies: { value: PickStrategy; label: string }[] = [
    { value: 'single', label: 'One order at a time' },
    { value: 'batch', label: 'Batch' },
    { value: 'wave', label: 'Wave' },
    { value: 'zone', label: 'By zone' },
    { value: 'cluster', label: 'Cluster (totes)' },
  ];

  protected readonly bins = signal<Bin[]>([]);
  protected readonly binOptions = computed(() => this.bins().map((b) => ({ value: b.id, label: `${b.code} · ${b.bin_type}` })));
  protected readonly sourceType = signal<string | null>('sales.order');
  protected readonly sourceId = signal('');
  protected readonly stagingBinId = signal<string | null>(null);
  protected readonly lines = signal<ShipLine[]>([blank()]);
  protected readonly sourceIdError = computed(() => (this.sourceId() && !isUuid(this.sourceId()) ? 'This is not an order id.' : ''));

  protected readonly strategy = signal<PickStrategy | null>('single');
  protected readonly pickSubmit = submitState();
  protected readonly plan = signal<PickPlan | null>(null);
  protected readonly pickList = loadState<PickStop[]>();
  protected readonly pickListFor = signal<string | null>(null);
  protected readonly releasing = signal<string | null>(null);

  protected readonly packSubmit = submitState();
  protected readonly carton = signal('');
  protected readonly weight = signal('');
  protected readonly packages = signal<PackageResult[]>([]);

  protected readonly shipSubmit = submitState();
  protected readonly carrier = signal('');
  protected readonly vehicle = signal('');
  protected readonly tracking = signal('');

  protected readonly shipments = listState<ShipmentRow>((cursor) => this.api.shipments(this.wh.id(), null, cursor));
  protected readonly columns: GridColumn<ShipmentRow>[] = [
    { field: 'doc_no', header: 'Shipment', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'carrier', header: 'Carrier' },
    { field: 'tracking_no', header: 'Tracking' },
    { field: 'delivered_at', header: 'Delivered', type: 'date', width: '110px' },
    { field: 'status', header: 'Status', type: 'badge', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];
  protected readonly delivering = signal<ShipmentRow | null>(null);
  protected readonly deliverOpen = signal(false);
  protected readonly receivedBy = signal('');
  protected readonly podRef = signal('');
  protected readonly delivBusy = signal(false);
  protected readonly deliverError = signal<ProblemDetails | null>(null);

  constructor() {
    this.wh.load();
    effect(() => {
      const id = this.wh.id();
      this.bins.set([]);
      this.stagingBinId.set(null);
      if (id) this.api.bins(id).subscribe({ next: (b) => this.bins.set(b.filter((x) => !x.frozen)), error: () => this.bins.set([]) });
      this.shipments.reload();
    });
  }

  protected patch(i: number, change: Partial<ShipLine>): void {
    this.lines.update((rows) => rows.map((r, j) => (j === i ? { ...r, ...change } : r)));
  }

  protected add(): void {
    this.lines.update((rows) => [...rows, blank()]);
  }

  protected remove(i: number): void {
    this.lines.update((rows) => (rows.length > 1 ? rows.filter((_, j) => j !== i) : [blank()]));
  }

  private orderErrors(): Record<string, string> {
    const e: Record<string, string> = {};
    if (!this.wh.id()) e['warehouse_id'] = 'Choose the warehouse.';
    if (!isUuid(this.sourceId())) e['source_id'] = 'Paste the order id.';
    if (!lineBodies(this.lines()).length) e['lines'] = 'Add an item and a quantity.';
    return e;
  }

  private checked(state: ReturnType<typeof submitState>): boolean {
    const e = this.orderErrors();
    if (state.check(e)) return true;
    this.toast.warning('Cannot continue yet', Object.values(e)[0]);
    return false;
  }

  protected pick(): void {
    if (!this.checked(this.pickSubmit)) return;
    const body = pickBody(this.wh.id()!, this.strategy() ?? 'single', this.stagingBinId(), this.sourceType() ?? 'sales.order', this.sourceId(), this.lines());
    this.pickSubmit.run(
      (key) => this.api.pick(body, key),
      (plan) => {
        this.plan.set(plan);
        this.pickListFor.set(null);
        this.toast.success(`${(plan.tasks ?? []).length} pick task(s) made`);
      },
    );
  }

  protected showPickList(waveId: string): void {
    this.pickListFor.set(waveId);
    this.pickList.run(this.api.pickList(waveId));
  }

  protected release(waveId: string): void {
    this.releasing.set(waveId);
    this.api.releaseWave(waveId).subscribe({
      next: () => {
        this.releasing.set(null);
        this.plan.update((p) => (p ? { ...p, waves: (p.waves ?? []).map((w) => (w.id === waveId ? { ...w, status: 'released' } : w)) } : p));
        this.toast.success('Wave released to pickers');
      },
      error: (e: unknown) => {
        this.releasing.set(null);
        this.toast.problem(toProblem(e));
      },
    });
  }

  protected pack(): void {
    if (!this.checked(this.packSubmit)) return;
    const wave = this.plan()?.waves?.[0]?.id ?? null;
    const body = packBody(this.wh.id()!, this.sourceType() ?? 'sales.order', this.sourceId(), wave, this.stagingBinId(), this.carton(), this.weight(), this.lines());
    this.packSubmit.run(
      (key) => this.api.pack(body, key),
      (p) => {
        this.packages.update((list) => [...list, p]);
        this.toast.success(`Carton ${p.doc_no} packed`);
      },
    );
  }

  protected ship(): void {
    if (!this.wh.id() || !isUuid(this.sourceId()) || !this.packages().length) return;
    const body: ShipRequest = {
      warehouse_id: this.wh.id()!,
      source_type: this.sourceType() ?? 'sales.order',
      source_id: this.sourceId().trim(),
      carrier: opt(this.carrier()),
      vehicle_no: opt(this.vehicle()),
      tracking_no: opt(this.tracking()),
      package_ids: this.packages().map((p) => p.id),
    };
    this.shipSubmit.run(
      (key) => this.api.ship(body, key),
      (s) => {
        this.toast.success(`Shipment ${s.doc_no} dispatched`);
        this.packages.set([]);
        this.plan.set(null);
        this.shipments.reload();
      },
    );
  }

  protected openDelivered(s: ShipmentRow): void {
    if (s.status !== 'dispatched' || !this.canDeliver) return;
    this.delivering.set(s);
    this.receivedBy.set('');
    this.podRef.set('');
    this.deliverOpen.set(true);
  }

  protected delivered(): void {
    const s = this.delivering();
    if (!s) return;
    this.delivBusy.set(true);
    this.deliverError.set(null);
    this.api.delivered(s.id, this.podRef().trim(), this.receivedBy().trim()).subscribe({
      next: () => {
        this.delivBusy.set(false);
        this.deliverOpen.set(false);
        this.toast.success(`Shipment ${s.doc_no} delivered`);
        this.shipments.reload();
      },
      error: (e: unknown) => {
        this.delivBusy.set(false);
        this.deliverOpen.set(false);
        this.deliverError.set(toProblem(e));
      },
    });
  }
}
