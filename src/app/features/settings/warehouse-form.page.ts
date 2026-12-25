import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { forkJoin, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi } from '../../shared/data/lookup.api';
import {
  ButtonComponent,
  CardComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  FormActionsComponent,
  FormSectionComponent,
  ProblemNoteComponent,
} from '../../shared/ui';
import {
  Branch,
  SettingsApi,
  WAREHOUSE_KINDS,
  WarehouseForm,
  WarehouseKind,
  WarehouseRow,
  blankWarehouse,
  validateWarehouse,
  warehouseBody,
  warehouseToForm,
} from './settings.api';
import { RECORD_FORM_STYLES, problemText } from './settings-shared';

/** Settings → Warehouses → new or edit. Warehouses are not deleted; a closed one stays for its history. */
@Component({
  selector: 'erp-warehouse-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    RouterLink,
    ProblemNoteComponent,
    FormSectionComponent,
    FormActionsComponent,
    ButtonComponent,
    CardComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="before()?.name ?? ((id() ? 'settings.warehouses.edit' : 'settings.warehouses.new') | transloco)" [subtitle]="before()?.code ?? ''" back="/settings/warehouses" [backLabel]="'settings.warehouses.title' | transloco">
    </erp-page-header>

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (loading()) {
      <erp-card><erp-skeleton [lines]="5" height="36px" /></erp-card>
    } @else {
      <form class="doc-stack" (submit)="$event.preventDefault(); save()" novalidate>
        <erp-problem-note [problem]="saveError()" />
        @if (locked()) {
          <div class="note note-info">{{ 'settings.viewOnly' | transloco }}</div>
        }
        <erp-card [flush]="true">
          <erp-form-section [title]="'settings.sec.warehouse' | transloco" [help]="'settings.sec.warehouseHelp' | transloco">
            <erp-form-field [label]="'settings.field.branch' | transloco" [required]="true" [error]="errors()['branch_id']">
              <erp-select [options]="branchOptions()" [value]="v().branch_id || null" (valueChange)="set('branch_id', $event ?? '')" [invalid]="!!errors()['branch_id']" [disabled]="locked()" [ariaLabel]="'settings.field.branch' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.code' | transloco" [required]="true" [hint]="'settings.warehouses.codeHint' | transloco" [error]="errors()['code']">
              <erp-input [value]="v().code" (valueChange)="set('code', $event)" [invalid]="!!errors()['code']" [disabled]="locked()" [ariaLabel]="'settings.field.code' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.name' | transloco" [required]="true" [error]="errors()['name']">
              <erp-input [value]="v().name" (valueChange)="set('name', $event)" [invalid]="!!errors()['name']" [disabled]="locked()" [ariaLabel]="'settings.field.name' | transloco" />
            </erp-form-field>
          </erp-form-section>
          <erp-form-section [title]="'settings.sec.bins' | transloco" [help]="'settings.sec.binsHelp' | transloco">
            <erp-form-field [label]="'settings.field.kind' | transloco" [hint]="'settings.kindHint.' + v().kind | transloco" [error]="errors()['kind']">
              <erp-select [options]="kinds()" [value]="v().kind" (valueChange)="set('kind', $event ?? 'normal')" [disabled]="locked()" [ariaLabel]="'settings.field.kind' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.binDepth' | transloco" [hint]="'settings.warehouses.binHint' | transloco" [error]="errors()['bin_depth']">
              <erp-select [options]="depths()" [value]="v().bin_depth" (valueChange)="set('bin_depth', $event ?? 0)" [disabled]="locked()" [ariaLabel]="'settings.field.binDepth' | transloco" />
            </erp-form-field>
          </erp-form-section>
          @if (id()) {
            <erp-form-section [title]="'settings.field.status' | transloco" [help]="'settings.sec.statusHelp' | transloco">
              <div class="switch full"><button class="sw" type="button" role="switch" aria-labelledby="is-active" [attr.aria-checked]="v().is_active" [disabled]="locked()" (click)="set('is_active', !v().is_active)"><i></i></button><span id="is-active">{{ 'settings.warehouses.open' | transloco }}</span></div>
            </erp-form-section>
          }
        </erp-card>
        @if (!locked()) {
          <erp-form-actions>
            <a erp-button routerLink="/settings/warehouses">{{ 'common.cancel' | transloco }}</a>
            <button erp-button variant="primary" type="submit" [loading]="saving()">{{ 'common.save' | transloco }} <kbd>Ctrl S</kbd></button>
          </erp-form-actions>
        }
      </form>
    }
  `,
  styles: RECORD_FORM_STYLES,
})
export class WarehouseFormPage {
  private readonly api = inject(SettingsApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  private readonly lookups = inject(LookupApi);
  private readonly t = translator('settings');

  /** Route parameter; empty for a new warehouse. */
  readonly id = input<string>('');

  protected readonly v = signal<WarehouseForm>(blankWarehouse(null));
  protected readonly before = signal<WarehouseRow | null>(null);
  private readonly branches = signal<Branch[]>([]);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly saveError = signal<ProblemDetails | null>(null);

  protected readonly locked = computed(() => !!this.id() && !this.auth.can('core.warehouse.edit'));

  /** Open branches, plus the warehouse's own branch if it was closed since. */
  protected readonly branchOptions = computed(() =>
    this.branches()
      .filter((b) => b.is_active || b.id === this.before()?.branch_id)
      .map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` })),
  );
  protected readonly kinds = computed(() => {
    const t = this.t();
    return WAREHOUSE_KINDS.map((k): { value: WarehouseKind; label: string } => ({ value: k, label: t(`settings.kind.${k}`) }));
  });
  protected readonly depths = computed(() => {
    const t = this.t();
    return [0, 1, 2, 3, 4, 5].map((n) => ({ value: n, label: n === 0 ? t('settings.warehouses.noBins') : String(n) }));
  });

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save', handler: () => this.save() }]);
    queueMicrotask(() => this.load());
  }

  protected load(): void {
    this.loadError.set(null);
    this.loading.set(true);
    const id = this.id();
    // There is no GET /warehouses/{id}: the list is small and scoped to the user.
    forkJoin({ branches: this.api.branches(), warehouses: id ? this.api.warehouses() : of([] as WarehouseRow[]) }).subscribe({
      next: ({ branches, warehouses }) => {
        this.branches.set(branches);
        if (!id) {
          const current = this.ctx.branchId();
          const first = branches.find((b) => b.id === current && b.is_active) ?? branches.find((b) => b.is_active);
          this.v.set(blankWarehouse(first?.id ?? null));
        } else {
          const w = warehouses.find((x) => x.id === id);
          if (!w) this.loadError.set({ status: 404, code: 'not_found', title: this.t()('settings.warehouses.notFound') });
          else {
            this.before.set(w);
            this.v.set(warehouseToForm(w));
          }
        }
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loadError.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected set<K extends keyof WarehouseForm>(key: K, value: WarehouseForm[K]): void {
    this.v.update((v) => ({ ...v, [key]: value }));
    if (this.errors()[key]) this.errors.update(({ [key]: _, ...rest }) => rest);
  }

  protected save(): void {
    if (this.saving() || this.loading() || this.locked()) return;
    const form = this.v();
    const before = this.before();
    const errors = problemText(validateWarehouse(form), this.t());
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) return;
    this.saving.set(true);
    const body = warehouseBody(form, before);
    (before ? this.api.updateWarehouse(before.id, body) : this.api.createWarehouse(body)).subscribe({
      next: (w) => {
        const t = this.t();
        this.toast.success(before ? t('settings.saved') : t('settings.warehouses.added', { name: w.name }));
        // Sale and purchase screens cache the warehouse list.
        this.lookups.reset();
        void this.router.navigateByUrl('/settings/warehouses');
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        this.saveError.set(p);
        this.errors.set(fieldErrors(p));
        this.saving.set(false);
      },
    });
  }
}
