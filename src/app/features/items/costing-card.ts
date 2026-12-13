import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { CardComponent, FormFieldComponent, SelectComponent } from '../../shared/ui';
import { ContextStore } from '../../core/context/context.store';
import { SettingsApi, companyValuation } from '../settings/settings.api';
import { ItemDetail, ItemsApi } from './items.api';

export const COST_METHOD_LABELS: Record<string, string> = {
  wavg: 'Weighted average',
  fifo: 'First in, first out (FIFO)',
  fefo: 'First to expire, first out (FEFO)',
};

/** Choices of the item's cost method: the company setting first, then the methods an item may use. */
export function costMethodOptions(companyMethod: string | null): { value: string; label: string }[] {
  const company = companyMethod ? COST_METHOD_LABELS[companyMethod] : null;
  return [{ value: '', label: company ? `Company setting (${company})` : 'Company setting' }, ...Object.entries(COST_METHOD_LABELS).map(([value, label]) => ({ value, label }))];
}

/**
 * How an item's stock is costed (Scenario 3): its own method or the company's, and for batch items
 * whether each batch keeps its own cost. Both are set before the item holds stock; the server refuses
 * a change after that and the card shows why.
 */
@Component({
  selector: 'erp-costing-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CardComponent, FormFieldComponent, SelectComponent],
  template: `
    <erp-card title="Costing">
      <div class="grid">
        <erp-form-field label="Cost method" hint="How a sale takes its cost from the stock bought at different prices.">
          <erp-select [options]="options()" [value]="method()" (valueChange)="setMethod($event ?? '')" [disabled]="!canEdit() || busy()" ariaLabel="Cost method" />
        </erp-form-field>
        @if (item().tracking === 'lot') {
          <label class="chk">
            <input type="checkbox" [checked]="!!item().cost_by_lot" [disabled]="!canEdit() || busy()" (change)="setCostByLot($any($event.target))" aria-label="Each batch keeps its own cost" />
            <span>
              <strong>Each batch keeps its own cost</strong>
              <span class="muted">A sale from a batch costs what that batch was bought for, e.g. to see profit by vendor.</span>
            </span>
          </label>
        }
      </div>
      <p class="muted lock">Set these before the first purchase. They cannot change while the item has stock.</p>
    </erp-card>
  `,
  styles: `
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: var(--sp-4);
      align-items: start;
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: flex-start;
      padding-top: 26px;
      font-size: 13px;
    }
    .chk span {
      display: grid;
      gap: 2px;
    }
    .lock {
      margin: var(--sp-3) 0 0;
      font-size: 12px;
    }
  `,
})
export class CostingCardComponent {
  private readonly api = inject(ItemsApi);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);

  readonly item = input.required<ItemDetail>();
  readonly changed = output<ItemDetail>();

  /** The company's method, for the first choice's label; null when the company cannot be read. */
  private readonly companyMethod = signal<string | null>(null);

  protected readonly busy = signal(false);
  protected readonly canEdit = computed(() => this.auth.can('inventory.item.edit'));
  protected readonly method = computed(() => this.item().valuation_method ?? '');
  protected readonly options = computed(() => costMethodOptions(this.companyMethod()));

  constructor() {
    const id = inject(ContextStore).companyId();
    if (id && this.auth.can('core.company.view')) {
      inject(SettingsApi).company(id).subscribe({ next: (c) => this.companyMethod.set(companyValuation(c)), error: () => undefined });
    }
  }

  protected setMethod(value: string): void {
    const it = this.item();
    if (value === (it.valuation_method ?? '') || this.busy()) return;
    this.busy.set(true);
    this.api.update(it.id, { version: it.version, valuation_method: value }).subscribe({
      next: (saved) => {
        this.busy.set(false);
        this.changed.emit(saved);
        this.toast.success('Cost method saved', value ? COST_METHOD_LABELS[value] : 'The company setting applies.');
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.changed.emit({ ...it }); // puts the select back to what is stored
        this.toast.problem(toProblem(e));
      },
    });
  }

  protected setCostByLot(box: HTMLInputElement): void {
    const it = this.item();
    const on = box.checked;
    this.busy.set(true);
    this.api.setFeature(it.id, 'lot', true, { cost_by_lot: on }).subscribe({
      next: (saved) => {
        this.busy.set(false);
        this.changed.emit(saved);
        this.toast.success(on ? 'Each batch keeps its own cost' : 'Batches share one cost');
      },
      error: (e: unknown) => {
        this.busy.set(false);
        box.checked = !on;
        this.toast.problem(toProblem(e));
      },
    });
  }
}
