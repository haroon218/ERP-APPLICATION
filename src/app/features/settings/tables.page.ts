import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { RegistersApi, TableBody, TableRow } from './registers.api';
import { SETTINGS_FORM_STYLES } from './settings-shared';

const blank = (): TableBody & { id: string } => ({ id: '', code: '', area: '', seats: 4, is_active: true });

/** Settings → Tables: the restaurant's dining tables. The till works by table once there is one. */
@Component({
  selector: 'erp-tables-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, DataGridComponent],
  styles: [SETTINGS_FORM_STYLES, `.table-actions { display: flex; gap: var(--sp-2); justify-content: flex-end; margin-top: var(--sp-3); }`],
  template: `
    <erp-page-header [title]="'settings.tables.title' | transloco" [subtitle]="'settings.tables.subtitle' | transloco" />
    <div class="doc-stack">
      <erp-card [title]="(v().id ? 'settings.tables.edit' : 'settings.tables.add') | transloco">
        <div class="doc-head">
          <erp-form-field [label]="'settings.tables.code' | transloco" [required]="true" [hint]="'settings.tables.codeHint' | transloco">
            <erp-input [value]="v().code" (valueChange)="set('code', $event)" [ariaLabel]="'settings.tables.code' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.tables.area' | transloco" [hint]="'settings.tables.areaHint' | transloco">
            <erp-input [value]="v().area" (valueChange)="set('area', $event)" [ariaLabel]="'settings.tables.area' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.tables.seats' | transloco">
            <erp-decimal-input [precision]="0" [value]="'' + v().seats" (valueChange)="set('seats', +$event || 0)" [ariaLabel]="'settings.tables.seats' | transloco" />
          </erp-form-field>
          <label class="check">
            <input type="checkbox" [checked]="v().is_active" (change)="set('is_active', $any($event.target).checked)" />
            {{ 'settings.tables.active' | transloco }}
          </label>
        </div>
        <erp-problem-note [problem]="saveError()" />
        <div class="table-actions">
          @if (v().id) {
            <button erp-button type="button" (click)="v.set(blank())">{{ 'common.cancel' | transloco }}</button>
          }
          <button erp-button variant="primary" type="button" [disabled]="saving() || !v().code.trim()" (click)="save()">
            {{ (v().id ? 'common.save' : 'settings.tables.add') | transloco }}
          </button>
        </div>
      </erp-card>
      <erp-card [flush]="true">
        <erp-data-grid
          [columns]="columns()"
          [rows]="list.data() ?? []"
          [loading]="list.loading()"
          [error]="list.error()"
          [emptyTitle]="'settings.tables.empty' | transloco"
          (retry)="load()"
          (rowClick)="edit($event)"
        />
      </erp-card>
    </div>
  `,
})
export class TablesPage {
  private readonly api = inject(RegistersApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('settings');

  protected readonly blank = blank;
  protected readonly list = loadState<TableRow[]>();
  protected readonly v = signal(blank());
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);

  protected readonly columns = computed<GridColumn<TableRow>[]>(() => {
    const t = this.t();
    return [
      { field: 'code', header: t('settings.tables.code'), width: '120px' },
      { field: 'area', header: t('settings.tables.area') },
      { field: 'seats', header: t('settings.tables.seats'), width: '100px' },
      {
        field: 'held_cart_id',
        header: t('settings.tables.status'),
        width: '140px',
        type: 'badge',
        format: (r) => t(r.held_cart_id ? 'settings.tables.open' : 'settings.tables.free'),
        tone: (r) => (r.held_cart_id ? 'warning' : 'neutral'),
      },
      {
        field: 'is_active',
        header: t('settings.field.status'),
        width: '120px',
        type: 'badge',
        format: (r) => t(r.is_active ? 'settings.registers.active' : 'settings.registers.inactive'),
        tone: (r) => (r.is_active ? 'success' : 'neutral'),
      },
    ];
  });

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.list.run(this.api.tables());
  }

  protected set<K extends keyof TableBody>(key: K, value: TableBody[K]): void {
    this.v.update((v) => ({ ...v, [key]: value }));
  }

  protected edit(r: TableRow): void {
    this.saveError.set(null);
    this.v.set({ id: r.id, code: r.code, area: r.area, seats: r.seats, is_active: r.is_active });
  }

  protected save(): void {
    const { id, ...body } = this.v();
    if (this.saving() || !body.code.trim()) return;
    this.saving.set(true);
    this.saveError.set(null);
    this.api.saveTable(id, { ...body, code: body.code.trim(), area: body.area.trim() }).subscribe({
      next: (r) => {
        this.toast.success(this.t()('settings.tables.saved', { code: r.code }));
        this.v.set(blank());
        this.saving.set(false);
        this.load();
      },
      error: (e: unknown) => {
        this.saveError.set(toProblem(e));
        this.saving.set(false);
      },
    });
  }
}
