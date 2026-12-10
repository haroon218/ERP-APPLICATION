import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { QtyPipe } from '../../shared/pipes/format.pipes';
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
import { opt } from '../../shared/util/body';
import { trimZeros } from '../../shared/util/doc-lines';
import { dec, sub, toFixed } from '../../shared/util/decimal';
import { listState, loadState } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { WmsApi, WmsDashboard, WmsTask, WmsWarehouse } from './wms.api';

/** Quantity of a task still to move. */
export function taskLeft(t: Pick<WmsTask, 'qty' | 'qty_done'>): string {
  const left = sub(t.qty, t.qty_done);
  return trimZeros(toFixed(left.gt(0) ? left : 0, 6));
}

/** Dashboard tiles: label and number. */
export function dashboardTiles(d: WmsDashboard): [string, number][] {
  const open = Object.values(d.open_tasks ?? {}).reduce((a, b) => a + b, 0);
  return [
    ['Open tasks', open],
    ['Done today', d.tasks_done_today],
    ['Short picks', d.short_picks],
    ['Deliveries expected', d.open_asns],
    ['Waves to release', d.planned_waves],
    ['Packed, not shipped', d.packed_not_shipped],
    ['Shipments on the road', d.shipments_in_transit],
    ['Open counts', d.open_counts],
    ['Transfers coming in', d.inbound_transfers],
    ['Bins in use', d.bins_in_use],
    ['Frozen bins', d.bins_frozen],
    ['Pick faces below minimum', d.pick_faces_below_min],
  ];
}

const TASK_TYPES = [
  { value: '', label: 'All types' },
  { value: 'putaway', label: 'Putaway' },
  { value: 'pick', label: 'Pick' },
  { value: 'replenish', label: 'Replenish' },
  { value: 'move', label: 'Move' },
];
const TASK_STATUSES = [
  { value: 'open', label: 'Open' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'done', label: 'Done' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: '', label: 'Any status' },
];

/** Warehouse floor: the day's numbers, my tasks (start, confirm, cancel) and every open task. */
@Component({
  selector: 'erp-wms-tasks-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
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
    <erp-page-header title="Warehouse tasks" subtitle="Putaway, picking and moves for the warehouse you work in">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      <a erp-button routerLink="/warehouse/receiving">Receiving</a>
      <a erp-button routerLink="/warehouse/shipping">Shipping</a>
    </erp-page-header>

    @if (!wh.id()) {
      <erp-card><erp-empty-state icon="🏬" title="Choose a warehouse" [message]="wh.failed() ? 'Warehouses could not be loaded.' : 'Tasks are listed per warehouse.'" /></erp-card>
    } @else {
      <div class="doc-stack">
        @if (canDashboard) {
          @if (dash.error(); as err) {
            <erp-card><erp-error-state [problem]="err" (retry)="loadDashboard()" /></erp-card>
          } @else if (dash.data()) {
            <div class="tiles">
              @for (t of tiles(); track t[0]) {
                <div class="tile"><span class="muted">{{ t[0] }}</span><strong>{{ t[1] }}</strong></div>
              }
            </div>
          }
        }

        <erp-problem-note [problem]="actionError()" />
        <erp-card title="My tasks" [flush]="true">
          @if (mine.error(); as err) {
            <erp-error-state [problem]="err" (retry)="loadMine()" />
          } @else if (mine.loading() && !mine.data()) {
            <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
          } @else if (!(mine.data() ?? []).length) {
            <erp-empty-state icon="✅" title="No tasks for you" message="New putaway and pick tasks appear here in walking order." />
          } @else {
            <table class="erp-table">
              <thead>
                <tr><th>Task</th><th>Item</th><th>From</th><th>To</th><th class="num">To move</th><th></th><th></th></tr>
              </thead>
              <tbody>
                @for (t of mine.data() ?? []; track t.id) {
                  <tr>
                    <td><erp-badge tone="info">{{ label(t.task_type) }}</erp-badge></td>
                    <td>{{ t.item_name }} <span class="muted">{{ t.item_code }} {{ t.lot_no }}</span></td>
                    <td>{{ t.from_bin_code || '—' }}</td>
                    <td>{{ t.to_bin_code || '—' }}</td>
                    <td class="num">{{ left(t) | qty }}</td>
                    <td><erp-badge [tone]="tone(t.status)">{{ label(t.status) }}</erp-badge></td>
                    <td class="actions">
                      @if (canExecute) {
                        @if (t.status !== 'in_progress') {
                          <button erp-button size="sm" type="button" [loading]="busy() === t.id" (click)="start(t)">Start</button>
                        }
                        <button erp-button size="sm" variant="primary" type="button" (click)="openConfirm(t)">Confirm</button>
                      }
                      @if (canCancel) {
                        <button erp-button size="sm" variant="ghost" type="button" [loading]="busy() === t.id + ':cancel'" (click)="cancel(t)">Cancel</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </erp-card>

        <erp-card title="All tasks" [flush]="true">
          <div class="bar">
            <erp-select [options]="types" [(value)]="type" ariaLabel="Task type" />
            <erp-select [options]="statuses" [(value)]="status" ariaLabel="Task status" />
          </div>
          <erp-data-grid
            [columns]="columns"
            [rows]="all.rows()"
            [loading]="all.loading()"
            [error]="all.error()"
            [hasMore]="all.hasMore()"
            scrollHeight="420px"
            emptyTitle="No tasks"
            emptyMessage="Tasks are made by receiving, picking, replenishment and transfers."
            (loadMore)="all.more()"
            (retry)="all.reload()"
          />
        </erp-card>
      </div>
    }

    <erp-dialog title="Confirm task" [(visible)]="confirmOpen">
      @if (confirming(); as t) {
        <p>{{ label(t.task_type) }} {{ t.item_name }}: {{ left(t) | qty }} left.</p>
        <erp-form-field label="Quantity moved" [required]="true">
          <erp-decimal-input [(value)]="qty" [precision]="6" ariaLabel="Quantity moved" />
        </erp-form-field>
        <erp-form-field label="Bin scanned" [hint]="'Suggested: ' + (t.to_bin_code || t.from_bin_code || 'any')">
          <erp-input [(value)]="binCode" ariaLabel="Bin scanned" />
        </erp-form-field>
        <label class="chk"><input type="checkbox" [checked]="short()" (change)="short.set($any($event.target).checked)" /> Short: there is no more to move</label>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="confirmOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [disabled]="!validQty()" [loading]="confirmBusy()" (click)="confirm()">Confirm</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
      gap: var(--sp-3);
    }
    .tile {
      display: flex;
      flex-direction: column;
      gap: var(--sp-1);
      padding: var(--sp-3);
      border: 1px solid var(--border);
      border-radius: var(--radius, 8px);
      background: var(--surface);
      font-size: 12px;
    }
    .tile strong {
      font-size: 20px;
    }
    .pad {
      padding: var(--sp-4);
    }
    .bar {
      display: flex;
      gap: var(--sp-3);
      padding: var(--sp-3);
    }
    .actions {
      display: flex;
      gap: var(--sp-2);
      justify-content: flex-end;
    }
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
    }
  `,
})
export class WmsTasksPage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly wh = inject(WmsWarehouse);

  protected readonly canDashboard = this.auth.can('reports.wms.view');
  protected readonly canExecute = this.auth.can('wms.task.execute');
  protected readonly canCancel = this.auth.can('wms.task.cancel');
  protected readonly types = TASK_TYPES;
  protected readonly statuses = TASK_STATUSES;
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;
  protected readonly left = taskLeft;

  protected readonly dash = loadState<WmsDashboard>();
  protected readonly tiles = computed(() => (this.dash.data() ? dashboardTiles(this.dash.data()!) : []));
  protected readonly mine = loadState<WmsTask[]>();
  protected readonly type = signal<string | null>('');
  protected readonly status = signal<string | null>('open');
  protected readonly all = listState<WmsTask>((cursor) => this.api.tasks(this.wh.id()!, this.status(), this.type(), cursor));

  protected readonly busy = signal<string | null>(null);
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly confirming = signal<WmsTask | null>(null);
  protected readonly confirmOpen = signal(false);
  protected readonly confirmBusy = signal(false);
  protected readonly qty = signal('');
  protected readonly binCode = signal('');
  protected readonly short = signal(false);
  protected readonly validQty = computed(() => this.short() || (this.qty() !== '' && dec(this.qty()).gt(0)));

  protected readonly columns: GridColumn<WmsTask>[] = [
    { field: 'task_type', header: 'Type', format: (r) => statusLabel(r.task_type), width: '120px' },
    { field: 'source_type', header: 'For', format: (r) => statusLabel(r.source_type.replace('.', ' ')) },
    { field: 'qty', header: 'Qty', type: 'qty' },
    { field: 'qty_done', header: 'Done', type: 'qty' },
    { field: 'priority', header: 'Priority', width: '90px' },
    { field: 'status', header: 'Status', type: 'badge', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];

  constructor() {
    this.wh.load();
    effect(() => {
      if (!this.wh.id()) return;
      this.loadDashboard();
      this.loadMine();
    });
    effect(() => {
      this.type();
      this.status();
      if (this.wh.id()) this.all.reload();
    });
  }

  protected loadDashboard(): void {
    if (this.canDashboard && this.wh.id()) this.dash.run(this.api.dashboard(this.wh.id()!));
  }

  protected loadMine(): void {
    if (this.wh.id()) this.mine.run(this.api.myTasks(this.wh.id()!));
  }

  private refresh(): void {
    this.loadMine();
    this.loadDashboard();
    this.all.reload();
  }

  private fail(e: unknown): void {
    this.busy.set(null);
    this.actionError.set(toProblem(e));
  }

  protected start(t: WmsTask): void {
    this.busy.set(t.id);
    this.actionError.set(null);
    this.api.startTask(t.id).subscribe({
      next: () => {
        this.busy.set(null);
        this.loadMine();
      },
      error: (e: unknown) => this.fail(e),
    });
  }

  protected cancel(t: WmsTask): void {
    this.busy.set(t.id + ':cancel');
    this.actionError.set(null);
    this.api.cancelTask(t.id).subscribe({
      next: () => {
        this.busy.set(null);
        this.toast.success('Task cancelled');
        this.refresh();
      },
      error: (e: unknown) => this.fail(e),
    });
  }

  protected openConfirm(t: WmsTask): void {
    this.confirming.set(t);
    this.qty.set(taskLeft(t));
    this.binCode.set('');
    this.short.set(false);
    this.confirmOpen.set(true);
  }

  protected confirm(): void {
    const t = this.confirming();
    if (!t) return;
    this.confirmBusy.set(true);
    this.actionError.set(null);
    this.api.confirmTask(t.id, { qty: this.qty() || '0', bin_code: opt(this.binCode()), short: this.short() || undefined }).subscribe({
      next: () => {
        this.confirmBusy.set(false);
        this.confirmOpen.set(false);
        this.toast.success('Task confirmed');
        this.refresh();
      },
      error: (e: unknown) => {
        this.confirmBusy.set(false);
        this.confirmOpen.set(false);
        this.actionError.set(toProblem(e));
      },
    });
  }
}
