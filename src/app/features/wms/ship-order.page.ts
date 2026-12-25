import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi } from '../../shared/data/lookup.api';
import { DayPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
  StatusStepperComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { dec, formatQty, sum } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { hasId } from '../../shared/util/ids';
import { loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { rfc3339 } from '../../shared/util/dates';
import { PrintButtonComponent } from '../purchase/doc-bits';
import { PickDrawerComponent } from './pick-drawer';
import { PickTasksComponent } from './pick-tasks';
import { CartonForm, packBody, packLots, packPlan, pickOrder, shipRows, shipStep } from './ship.util';
import { Bin, OrderToShipDetail, PackingSlip, WmsApi, WmsTask } from './wms.api';

interface Work {
  order: OrderToShipDetail;
  tasks: WmsTask[];
  slip: PackingSlip;
  codes: Record<string, string>;
  lots: Record<string, string>;
}

const blankCarton = (): CartonForm => ({ type: '', weight: '', length: '', width: '', height: '' });

/** One sales order on its way out: pick it, pack the cartons, ship them. */
@Component({
  selector: 'erp-ship-order-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    StatusStepperComponent,
    PickDrawerComponent,
    PickTasksComponent,
    PrintButtonComponent,
  ],
  template: `
    @if (work.error(); as err) {
      <erp-page-header title="Order" back="/warehouse/shipping" backLabel="Shipping" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!work.data()) {
      <erp-page-header title="Order" back="/warehouse/shipping" backLabel="Shipping" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let w = work.data()!;
      <erp-page-header [title]="w.order.doc_no" [subtitle]="w.order.customer_name" back="/warehouse/shipping" backLabel="Shipping">
        <erp-badge header-badge [tone]="tone(w.order.status)">{{ label(w.order.status) }}</erp-badge>
        @if (w.slip.cartons.length) {<erp-print-button doc="wms.packing_slip" [id]="w.order.id" label="Packing slip" />}
        @if (canPick && total('toPick')) {<button erp-button type="button" data-make-picks [variant]="step() === 'Pick' && !total('picking') ? 'primary' : 'secondary'" (click)="askPick()">Make pick tasks</button>}
        @if (canPack && total('toPack')) {<button erp-button type="button" data-pack [variant]="step() === 'Pack' ? 'primary' : 'secondary'" (click)="openPack()">Pack a carton</button>}
        @if (canShip && ready().length) {<button erp-button type="button" data-ship [variant]="step() === 'Ship' ? 'primary' : 'secondary'" (click)="openShip()">Ship {{ ready().length }} carton(s)</button>}
      </erp-page-header>

      <div class="doc-stack">
        <erp-card><erp-status-stepper [steps]="['Pick', 'Pack', 'Ship', 'Done']" [current]="step()" /></erp-card>
        <div class="kpis flat">
          <div><b>{{ sumOf('open') | qty }}</b><span>Still to deliver</span></div>
          <div [class.warn]="total('toPick')"><b>{{ sumOf('toPick') | qty }}</b><span>On no pick task</span></div>
          <div><b>{{ sumOf('picking') | qty }}</b><span>Being picked</span></div>
          <div><b>{{ sumOf('toPack') | qty }}</b><span>Picked, to pack</span></div>
          <div [class.good]="ready().length"><b>{{ ready().length }}</b><span>Cartons ready to go</span></div>
        </div>

        <div class="doc-split">
          <div class="doc-stack">
            <erp-card title="Items" [flush]="true">
              <div class="scroll">
                <table class="erp-table" data-ship-rows>
                  <thead>
                    <tr><th>Item</th><th class="num">To deliver</th><th class="num">Being picked</th><th class="num">To pack</th><th class="num">In cartons</th></tr>
                  </thead>
                  <tbody>
                    @for (r of rows(); track r.item_id) {
                      <tr>
                        <td>{{ r.item_name }} <span class="muted">{{ r.uom }}</span></td>
                        <td class="num">{{ r.open | qty }}</td>
                        <td class="num">{{ r.picking | qty }}</td>
                        <td class="num">{{ r.toPack | qty }}</td>
                        <td class="num">{{ r.ready | qty }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </erp-card>
            @if (w.tasks.length) {
              <erp-card title="Pick tasks" [flush]="true">
                <erp-pick-tasks [warehouseId]="w.order.warehouse_id" [tasks]="w.tasks" [lotNos]="w.lots" (changed)="load()" />
              </erp-card>
            }
          </div>
          <div class="doc-stack">
            <erp-card title="Cartons" [flush]="true">
              @if (!w.slip.cartons.length) {
                <p class="pad muted">No carton packed yet.</p>
              } @else {
                <ul class="rows pairs" data-cartons>
                  @for (c of w.slip.cartons; track c.package_id) {
                    <li class="carton">
                      <span>
                        <b>{{ c.doc_no }}</b>&ngsp;<span class="muted">{{ c.carton_type }}{{ weightText(c.weight) }}</span>
                        @for (l of c.lines; track $index) {<div class="small">{{ l.qty | qty }} {{ l.uom }} {{ l.item_name }}{{ l.lot_no ? ', lot ' + l.lot_no : '' }}</div>}
                      </span>
                      <erp-badge [tone]="c.status === 'packed' ? 'info' : tone(c.status)">{{ label(c.status) }}</erp-badge>
                    </li>
                  }
                </ul>
              }
            </erp-card>
            <erp-card title="Order">
              <erp-facts [facts]="facts()" />
              <p class="end"><a class="text-link" [routerLink]="['/sales/orders', w.order.id]">Open the sales order</a></p>
            </erp-card>
          </div>
        </div>
      </div>

      <erp-pick-drawer [(visible)]="pickOpen" [warehouseId]="w.order.warehouse_id" [bins]="bins()" [orders]="pickOrders()" (made)="load()" />

      <erp-dialog [side]="true" width="520px" title="Pack a carton" [(visible)]="packOpen">
        <div class="doc-stack">
          <erp-problem-note [problem]="submit.problem()" />
          <table class="erp-table">
            <thead><tr><th>Item</th><th class="num">Picked</th><th class="num">In this carton</th></tr></thead>
            <tbody>
              @for (l of packLines(); track l.item_id + l.lot_id; let i = $index) {
                <tr>
                  <td>{{ itemName(l.item_id) }}@if (l.lot_id) {<div class="small">Lot {{ w.lots[l.lot_id] }}</div>}</td>
                  <td class="num">{{ l.max | qty }}</td>
                  <td class="num"><erp-decimal-input [compact]="true" [precision]="6" [value]="l.qty" (valueChange)="setPack(i, $event)" [ariaLabel]="'In this carton ' + itemName(l.item_id)" /></td>
                </tr>
              }
            </tbody>
          </table>
          @if (surplus()) {<div class="note note-warning">More is picked than the order needs. Put the rest back on the shelf.</div>}
          @if (submit.errors()['lines']; as e) {<div class="note note-danger">{{ e }}</div>}
          <erp-form-field label="Packed at" hint="The staging bin the goods are taken from">
            <erp-select [options]="stagingOptions()" [(value)]="packBin" [clearable]="true" placeholder="No bin" ariaLabel="Packed at" />
          </erp-form-field>
          <erp-form-field label="Carton type"><erp-input [value]="carton().type" (valueChange)="setCarton({ type: $event })" placeholder="Medium box" ariaLabel="Carton type" /></erp-form-field>
          <erp-form-field label="Gross weight (kg)" hint="Empty = the weight of the items">
            <erp-decimal-input [precision]="3" [value]="carton().weight" (valueChange)="setCarton({ weight: $event })" ariaLabel="Gross weight" />
          </erp-form-field>
          <div class="size">
            <erp-form-field label="Length (cm)"><erp-decimal-input [precision]="1" [value]="carton().length" (valueChange)="setCarton({ length: $event })" ariaLabel="Length" /></erp-form-field>
            <erp-form-field label="Width (cm)"><erp-decimal-input [precision]="1" [value]="carton().width" (valueChange)="setCarton({ width: $event })" ariaLabel="Width" /></erp-form-field>
            <erp-form-field label="Height (cm)"><erp-decimal-input [precision]="1" [value]="carton().height" (valueChange)="setCarton({ height: $event })" ariaLabel="Height" /></erp-form-field>
          </div>
        </div>
        <div dialog-footer>
          <button erp-button type="button" (click)="packOpen.set(false)">Cancel</button>
          <button erp-button variant="primary" type="button" data-save-pack [loading]="submit.saving()" (click)="pack()">Pack carton</button>
        </div>
      </erp-dialog>

      <erp-dialog [side]="true" width="460px" [title]="'Ship ' + ready().length + ' carton(s)'" [(visible)]="shipOpen">
        <div class="doc-stack">
          <erp-problem-note [problem]="submit.problem()" />
          <div class="note note-info">Shipping posts the delivery of these goods on the sales order. The stock leaves the warehouse.</div>
          <erp-form-field label="Date"><erp-input type="date" [(value)]="shipDate" ariaLabel="Shipping date" /></erp-form-field>
          <erp-form-field label="Carrier" hint="Empty = own delivery"><erp-input [(value)]="carrier" ariaLabel="Carrier" /></erp-form-field>
          <erp-form-field label="Vehicle number"><erp-input [(value)]="vehicle" ariaLabel="Vehicle number" /></erp-form-field>
          <erp-form-field label="Tracking number"><erp-input [(value)]="tracking" ariaLabel="Tracking number" /></erp-form-field>
        </div>
        <div dialog-footer>
          <button erp-button type="button" (click)="shipOpen.set(false)">Cancel</button>
          <button erp-button variant="primary" type="button" data-save-ship [loading]="submit.saving()" (click)="ship()">Ship now</button>
        </div>
      </erp-dialog>
    }
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .flat {
      margin: 0;
    }
    .pad {
      margin: 0;
      padding: var(--sp-3) var(--sp-4);
    }
    .carton {
      align-items: start;
    }
    .small {
      font-size: 12.5px;
      color: var(--text-muted);
    }
    .size {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: var(--sp-3);
    }
    .end {
      margin: var(--sp-3) 0 0;
    }
  `,
})
export class ShipOrderPage {
  private readonly api = inject(WmsApi);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly lookups = inject(LookupApi);

  readonly id = input.required<string>();
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;
  protected readonly canPick = this.auth.can('wms.wave.create');
  protected readonly canPack = this.auth.can('wms.package.create');
  protected readonly canShip = this.auth.can('wms.shipment.create');

  protected readonly work = loadState<Work>();
  protected readonly bins = signal<Bin[]>([]);
  protected readonly rows = computed(() => {
    const w = this.work.data();
    return w ? shipRows(w.order.lines, w.tasks, w.slip.cartons, w.codes) : [];
  });
  protected readonly step = computed(() => shipStep(this.rows()));
  protected readonly ready = computed(() => (this.work.data()?.slip.cartons ?? []).filter((c) => c.status === 'packed'));
  protected readonly pickOrders = computed(() => [pickOrder('sales.order', this.id(), this.rows())]);
  protected readonly facts = computed<[string, string][]>(() => {
    const o = this.work.data()?.order;
    if (!o) return [];
    return [
      ['Ordered', formatQty(sum(o.lines.map((l) => l.qty)))],
      ['Delivered', formatQty(sum(o.lines.map((l) => l.qty_delivered)))],
      ['Promised', o.expected_date ? new DayPipe().transform(o.expected_date) : 'No date'],
    ];
  });

  protected readonly submit = submitState();
  protected readonly pickOpen = signal(false);
  protected readonly packOpen = signal(false);
  protected readonly packLines = signal<{ item_id: string; lot_id: string; qty: string; max: string }[]>([]);
  /** Picked, but not needed by the order any more. */
  protected readonly surplus = signal(false);
  protected readonly packBin = signal<string | null>(null);
  protected readonly carton = signal(blankCarton());
  protected readonly stagingOptions = computed(() => this.bins().filter((b) => b.bin_type === 'staging').map((b) => ({ value: b.id, label: b.code })));
  protected readonly shipOpen = signal(false);
  protected readonly shipDate = signal(today());
  protected readonly carrier = signal('');
  protected readonly vehicle = signal('');
  protected readonly tracking = signal('');

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(done?: () => void): void {
    const id = this.id();
    this.work.run(
      this.api.salesOrder(id).pipe(
        switchMap((order) => {
          const ids = [...new Set(order.lines.map((l) => l.item_id))];
          return forkJoin({
            order: of(order),
            tasks: this.api.picksOf(order.warehouse_id, id).pipe(catchError(() => of([] as WmsTask[]))),
            slip: this.api.packingSlip(id),
            items: ids.length ? forkJoin(ids.map((i) => this.lookups.item(i))) : of([]),
          }).pipe(
            switchMap((x) => {
              const lotItems = [...new Set(x.tasks.filter((t) => hasId(t.lot_id)).map((t) => t.item_id))];
              const lots = lotItems.length ? forkJoin(lotItems.map((i) => this.lookups.itemLots(i).pipe(catchError(() => of([]))))) : of([]);
              return lots.pipe(
                map((l) => ({
                  order: x.order,
                  tasks: x.tasks,
                  slip: x.slip,
                  codes: Object.fromEntries(x.items.map((i) => [i.id, i.code])),
                  lots: Object.fromEntries(l.flat().map((r) => [r.lot_id, r.lot_no])),
                })),
              );
            }),
          );
        }),
      ),
      (w) => {
        done?.();
        if (!this.bins().length) this.api.bins(w.order.warehouse_id).subscribe({ next: (b) => this.bins.set(b), error: () => undefined });
      },
    );
  }

  protected sumOf(k: 'open' | 'toPick' | 'picking' | 'toPack'): string {
    return sum(this.rows().map((r) => r[k])).toString();
  }

  protected total(k: 'toPick' | 'picking' | 'toPack'): boolean {
    return this.rows().some((r) => dec(r[k]).gt(0));
  }

  protected itemName(id: string): string {
    return this.rows().find((r) => r.item_id === id)?.item_name ?? '';
  }

  protected weightText(w: string): string {
    return dec(w || '0').gt(0) ? ` ${formatQty(w)} kg` : '';
  }

  /** Confirming an order makes its pick tasks a moment later: look again first, so nothing is picked twice. */
  protected askPick(): void {
    this.load(() => {
      if (this.total('toPick')) this.pickOpen.set(true);
      else this.toast.success('The pick tasks are made already');
    });
  }

  protected openPack(): void {
    const w = this.work.data();
    if (!w) return;
    this.submit.reset();
    this.packLines.set(packPlan(packLots(w.tasks, w.slip.cartons, w.codes, w.lots), this.rows()).map((l) => ({ ...l, qty: trimZeros(l.qty) })));
    this.surplus.set(this.packLines().some((l) => dec(l.qty).lt(dec(l.max))));
    this.packBin.set(w.tasks.map((t) => t.to_bin_id).find((b) => hasId(b)) ?? null);
    this.carton.set(blankCarton());
    this.packOpen.set(true);
  }

  protected setPack(i: number, qty: string): void {
    this.packLines.update((l) => l.map((r, j) => (j === i ? { ...r, qty } : r)));
  }

  protected setCarton(change: Partial<CartonForm>): void {
    this.carton.update((c) => ({ ...c, ...change }));
  }

  protected pack(): void {
    const w = this.work.data();
    if (!w) return;
    const over = this.packLines().find((l) => dec(l.qty || '0').gt(dec(l.max)));
    const body = packBody(w.order.warehouse_id, 'sales.order', w.order.id, this.packBin(), this.carton(), this.packLines());
    const bad = over ? `Only ${formatQty(over.max)} of ${this.itemName(over.item_id)} is picked.` : body.lines.length ? '' : 'Put at least one item in the carton.';
    if (!this.submit.check(bad ? { lines: bad } : {})) return;
    this.submit.run(
      (key) => this.api.pack(body, key),
      (p) => {
        this.packOpen.set(false);
        this.toast.success(`Carton ${p.doc_no} packed`);
        this.load();
      },
    );
  }

  protected openShip(): void {
    this.submit.reset();
    this.shipDate.set(today());
    this.shipOpen.set(true);
  }

  protected ship(): void {
    const w = this.work.data();
    if (!w) return;
    this.submit.run(
      (key) =>
        this.api.ship(
          {
            warehouse_id: w.order.warehouse_id,
            date: rfc3339(this.shipDate()) || undefined,
            source_type: 'sales.order',
            source_id: w.order.id,
            carrier: opt(this.carrier()),
            vehicle_no: opt(this.vehicle()),
            tracking_no: opt(this.tracking()),
            package_ids: this.ready().map((c) => c.package_id),
          },
          key,
        ),
      (s) => {
        this.toast.success(`Shipment ${s.doc_no} is on the road`);
        void this.router.navigate(['/warehouse/shipments', s.id], { queryParams: { order: w.order.id } });
      },
    );
  }
}
