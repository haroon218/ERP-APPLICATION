import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, FormFieldComponent, InputComponent, SelectComponent } from '../ui';

/** core.custom_field_defs row (Settings → Extra Fields). */
export interface CustomFieldDef {
  id: string;
  entity: string;
  key: string;
  label: string;
  data_type: string;
  options: string[] | null;
  required: boolean;
  show_in_list: boolean;
  sort_order: number;
}

/** The values to send: typed fields only, numbers as numbers, empty ones left out. */
export function customBody(defs: CustomFieldDef[], values: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of defs) {
    const v = (values[d.key] ?? '').trim();
    if (v === '') continue;
    out[d.key] = d.data_type === 'number' && !Number.isNaN(Number(v)) ? Number(v) : v;
  }
  return out;
}

/** Label of the first required field left empty, or ''. */
export function customMissing(defs: CustomFieldDef[], values: Record<string, string>): string {
  return defs.find((d) => d.required && !(values[d.key] ?? '').trim())?.label ?? '';
}

/**
 * "More details" card of an item or a party: the company's own fields (Settings → Extra Fields). Hidden when the
 * company has none. Saves by itself with a PATCH of `custom` on `path`.
 */
@Component({
  selector: 'erp-custom-fields',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, FormFieldComponent, InputComponent, SelectComponent],
  template: `
    @if (defs().length) {
      <erp-card title="More details">
        <div class="row">
          @for (d of defs(); track d.id) {
            <erp-form-field [label]="d.label + (d.required ? ' *' : '')">
              @if (d.data_type === 'dropdown') {
                <erp-select [options]="options(d)" [value]="values()[d.key] || ''" (valueChange)="set(d.key, $event ?? '')" [ariaLabel]="d.label" />
              } @else {
                <erp-input [type]="d.data_type === 'date' ? 'date' : 'text'" [value]="values()[d.key] || ''" (valueChange)="set(d.key, $event)" [ariaLabel]="d.label" />
              }
            </erp-form-field>
          }
          <button erp-button type="button" data-save-custom [loading]="busy()" (click)="save()">Save details</button>
        </div>
      </erp-card>
    }
  `,
  styles: `
    .row { display: flex; gap: var(--sp-3); align-items: flex-end; flex-wrap: wrap; }
  `,
})
export class CustomFieldsCardComponent {
  private readonly api = inject(ApiClient);
  private readonly toast = inject(ToastService);

  /** 'item' or 'party'. */
  readonly entity = input.required<string>();
  /** Where the record is patched, like /inventory/items/{id}. */
  readonly path = input.required<string>();
  readonly version = input.required<number>();
  readonly custom = input<Record<string, unknown> | null | undefined>(null);
  /** The saved record (it carries the new version). */
  readonly saved = output<{ version: number }>();

  protected readonly defs = signal<CustomFieldDef[]>([]);
  protected readonly values = signal<Record<string, string>>({});
  protected readonly busy = signal(false);

  constructor() {
    effect(() => {
      const entity = this.entity();
      untracked(() =>
        this.api.get<{ items: CustomFieldDef[] | null }>('/core/custom-fields', { entity }, { silent: true }).subscribe({
          next: (r) => this.defs.set(r.items ?? []),
          error: () => this.defs.set([]),
        }),
      );
    });
    effect(() => {
      const c = this.custom() ?? {};
      this.values.set(Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v == null ? '' : String(v)])));
    });
  }

  protected options(d: CustomFieldDef): { value: string; label: string }[] {
    return [{ value: '', label: '—' }, ...(d.options ?? []).map((o) => ({ value: o, label: o }))];
  }

  protected set(key: string, value: string): void {
    this.values.update((v) => ({ ...v, [key]: value }));
  }

  protected save(): void {
    const missing = customMissing(this.defs(), this.values());
    if (missing) {
      this.toast.warning(`${missing} is needed`);
      return;
    }
    this.busy.set(true);
    this.api.patch<{ version: number }>(this.path(), { version: this.version(), custom: customBody(this.defs(), this.values()) }, { silent: true }).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.toast.success('Details saved');
        this.saved.emit(r);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.error('Not saved', toProblem(e).detail);
      },
    });
  }
}
