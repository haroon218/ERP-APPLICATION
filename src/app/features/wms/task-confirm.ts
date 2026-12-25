import { ChangeDetectionStrategy, Component, computed, effect, inject, model, output, signal } from '@angular/core';
import { ToastService } from '../../core/notify/toast.service';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, DecimalInputComponent, DialogComponent, FactsComponent, FormFieldComponent, InputComponent, ProblemNoteComponent } from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { dec, sub, toFixed } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { statusLabel } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { WmsApi, WmsTask } from './wms.api';

/** Quantity of a task still to move. */
export function taskLeft(t: Pick<WmsTask, 'qty' | 'qty_done'>): string {
  const left = sub(t.qty, t.qty_done);
  return trimZeros(toFixed(left.gt(0) ? left : 0, 6));
}

/** Asks how much was moved for a task. Only a pick or a refill can be closed short. */
@Component({
  selector: 'erp-task-confirm',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [QtyPipe, ButtonComponent, DecimalInputComponent, DialogComponent, FactsComponent, FormFieldComponent, InputComponent, ProblemNoteComponent],
  template: `
    <erp-dialog [title]="title()" [visible]="!!task()" (visibleChange)="$event || task.set(null)">
      @if (task(); as t) {
        <div class="doc-stack">
          <erp-problem-note [problem]="submit.problem()" />
          <erp-facts [facts]="facts()" />
          <erp-form-field label="Quantity moved" [required]="true" [error]="submit.errors()['qty']" [hint]="'Up to ' + (left() | qty)">
            <erp-decimal-input [(value)]="qty" [precision]="6" ariaLabel="Quantity moved" />
          </erp-form-field>
          @if (t.task_type === 'putaway' || t.task_type === 'replenish') {
            <erp-form-field label="Put in another bin" hint="Leave empty when the goods went to the bin above">
              <erp-input [(value)]="binCode" ariaLabel="Bin code" />
            </erp-form-field>
          }
          @if (canShort()) {
            <label class="chk"><input type="checkbox" data-short [checked]="short()" (change)="short.set($any($event.target).checked)" /> There is no more to move. Close the task short.</label>
          }
        </div>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="task.set(null)">Go back</button>
        <button erp-button variant="primary" type="button" data-task-done [loading]="submit.saving()" (click)="save()">Confirm</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      min-height: 36px;
    }
  `,
})
export class TaskConfirmComponent {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);

  /** The task to confirm; null closes the dialog. */
  readonly task = model<WmsTask | null>(null);
  readonly done = output<WmsTask>();

  protected readonly submit = submitState();
  protected readonly qty = signal('');
  protected readonly binCode = signal('');
  protected readonly short = signal(false);
  protected readonly left = computed(() => (this.task() ? taskLeft(this.task()!) : '0'));
  protected readonly title = computed(() => (this.task() ? `Confirm ${statusLabel(this.task()!.task_type).toLowerCase()}` : ''));
  protected readonly canShort = computed(() => ['pick', 'replenish'].includes(this.task()?.task_type ?? ''));
  protected readonly facts = computed<[string, string][]>(() => {
    const t = this.task();
    if (!t) return [];
    const item = [t.item_name, t.lot_no && `lot ${t.lot_no}`].filter(Boolean).join(', ');
    return [
      ['Item', item || 'Item'],
      ['From', t.from_bin_code || 'No bin'],
      ['To', t.to_bin_code || 'No bin'],
    ];
  });

  constructor() {
    effect(() => {
      const t = this.task();
      this.submit.reset();
      this.qty.set(t ? taskLeft(t) : '');
      this.binCode.set('');
      this.short.set(false);
    });
  }

  protected save(): void {
    const t = this.task();
    if (!t) return;
    const q = dec(this.qty() || '0');
    const bad = q.gt(dec(this.left())) ? 'More than is left on this task.' : q.lte(0) && !this.short() ? 'Enter how much was moved.' : '';
    if (!this.submit.check(bad ? { qty: bad } : {})) return;
    this.submit.run(
      () => this.api.confirmTask(t.id, { qty: this.qty() || '0', bin_code: opt(this.binCode()), short: this.short() || undefined }),
      (res) => {
        this.task.set(null);
        this.toast.success(res.status === 'in_progress' ? 'Saved. The task stays open for the rest.' : 'Task done');
        this.done.emit(res);
      },
      (p) => {
        if (p.code !== 'task_not_open') return false;
        // Someone else did or cancelled it since the list was read: show the list as it is now.
        this.task.set(null);
        this.toast.warning('This task is not open any more', 'The list was read again.');
        this.done.emit(t);
        return true;
      },
    );
  }
}
