import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { forkJoin } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { CustomFieldDef } from '../../shared/data/custom-fields';
import { ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { submitState } from '../../shared/util/submit';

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
  imports: [DataGridComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-page-header title="Extra fields" subtitle="Your own fields on items and on customers and vendors">
      @if (canEdit) {
        <button erp-button variant="primary" type="button" (click)="add()">Add field</button>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <div class="seg" role="radiogroup" aria-label="Fields on">
          @for (e of entities; track e.value) {
            <button type="button" role="radio" [attr.aria-checked]="entity() === e.value" (click)="entity.set(e.value)">{{ e.label }}</button>
          }
        </div>
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="shown()"
        [loading]="loading()"
        [error]="error()"
        emptyTitle="No extra fields yet"
        emptyMessage="A field you add here shows on the record's form, in the order you set."
        (retry)="load()"
        (rowClick)="canEdit && edit($event)"
      />
    </erp-card>
    <erp-dialog title="Extra field" [side]="true" [(visible)]="open" width="460px">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="On"><erp-select [options]="entities" [(value)]="entity" [disabled]="!!editing()" ariaLabel="Field is on" /></erp-form-field>
        <erp-form-field label="Name" [required]="true" [error]="submit.errors()['label']" [hint]="editing() ? 'Stored as ' + editing()!.key + '.' : 'As it shows on the form, like Fabric GSM.'"><erp-input [(value)]="label" ariaLabel="Field name" /></erp-form-field>
        <erp-form-field label="Kind"><erp-select [options]="types" [(value)]="type" [disabled]="!!editing()" ariaLabel="Kind of field" /></erp-form-field>
        @if (type() === 'dropdown') {
          <erp-form-field label="Choices" [required]="true" hint="Comma between them."><erp-input [(value)]="options" ariaLabel="Choices" /></erp-form-field>
        }
        <erp-form-field label="Place in the list" hint="1 comes first."><erp-decimal-input [(value)]="order" [precision]="0" ariaLabel="Place in the list" /></erp-form-field>
        <div class="line"><button class="sw" type="button" role="switch" aria-labelledby="cf-req" [attr.aria-checked]="required()" (click)="required.set(!required())"><i></i></button><span id="cf-req">Must be filled</span></div>
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Cancel</button>
        @if (editing() && canDelete) {<button erp-button variant="ghost" type="button" (click)="confirm.set(true)">Delete</button>}
        <button erp-button variant="primary" type="button" data-save-field [loading]="submit.saving()" (click)="save()">Save field</button>
      </ng-container>
    </erp-dialog>
    <erp-dialog title="Delete this field?" [(visible)]="confirm">
      <p>{{ editing()?.label }} no longer shows on forms. Values already typed stay in the records.</p>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="confirm.set(false)">Cancel</button>
        <button erp-button variant="danger" type="button" (click)="remove()">Delete field</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .line {
      display: flex;
      align-items: center;
      gap: var(--sp-3);
    }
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
  protected readonly order = signal('');
  protected readonly loading = signal(true);
  protected readonly open = signal(false);
  protected readonly confirm = signal(false);
  protected readonly editing = signal<CustomFieldDef | null>(null);
  protected readonly submit = submitState();
  protected readonly shown = computed(() => this.fields().filter((f) => f.entity === this.entity()));
  protected readonly columns: GridColumn<CustomFieldDef>[] = [
    { field: 'label', header: 'Name' },
    { field: 'data_type', header: 'Kind', width: '160px', format: (f) => this.name(TYPES, f.data_type) },
    { field: 'options', header: 'Choices', format: (f) => (f.options ?? []).join(', ') },
    { field: 'required', header: 'Must be filled', width: '130px', format: (f) => (f.required ? 'Yes' : 'No') },
  ];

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
    this.loading.set(true);
    // The API lists one kind at a time.
    forkJoin(ENTITIES.map((e) => this.http.get<{ items: CustomFieldDef[] | null }>('/core/custom-fields', { entity: e.value }, { silent: true }))).subscribe({
      next: (rs) => {
        this.fields.set(rs.flatMap((r) => r.items ?? []));
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected add(): void {
    this.fill(null);
  }

  protected edit(f: CustomFieldDef): void {
    this.fill(f);
  }

  private fill(f: CustomFieldDef | null): void {
    this.submit.reset();
    this.editing.set(f);
    this.label.set(f?.label ?? '');
    this.type.set(f?.data_type ?? 'text');
    this.options.set((f?.options ?? []).join(', '));
    this.required.set(f?.required ?? false);
    this.order.set(String(f?.sort_order ?? this.shown().length + 1));
    this.open.set(true);
  }

  protected save(): void {
    const type = this.type() ?? 'text';
    const p = fieldProblem(this.label(), type, this.options());
    if (!this.submit.check(p ? { label: p } : {})) return;
    const body = {
      entity: this.entity() ?? 'item',
      key: this.editing()?.key ?? fieldKey(this.label()),
      label: this.label().trim(),
      data_type: type,
      options: type === 'dropdown' ? this.options().split(',').map((o) => o.trim()).filter(Boolean) : [],
      required: this.required(),
      sort_order: Number(this.order()) || 1,
    };
    this.submit.run(
      () => this.http.put<CustomFieldDef>('/core/custom-fields', body, { silent: true }),
      (f) => {
        this.open.set(false);
        this.toast.success(`${f.label} saved`);
        this.load();
      },
    );
  }

  protected remove(): void {
    const f = this.editing();
    if (!f) return;
    this.confirm.set(false);
    this.submit.run(
      () => this.http.delete<void>(`/core/custom-fields/${f.id}`, { silent: true }),
      () => {
        this.open.set(false);
        this.toast.success(`${f.label} deleted`);
        this.load();
      },
    );
  }
}
