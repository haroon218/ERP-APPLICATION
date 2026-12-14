import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import {
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  FormFieldComponent,
  InputComponent,
  SelectComponent,
} from '../../shared/ui';
import { ItemPharma, ItemsApi, pharmaProblem } from './items.api';

export const SCHEDULE_OPTIONS = [
  { value: 'otc', label: 'Over the counter' },
  { value: 'prescription', label: 'Prescription only' },
  { value: 'controlled', label: 'Controlled drug (register)' },
];

/**
 * A pharmacy's drug details on the item (ADR-0048): the generic (salt) and strength that find
 * substitutes, the schedule the till enforces, the DRAP registration number and the printed MRP
 * the sale price may not exceed. Shown only in companies set up from the pharmacy template.
 */
@Component({
  selector: 'erp-pharma-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    FormFieldComponent,
    InputComponent,
    SelectComponent,
  ],
  template: `
    <erp-card title="Medicine details">
      @if (draft(); as d) {
        <div class="grid" data-pharma>
          <erp-form-field
            label="Generic (salt)"
            hint="Search finds the item by this name; items with the same generic and strength are substitutes."
          >
            <erp-input
              [value]="d.generic_name"
              (valueChange)="set('generic_name', $event)"
              [disabled]="!canEdit()"
              ariaLabel="Generic name"
            />
          </erp-form-field>
          <erp-form-field label="Strength" hint="e.g. 500 mg">
            <erp-input
              [value]="d.strength"
              (valueChange)="set('strength', $event)"
              [disabled]="!canEdit()"
              ariaLabel="Strength"
            />
          </erp-form-field>
          <erp-form-field label="Form" hint="Tablet, syrup, injection...">
            <erp-input
              [value]="d.dosage_form"
              (valueChange)="set('dosage_form', $event)"
              [disabled]="!canEdit()"
              ariaLabel="Dosage form"
            />
          </erp-form-field>
          <erp-form-field
            label="Schedule"
            hint="Prescription items need the doctor and patient at the till; controlled drugs also need the prescription number."
          >
            <erp-select
              [options]="schedules"
              [value]="d.schedule"
              (valueChange)="set('schedule', $event ?? 'otc')"
              [disabled]="!canEdit()"
              ariaLabel="Schedule"
            />
          </erp-form-field>
          <erp-form-field label="DRAP registration no.">
            <erp-input
              [value]="d.drap_reg_no"
              (valueChange)="set('drap_reg_no', $event)"
              [disabled]="!canEdit()"
              ariaLabel="DRAP registration number"
            />
          </erp-form-field>
          <erp-form-field
            label="MRP (per base unit)"
            hint="Printed retail price: no sale may go above it. Empty means no cap."
            [error]="error()"
          >
            <erp-decimal-input
              [value]="d.mrp ?? ''"
              (valueChange)="set('mrp', $event)"
              [precision]="2"
              [disabled]="!canEdit()"
              ariaLabel="MRP"
            />
          </erp-form-field>
        </div>
        @if (canEdit()) {
          <div class="actions">
            <button
              erp-button
              variant="primary"
              type="button"
              data-pharma-save
              [loading]="busy()"
              (click)="save()"
            >
              Save medicine details
            </button>
          </div>
        }
      } @else {
        <p class="muted">Loading...</p>
      }
    </erp-card>
  `,
  styles: `
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: var(--sp-4);
      align-items: start;
    }
    .actions {
      margin-top: var(--sp-3);
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class PharmaCardComponent {
  private readonly api = inject(ItemsApi);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);

  readonly itemId = input.required<string>();

  protected readonly schedules = SCHEDULE_OPTIONS;
  protected readonly draft = signal<ItemPharma | null>(null);
  protected readonly busy = signal(false);
  protected readonly canEdit = computed(() => this.auth.can('inventory.item.edit'));
  protected readonly error = computed(() => {
    const d = this.draft();
    return d ? pharmaProblem(d) : '';
  });

  ngOnInit(): void {
    this.api
      .pharma(this.itemId())
      .subscribe({
        next: (p) => this.draft.set(p),
        error: (e: unknown) => this.toast.problem(toProblem(e)),
      });
  }

  protected set(key: keyof ItemPharma, value: string): void {
    const d = this.draft();
    if (d) this.draft.set({ ...d, [key]: key === 'mrp' ? value || null : value });
  }

  protected save(): void {
    const d = this.draft();
    if (!d || this.busy() || this.error()) return;
    this.busy.set(true);
    this.api.savePharma(this.itemId(), d).subscribe({
      next: (p) => {
        this.busy.set(false);
        this.draft.set(p);
        this.toast.success('Medicine details saved');
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }
}
