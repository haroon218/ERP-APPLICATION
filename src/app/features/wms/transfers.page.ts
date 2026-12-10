import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { newRowId } from '../../shared/ui/line-grid';
import { opt } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { dec, toQtyString } from '../../shared/util/decimal';
import { listState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { Bin, SavedTransferLine, TransferRequest, TransferRow, WmsApi, WmsWarehouse, saveTransferLines, savedTransferLines, transferLinesFromResult } from './wms.api';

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
    EmptyStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    DataGridComponent,
  ],
  template: `
    <erp-page-header title="Transfers" subtitle="Move stock between warehouses">
      <erp-select [options]="wh.allOptions()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
    </erp-page-header>
    <div class="doc-stack">
      @if (canCreate) {
        <erp-card title="New transfer">
          <erp-problem-note [problem]="submit.problem()" />
          <div class="doc-head">
            <erp-form-field label="From">
              <erp-input [value]="wh.name(wh.id())" [disabled]="true" ariaLabel="From warehouse" />
            </erp-form-field>
            <erp-form-field label="To" [required]="true" [error]="submit.errors()['to_warehouse_id']">
              <erp-select [options]="toOptions()" [(value)]="toId" ariaLabel="To warehouse" />
            </erp-form-field>
            <erp-form-field label="Date">
              <erp-input type="date" [(value)]="date" ariaLabel="Date" />
            </erp-form-field>
            <erp-form-field label="Notes">
              <erp-input [(value)]="notes" ariaLabel="Notes" />
            </erp-form-field>
          </div>
          <table class="erp-table">
            <thead>
              <tr><th>Item</th><th class="num">Quantity</th><th></th></tr>
            </thead>
            <tbody>
              @for (r of rows(); track r._id; let i = $index) {
                <tr>
                  <td class="wide"><erp-autocomplete [compact]="true" [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="r.item" (selectedChange)="patch(i, { item: $event })" placeholder="Type an item" [ariaLabel]="'Item ' + (i + 1)" /></td>
                  <td class="num"><erp-decimal-input [compact]="true" [precision]="6" [value]="r.qty" (valueChange)="patch(i, { qty: $event })" [ariaLabel]="'Quantity ' + (i + 1)" /></td>
                  <td><button erp-button size="sm" variant="ghost" type="button" (click)="remove(i)" [attr.aria-label]="'Remove line ' + (i + 1)">✕</button></td>
                </tr>
              }
            </tbody>
          </table>
          <div class="foot">
            <button erp-button size="sm" type="button" (click)="add()">Add line</button>
            <button erp-button variant="primary" type="button" [disabled]="!wh.id()" [loading]="submit.saving()" (click)="create()">Create transfer</button>
          </div>
        </erp-card>
      }

      <erp-card title="Transfers in and out" [flush]="true">
        <erp-problem-note [problem]="actionError()" />
        <div class="bar">
          <erp-select [options]="statuses" [(value)]="status" ariaLabel="Status" />
        </div>
        <erp-data-grid
          [columns]="columns"
          [rows]="list.rows()"
          [loading]="list.loading()"
          [error]="list.error()"
          [hasMore]="list.hasMore()"
          emptyTitle="No transfers"
          emptyMessage="Transfers from or to this warehouse appear here. Click one to ship or receive it."
          (loadMore)="list.more()"
          (retry)="list.reload()"
          (rowClick)="open($event)"
        />
      </erp-card>
    </div>

    <erp-dialog [title]="active() ? (mode() === 'ship' ? 'Ship ' : 'Receive ') + active()!.doc_no : ''" [(visible)]="dialogOpen" width="640px">
      <erp-form-field label="Date">
        <erp-input type="date" [(value)]="actDate" ariaLabel="Date" />
      </erp-form-field>
      @if (mode() === 'ship') {
        <p>The goods leave {{ wh.name(active()?.from_warehouse_id) }} and are in transit until received.</p>
      } @else {
        @if (!receiveRows().length) {
          <erp-empty-state icon="📭" title="Lines not known here" message="The transfer lines are kept on the device that created the transfer. Receive it there." />
        } @else {
          <erp-form-field label="Into bin">
            <erp-select [options]="binOptions()" [(value)]="toBinId" [clearable]="true" placeholder="No bin" ariaLabel="Into bin" />
          </erp-form-field>
          <table class="erp-table">
            <thead>
              <tr><th>Item</th><th class="num">Sent</th><th class="num">Received now</th></tr>
            </thead>
            <tbody>
              @for (r of receiveRows(); track r.line_id; let i = $index) {
                <tr>
                  <td>{{ r.item_name }}</td>
                  <td class="num">{{ r.qty }}</td>
                  <td class="num"><erp-decimal-input [compact]="true" [precision]="6" [value]="receiveQty()[i]" (valueChange)="setReceiveQty(i, $event)" [ariaLabel]="'Received ' + r.item_name" /></td>
                </tr>
              }
            </tbody>
          </table>
        }
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="dialogOpen.set(false)">Go back</button>
        @if (mode() === 'ship') {
          <button erp-button variant="primary" type="button" [loading]="busy()" (click)="ship()">Ship</button>
        } @else if (receiveRows().length) {
          <button erp-button variant="primary" type="button" [loading]="busy()" (click)="receive()">Receive</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .wide {
      min-width: 260px;
    }
    .foot {
      display: flex;
      justify-content: space-between;
      padding-top: var(--sp-2);
    }
    .bar {
      padding: var(--sp-3);
      max-width: 260px;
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
    { value: 'draft', label: 'Not shipped' },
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

  protected readonly status = signal<string | null>('');
  protected readonly list = listState<TransferRow>((cursor) => this.api.transfers(this.wh.id(), this.status(), cursor));
  protected readonly columns: GridColumn<TransferRow>[] = [
    { field: 'doc_no', header: 'Transfer', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'from_warehouse_id', header: 'From', format: (r) => this.wh.name(r.from_warehouse_id) },
    { field: 'to_warehouse_id', header: 'To', format: (r) => this.wh.name(r.to_warehouse_id) },
    { field: 'shipped_at', header: 'Shipped', type: 'date', width: '110px' },
    { field: 'received_at', header: 'Received', type: 'date', width: '110px' },
    { field: 'status', header: 'Status', type: 'badge', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];

  protected readonly active = signal<TransferRow | null>(null);
  protected readonly mode = signal<'ship' | 'receive'>('ship');
  protected readonly dialogOpen = signal(false);
  protected readonly actDate = signal(today());
  protected readonly busy = signal(false);
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly receiveRows = signal<SavedTransferLine[]>([]);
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
    const sent = this.rows()
      .filter((r) => r.item && r.qty !== '' && dec(r.qty).gt(0))
      .map((r) => ({ item_id: r.item!.id, item_name: r.item!.name, qty: r.qty }));
    this.submit.run(
      (key) => this.api.createTransfer(body, key),
      (res) => {
        saveTransferLines(res.id, transferLinesFromResult(res, sent));
        this.toast.success(`Transfer ${res.doc_no} created`, 'Ship it when the goods leave.');
        this.rows.set([blank()]);
        this.notes.set('');
        this.list.reload();
      },
    );
  }

  protected open(t: TransferRow): void {
    this.actionError.set(null);
    this.active.set(t);
    this.actDate.set(today());
    if (t.status === 'draft' && this.canShip && t.from_warehouse_id === this.wh.id()) {
      this.mode.set('ship');
      this.dialogOpen.set(true);
    } else if ((t.status === 'shipped' || t.status === 'partially_received') && this.canReceive) {
      this.mode.set('receive');
      const lines = savedTransferLines(t.id);
      this.receiveRows.set(lines);
      this.receiveQty.set(lines.map((l) => l.qty));
      this.toBinId.set(null);
      this.bins.set([]);
      this.api.bins(t.to_warehouse_id).subscribe({ next: (b) => this.bins.set(b), error: () => this.bins.set([]) });
      this.dialogOpen.set(true);
    }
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
    this.dialogOpen.set(false);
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
      next: (res) => this.finish(`Transfer ${t.doc_no}: ${statusLabel(res.status).toLowerCase()}`),
      error: (e: unknown) => this.failed(e),
    });
  }
}
