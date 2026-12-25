import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent } from '../../shared/ui';
import { hasId } from '../../shared/util/ids';
import { statusLabel, statusTone } from '../../shared/util/status';
import { TaskConfirmComponent } from './task-confirm';
import { WmsApi, WmsItems, WmsTask } from './wms.api';

/** The pick tasks of one order or kit, to confirm one by one. */
@Component({
  selector: 'erp-pick-tasks',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [QtyPipe, BadgeComponent, ButtonComponent, TaskConfirmComponent],
  template: `
    <div class="scroll">
      <table class="erp-table" data-picks>
        <thead>
          <tr><th>Take from</th><th>Item</th><th class="num">Quantity</th><th class="num">Picked</th><th>Status</th><th></th></tr>
        </thead>
        <tbody>
          @for (t of named(); track t.id) {
            <tr>
              <td><b>{{ t.from_bin_code || 'No bin' }}</b></td>
              <td>{{ t.item_name }}@if (t.lot_no) {<span class="muted"> lot {{ t.lot_no }}</span>}</td>
              <td class="num">{{ t.qty | qty }}</td>
              <td class="num">{{ t.qty_done | qty }}</td>
              <td><erp-badge [tone]="tone(t.status)">{{ label(t.status) }}</erp-badge></td>
              <td class="end">
                @if (canExecute && open(t)) {<button erp-button size="sm" type="button" data-confirm-pick (click)="confirming.set(t)">Confirm</button>}
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
    <erp-task-confirm [(task)]="confirming" (done)="changed.emit()" />
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .end {
      text-align: end;
    }
  `,
})
export class PickTasksComponent {
  private readonly api = inject(WmsApi);
  private readonly items = inject(WmsItems);
  readonly warehouseId = input.required<string>();
  readonly tasks = input.required<WmsTask[]>();
  readonly lotNos = input<Record<string, string>>({});
  readonly changed = output<void>();

  protected readonly canExecute = inject(AuthStore).can('wms.task.execute');
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;
  protected readonly confirming = signal<WmsTask | null>(null);
  private readonly bins = signal<Record<string, string>>({});
  protected readonly named = computed<WmsTask[]>(() => {
    const items = this.items.byId();
    const bins = this.bins();
    return this.tasks().map((t) => ({
      ...t,
      item_name: items[t.item_id]?.name ?? '',
      lot_no: hasId(t.lot_id) ? this.lotNos()[t.lot_id] : undefined,
      from_bin_code: bins[t.from_bin_id],
      to_bin_code: bins[t.to_bin_id],
    }));
  });

  constructor() {
    effect(() => {
      this.api.bins(this.warehouseId()).subscribe({ next: (b) => this.bins.set(Object.fromEntries(b.map((x) => [x.id, x.code]))), error: () => undefined });
    });
    effect(() => this.items.need(this.tasks().map((t) => t.item_id)));
  }

  protected open(t: WmsTask): boolean {
    return ['open', 'assigned', 'in_progress'].includes(t.status);
  }
}
