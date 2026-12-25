import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { DayPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { rfc3339 } from '../../shared/util/dates';
import { dec, sub, toFixed, toQtyString } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { listState, loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { AsnRequest, AsnRow, OpenPurchaseOrder, ReceivingLine, WmsApi, WmsWarehouse } from './wms.api';

/** ASN body for the open lines of an approved purchase order (quantities in base units). */
export function asnFromOrder(o: OpenPurchaseOrder, warehouseId: string, expected: string, overPct: string, underPct: string): AsnRequest {
  return {
    warehouse_id: warehouseId,
    vendor_id: o.vendor_id,
    source_type: 'purchase.order',
    source_id: o.id,
    expected_date: rfc3339(expected) || undefined,
    over_pct: overPct !== '' ? overPct : undefined,
    under_pct: underPct !== '' ? underPct : undefined,
    lines: o.lines
      .map((l) => ({ item_id: l.item_id, source_line_id: l.id, qty: toQtyString(sub(l.qty, l.qty_received).gt(0) ? sub(l.qty, l.qty_received) : 0) }))
      .filter((l) => dec(l.qty).gt(0)),
  };
}

/** Receipt lines with a quantity above zero. */
export function receiptLines(rows: { line_id: string; qty: string }[]): { line_id: string; qty: string }[] {
  return rows.filter((r) => r.qty !== '' && dec(r.qty).gt(0)).map((r) => ({ line_id: r.line_id, qty: toQtyString(r.qty) }));
}

/** How a counted line compares with what was announced. */
export function countGap(l: Pick<ReceivingLine, 'qty_remaining' | 'qty_max_receivable'>, counted: string): { text: string; over: boolean } {
  const n = dec(counted || '0');
  if (n.gt(dec(l.qty_max_receivable))) return { text: `At most ${trimZeros(l.qty_max_receivable)} more can be accepted`, over: true };
  const gap = n.minus(dec(l.qty_remaining));
  if (counted === '' || gap.eq(0)) return { text: '', over: false };
  const size = trimZeros(toFixed(gap.abs(), 6));
  return { text: gap.gt(0) ? `${size} more than announced` : `${size} still missing`, over: false };
}

/** Receiving: deliveries announced from purchase orders, counted at the dock in a side panel. */
@Component({
  selector: 'erp-wms-receiving-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DayPipe,
    QtyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    EmptyStateComponent,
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
    <erp-page-header title="Receiving" subtitle="Deliveries on their way and what was counted at the dock">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      @if (canPutAway) {<a erp-button routerLink="/warehouse/putaway">Put away</a>}
      @if (canCreate) {<button erp-button variant="primary" type="button" data-announce [disabled]="!wh.id()" (click)="openNew()">Announce delivery</button>}
    </erp-page-header>

    <erp-card [flush]="true">
      <div class="toolbar"><erp-select class="filter" [options]="statuses" [(value)]="status" ariaLabel="Status" /></div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="asns.rows()"
        [loading]="asns.loading()"
        [error]="asns.error()"
        [hasMore]="asns.hasMore()"
        [emptyTitle]="status() ? 'No deliveries with this status' : 'No deliveries announced'"
        emptyMessage="Announce a delivery from a purchase order, so the dock knows what to count."
        (loadMore)="asns.more()"
        (retry)="asns.reload()"
        (rowClick)="select($event)"
      />
    </erp-card>

    <erp-dialog [side]="true" width="480px" title="Announce a delivery" [(visible)]="newOpen">
      <div class="doc-stack">
        <erp-problem-note [problem]="createSubmit.problem()" />
        <erp-form-field label="Purchase order" [required]="true" [error]="createSubmit.errors()['source_id']" [hint]="ordersHint()">
          <erp-select [options]="orderOptions()" [value]="orderId()" (valueChange)="chooseOrder($event)" ariaLabel="Purchase order" placeholder="Choose an order" />
        </erp-form-field>
        @if (orderLines().length) {
          <ul class="rows pairs" data-order-lines>
            @for (l of orderLines(); track l.id) {
              <li><span>{{ l.item_name }}</span><b class="num">{{ left(l) | qty }}</b></li>
            }
          </ul>
        } @else if (order.data()) {
          <div class="note note-info">Everything on this order has been received.</div>
        }
        <erp-form-field label="Expected on"><erp-input type="date" [(value)]="expected" ariaLabel="Expected date" /></erp-form-field>
        <erp-form-field label="Accept over by (%)" hint="Empty = not more than ordered">
          <erp-decimal-input [(value)]="overPct" [precision]="2" ariaLabel="Over-receipt tolerance" />
        </erp-form-field>
        <erp-form-field label="Call it complete when short by (%)" hint="Empty = everything must arrive">
          <erp-decimal-input [(value)]="underPct" [precision]="2" ariaLabel="Under-receipt tolerance" />
        </erp-form-field>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="newOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-asn [loading]="createSubmit.saving()" [disabled]="!order.data()" (click)="announce()">Announce delivery</button>
      </div>
    </erp-dialog>

    <erp-dialog [side]="true" width="680px" [title]="selected()?.doc_no ?? ''" [visible]="!!selected()" (visibleChange)="$event || selected.set(null)">
      @if (selected(); as a) {
        <div class="doc-stack" data-asn>
          <div class="head">
            <erp-badge [tone]="tone(a.status)">{{ label(a.status) }}</erp-badge>
            <span class="muted">{{ orderNo(a) }}@if (a.expected_date) {, expected {{ a.expected_date | day }}}</span>
          </div>
          <erp-problem-note [problem]="receiveSubmit.problem()" />
          @if (lines.error(); as err) {
            <erp-error-state [problem]="err" (retry)="loadLines()" />
          } @else if (lines.loading() && !lines.data()) {
            <erp-skeleton [lines]="4" height="24px" />
          } @else if (!rows().length) {
            <erp-empty-state title="No lines" message="This delivery has nothing to receive." />
          } @else {
            <div class="scroll">
              <table class="erp-table">
                <thead>
                  <tr><th>Item</th><th class="num">Expected</th><th class="num">Counted before</th><th class="num">{{ counting() ? 'Counted now' : '' }}</th></tr>
                </thead>
                <tbody>
                  @for (r of rows(); track r.line.line_id; let i = $index) {
                    @let g = gap(r.line, r.qty);
                    <tr>
                      <td>
                        {{ r.line.item_name }} <span class="muted">{{ r.line.item_code }}{{ r.line.lot_no ? ' · lot ' + r.line.lot_no : '' }}</span>
                        @if (counting() && g.text) {<div class="gap" [class.over]="g.over">{{ g.text }}</div>}
                      </td>
                      <td class="num">{{ r.line.qty_expected | qty }}</td>
                      <td class="num">{{ r.line.qty_received | qty }}</td>
                      <td class="num">
                        @if (counting()) {
                          <erp-decimal-input [compact]="true" [precision]="6" [value]="r.qty" (valueChange)="setQty(i, $event)" [ariaLabel]="'Counted ' + r.line.item_name" />
                        } @else if (r.line.complete) {
                          <erp-badge tone="success">Complete</erp-badge>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @if (counting()) {
            <label class="chk"><input type="checkbox" data-close-asn [checked]="close()" (change)="close.set($any($event.target).checked)" /> Nothing more is coming. Close this delivery.</label>
          } @else if (canBook && a.source_type === 'purchase.order' && a.source_id) {
            <div class="note note-info">The count is saved. Post the goods receipt on the purchase order to add the stock.</div>
          }
        </div>
      }
      <div dialog-footer>
        @if (selected(); as a) {
          @if (canBook && a.source_type === 'purchase.order' && a.source_id && a.status !== 'expected') {
            <a erp-button data-book-receipt [variant]="counting() ? 'secondary' : 'primary'" [routerLink]="['/purchase/orders', a.source_id, 'receive']">Post goods receipt</a>
          }
          @if (counting() && rows().length) {
            <button erp-button variant="primary" type="button" data-save-count [loading]="receiveSubmit.saving()" (click)="receive()">Save count</button>
          }
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .head {
      display: flex;
      gap: var(--sp-3);
      align-items: center;
    }
    .gap {
      font-size: 12px;
      color: var(--warning);
    }
    .gap.over {
      color: var(--danger);
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      min-height: 36px;
    }
  `,
})
export class WmsReceivingPage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly wh = inject(WmsWarehouse);

  private readonly canOrders = this.auth.can('purchase.order.view');
  protected readonly canCreate = this.auth.can('wms.asn.create') && this.canOrders;
  protected readonly canReceive = this.auth.can('wms.asn.post');
  protected readonly canPutAway = this.auth.can('wms.task.create');
  protected readonly canBook = this.auth.can('purchase.grn.post');
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;
  protected readonly gap = countGap;
  protected readonly statuses = [
    { value: '', label: 'All deliveries' },
    { value: 'expected', label: 'Expected' },
    { value: 'arrived', label: 'At the gate' },
    { value: 'receiving', label: 'Being counted' },
    { value: 'received', label: 'Received' },
    { value: 'short_closed', label: 'Closed short' },
  ];

  protected readonly orders = signal<OpenPurchaseOrder[]>([]);
  protected readonly ordersFailed = signal(false);
  protected readonly newOpen = signal(false);
  protected readonly orderId = signal<string | null>(null);
  /** The list leaves the lines out, so the chosen order is read in full. */
  protected readonly order = loadState<OpenPurchaseOrder>();
  protected readonly orderLines = computed(() => (this.order.data()?.lines ?? []).filter((l) => sub(l.qty, l.qty_received).gt(0)));
  protected readonly expected = signal(today());
  protected readonly overPct = signal('');
  protected readonly underPct = signal('');
  protected readonly createSubmit = submitState();
  protected readonly orderOptions = computed(() =>
    this.orders()
      .filter((o) => !this.wh.id() || o.warehouse_id === this.wh.id())
      .map((o) => ({ value: o.id, label: `${o.doc_no} · ${o.vendor_name}` })),
  );
  protected readonly ordersHint = computed(() => (this.ordersFailed() ? 'Orders could not be loaded.' : this.orderOptions().length ? '' : 'No approved order for this warehouse.'));

  protected readonly status = signal<string | null>('');
  protected readonly asns = listState<AsnRow>((cursor) => this.api.asns(this.wh.id(), this.status(), cursor));
  protected readonly columns = computed<GridColumn<AsnRow>[]>(() => {
    const orders = this.orders();
    const vendor = (r: AsnRow): string => orders.find((o) => o.id === r.source_id)?.vendor_name ?? '';
    return [
      { field: 'doc_no', header: 'Delivery', width: '140px' },
      { field: 'expected_date', header: 'Expected', type: 'date', width: '130px' },
      { field: 'source_id', header: 'Purchase order', format: (r) => this.orderNo(r) },
      { field: 'vendor_id', header: 'Vendor', format: vendor },
      { field: 'doc_date', header: 'Announced', type: 'date', width: '130px' },
      { field: 'status', header: 'Status', type: 'badge', width: '140px', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
    ];
  });

  protected readonly selected = signal<AsnRow | null>(null);
  protected readonly lines = loadState<ReceivingLine[]>();
  protected readonly rows = signal<{ line: ReceivingLine; qty: string }[]>([]);
  protected readonly close = signal(false);
  protected readonly receiveSubmit = submitState();
  protected readonly counting = computed(() => this.canReceive && ['expected', 'arrived', 'receiving'].includes(this.selected()?.status ?? ''));

  constructor() {
    this.wh.load();
    if (this.canOrders) this.loadOrders();
    effect(() => {
      this.wh.id();
      this.status();
      this.selected.set(null);
      this.asns.reload();
    });
  }

  private loadOrders(): void {
    this.api.approvedOrders().subscribe({ next: (o) => this.orders.set(o), error: () => this.ordersFailed.set(true) });
  }

  protected orderNo(a: AsnRow): string {
    if (a.source_type !== 'purchase.order') return a.source_type ? statusLabel(a.source_type.replace('.', ' ')) : 'No order';
    return this.orders().find((o) => o.id === a.source_id)?.doc_no ?? 'Purchase order';
  }

  protected left(l: { qty: string; qty_received: string }): string {
    return toFixed(sub(l.qty, l.qty_received), 6);
  }

  protected openNew(): void {
    this.createSubmit.reset();
    this.orderId.set(null);
    this.order.set(null);
    this.expected.set(today());
    this.newOpen.set(true);
  }

  protected chooseOrder(id: string | null): void {
    this.orderId.set(id);
    this.order.set(null);
    if (id) {
      this.order.run(this.api.purchaseOrder(id), (o) => {
        if (o.expected_date) this.expected.set(o.expected_date.slice(0, 10));
      });
    }
  }

  protected announce(): void {
    const o = this.order.data();
    const wh = this.wh.id();
    if (!o || !wh) return;
    const body = asnFromOrder(o, wh, this.expected(), this.overPct(), this.underPct());
    if (!this.createSubmit.check(body.lines.length ? {} : { source_id: 'Everything on this order has been received.' })) return;
    this.createSubmit.run(
      (key) => this.api.createAsn(body, key),
      (res) => {
        this.toast.success(`Delivery ${res.doc_no} announced`);
        this.newOpen.set(false);
        this.asns.reload();
      },
    );
  }

  protected select(a: AsnRow): void {
    this.selected.set(a);
    this.close.set(false);
    this.receiveSubmit.reset();
    this.rows.set([]);
    this.lines.set(null);
    this.loadLines();
  }

  protected loadLines(): void {
    const a = this.selected();
    if (!a) return;
    this.lines.run(this.api.receivingList(a.id), (list) =>
      this.rows.set(list.map((line) => ({ line, qty: dec(line.qty_remaining).gt(0) ? trimZeros(toFixed(line.qty_remaining, 6)) : '' }))),
    );
  }

  protected setQty(i: number, qty: string): void {
    this.rows.update((rows) => rows.map((r, j) => (j === i ? { ...r, qty } : r)));
  }

  protected receive(): void {
    const a = this.selected();
    if (!a) return;
    const over = this.rows().find((r) => countGap(r.line, r.qty).over);
    if (over) {
      this.toast.warning(`Too much ${over.line.item_name}`, countGap(over.line, over.qty).text);
      return;
    }
    const lines = receiptLines(this.rows().map((r) => ({ line_id: r.line.line_id, qty: r.qty })));
    if (!lines.length && !this.close()) {
      this.toast.warning('Nothing counted', 'Enter a quantity for at least one line, or close the delivery.');
      return;
    }
    this.receiveSubmit.run(
      (key) => this.api.receive(a.id, lines, this.close(), key),
      (res) => {
        this.toast.success(`Delivery ${a.doc_no}: ${statusLabel(res.status).toLowerCase()}`);
        this.selected.set({ ...a, status: res.status });
        this.asns.reload();
        this.loadLines();
      },
    );
  }
}
