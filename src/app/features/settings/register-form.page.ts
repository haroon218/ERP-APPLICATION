import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { dec } from '../../shared/util/decimal';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import {
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import {
  REGISTER_PAPERS,
  RegisterForm,
  RegisterPaper,
  RegisterRow,
  RegistersApi,
  blankRegister,
  registerBody,
  registerToForm,
  validateRegister,
} from './registers.api';
import { SETTINGS_FORM_STYLES, problemText } from './settings-shared';
import { Branch, WarehouseRow } from './settings.api';

/** Settings → POS registers → new or edit. Registers are not deleted; one taken out of use stays for its shifts. */
@Component({
  selector: 'erp-register-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    RouterLink,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="(id() ? 'settings.registers.edit' : 'settings.registers.new') | transloco" [subtitle]="before()?.name ?? ''">
      <a erp-button routerLink="/settings/pos-registers">{{ 'common.cancel' | transloco }}</a>
      <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">{{ 'common.save' | transloco }} <kbd>Ctrl S</kbd></button>
    </erp-page-header>

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (loading()) {
      <erp-card><erp-skeleton [lines]="5" height="36px" /></erp-card>
    } @else {
      <form class="doc-stack" (submit)="$event.preventDefault(); save()" novalidate>
        <erp-problem-note [problem]="saveError()" />
        @if (before()?.open_shift_id) {
          <div class="note note-info">{{ 'settings.registers.openShiftNote' | transloco }}</div>
        }
        @if (noWarehouses()) {
          <div class="note note-warning">{{ 'settings.registers.noWarehouses' | transloco }}</div>
        }
        <erp-card>
          <div class="doc-head">
            <erp-form-field [label]="'settings.field.code' | transloco" [required]="true" [hint]="'settings.registers.codeHint' | transloco" [error]="errors()['code']">
              <erp-input [value]="v().code" (valueChange)="set('code', $event)" [invalid]="!!errors()['code']" [ariaLabel]="'settings.field.code' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.name' | transloco" [required]="true" [hint]="'settings.registers.nameHint' | transloco" [error]="errors()['name']">
              <erp-input [value]="v().name" (valueChange)="set('name', $event)" [invalid]="!!errors()['name']" [ariaLabel]="'settings.field.name' | transloco" />
            </erp-form-field>
            @if (branchOptions().length > 0) {
              <erp-form-field [label]="'settings.field.branch' | transloco" [error]="errors()['branch_id']">
                <erp-select [options]="branchOptions()" [value]="v().branch_id || null" (valueChange)="pickBranch($event ?? '')" [ariaLabel]="'settings.field.branch' | transloco" />
              </erp-form-field>
            }
            <erp-form-field [label]="'settings.field.warehouse' | transloco" [required]="true" [hint]="'settings.registers.warehouseHint' | transloco" [error]="errors()['warehouse_id']">
              <erp-select
                [options]="warehouseOptions()"
                [value]="v().warehouse_id || null"
                (valueChange)="set('warehouse_id', $event ?? '')"
                [invalid]="!!errors()['warehouse_id']"
                [ariaLabel]="'settings.field.warehouse' | transloco"
              />
            </erp-form-field>
          </div>
          @if (id()) {
            <label class="check">
              <input type="checkbox" [checked]="v().is_active" (change)="set('is_active', $any($event.target).checked)" />
              {{ 'settings.registers.inUse' | transloco }}
            </label>
          }
        </erp-card>
        <erp-card [title]="'settings.registers.rulesTitle' | transloco">
          <div class="doc-head">
            <erp-form-field [label]="'settings.field.maxDiscount' | transloco" [hint]="'settings.registers.maxDiscountHint' | transloco" [error]="errors()['max_line_discount_pct']">
              <erp-decimal-input
                [value]="v().max_line_discount_pct"
                (valueChange)="set('max_line_discount_pct', $event)"
                [precision]="2"
                suffix="%"
                [placeholder]="'settings.registers.noLimit' | transloco"
                [invalid]="!!errors()['max_line_discount_pct']"
                [ariaLabel]="'settings.field.maxDiscount' | transloco"
              />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.varianceThreshold' | transloco" [hint]="'settings.registers.varianceHint' | transloco" [error]="errors()['variance_threshold']">
              <erp-decimal-input
                [value]="v().variance_threshold"
                (valueChange)="set('variance_threshold', $event)"
                [precision]="2"
                [suffix]="ctx.currency()"
                [invalid]="!!errors()['variance_threshold']"
                [ariaLabel]="'settings.field.varianceThreshold' | transloco"
              />
            </erp-form-field>
            @if (restaurant()) {
              <erp-form-field [label]="'settings.registers.serviceCharge' | transloco" [hint]="'settings.registers.serviceChargeHint' | transloco" [error]="errors()['service_charge_pct']">
                <erp-decimal-input
                  [value]="v().service_charge_pct"
                  (valueChange)="set('service_charge_pct', $event)"
                  [precision]="2"
                  suffix="%"
                  [invalid]="!!errors()['service_charge_pct']"
                  [ariaLabel]="'settings.registers.serviceCharge' | transloco"
                />
              </erp-form-field>
            }
            <erp-form-field [label]="'settings.field.paper' | transloco" [hint]="'settings.registers.paperHint' | transloco">
              <erp-select [options]="papers()" [value]="v().paper" (valueChange)="set('paper', $event ?? '')" [ariaLabel]="'settings.field.paper' | transloco" />
            </erp-form-field>
          </div>
        </erp-card>
      </form>
    }
  `,
  styles: SETTINGS_FORM_STYLES,
})
export class RegisterFormPage {
  private readonly api = inject(RegistersApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly ctx = inject(ContextStore);
  private readonly t = translator('settings');
  /** The restaurant module is on: tables, and the service charge on their bills. */
  protected readonly restaurant = computed(() => this.auth.can('pos.table.manage'));
  private readonly auth = inject(AuthStore);

  /** Route parameter; empty for a new register. */
  readonly id = input<string>('');

  protected readonly v = signal<RegisterForm>(blankRegister('', ''));
  protected readonly before = signal<RegisterRow | null>(null);
  private readonly branches = signal<Branch[]>([]);
  private readonly warehouses = signal<WarehouseRow[]>([]);
  /** A register sells from a warehouse in use: without one nothing can be set up yet. */
  protected readonly noWarehouses = computed(() => !this.warehouses().some((w) => w.is_active));
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly saveError = signal<ProblemDetails | null>(null);

  /** Open branches, plus the register's own branch if it was closed since. */
  protected readonly branchOptions = computed(() =>
    this.branches()
      .filter((b) => b.is_active || b.id === this.before()?.branch_id)
      .map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` })),
  );
  /** Warehouses in use of the chosen branch (all of them when no branch is chosen), plus the register's own. */
  protected readonly warehouseOptions = computed(() => {
    const branch = this.v().branch_id;
    const own = this.before()?.warehouse_id;
    return this.warehouses()
      .filter((w) => w.id === own || (w.is_active && (!branch || w.branch_id === branch)))
      .map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }));
  });
  protected readonly papers = computed(() => {
    const t = this.t();
    return REGISTER_PAPERS.map((p): { value: RegisterPaper; label: string } => ({ value: p, label: t(`settings.paper.${p || 'pc'}`) }));
  });

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save', handler: () => this.save() }]);
    queueMicrotask(() => this.load());
  }

  protected load(): void {
    this.loadError.set(null);
    this.loading.set(true);
    const id = this.id();
    forkJoin({
      // Without permission to see branches the warehouse list is not filtered; the server takes the warehouse's branch.
      branches: this.api.branches().pipe(catchError(() => of([] as Branch[]))),
      warehouses: this.api.warehouses(),
      register: id ? this.api.register(id) : of(null),
    }).subscribe({
      next: ({ branches, warehouses, register }) => {
        this.branches.set(branches);
        this.warehouses.set(warehouses);
        if (register) {
          this.before.set(register);
          this.v.set(registerToForm(register));
        } else {
          this.v.set(this.blank(branches, warehouses));
        }
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loadError.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  /** Starts on the branch in use (else the first open one) and its first warehouse, normal ones first. */
  private blank(branches: Branch[], warehouses: WarehouseRow[]): RegisterForm {
    const open = branches.filter((b) => b.is_active);
    const branch = open.find((b) => b.id === this.ctx.branchId()) ?? open[0];
    return blankRegister(branch?.id ?? '', this.firstWarehouse(warehouses, branch?.id ?? ''));
  }

  private firstWarehouse(warehouses: WarehouseRow[], branchId: string): string {
    const usable = warehouses.filter((w) => w.is_active && (!branchId || w.branch_id === branchId));
    return (usable.find((w) => w.kind === 'normal') ?? usable[0])?.id ?? '';
  }

  /** A new branch keeps the warehouse only if it belongs to that branch. */
  protected pickBranch(branchId: string): void {
    const current = this.warehouses().find((w) => w.id === this.v().warehouse_id);
    this.set('branch_id', branchId);
    if (!current || (branchId && current.branch_id !== branchId)) this.set('warehouse_id', this.firstWarehouse(this.warehouses(), branchId));
  }

  protected set<K extends keyof RegisterForm>(key: K, value: RegisterForm[K]): void {
    this.v.update((v) => ({ ...v, [key]: value }));
    if (this.errors()[key]) this.errors.update(({ [key]: _, ...rest }) => rest);
  }

  protected save(): void {
    if (this.saving() || this.loading()) return;
    const form = this.v();
    const before = this.before();
    const errors = problemText(validateRegister(form), this.t());
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) return;
    this.saving.set(true);
    const body = registerBody(form, before);
    (before ? this.api.updateRegister(before.id, body) : this.api.createRegister(body)).subscribe({
      next: (r) => {
        const t = this.t();
        this.toast.success(before ? t('settings.saved') : t('settings.registers.added', { name: r.name }));
        // A service charge is billed as the SERVICE-CHARGE service item: make it the first time.
        if (dec(r.service_charge_pct || '0').gt(0)) {
          this.api.ensureServiceItem().subscribe({ next: (made) => made && this.toast.success(t('settings.registers.serviceItemMade')), error: () => undefined });
        }
        void this.router.navigateByUrl('/settings/pos-registers');
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        this.saveError.set(p);
        // A taken code comes back as a conflict without field names: point at the code.
        this.errors.set(p.code === 'terminal_code_taken' ? { ...fieldErrors(p), code: p.title } : fieldErrors(p));
        this.saving.set(false);
      },
    });
  }
}
