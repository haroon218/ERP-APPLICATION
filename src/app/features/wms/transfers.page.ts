import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
  StatusStepperComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { newRowId } from '../../shared/ui/line-grid';
import { opt } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { dec, toQtyString } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { listState, loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { Bin, TransferLine, TransferRequest, TransferRow, WmsApi, WmsWarehouse } from './wms.api';

interface TransferLineRow {
  _id: number;
  item: ItemRef | null;
  qty: string;
}

/** POST /transfers body. */
export function transferBody(fromId: string, toId: string, date: string, notes: string, rows: TransferLineRow[]): TransferRequest {
  return {
    date: rfc3339(date) || undefined,
    from_warehouse_id: fromId,
    to_warehouse_id: toId,
    notes: opt(notes),
    lines: rows.filter((r) => r.item && r.qty !== '' && dec(r.qty).gt(0)).map((r) => ({ item_id: r.item!.id, qty: toQtyString(r.qty) })),
  };
}

/** A transfer status in words. */
export function transferStatus(status: string): string {
  return ({ draft: 'Not shipped yet', shipped: 'In transit', partially_received: 'Partly received' } as Record<string, string>)[status] ?? statusLabel(status);
}

const blank = (): TransferLineRow => ({ _id: newRowId(), item: null, qty: '' });

/** Transfers between warehouses: create, ship from here, receive at the other end. */
@Component({
  selector: 'erp-wms-transfers-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    SkeletonComponent,
    FactsComponent,
    FormFieldComponent,
    IconComponent,
    QtyPipe,
    StatusStepperComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    DataGridComponent,
  ],
  template: `
    <erp-page-header title="Transfers" subtitle="Stock on its way between your warehouses">
      <erp-select [options]="wh.allOptions()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-transfer [disabled]="!wh.id() || !toOptions().length" (click)="openNew()"><erp-icon name="plus" [size]="16" />New transfer</button>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar"><erp-select class="filter" [options]="statuses" [(value)]="status" ariaLabel="Status" /></div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="status() ? 'No transfers with this status' : 'No transfers yet'"
        [emptyMessage]="toOptions().length ? 'Send stock from here to another warehouse. It is in transit until the other side receives it.' : 'You need a second warehouse to transfer stock.'"
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>

    <erp-dialog [side]="true" width="640px" title="New transfer" [(visible)]="newOpen">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <div class="doc-head">
          <erp-form-field label="From"><erp-input [value]="wh.name(wh.id())" [disabled]="true" ariaLabel="From warehouse" /></erp-form-field>
          <erp-form-field label="To" [required]="true" [error]="submit.errors()['to_warehouse_id']"><erp-select [options]="toOptions()" [(value)]="toId" placeholder="Choose" ariaLabel="To warehouse" /></erp-form-field>
          <erp-form-field label="Date"><erp-input type="date" [(value)]="date" ariaLabel="Date" /></erp-form-field>
        </div>
        <table class="erp-table" data-transfer-lines>
          <thead><tr><th>Item</th><th class="num">Quantity</th><th></th></tr></thead>
          <tbody>
            @for (r of rows(); track r._id; let i = $index) {
              <tr>
                <td class="wide">
                  <erp-autocomplete [compact]="true" [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="r.item" (selectedChange)="patch(i, { item: $event })" placeholder="Type an item" [ariaLabel]="'Item ' + (i + 1)" />
                </td>
                <td class="num qty"><erp-decimal-input [compact]="true" [precision]="6" [value]="r.qty" (valueChange)="patch(i, { qty: $event })" [ariaLabel]="'Quantity ' + (i + 1)" /></td>
                <td><button erp-button size="sm" variant="ghost" type="button" (click)="remove(i)" [attr.aria-label]="'Remove line ' + (i + 1)"><erp-icon name="x" [size]="14" /></button></td>
              </tr>
            }
          </tbody>
        </table>
        @if (submit.errors()['lines']; as e) {<div class="note note-danger">{{ e }}</div>}
        <div><button erp-button size="sm" type="button" (click)="add()"><erp-icon name="plus" [size]="14" />Add line</button></div>
        <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Notes" /></erp-form-field>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="newOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-transfer [loading]="submit.saving()" (click)="create()">Create transfer</button>
      </div>
    </erp-dialog>

    <erp-dialog [side]="true" width="560px" [title]="active()?.doc_no ?? ''" [(visible)]="dialogOpen">
      @if (active(); as t) {
        <div class="doc-stack" data-transfer>
          <erp-status-stepper [steps]="['Created', 'In transit', 'Received']" [current]="stage(t)" />
          <erp-problem-note [problem]="actionError()" />
          <erp-facts [facts]="facts(t)" />
          @if (lines.error(); as err) {
            <erp-error-state [problem]="err" (retry)="open(t)" />
          } @else if (lines.loading()) {
            <erp-skeleton [lines]="3" height="24px" />
          } @else {
            <div class="scroll">
            <table class="erp-table" data-transfer-items>
              <thead><tr><th>Item</th><th class="num">Sent</th>@if (stage(t) !== 'Created') {<th class="num">Received</th>}@if (mode() === 'receive') {<th class="num">Received now</th>}</tr></thead>
              <tbody>
                @for (r of receiveRows(); track r.line_id; let i = $index) {
                  <tr>
                    <td>{{ r.item_name }}@if (r.lot_no) {<div class="small">Lot {{ r.lot_no }}</div>}</td>
                    <td class="num">{{ r.qty | qty }}</td>
                    @if (stage(t) !== 'Created') {<td class="num">{{ r.qty_received | qty }}</td>}
                    @if (mode() === 'receive') {<td class="num qty"><erp-decimal-input [compact]="true" [precision]="6" [value]="receiveQty()[i]" (valueChange)="setReceiveQty(i, $event)" [ariaLabel]="'Received ' + r.item_name" /></td>}
                  </tr>
                }
              </tbody>
            </table>
            </div>
          }
          @if (mode() === 'ship') {
            <div class="note note-info">When you ship, the goods leave {{ wh.name(t.from_warehouse_id) }} and are in transit until {{ wh.name(t.to_warehouse_id) }} receives them.</div>
          }
          @if (mode() !== 'view') {
            <erp-form-field label="Date"><erp-input type="date" [(value)]="actDate" ariaLabel="Date" /></erp-form-field>
          }
          @if (mode() === 'receive' && receiveRows().length && binOptions().length) {
            <erp-form-field label="Put in bin" hint="Empty = putaway tasks are made for these goods"><erp-select [options]="binOptions()" [(value)]="toBinId" [clearable]="true" placeholder="No bin" ariaLabel="Into bin" /></erp-form-field>
          }
        </div>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="dialogOpen.set(false)">Close</button>
        @if (mode() === 'ship') {
          <button erp-button variant="primary" type="button" data-ship-transfer [loading]="busy()" (click)="ship()">Ship</button>
        } @else if (mode() === 'receive' && receiveRows().length) {
          <button erp-button variant="primary" type="button" data-receive-transfer [loading]="busy()" (click)="receive()">Receive</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .small {
      font-size: 12.5px;
      color: var(--text-muted);
    }
    .wide {
      min-width: 220px;
    }
    .qty {
      width: 130px;
    }
  `,
})
export class WmsTransfersPage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly wh = inject(WmsWarehouse);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  protected readonly canCreate = this.auth.can('inventory.transfer.create');
  private readonly canShip = this.auth.can('inventory.transfer.post');
  private readonly canReceive = this.auth.can('inventory.transfer.receive');
  protected readonly statuses = [
    { value: '', label: 'All transfers' },
    { value: 'draft', label: 'Not shipped yet' },
    { value: 'shipped', label: 'In transit' },
    { value: 'partially_received', label: 'Partly received' },
    { value: 'received', label: 'Received' },
  ];

  protected readonly toId = signal<string | null>(null);
  protected readonly toOptions = computed(() => this.wh.allOptions().filter((o) => o.value !== this.wh.id()));
  protected readonly date = signal(today());
  protected readonly notes = signal('');
  protected readonly rows = signal<TransferLineRow[]>([blank()]);
  protected readonly submit = submitState();
  protected readonly newOpen = signal(false);

  protected readonly status = signal<string | null>('');
  protected readonly list = listState<TransferRow>((cursor) => this.api.transfers(this.wh.id(), this.status(), cursor));
  protected readonly columns = computed<GridColumn<TransferRow>[]>(() => [
    { field: 'doc_no', header: 'Transfer', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'from_warehouse_id', header: 'From', format: (r) => this.wh.name(r.from_warehouse_id) },
    { field: 'to_warehouse_id', header: 'To', format: (r) => this.wh.name(r.to_warehouse_id) },
    { field: 'shipped_at', header: 'Shipped', type: 'date', width: '110px' },
    { field: 'received_at', header: 'Received', type: 'date', width: '110px' },
    { field: 'status', header: 'Status', type: 'badge', width: '150px', format: (r) => transferStatus(r.status), tone: (r) => statusTone(r.status) },
  ]);

  protected readonly active = signal<TransferRow | null>(null);
  protected readonly mode = signal<'ship' | 'receive' | 'view'>('view');
  protected readonly dialogOpen = signal(false);
  protected readonly actDate = signal(today());
  protected readonly busy = signal(false);
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly lines = loadState<TransferLine[]>();
  protected readonly receiveRows = computed(() => this.lines.data() ?? []);
  protected readonly receiveQty = signal<string[]>([]);
  protected readonly bins = signal<Bin[]>([]);
  protected readonly binOptions = computed(() => this.bins().map((b) => ({ value: b.id, label: b.code })));
  protected readonly toBinId = signal<string | null>(null);

  constructor() {
    this.wh.load();
    effect(() => {
      this.wh.id();
      this.status();
      this.list.reload();
    });
  }

  protected patch(i: number, change: Partial<TransferLineRow>): void {
    this.rows.update((rows) => rows.map((r, j) => (j === i ? { ...r, ...change } : r)));
  }

  protected add(): void {
    this.rows.update((rows) => [...rows, blank()]);
  }

  protected remove(i: number): void {
    this.rows.update((rows) => (rows.length > 1 ? rows.filter((_, j) => j !== i) : [blank()]));
  }

  protected create(): void {
    const from = this.wh.id();
    if (!from) return;
    const errors: Record<string, string> = {};
    if (!this.toId()) errors['to_warehouse_id'] = 'Choose where the goods go.';
    const body = transferBody(from, this.toId() ?? '', this.date(), this.notes(), this.rows());
    if (!body.lines.length) errors['lines'] = 'Add an item and a quantity.';
    if (!this.submit.check(errors)) {
      this.toast.warning('Cannot save yet', Object.values(errors)[0]);
      return;
    }
    this.submit.run(
      (key) => this.api.createTransfer(body, key),
      (res) => {
        this.toast.success(`Transfer ${res.doc_no} created`);
        this.rows.set([blank()]);
        this.notes.set('');
        this.newOpen.set(false);
        this.list.reload();
        this.open({ id: res.id, doc_no: res.doc_no, doc_date: this.date(), from_warehouse_id: from, to_warehouse_id: body.to_warehouse_id, status: 'draft', shipped_at: null, received_at: null });
      },
    );
  }

  protected openNew(): void {
    this.submit.reset();
    this.toId.set(this.toOptions().length === 1 ? this.toOptions()[0].value : null);
    this.date.set(today());
    this.rows.set([blank()]);
    this.newOpen.set(true);
  }

  protected stage(t: TransferRow): string {
    return t.status === 'draft' ? 'Created' : t.status === 'received' ? 'Received' : 'In transit';
  }

  protected facts(t: TransferRow): [string, string][] {
    const rows: [string, string][] = [
      ['From', this.wh.name(t.from_warehouse_id)],
      ['To', this.wh.name(t.to_warehouse_id)],
      ['Created on', t.doc_date.slice(0, 10)],
    ];
    if (t.shipped_at) rows.push(['Shipped on', t.shipped_at.slice(0, 10)]);
    if (t.received_at) rows.push(['Received on', t.received_at.slice(0, 10)]);
    return rows;
  }

  protected open(t: TransferRow): void {
    this.actionError.set(null);
    this.active.set(t);
    this.actDate.set(today());
    this.lines.set(null);
    this.lines.run(this.api.transfer(t.id).pipe(map((x) => x.lines)), (lines) => this.receiveQty.set(lines.map((l) => trimZeros(l.qty_remaining))));
    const receiving = (t.status === 'shipped' || t.status === 'partially_received') && this.canReceive;
    this.mode.set(t.status === 'draft' && this.canShip ? 'ship' : receiving ? 'receive' : 'view');
    if (receiving) {
      this.toBinId.set(null);
      this.bins.set([]);
      this.api.bins(t.to_warehouse_id).subscribe({ next: (b) => this.bins.set(b.filter((x) => x.level === 'bin')), error: () => this.bins.set([]) });
    }
    this.dialogOpen.set(true);
  }

  protected setReceiveQty(i: number, qty: string): void {
    this.receiveQty.update((q) => q.map((v, j) => (j === i ? qty : v)));
  }

  private finish(msg: string): void {
    this.busy.set(false);
    this.dialogOpen.set(false);
    this.toast.success(msg);
    this.list.reload();
  }

  private failed(e: unknown): void {
    this.busy.set(false);
    this.actionError.set(toProblem(e));
  }

  protected ship(): void {
    const t = this.active();
    if (!t) return;
    this.busy.set(true);
    this.api.shipTransfer(t.id, this.actDate()).subscribe({ next: () => this.finish(`Transfer ${t.doc_no} shipped`), error: (e: unknown) => this.failed(e) });
  }

  protected receive(): void {
    const t = this.active();
    if (!t) return;
    const lines = this.receiveRows()
      .map((l, i) => ({ line_id: l.line_id, qty: this.receiveQty()[i] ?? '', to_bin_id: this.toBinId() ?? undefined }))
      .filter((l) => l.qty !== '' && dec(l.qty).gt(0))
      .map((l) => ({ ...l, qty: toQtyString(l.qty) }));
    if (!lines.length) {
      this.toast.warning('Nothing received', 'Enter a quantity for at least one line.');
      return;
    }
    this.busy.set(true);
    this.api.receiveTransfer(t.id, this.actDate(), lines, newIdempotencyKey()).subscribe({
      next: (res) => {
        this.finish(`Transfer ${t.doc_no}: ${transferStatus(res.status).toLowerCase()}`);
      },
      error: (e: unknown) => this.failed(e),
    });
  }
}
