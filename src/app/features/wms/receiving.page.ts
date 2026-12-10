import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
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

/** Receiving: deliveries announced from purchase orders, counted at the dock. */
@Component({
  selector: 'erp-wms-receiving-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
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
    <erp-page-header title="Receiving" subtitle="Announce deliveries from purchase orders and count what arrives">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      <a erp-button routerLink="/warehouse/putaway">Putaway</a>
    </erp-page-header>

    <div class="doc-stack">
      @if (canCreate) {
        <erp-card title="Announce a delivery (ASN)">
          <erp-problem-note [problem]="createSubmit.problem()" />
          <div class="doc-head">
            <erp-form-field label="Approved purchase order" [required]="true" [error]="createSubmit.errors()['source_id']" [hint]="ordersHint()">
              <erp-select [options]="orderOptions()" [(value)]="orderId" ariaLabel="Purchase order" placeholder="Choose an order" />
            </erp-form-field>
            <erp-form-field label="Expected on">
              <erp-input type="date" [(value)]="expected" ariaLabel="Expected date" />
            </erp-form-field>
            <erp-form-field label="Accept over by %" hint="More than expected is accepted up to this.">
              <erp-decimal-input [(value)]="overPct" [precision]="2" ariaLabel="Over-receipt tolerance" />
            </erp-form-field>
            <erp-form-field label="Complete when under by %">
              <erp-decimal-input [(value)]="underPct" [precision]="2" ariaLabel="Under-receipt tolerance" />
            </erp-form-field>
          </div>
          <button erp-button variant="primary" type="button" [loading]="createSubmit.saving()" [disabled]="!orderId() || !wh.id()" (click)="announce()">Announce delivery</button>
        </erp-card>
      }

      <erp-card title="Deliveries" [flush]="true">
        <div class="bar">
          <erp-select [options]="statuses" [(value)]="status" ariaLabel="Status" />
        </div>
        <erp-data-grid
          [columns]="columns"
          [rows]="asns.rows()"
          [loading]="asns.loading()"
          [error]="asns.error()"
          [hasMore]="asns.hasMore()"
          scrollHeight="320px"
          emptyTitle="No deliveries"
          emptyMessage="Announce a delivery from an approved purchase order."
          (loadMore)="asns.more()"
          (retry)="asns.reload()"
          (rowClick)="select($event)"
        />
      </erp-card>

      @if (selected(); as a) {
        <erp-card [title]="'Count delivery ' + a.doc_no" [flush]="true">
          <erp-problem-note [problem]="receiveSubmit.problem()" />
          @if (lines.error(); as err) {
            <erp-error-state [problem]="err" (retry)="loadLines()" />
          } @else if (lines.loading() && !lines.data()) {
            <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
          } @else if (!rows().length) {
            <erp-empty-state icon="📦" title="No lines" message="This delivery has nothing to receive." />
          } @else {
            <table class="erp-table">
              <thead>
                <tr><th>Item</th><th>Lot</th><th class="num">Expected</th><th class="num">Received</th><th class="num">At most</th><th class="num">Counted now</th><th></th></tr>
              </thead>
              <tbody>
                @for (r of rows(); track r.line.line_id; let i = $index) {
                  <tr>
                    <td>{{ r.line.item_name }} <span class="muted">{{ r.line.item_code }}</span></td>
                    <td>{{ r.line.lot_no }}</td>
                    <td class="num">{{ r.line.qty_expected | qty }}</td>
                    <td class="num">{{ r.line.qty_received | qty }}</td>
                    <td class="num">{{ r.line.qty_max_receivable | qty }}</td>
                    <td class="num">
                      @if (canReceive) {
                        <erp-decimal-input [compact]="true" [precision]="6" [value]="r.qty" (valueChange)="setQty(i, $event)" [ariaLabel]="'Counted ' + r.line.item_name" />
                      }
                    </td>
                    <td>
                      @if (r.line.complete) {
                        <erp-badge tone="success">Complete</erp-badge>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
            @if (canReceive) {
              <div class="pad foot">
                <label class="chk"><input type="checkbox" [checked]="close()" (change)="close.set($any($event.target).checked)" /> Close the delivery (nothing more is coming)</label>
                <button erp-button variant="primary" type="button" [loading]="receiveSubmit.saving()" (click)="receive()">Save count</button>
              </div>
            }
          }
        </erp-card>
      }
    </div>
  `,
  styles: `
    .bar {
      display: flex;
      gap: var(--sp-3);
      padding: var(--sp-3);
      max-width: 260px;
    }
    .pad {
      padding: var(--sp-3) var(--sp-4);
    }
    .foot {
      display: flex;
      gap: var(--sp-4);
      align-items: center;
      justify-content: space-between;
    }
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
    }
  `,
})
export class WmsReceivingPage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly wh = inject(WmsWarehouse);

  protected readonly canCreate = this.auth.can('wms.asn.create') && this.auth.can('purchase.order.view');
  protected readonly canReceive = this.auth.can('wms.asn.post');
  protected readonly statuses = [
    { value: '', label: 'All deliveries' },
    { value: 'expected', label: 'Expected' },
    { value: 'arrived', label: 'Arrived' },
    { value: 'received', label: 'Received' },
    { value: 'closed', label: 'Closed' },
  ];

  protected readonly orders = signal<OpenPurchaseOrder[]>([]);
  protected readonly ordersFailed = signal(false);
  protected readonly orderId = signal<string | null>(null);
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
  protected readonly columns: GridColumn<AsnRow>[] = [
    { field: 'doc_no', header: 'Delivery', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'expected_date', header: 'Expected', type: 'date', width: '110px' },
    { field: 'source_type', header: 'From', format: (r) => (r.source_type === 'purchase.order' ? 'Purchase order' : statusLabel(r.source_type)) },
    { field: 'status', header: 'Status', type: 'badge', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];

  protected readonly selected = signal<AsnRow | null>(null);
  protected readonly lines = loadState<ReceivingLine[]>();
  protected readonly rows = signal<{ line: ReceivingLine; qty: string }[]>([]);
  protected readonly close = signal(false);
  protected readonly receiveSubmit = submitState();

  constructor() {
    this.wh.load();
    if (this.canCreate) {
      this.api.approvedOrders().subscribe({ next: (o) => this.orders.set(o), error: () => this.ordersFailed.set(true) });
    }
    effect(() => {
      this.wh.id();
      this.status();
      this.selected.set(null);
      this.asns.reload();
    });
  }

  protected announce(): void {
    const o = this.orders().find((x) => x.id === this.orderId());
    const wh = this.wh.id();
    if (!o || !wh) return;
    const body = asnFromOrder(o, wh, this.expected(), this.overPct(), this.underPct());
    if (!this.createSubmit.check(body.lines.length ? {} : { source_id: 'Everything on this order has been received.' })) return;
    this.createSubmit.run(
      (key) => this.api.createAsn(body, key),
      (res) => {
        this.toast.success(`Delivery ${res.doc_no} announced`);
        this.orderId.set(null);
        this.asns.reload();
        this.select({ id: res.id, doc_no: res.doc_no, status: res.status } as AsnRow);
      },
    );
  }

  protected select(a: AsnRow): void {
    this.selected.set(a);
    this.close.set(false);
    this.receiveSubmit.reset();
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
    const lines = receiptLines(this.rows().map((r) => ({ line_id: r.line.line_id, qty: r.qty })));
    if (!lines.length && !this.close()) {
      this.toast.warning('Nothing counted', 'Enter a quantity for at least one line, or close the delivery.');
      return;
    }
    this.receiveSubmit.run(
      (key) => this.api.receive(a.id, lines, this.close(), key),
      (res) => {
        this.toast.success(`Delivery ${a.doc_no}: ${statusLabel(res.status).toLowerCase()}`, 'Post the goods receipt on the purchase order to add the stock.');
        this.asns.reload();
        this.loadLines();
      },
    );
  }

}
