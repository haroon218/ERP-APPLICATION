import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, Uom } from '../../shared/data/lookup.api';
import { ButtonComponent, DecimalInputComponent, FormFieldComponent, SelectComponent } from '../../shared/ui';
import { dec } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { DualUnitInput, ItemDetail, ItemsApi } from './items.api';

/** Why count and weight cannot be switched on yet; null when they can. */
export function dualProblem(v: { secondary_uom: string | null; std: string }, base: string): string | null {
  if (!v.secondary_uom) return 'Choose the second unit.';
  if (v.secondary_uom === base) return 'The second unit must differ from the base unit.';
  if (!v.std || !dec(v.std).gt(0)) return 'Say how much of the second unit one base unit usually is.';
  return null;
}

/** "1 pcs ≈ 0.8 kg". */
export function dualText(base: string, second: string, std: string): string {
  return `1 ${base} ≈ ${trimZeros(std)} ${second}`;
}

/**
 * Count and weight (dual unit): stock kept in two units at once, e.g. pieces and kg of fish. The
 * server needs the second unit and the usual conversion to switch it on, so the Advanced options
 * box opens this card instead of switching it straight away. Both are fixed while the item has stock.
 */
@Component({
  selector: 'erp-dual-unit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, DecimalInputComponent, FormFieldComponent, SelectComponent],
  template: `
    @if (on() && !editing()) {
      <p class="now">
        Second unit <strong>{{ secondCode() || '—' }}</strong>
        @if (item().std_qty2_per_qty && secondCode()) {
          <span class="muted"> · usually {{ summary() }}</span>
        }
      </p>
      @if (canEdit()) {
        <button erp-button size="sm" type="button" (click)="startEdit()">Change</button>
      }
    } @else {
      <div class="grid">
        <erp-form-field label="Second unit" [hint]="'Kept next to ' + item().base_uom + ', e.g. kg for pieces of fish.'">
          <erp-select [options]="choices()" [value]="second()" (valueChange)="second.set($event)" ariaLabel="Second unit" placeholder="Choose" />
        </erp-form-field>
        <erp-form-field [label]="'One ' + item().base_uom + ' is usually'" hint="Used when a purchase does not say both.">
          <erp-decimal-input [value]="std()" (valueChange)="std.set($event)" [precision]="4" [suffix]="second() ?? ''" ariaLabel="Usual conversion" />
        </erp-form-field>
      </div>
      @if (problem(); as msg) {
        <p class="err" role="alert">{{ msg }}</p>
      }
      <div class="actions">
        <button erp-button type="button" (click)="cancel()">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="save()">{{ on() ? 'Save' : 'Switch on count and weight' }}</button>
      </div>
      <p class="muted lock">These cannot change while the item has stock.</p>
    }
  `,
  styles: `
    .now {
      margin: 0 0 var(--sp-3);
      font-size: 14px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: var(--sp-4);
    }
    .actions {
      display: flex;
      gap: var(--sp-2);
      justify-content: flex-end;
      margin-top: var(--sp-3);
    }
    .err {
      color: var(--danger);
      font-size: 13px;
      margin: var(--sp-2) 0 0;
    }
    .lock {
      margin: var(--sp-3) 0 0;
      font-size: 12px;
    }
  `,
})
export class DualUnitComponent {
  private readonly api = inject(ItemsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly item = input.required<ItemDetail>();
  readonly changed = output<ItemDetail>();
  /** Setting up was given up before the feature was switched on. */
  readonly cancelled = output<void>();

  private readonly units = signal<Uom[]>([]);
  protected readonly editing = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly second = signal<string | null>(null);
  protected readonly std = signal('');
  protected readonly canEdit = computed(() => this.auth.can('inventory.item.edit'));

  protected readonly on = computed(() => this.item().track_mode === 'dual');
  protected readonly secondCode = computed(() => this.units().find((u) => u.id === this.item().secondary_uom_id)?.code ?? '');
  protected readonly summary = computed(() => dualText(this.item().base_uom, this.secondCode(), this.item().std_qty2_per_qty ?? '0'));
  protected readonly choices = computed(() =>
    this.units()
      .filter((u) => u.code !== this.item().base_uom)
      .map((u) => ({ value: u.code, label: u.name ? `${u.name} (${u.code})` : u.code })),
  );

  constructor() {
    inject(LookupApi)
      .uoms()
      .subscribe({ next: (u) => this.units.set(u), error: () => undefined });
  }

  protected startEdit(): void {
    this.second.set(this.secondCode() || null);
    this.std.set(this.item().std_qty2_per_qty ? trimZeros(this.item().std_qty2_per_qty!) : '');
    this.problem.set(null);
    this.editing.set(true);
  }

  protected cancel(): void {
    this.problem.set(null);
    if (this.on()) this.editing.set(false);
    else this.cancelled.emit();
  }

  protected save(): void {
    const msg = dualProblem({ secondary_uom: this.second(), std: this.std() }, this.item().base_uom);
    this.problem.set(msg);
    if (msg || this.busy()) return;
    const body: DualUnitInput = { secondary_uom: this.second()!, std_qty2_per_qty: this.std() };
    this.busy.set(true);
    this.api.setFeature(this.item().id, 'dual_unit', true, body).subscribe({
      next: (item) => {
        this.busy.set(false);
        this.editing.set(false);
        this.toast.success('Count and weight on', dualText(item.base_uom, body.secondary_uom, body.std_qty2_per_qty));
        this.changed.emit(item);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const p = toProblem(e);
        this.problem.set(p.detail ?? p.title);
      },
    });
  }
}
