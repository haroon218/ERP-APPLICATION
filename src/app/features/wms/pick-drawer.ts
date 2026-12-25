import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, DialogComponent, FormFieldComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { submitState } from '../../shared/util/submit';
import { PrintButtonComponent } from '../purchase/doc-bits';
import { PickOrder, pickBody } from './ship.util';
import { Bin, PickPlan, PickStrategy, WmsApi, WmsItems } from './wms.api';

/** Makes the pick tasks of one or more orders and shows what is short and the pick lists. */
@Component({
  selector: 'erp-pick-drawer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [QtyPipe, ButtonComponent, DialogComponent, FormFieldComponent, ProblemNoteComponent, SelectComponent, PrintButtonComponent],
  template: `
    <erp-dialog [side]="true" width="460px" [title]="plan() ? 'Pick tasks made' : 'Make pick tasks'" [(visible)]="visible">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        @if (plan(); as p) {
          @if ((p.tasks ?? []).length) {
            <div class="note note-info">{{ (p.tasks ?? []).length }} pick task(s) are waiting for the pickers.</div>
          } @else {
            <div class="note note-warning">No task was made. Nothing for this is on a shelf in the warehouse.</div>
          }
          @for (s of p.shortages ?? []; track $index) {
            <div class="note note-warning">{{ name(s.item_id) }}: {{ s.qty | qty }} could not be found on a shelf.</div>
          }
          @if ((p.waves ?? []).length) {
            <ul class="rows pairs">
              @for (w of p.waves ?? []; track w.id) {
                <li>
                  <span>Pick list {{ w.doc_no }}</span>
                  <span class="act">
                    @if (w.status === 'planned' && canRelease) {<button erp-button size="sm" variant="primary" type="button" data-release [loading]="submit.saving()" (click)="release(w.id)">Release to pickers</button>}
                    <erp-print-button doc="wms.pick_list" [id]="w.id" />
                  </span>
                </li>
              }
            </ul>
          }
        } @else {
          @if (orders().length > 1) {
            <erp-form-field label="How to pick" [hint]="hint()">
              <erp-select [options]="strategies" [(value)]="strategy" ariaLabel="How to pick" />
            </erp-form-field>
          }
          <erp-form-field label="Bring the goods to" hint="The staging bin where cartons are packed">
            <erp-select [options]="stagingOptions()" [(value)]="staging" [clearable]="true" placeholder="No bin" ariaLabel="Staging bin" />
          </erp-form-field>
        }
      </div>
      <div dialog-footer>
        @if (plan()) {
          <button erp-button variant="primary" type="button" data-pick-close (click)="visible.set(false)">Done</button>
        } @else {
          <button erp-button type="button" (click)="visible.set(false)">Cancel</button>
          <button erp-button variant="primary" type="button" data-save-picks [loading]="submit.saving()" (click)="save()">Make pick tasks</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .act {
      display: inline-flex;
      gap: var(--sp-2);
    }
  `,
})
export class PickDrawerComponent {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  private readonly items = inject(WmsItems);
  readonly visible = model(false);
  readonly warehouseId = input.required<string>();
  readonly bins = input.required<Bin[]>();
  readonly orders = input.required<PickOrder[]>();
  readonly made = output<void>();

  protected readonly canRelease = inject(AuthStore).can('wms.wave.post');
  protected readonly strategies: { value: PickStrategy; label: string }[] = [
    { value: 'single', label: 'One order at a time' },
    { value: 'batch', label: 'All together, sort later' },
    { value: 'cluster', label: 'All together, one tote per order' },
    { value: 'zone', label: 'By zone of the warehouse' },
    { value: 'wave', label: 'As a wave, released later' },
  ];
  private readonly hints: Record<string, string> = {
    single: 'A picker walks once for each order.',
    batch: 'One walk for every order. The goods are sorted at staging.',
    cluster: 'One walk. Each order goes into its own tote.',
    zone: 'Each zone gets its own pick list.',
    wave: 'Pickers see the tasks only after you release the wave.',
  };
  protected readonly strategy = signal<PickStrategy | null>('single');
  protected readonly hint = computed(() => this.hints[this.strategy() ?? 'single']);
  protected readonly stagingOptions = computed(() => this.bins().filter((b) => b.bin_type === 'staging' && !b.frozen).map((b) => ({ value: b.id, label: b.code })));
  protected readonly staging = signal<string | null>(null);
  protected readonly submit = submitState();
  protected readonly plan = signal<PickPlan | null>(null);

  constructor() {
    effect(() => {
      if (!this.visible()) return;
      this.plan.set(null);
      this.submit.reset();
      this.strategy.set('single');
      this.staging.set(untracked(this.stagingOptions)[0]?.value ?? null);
    });
  }

  protected name(id: string): string {
    return this.items.name(id) || 'An item';
  }

  protected save(): void {
    const body = pickBody(this.warehouseId(), this.strategy() ?? 'single', this.staging(), this.orders());
    if (!body.orders.length) {
      this.toast.warning('Nothing to pick', 'Everything is already on a pick task.');
      return;
    }
    this.submit.run(
      (key) => this.api.pick(body, key),
      (plan) => {
        this.items.need((plan.shortages ?? []).map((s) => s.item_id));
        this.plan.set(plan);
        this.made.emit();
      },
    );
  }

  protected release(waveId: string): void {
    this.submit.run(
      () => this.api.releaseWave(waveId),
      () => {
        this.plan.update((p) => (p ? { ...p, waves: (p.waves ?? []).map((w) => (w.id === waveId ? { ...w, status: 'released' } : w)) } : p));
        this.toast.success('The pickers can see the tasks now');
      },
    );
  }
}
