import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { forkJoin } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { CustomFieldDef } from '../../shared/data/custom-fields';
import { ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';

const ENTITIES = [
  { value: 'item', label: 'Items' },
  { value: 'party', label: 'Customers and vendors' },
];
const TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'dropdown', label: 'Choose from a list' },
];

/** "Fabric GSM" → "fabric_gsm": the key the value is stored under. */
export function fieldKey(label: string): string {
  return label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** Problem with a new field, or null. */
export function fieldProblem(label: string, type: string, options: string): string | null {
  if (!fieldKey(label)) return 'Give the field a name in English letters or digits.';
  if (type === 'dropdown' && !options.split(',').some((o) => o.trim())) return 'Type the choices, with a comma between them.';
  return null;
}

/** Settings → Extra Fields: the company's own fields on items and on customers and vendors. */
@Component({
  selector: 'erp-custom-fields-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Extra Fields" subtitle="Your own fields on items and on customers and vendors" />
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <div class="doc-stack">
        @if (canEdit) {
          <erp-card title="Add a field">
            <div class="row">
              <erp-form-field label="On"><erp-select [options]="entities" [(value)]="entity" ariaLabel="Field is on" /></erp-form-field>
              <erp-form-field label="Name" hint="Saving an existing name changes that field."><erp-input [(value)]="label" ariaLabel="Field name" /></erp-form-field>
              <erp-form-field label="Kind"><erp-select [options]="types" [(value)]="type" ariaLabel="Kind of field" /></erp-form-field>
              @if (type() === 'dropdown') {
                <erp-form-field label="Choices" hint="Comma between them."><erp-input [(value)]="options" ariaLabel="Choices" /></erp-form-field>
              }
              <label class="chk"><input type="checkbox" [checked]="required()" (change)="required.set($any($event.target).checked)" /> Must be filled</label>
              <button erp-button variant="primary" type="button" data-save-field [loading]="busy()" (click)="save()">Save field</button>
            </div>
            @if (formError()) {<p class="err" role="alert">{{ formError() }}</p>}
          </erp-card>
        }
        <erp-card [flush]="true">
          <table class="erp-table" aria-label="Extra fields">
            <thead><tr><th>On</th><th>Name</th><th>Kind</th><th>Choices</th><th>Must be filled</th><th></th></tr></thead>
            <tbody>
              @for (f of fields(); track f.id) {
                <tr>
                  <td>{{ name(entities, f.entity) }}</td>
                  <td>{{ f.label }}</td>
                  <td>{{ name(types, f.data_type) }}</td>
                  <td>{{ (f.options ?? []).join(', ') }}</td>
                  <td>{{ f.required ? 'Yes' : '' }}</td>
                  <td class="acts">@if (canDelete) {<button erp-button size="sm" variant="danger" type="button" (click)="remove(f)">Delete</button>}</td>
                </tr>
              } @empty {
                <tr><td colspan="6" class="muted">No extra fields yet.</td></tr>
              }
            </tbody>
          </table>
        </erp-card>
      </div>
    }
  `,
  styles: `
    .row { display: flex; gap: var(--sp-3); align-items: flex-end; flex-wrap: wrap; }
    .chk { display: inline-flex; gap: var(--sp-2); align-items: center; padding-bottom: var(--sp-2); }
    .acts { text-align: right; }
    .err { color: var(--danger); }
  `,
})
export class CustomFieldsPage {
  private readonly http = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canEdit = this.auth.can('core.custom_field.edit');
  protected readonly canDelete = this.auth.can('core.custom_field.delete');
  protected readonly entities = ENTITIES;
  protected readonly types = TYPES;
  protected readonly fields = signal<CustomFieldDef[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly entity = signal<string | null>('item');
  protected readonly label = signal('');
  protected readonly type = signal<string | null>('text');
  protected readonly options = signal('');
  protected readonly required = signal(false);
  protected readonly formError = signal('');
  protected readonly busy = signal(false);

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected name(list: { value: string; label: string }[], value: string): string {
    return list.find((x) => x.value === value)?.label ?? value;
  }

  protected load(): void {
    this.error.set(null);
    // The API lists one kind at a time.
    forkJoin(ENTITIES.map((e) => this.http.get<{ items: CustomFieldDef[] | null }>('/core/custom-fields', { entity: e.value }, { silent: true }))).subscribe({
      next: (rs) => this.fields.set(rs.flatMap((r) => r.items ?? [])),
      error: (e: unknown) => this.error.set(toProblem(e)),
    });
  }

  protected save(): void {
    const type = this.type() ?? 'text';
    const p = fieldProblem(this.label(), type, this.options());
    if (p) return this.formError.set(p);
    this.busy.set(true);
    const body = {
      entity: this.entity() ?? 'item',
      key: fieldKey(this.label()),
      label: this.label().trim(),
      data_type: type,
      options: type === 'dropdown' ? this.options().split(',').map((o) => o.trim()).filter(Boolean) : [],
      required: this.required(),
      sort_order: this.fields().length + 1,
    };
    this.http.put<CustomFieldDef>('/core/custom-fields', body, { silent: true }).subscribe({
      next: (f) => {
        this.busy.set(false);
        this.label.set('');
        this.options.set('');
        this.required.set(false);
        this.formError.set('');
        this.toast.success(`${f.label} saved`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.formError.set(pr.detail || pr.title);
      },
    });
  }

  protected remove(f: CustomFieldDef): void {
    this.http.delete<void>(`/core/custom-fields/${f.id}`, { silent: true }).subscribe({
      next: () => {
        this.toast.success(`${f.label} deleted`);
        this.load();
      },
      error: (e: unknown) => this.toast.error('Not deleted', toProblem(e).detail),
    });
  }
}
