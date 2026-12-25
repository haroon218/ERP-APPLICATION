import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { forkJoin, map, of, switchMap } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi } from '../../shared/data/lookup.api';
import { DayPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  TabsComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { sub, toFixed } from '../../shared/util/decimal';
import { listState, loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { PickDrawerComponent } from './pick-drawer';
import { PickOrder, pickOrder, shipRows } from './ship.util';
import { Bin, OrderToShip, ShipmentRow, WmsApi, WmsWarehouse } from './wms.api';

/** Shipping: the sales orders that still have goods to send, and the shipments that left. */
@Component({
  selector: 'erp-wms-shipping-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DayPipe,
    QtyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
    TabsComponent,
    DataGridComponent,
    PickDrawerComponent,
  ],
  template: `
    <erp-page-header title="Shipping" subtitle="Pick, pack and send customer orders">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      <a erp-button routerLink="/warehouse/tasks">Tasks</a>
      @if (canPick && active() === 'orders' && chosen().size) {
        <button erp-button variant="primary" type="button" data-pick-chosen [loading]="preparing()" (click)="pickChosen()">Pick {{ chosen().size }} order(s)</button>
      }
    </erp-page-header>

    <erp-card [flush]="true">
      <erp-tabs [tabs]="tabs()" [active]="active()" (activeChange)="show($event)" />
      @if (active() === 'orders') {
        <div class="toolbar"><erp-input class="search" type="search" [(value)]="q" placeholder="Order or customer" ariaLabel="Search orders" /></div>
        @if (orders.error(); as err) {
          <erp-error-state [problem]="err" (retry)="loadOrders()" />
        } @else if (!orders.data()) {
          <div class="pad"><erp-skeleton [lines]="5" height="24px" /></div>
        } @else if (!shown().length) {
          <erp-empty-state [title]="q() ? 'No order matches' : 'Nothing to send'" message="Confirmed sales orders of this warehouse appear here until everything is delivered." />
        } @else {
          <div class="scroll">
            <table class="erp-table" data-orders>
              <thead>
                <tr>@if (canPick) {<th class="tick"></th>}<th>Order</th><th>Customer</th><th>Promised</th><th class="num">Ordered</th><th class="num">Still to send</th><th>Status</th><th></th></tr>
              </thead>
              <tbody>
                @for (o of shown(); track o.id) {
                  <tr>
                    @if (canPick) {<td class="tick"><label class="box"><input type="checkbox" [checked]="chosen().has(o.id)" (change)="toggle(o.id)" [attr.aria-label]="'Choose ' + o.doc_no" /></label></td>}
                    <td><a [routerLink]="['/warehouse/shipping', o.id]"><b>{{ o.doc_no }}</b></a></td>
                    <td>{{ o.customer_name }}</td>
                    <td [class.late]="late(o)">{{ o.expected_date ? (o.expected_date | day) : 'No date' }}@if (late(o)) {<div class="small">Late</div>}</td>
                    <td class="num">{{ o.qty | qty }}</td>
                    <td class="num">{{ left(o) | qty }}</td>
                    <td><erp-badge [tone]="tone(o.status)">{{ label(o.status) }}</erp-badge></td>
                    <td class="end"><a erp-button size="sm" [routerLink]="['/warehouse/shipping', o.id]">Open</a></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      } @else {
        <div class="toolbar"><erp-select class="filter" [options]="statuses" [(value)]="status" ariaLabel="Status" /></div>
        <erp-data-grid
          [columns]="columns"
          [rows]="shipments.rows()"
          [loading]="shipments.loading()"
          [error]="shipments.error()"
          [hasMore]="shipments.hasMore()"
          emptyTitle="No shipments"
          emptyMessage="Open an order, pack its cartons and ship them."
          (loadMore)="shipments.more()"
          (retry)="shipments.reload()"
          (rowClick)="openShipment($event)"
        />
      }
    </erp-card>

    @if (wh.id(); as id) {<erp-pick-drawer [(visible)]="pickOpen" [warehouseId]="id" [bins]="bins()" [orders]="toPick()" (made)="chosen.set(none)" />}
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .pad {
      padding: var(--sp-4);
    }
    .tick {
      width: 44px;
      padding-inline-end: 0;
    }
    .box {
      display: grid;
      place-items: center;
      min-height: 36px;
      min-width: 36px;
      margin-block: -8px;
    }
    .late {
      color: var(--danger);
    }
    .small {
      font-size: 12px;
    }
    .end {
      text-align: end;
    }
  `,
})
export class WmsShippingPage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStore);
  private readonly lookups = inject(LookupApi);
  protected readonly wh = inject(WmsWarehouse);

  /** `?tab=shipments` opens the shipments. */
  readonly tab = input<string>('');
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;
  private readonly canOrders = this.auth.can('sales.order.view');
  private readonly canShipments = this.auth.can('wms.shipment.view');
  protected readonly canPick = this.auth.can('wms.wave.create');
  protected readonly tabs = computed(() => [
    ...(this.canOrders ? [{ id: 'orders', label: this.orders.data()?.length ? `Orders to send (${this.orders.data()!.length})` : 'Orders to send' }] : []),
    ...(this.canShipments ? [{ id: 'shipments', label: 'Shipments' }] : []),
  ]);
  protected readonly active = linkedSignal<string>(() => (this.tab() === 'shipments' && this.canShipments) || !this.canOrders ? 'shipments' : 'orders');

  protected readonly none = new Set<string>();
  protected readonly q = signal('');
  protected readonly orders = loadState<OrderToShip[]>();
  protected readonly shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    return (this.orders.data() ?? []).filter((o) => !q || `${o.doc_no} ${o.customer_name}`.toLowerCase().includes(q));
  });
  protected readonly chosen = signal<Set<string>>(this.none);
  protected readonly preparing = signal(false);
  protected readonly toPick = signal<PickOrder[]>([]);
  protected readonly pickOpen = signal(false);
  protected readonly bins = signal<Bin[]>([]);

  protected readonly statuses = [
    { value: '', label: 'All shipments' },
    { value: 'dispatched', label: 'On the road' },
    { value: 'delivered', label: 'Delivered' },
  ];
  protected readonly status = signal<string | null>('');
  protected readonly shipments = listState<ShipmentRow>((cursor) => this.api.shipments(this.wh.id(), this.status(), cursor));
  protected readonly columns: GridColumn<ShipmentRow>[] = [
    { field: 'doc_no', header: 'Shipment', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '120px' },
    { field: 'carrier', header: 'Carrier', format: (r) => r.carrier || 'Own delivery' },
    { field: 'tracking_no', header: 'Tracking number' },
    { field: 'delivered_at', header: 'Delivered', type: 'date', width: '120px' },
    { field: 'status', header: 'Status', type: 'badge', width: '130px', format: (r) => shipmentStatus(r.status), tone: (r) => (r.status === 'delivered' ? 'success' : 'info') },
  ];

  constructor() {
    this.wh.load();
    effect(() => {
      const id = this.wh.id();
      this.chosen.set(this.none);
      if (!id) return;
      this.loadOrders();
      this.api.bins(id).subscribe({ next: (b) => this.bins.set(b), error: () => this.bins.set([]) });
    });
    effect(() => {
      this.wh.id();
      this.status();
      if (this.active() === 'shipments') this.shipments.reload();
    });
  }

  protected loadOrders(): void {
    if (this.canOrders && this.wh.id()) this.orders.run(this.api.ordersToShip(this.wh.id()!));
  }

  protected show(tab: string): void {
    this.active.set(tab);
    void this.router.navigate([], { queryParams: { tab: tab === 'shipments' ? tab : null }, replaceUrl: true });
  }

  protected left(o: OrderToShip): string {
    return toFixed(sub(o.qty, o.qty_delivered), 6);
  }

  protected late(o: OrderToShip): boolean {
    return !!o.expected_date && o.expected_date.slice(0, 10) < today();
  }

  protected toggle(id: string): void {
    this.chosen.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  /** Reads what each chosen order still needs (it may be partly picked already), then asks how to pick. */
  protected pickChosen(): void {
    const wh = this.wh.id();
    if (!wh) return;
    this.preparing.set(true);
    forkJoin(
      [...this.chosen()].map((id) =>
        forkJoin({ order: this.api.salesOrder(id), tasks: this.api.picksOf(wh, id), slip: this.api.packingSlip(id) }).pipe(
          switchMap((x) => {
            const ids = [...new Set(x.order.lines.map((l) => l.item_id))];
            return (x.slip.cartons.length ? forkJoin(ids.map((i) => this.lookups.item(i))) : of([])).pipe(
              map((items) => pickOrder('sales.order', id, shipRows(x.order.lines, x.tasks, x.slip.cartons, Object.fromEntries(items.map((i) => [i.id, i.code]))))),
            );
          }),
        ),
      ),
    ).subscribe({
      next: (list) => {
        this.preparing.set(false);
        const open = list.filter((o) => o.lines.length);
        if (!open.length) {
          this.toast.warning('Already on pick tasks', 'Everything on these orders is picked or being picked.');
          return;
        }
        this.toPick.set(open);
        this.pickOpen.set(true);
      },
      error: (e: unknown) => {
        this.preparing.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }

  protected openShipment(s: ShipmentRow): void {
    void this.router.navigate(['/warehouse/shipments', s.id], { queryParams: { order: s.source_type === 'sales.order' ? s.source_id : null } });
  }
}

/** A shipment status in words. */
export function shipmentStatus(status: string): string {
  return status === 'dispatched' ? 'On the road' : statusLabel(status);
}
