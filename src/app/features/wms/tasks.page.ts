import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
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
  EmptyStateComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  IconComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
  TabsComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, toQtyString } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { hasId } from '../../shared/util/ids';
import { listState, loadState } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { TaskConfirmComponent, taskLeft } from './task-confirm';
import { Bin, BinQty, OrderToShip, WmsApi, WmsDashboard, WmsItems, WmsTask, WmsWarehouse, Worker } from './wms.api';

export { taskLeft } from './task-confirm';

/** The document a task was made for, in words. */
export function taskFor(t: Pick<WmsTask, 'source_type' | 'cross_dock'>): string {
  if (t.cross_dock) return 'Cross-dock';
  const names: Record<string, string> = {
    'purchase.grn': 'Goods receipt',
    'sales.order': 'Sales order',
    'inventory.transfer': 'Transfer',
    'wms.kit': 'Kit',
    'sales.invoice': 'Sales invoice',
  };
  return names[t.source_type] ?? (t.source_type ? statusLabel(t.source_type.replace('.', ' ')) : 'Shelf refill or move');
}

const TASK_TYPES = [
  { value: '', label: 'All kinds' },
  { value: 'putaway', label: 'Putaway' },
  { value: 'pick', label: 'Pick' },
  { value: 'replenish', label: 'Refill' },
  { value: 'move', label: 'Move' },
];
const TASK_STATUSES = [
  { value: 'open', label: 'Open' },
  { value: 'assigned', label: 'Given to someone' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'done', label: 'Done' },
  { value: 'short', label: 'Closed short' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: '', label: 'Any status' },
];

/** Warehouse floor: the day's numbers, my work in walking order, and every task of the warehouse. */
@Component({
  selector: 'erp-wms-tasks-page',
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
    EmptyStateComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    IconComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    TabsComponent,
    DataGridComponent,
    TaskConfirmComponent,
  ],
  template: `
    <erp-page-header title="Warehouse tasks" subtitle="What to put away, pick and move">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      <a erp-button routerLink="/m"><erp-icon name="scan" [size]="16" />Scanner</a>
      @if (canCreate) {<button erp-button type="button" data-cross-dock [disabled]="!wh.id()" (click)="openDock()">Cross-dock</button>}
    </erp-page-header>

    @if (!wh.id()) {
      <erp-card><erp-empty-state title="Choose a warehouse" [message]="wh.failed() ? 'Warehouses could not be loaded.' : 'Tasks are listed per warehouse.'" /></erp-card>
    } @else {
      @if (dash.data(); as d) {
        <div class="kpis">
          <div><b>{{ openTasks() }}</b><span>Open tasks</span></div>
          <div><b>{{ d.tasks_done_today }}</b><span>Done today</span></div>
          <div [class.warn]="d.short_picks > 0"><b>{{ d.short_picks }}</b><span>Picks closed short</span></div>
          <a routerLink="/warehouse/receiving"><b>{{ d.open_asns }}</b><span>Deliveries expected</span></a>
          <a routerLink="/warehouse/shipping"><b>{{ d.packed_not_shipped }}</b><span>Cartons packed, not shipped</span></a>
          <a routerLink="/warehouse/locations" [queryParams]="{ tab: 'refill' }" [class.warn]="d.pick_faces_below_min > 0"><b>{{ d.pick_faces_below_min }}</b><span>Shelves to refill</span></a>
        </div>
      }

      <erp-card [flush]="true">
        <erp-tabs [tabs]="tabs()" [active]="tab()" (activeChange)="tab.set($event)" />
        @if (tab() === 'mine') {
          @if (mine.error(); as err) {
            <erp-error-state [problem]="err" (retry)="loadMine()" />
          } @else if (mine.loading() && !mine.data()) {
            <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
          } @else if (!(mine.data() ?? []).length) {
            <erp-empty-state title="No work waiting for you" message="New putaway and pick tasks appear here in walking order." />
          } @else {
            <div class="scroll">
              <table class="erp-table" data-my-tasks>
                <thead>
                  <tr><th>Task</th><th>Item</th><th>From</th><th>To</th><th class="num">To move</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  @for (t of mine.data() ?? []; track t.id) {
                    <tr>
                      <td>{{ kind(t) }}</td>
                      <td>{{ t.item_name }} <span class="muted">{{ t.item_code }}{{ t.lot_no ? ' · lot ' + t.lot_no : '' }}</span></td>
                      <td>{{ t.from_bin_code || 'No bin' }}</td>
                      <td>{{ t.to_bin_code || 'No bin' }}</td>
                      <td class="num">{{ left(t) | qty }}</td>
                      <td><erp-badge [tone]="tone(t.status)">{{ label(t.status) }}</erp-badge></td>
                      <td class="actions">
                        <button erp-button size="sm" variant="ghost" type="button" (click)="open(t)">Details</button>
                        @if (canExecute) {
                          <button erp-button size="sm" variant="primary" type="button" data-confirm-task (click)="confirming.set(t)">Confirm</button>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        } @else {
          <div class="toolbar">
            <erp-select class="filter" [options]="types" [(value)]="type" ariaLabel="Task kind" />
            <erp-select class="filter" [options]="statuses" [(value)]="status" ariaLabel="Task status" />
          </div>
          <erp-data-grid
            [columns]="columns()"
            [rows]="all.rows()"
            [loading]="all.loading()"
            [error]="all.error()"
            [hasMore]="all.hasMore()"
            emptyTitle="No tasks match"
            emptyMessage="Tasks are made by putaway, picking, kits and shelf refills."
            (loadMore)="all.more()"
            (retry)="all.reload()"
            (rowClick)="open($event)"
          />
        }
      </erp-card>
    }

    <erp-task-confirm [(task)]="confirming" (done)="refresh()" />

    <erp-dialog [side]="true" width="440px" [title]="active() ? kind(active()!) : ''" [visible]="!!active()" (visibleChange)="$event || active.set(null)">
      @if (active(); as t) {
        <div class="doc-stack" data-task>
          <erp-problem-note [problem]="submit.problem()" />
          <div><erp-badge [tone]="tone(t.status)">{{ label(t.status) }}</erp-badge></div>
          <erp-facts [facts]="facts(t)" />
          @if (isOpen(t) && canAssign && workers().length) {
            <erp-form-field label="Give to" hint="Left empty, anyone can take it">
              <erp-select [options]="workerOptions()" [value]="assignee(t)" (valueChange)="assign(t, $event)" [clearable]="true" [disabled]="t.status === 'in_progress'" placeholder="Anyone" ariaLabel="Give to" />
            </erp-form-field>
          }
          @if (cancelling()) {
            <div class="note note-warning">What was already moved stays moved. The rest of this task will not be done.</div>
          }
        </div>
      }
      <div dialog-footer>
        @if (active(); as t) {
          @if (cancelling()) {
            <button erp-button type="button" (click)="cancelling.set(false)">Keep the task</button>
            <button erp-button variant="danger" type="button" data-cancel-yes [loading]="submit.saving()" (click)="cancel(t)">Cancel the task</button>
          } @else if (isOpen(t)) {
            @if (canCancel) {<button erp-button variant="ghost" type="button" data-cancel-task (click)="cancelling.set(true)">Cancel task</button>}
            @if (canExecute) {
              @if (t.status !== 'in_progress') {<button erp-button type="button" data-start-task [loading]="submit.saving()" (click)="start(t)">Start</button>}
              <button erp-button variant="primary" type="button" (click)="confirming.set(named(t)); active.set(null)">Confirm</button>
            }
          }
        }
      </div>
    </erp-dialog>

    <erp-dialog [side]="true" width="460px" title="Cross-dock" [(visible)]="dockOpen">
      <div class="doc-stack">
        <p class="muted flat">Send goods from the dock straight to a staging bin for a waiting order, without storing them first.</p>
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Goods are in" [required]="true" [error]="submit.errors()['from_bin_id']">
          <erp-select [options]="dockBins()" [value]="dockFrom()" (valueChange)="setDockFrom($event)" placeholder="Receiving bin" ariaLabel="Receiving bin" />
        </erp-form-field>
        <erp-form-field label="Item" [required]="true" [error]="submit.errors()['item_id']">
          <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="dockItem()" (selectedChange)="setDockItem($event)" placeholder="Type an item" ariaLabel="Item" />
        </erp-form-field>
        @if (dockLots().length) {
          <erp-form-field label="Lot"><erp-select [options]="dockLots()" [(value)]="dockLot" ariaLabel="Lot" /></erp-form-field>
        }
        <erp-form-field label="Quantity" [required]="true" [error]="submit.errors()['qty']" [hint]="dockHint()">
          <erp-decimal-input [(value)]="dockQty" [precision]="6" ariaLabel="Quantity" />
        </erp-form-field>
        <erp-form-field label="Send to" [required]="true" [error]="submit.errors()['staging_bin_id']">
          <erp-select [options]="stagingBins()" [(value)]="dockTo" placeholder="Staging bin" ariaLabel="Staging bin" />
        </erp-form-field>
        <erp-form-field label="For sales order" hint="The goods then count as picked for this order">
          <erp-select [options]="orderOptions()" [(value)]="dockOrder" [clearable]="true" placeholder="No order" ariaLabel="For sales order" />
        </erp-form-field>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="dockOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-dock [loading]="submit.saving()" (click)="saveDock()">Make the task</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    @media (max-width: 720px) {
      .scroll > .erp-table[data-my-tasks] {
        min-width: 860px;
      }
    }
    .scroll {
      overflow-x: auto;
    }
    .pad {
      padding: var(--sp-4);
    }
    .actions {
      text-align: end;
      white-space: nowrap;
    }
    .flat {
      margin: 0;
    }
  `,
})
export class WmsTasksPage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  private readonly items = inject(WmsItems);
  protected readonly lookups = inject(LookupApi);
  protected readonly wh = inject(WmsWarehouse);

  private readonly canDashboard = this.auth.can('reports.wms.view');
  protected readonly canExecute = this.auth.can('wms.task.execute');
  protected readonly canCancel = this.auth.can('wms.task.cancel');
  protected readonly canCreate = this.auth.can('wms.task.create');
  protected readonly canAssign = this.auth.can('wms.task.assign') && this.auth.can('core.user.view');
  protected readonly types = TASK_TYPES;
  protected readonly statuses = TASK_STATUSES;
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;
  protected readonly left = taskLeft;
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  protected readonly dash = loadState<WmsDashboard>();
  protected readonly openTasks = computed(() => Object.values(this.dash.data()?.open_tasks ?? {}).reduce((a, b) => a + b, 0));
  protected readonly mine = loadState<WmsTask[]>();
  protected readonly tab = signal('mine');
  protected readonly tabs = computed(() => [
    { id: 'mine', label: this.mine.data()?.length ? `My work (${this.mine.data()!.length})` : 'My work' },
    { id: 'all', label: 'All tasks' },
  ]);
  protected readonly type = signal<string | null>('');
  protected readonly status = signal<string | null>('open');
  protected readonly all = listState<WmsTask>((cursor) => this.api.tasks(this.wh.id()!, this.status(), this.type(), cursor));

  private readonly bins = signal<Bin[]>([]);
  private readonly binCodes = computed(() => new Map(this.bins().map((b) => [b.id, b.code])));
  protected readonly workers = signal<Worker[]>([]);
  protected readonly workerOptions = computed(() => this.workers().map((w) => ({ value: w.id, label: w.full_name })));

  protected readonly submit = submitState();
  protected readonly confirming = signal<WmsTask | null>(null);
  protected readonly active = signal<WmsTask | null>(null);
  protected readonly cancelling = signal(false);

  protected readonly columns = computed<GridColumn<WmsTask>[]>(() => {
    const items = this.items.byId();
    const bins = this.binCodes();
    const people = this.workers();
    return [
      { field: 'task_type', header: 'Task', width: '110px', format: (r) => this.kind(r) },
      { field: 'item_id', header: 'Item', format: (r) => items[r.item_id]?.name ?? '' },
      { field: 'from_bin_id', header: 'From', width: '110px', format: (r) => bins.get(r.from_bin_id) ?? 'No bin' },
      { field: 'to_bin_id', header: 'To', width: '110px', format: (r) => bins.get(r.to_bin_id) ?? bins.get(r.suggested_bin_id) ?? 'No bin' },
      { field: 'qty', header: 'Quantity', type: 'qty', width: '110px' },
      { field: 'qty_done', header: 'Moved', type: 'qty', width: '100px' },
      { field: 'source_type', header: 'For', width: '150px', format: taskFor },
      { field: 'assigned_to', header: 'With', width: '140px', format: (r) => people.find((p) => p.id === r.assigned_to)?.full_name ?? '' },
      { field: 'status', header: 'Status', type: 'badge', width: '130px', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
    ];
  });

  // Cross-dock.
  protected readonly dockOpen = signal(false);
  protected readonly dockFrom = signal<string | null>(null);
  protected readonly dockTo = signal<string | null>(null);
  protected readonly dockItem = signal<ItemRef | null>(null);
  protected readonly dockLot = signal<string | null>(null);
  protected readonly dockQty = signal('');
  protected readonly dockOrder = signal<string | null>(null);
  private readonly dockStock = signal<BinQty[]>([]);
  private readonly lotNames = signal<Record<string, string>>({});
  private readonly orders = signal<OrderToShip[]>([]);
  protected readonly dockBins = computed(() => this.binsOf('receiving'));
  protected readonly stagingBins = computed(() => this.binsOf('staging'));
  protected readonly orderOptions = computed(() => this.orders().map((o) => ({ value: o.id, label: `${o.doc_no} · ${o.customer_name}` })));
  private readonly dockRows = computed(() => this.dockStock().filter((s) => s.item_id === this.dockItem()?.id && s.state === 'available' && dec(s.qty).gt(0)));
  protected readonly dockLots = computed(() => this.dockRows().filter((s) => hasId(s.lot_id)).map((s) => ({ value: s.lot_id, label: this.lotNames()[s.lot_id] ?? 'Lot' })));
  private readonly dockFree = computed(() => this.dockRows().find((s) => !hasId(s.lot_id) || s.lot_id === this.dockLot())?.qty ?? null);
  protected readonly dockHint = computed(() => {
    if (!this.dockItem() || !this.dockFrom()) return '';
    return this.dockFree() ? `${trimZeros(this.dockFree()!)} in this bin` : 'None of this item is in this bin';
  });

  constructor() {
    this.wh.load();
    if (this.canAssign) this.api.workers().subscribe({ next: (w) => this.workers.set(w), error: () => undefined });
    effect(() => {
      const id = this.wh.id();
      if (!id) return;
      this.loadDashboard();
      this.loadMine();
      this.api.bins(id).subscribe({ next: (b) => this.bins.set(b), error: () => this.bins.set([]) });
    });
    effect(() => {
      this.type();
      this.status();
      if (this.wh.id() && this.tab() === 'all') this.all.reload();
    });
    effect(() => this.items.need(this.all.rows().map((t) => t.item_id)));
  }

  private binsOf(type: string): { value: string; label: string }[] {
    return this.bins().filter((b) => b.level === 'bin' && b.bin_type === type && !b.frozen).map((b) => ({ value: b.id, label: b.code }));
  }

  protected kind(t: WmsTask): string {
    return TASK_TYPES.find((x) => x.value === t.task_type)?.label ?? statusLabel(t.task_type);
  }

  protected isOpen(t: WmsTask): boolean {
    return ['open', 'assigned', 'in_progress'].includes(t.status);
  }

  protected assignee(t: WmsTask): string | null {
    return hasId(t.assigned_to) ? t.assigned_to : null;
  }

  /** The task with the item and bin names the "All tasks" list does not carry. */
  protected named(t: WmsTask): WmsTask {
    const bins = this.binCodes();
    return {
      ...t,
      item_name: t.item_name ?? this.items.name(t.item_id),
      from_bin_code: t.from_bin_code ?? bins.get(t.from_bin_id),
      to_bin_code: t.to_bin_code ?? bins.get(t.to_bin_id) ?? bins.get(t.suggested_bin_id),
    };
  }

  protected facts(task: WmsTask): [string, string][] {
    const t = this.named(task);
    const rows: [string, string][] = [
      ['Item', t.item_name ?? ''],
      ['From', t.from_bin_code || 'No bin'],
      ['To', t.to_bin_code || 'No bin'],
      ['Quantity', trimZeros(t.qty)],
      ['Moved', trimZeros(t.qty_done)],
      ['Made for', taskFor(t)],
    ];
    if (t.lot_no) rows.splice(1, 0, ['Lot', t.lot_no]);
    if (t.tote) rows.push(['Tote', t.tote]);
    return rows;
  }

  protected loadDashboard(): void {
    if (this.canDashboard && this.wh.id()) this.dash.run(this.api.dashboard(this.wh.id()!));
  }

  protected loadMine(): void {
    if (this.wh.id()) this.mine.run(this.api.myTasks(this.wh.id()!));
  }

  protected refresh(): void {
    this.loadMine();
    this.loadDashboard();
    if (this.tab() === 'all') this.all.reload();
  }

  protected open(t: WmsTask): void {
    this.submit.reset();
    this.cancelling.set(false);
    this.active.set(t);
  }

  protected start(t: WmsTask): void {
    this.submit.run(
      () => this.api.startTask(t.id),
      (res) => {
        this.active.set({ ...t, status: res.status, assigned_to: res.assigned_to });
        this.refresh();
      },
    );
  }

  protected assign(t: WmsTask, userId: string | null): void {
    this.submit.run(
      () => this.api.assignTask(t.id, userId),
      () => {
        this.active.set({ ...t, assigned_to: userId ?? '', status: userId ? 'assigned' : 'open' });
        this.toast.success(userId ? `Given to ${this.workers().find((w) => w.id === userId)?.full_name ?? 'a worker'}` : 'Anyone can take this task now');
        this.refresh();
      },
    );
  }

  protected cancel(t: WmsTask): void {
    this.submit.run(
      () => this.api.cancelTask(t.id),
      () => {
        this.active.set(null);
        this.toast.success('Task cancelled');
        this.refresh();
      },
    );
  }

  protected openDock(): void {
    this.submit.reset();
    this.dockItem.set(null);
    this.dockLot.set(null);
    this.dockQty.set('');
    this.dockOrder.set(null);
    this.dockTo.set(this.stagingBins()[0]?.value ?? null);
    this.setDockFrom(this.dockBins()[0]?.value ?? null);
    if (this.auth.can('sales.order.view')) this.api.ordersToShip(this.wh.id()!).subscribe({ next: (o) => this.orders.set(o), error: () => undefined });
    this.dockOpen.set(true);
  }

  protected setDockFrom(id: string | null): void {
    this.dockFrom.set(id);
    this.dockStock.set([]);
    const code = this.binCodes().get(id ?? '');
    if (code) this.api.scanBin(this.wh.id()!, code).subscribe({ next: (s) => this.dockStock.set(s.contents), error: () => undefined });
  }

  protected setDockItem(item: ItemRef | null): void {
    this.dockItem.set(item);
    this.dockLot.set(null);
    if (item && item.tracking === 'lot') {
      this.lookups.itemLots(item.id).subscribe({
        next: (lots) => {
          this.lotNames.set(Object.fromEntries(lots.map((l) => [l.lot_id, l.lot_no])));
          this.dockLot.set(this.dockLots()[0]?.value ?? null);
        },
        error: () => undefined,
      });
    }
  }

  protected saveDock(): void {
    const errors: Record<string, string> = {};
    if (!this.dockFrom()) errors['from_bin_id'] = 'Choose the receiving bin.';
    if (!this.dockTo()) errors['staging_bin_id'] = 'Choose the staging bin.';
    if (!this.dockItem()) errors['item_id'] = 'Choose the item.';
    if (!dec(this.dockQty() || '0').gt(0)) errors['qty'] = 'Enter a quantity.';
    if (!this.submit.check(errors)) return;
    const order = this.dockOrder();
    this.submit.run(
      (key) =>
        this.api.crossDock(
          {
            warehouse_id: this.wh.id()!,
            from_bin_id: this.dockFrom()!,
            staging_bin_id: this.dockTo()!,
            item_id: this.dockItem()!.id,
            lot_id: this.dockLot() ?? undefined,
            qty: toQtyString(this.dockQty()),
            source_type: order ? 'sales.order' : undefined,
            source_id: order ?? undefined,
          },
          key,
        ),
      () => {
        this.dockOpen.set(false);
        this.toast.success('Cross-dock task made', 'It is at the top of the pick work.');
        this.refresh();
      },
    );
  }
}
