import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { switchMap } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { ModulePickerComponent } from './module-picker';
import {
  CompanyForm,
  IndustryTemplate,
  LIMIT_KINDS,
  Plan,
  PlatformApi,
  PlatformCompany,
  TenantDetail,
  blankCompany,
  companyBody,
  modulesFor,
  pickable,
  timeZones,
  validateCompany,
} from './platform.api';

/**
 * One company account: its owners, its companies with the modules each may use, "Add company"
 * and "Edit modules". Route parameter `id` is the account (tenant) id.
 */
@Component({
  selector: 'erp-platform-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    RouterLink,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    ModulePickerComponent,
  ],
  template: `
    <erp-page-header [title]="tenant()?.name ?? ('platform.account.title' | transloco)" [subtitle]="subtitle()">
      <a erp-button routerLink="/platform">{{ 'platform.account.back' | transloco }}</a>
      @if (tenant() && !adding()) {
        <button erp-button type="button" (click)="startAdd()">{{ 'platform.account.addCompany' | transloco }}</button>
        <button erp-button variant="primary" type="button" [loading]="managing()" [title]="'platform.account.manageHint' | transloco" (click)="manage()">
          {{ 'platform.account.manage' | transloco }}
        </button>
      }
    </erp-page-header>
    <erp-problem-note [problem]="manageError()" />

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!tenant()) {
      <erp-card><erp-skeleton [lines]="5" height="28px" /></erp-card>
    } @else {
      <div class="doc-stack">
        <erp-card [title]="'platform.account.owners' | transloco">
          @for (e of tenant()!.owner_emails; track e) {
            <p class="owner">{{ e }}</p>
          } @empty {
            <p class="muted">{{ 'platform.account.noOwners' | transloco }}</p>
          }
          <p class="muted hint">{{ 'platform.account.signInHint' | transloco: { slug: tenant()!.slug } }}</p>
        </erp-card>

        <erp-card [title]="'platform.plan.card' | transloco">
          <dl class="facts">
            <div>
              <dt>{{ 'platform.plan.label' | transloco }}</dt>
              <dd>{{ tenant()!.plan?.name ?? ('platform.plan.none' | transloco) }}</dd>
            </div>
            @for (k of limitKinds; track k) {
              <div>
                <dt>{{ 'platform.plan.' + k | transloco }}</dt>
                <dd [class.full]="atLimit(k)">{{ tenant()!.usage[k] ?? 0 }} / {{ tenant()!.plan?.limits?.[k] ?? '∞' }}</dd>
              </div>
            }
            <div>
              <dt>{{ 'platform.plan.status' | transloco }}</dt>
              <dd>{{ 'platform.status.' + tenant()!.status | transloco }}@if (tenant()!.status_reason; as why) { · {{ why }} }</dd>
            </div>
          </dl>
          <erp-problem-note [problem]="planError()" />
          <div class="plan-row">
            <erp-form-field [label]="'platform.plan.change' | transloco">
              <erp-select [options]="planOptions()" [value]="planDraft()" (valueChange)="planDraft.set($event ?? '')" [ariaLabel]="'platform.plan.change' | transloco" />
            </erp-form-field>
            <button erp-button type="button" [loading]="planSaving()" [disabled]="planDraft() === (tenant()!.plan?.code ?? '')" (click)="savePlan()">{{ 'platform.plan.save' | transloco }}</button>
          </div>
          <div class="plan-row">
            @if (tenant()!.status === 'suspended') {
              <button erp-button variant="primary" type="button" [loading]="statusSaving()" (click)="setStatus('active')">{{ 'platform.plan.reactivate' | transloco }}</button>
            } @else {
              <erp-form-field [label]="'platform.plan.reason' | transloco" [hint]="'platform.plan.reasonHint' | transloco">
                <erp-input [value]="reason()" (valueChange)="reason.set($event)" [ariaLabel]="'platform.plan.reason' | transloco" />
              </erp-form-field>
              <button erp-button variant="danger" type="button" [loading]="statusSaving()" [disabled]="!reason().trim()" (click)="setStatus('suspended')">{{ 'platform.plan.suspend' | transloco }}</button>
            }
          </div>
        </erp-card>

        @if (adding()) {
          <erp-card [title]="'platform.account.addTitle' | transloco: { slug: tenant()!.slug }">
            <form class="add" (submit)="$event.preventDefault(); addCompany()" novalidate>
              <erp-problem-note [problem]="addError()" />
              <div class="doc-head">
                <erp-form-field [label]="'platform.account.code' | transloco" [required]="true" [hint]="'platform.account.codeHint' | transloco" [error]="addErrors()['code']">
                  <erp-input [value]="form().code" (valueChange)="setField('code', $event)" [invalid]="!!addErrors()['code']" [ariaLabel]="'platform.account.code' | transloco" />
                </erp-form-field>
                <erp-form-field [label]="'platform.form.companyName' | transloco" [required]="true" [error]="addErrors()['name']">
                  <erp-input [value]="form().name" (valueChange)="setField('name', $event)" [invalid]="!!addErrors()['name']" [ariaLabel]="'platform.form.companyName' | transloco" />
                </erp-form-field>
                <erp-form-field [label]="'platform.form.currency' | transloco" [required]="true" [hint]="'platform.form.currencyHint' | transloco" [error]="addErrors()['base_currency']">
                  <erp-input [value]="form().base_currency" (valueChange)="setField('base_currency', $event)" [invalid]="!!addErrors()['base_currency']" [ariaLabel]="'platform.form.currency' | transloco" />
                </erp-form-field>
                <erp-form-field [label]="'platform.form.timezone' | transloco" [required]="true" [error]="addErrors()['timezone']">
                  <erp-select [options]="zones()" [value]="form().timezone" (valueChange)="setField('timezone', $event ?? '')" [ariaLabel]="'platform.form.timezone' | transloco" />
                </erp-form-field>
                <erp-form-field [label]="'platform.form.template' | transloco" [hint]="'platform.form.templateHint' | transloco" [error]="addErrors()['industry_template']">
                  <erp-select [options]="templateOptions()" [value]="form().industry_template" (valueChange)="pickTemplate($event ?? '')" [ariaLabel]="'platform.form.template' | transloco" />
                </erp-form-field>
              </div>
              <p class="muted lead">{{ 'platform.form.modulesHint' | transloco }}</p>
              @if (addErrors()['modules']; as e) {
                <p class="field-error" role="alert">{{ e }}</p>
              }
              <erp-module-picker [value]="form().modules" (valueChange)="setField('modules', $event)" [legend]="'platform.form.cardModules' | transloco" />
              <div class="actions">
                <button erp-button variant="primary" type="submit" [loading]="addSaving()">{{ 'platform.account.addSave' | transloco }}</button>
                <button erp-button type="button" (click)="adding.set(false)">{{ 'platform.cancel' | transloco }}</button>
              </div>
            </form>
          </erp-card>
        }

        <h2>{{ 'platform.account.companies' | transloco }}</h2>
        @for (c of companies(); track c.id) {
          <erp-card [title]="c.code + ' · ' + c.name">
            <dl class="facts">
              <div>
                <dt>{{ 'platform.form.currency' | transloco }}</dt>
                <dd>{{ c.base_currency }}</dd>
              </div>
              <div>
                <dt>{{ 'platform.form.timezone' | transloco }}</dt>
                <dd>{{ c.timezone }}</dd>
              </div>
              <div>
                <dt>{{ 'platform.form.template' | transloco }}</dt>
                <dd>{{ c.industry_template || '—' }}</dd>
              </div>
            </dl>
            @if (editing() === c.id) {
              <erp-problem-note [problem]="modulesError()" />
              <erp-module-picker [value]="draft()" (valueChange)="draft.set($event)" [legend]="'platform.account.modulesOf' | transloco: { name: c.name }" />
              <div class="actions">
                <button erp-button variant="primary" type="button" [loading]="modulesSaving()" (click)="saveModules(c)">{{ 'platform.account.saveModules' | transloco }}</button>
                <button erp-button type="button" (click)="editing.set(null)">{{ 'platform.cancel' | transloco }}</button>
              </div>
            } @else {
              <div class="mods" [attr.aria-label]="'platform.account.modulesOf' | transloco: { name: c.name }">
                @for (k of pickableOf(c); track k) {
                  <erp-badge tone="brand">{{ 'platform.modules.' + k | transloco }}</erp-badge>
                } @empty {
                  <span class="muted">{{ 'platform.account.onlyQuick' | transloco }}</span>
                }
              </div>
              <div class="actions">
                <button erp-button size="sm" type="button" (click)="editModules(c)">{{ 'platform.account.editModules' | transloco }}</button>
              </div>
            }
          </erp-card>
        } @empty {
          <p class="muted">{{ 'platform.account.noCompanies' | transloco }}</p>
        }
      </div>
    }
  `,
  styles: `
    h2 {
      margin: var(--sp-2) 0 0;
      font-size: 16px;
      font-weight: 600;
    }
    .owner {
      margin: 0 0 var(--sp-1);
      font-weight: 600;
    }
    .hint {
      margin: var(--sp-2) 0 0;
    }
    .add {
      display: grid;
      gap: var(--sp-3);
    }
    .lead {
      margin: var(--sp-2) 0 0;
    }
    .field-error {
      margin: 0;
      color: var(--danger);
      font-size: 13px;
    }
    .facts {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
      gap: var(--sp-3) var(--sp-4);
      margin: 0 0 var(--sp-3);
    }
    dt {
      color: var(--text-muted);
      font-size: 12px;
    }
    dd {
      margin: 2px 0 0;
      font-weight: 600;
    }
    .mods {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-2);
    }
    .plan-row {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: var(--sp-3);
      margin-top: var(--sp-3);
    }
    .full {
      color: var(--danger);
    }
    .actions {
      display: flex;
      gap: var(--sp-2);
      margin-top: var(--sp-3);
    }
  `,
})
export class PlatformAccountPage {
  private readonly api = inject(PlatformApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly t = translator('platform');

  protected readonly managing = signal(false);
  protected readonly manageError = signal<ProblemDetails | null>(null);

  /** Route parameter: the account (tenant) id. */
  readonly id = input<string>('');

  protected readonly tenant = signal<TenantDetail | null>(null);
  protected readonly companies = signal<PlatformCompany[]>([]);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly templates = signal<IndustryTemplate[]>([]);

  protected readonly adding = signal(false);
  protected readonly form = signal<CompanyForm>(blankCompany());
  protected readonly addErrors = signal<Record<string, string>>({});
  protected readonly addError = signal<ProblemDetails | null>(null);
  protected readonly addSaving = signal(false);

  protected readonly editing = signal<string | null>(null);
  protected readonly draft = signal<string[]>([]);
  protected readonly modulesSaving = signal(false);
  protected readonly modulesError = signal<ProblemDetails | null>(null);

  // ---- plan and status (S2, ADR-0045) ----
  protected readonly limitKinds = LIMIT_KINDS;
  protected readonly plans = signal<Plan[]>([]);
  protected readonly planDraft = signal('');
  protected readonly planSaving = signal(false);
  protected readonly statusSaving = signal(false);
  protected readonly planError = signal<ProblemDetails | null>(null);
  protected readonly reason = signal('');
  protected readonly planOptions = computed(() => [
    { value: '', label: this.t()('platform.plan.none') },
    ...this.plans().map((x) => ({ value: x.code, label: x.name })),
  ]);

  protected atLimit(kind: string): boolean {
    const tn = this.tenant();
    const limit = tn?.plan?.limits?.[kind];
    return limit != null && (tn?.usage?.[kind] ?? 0) >= limit;
  }

  protected savePlan(): void {
    if (this.planSaving()) return;
    this.planSaving.set(true);
    this.planError.set(null);
    this.api.setPlan(this.id(), this.planDraft()).subscribe({
      next: (tn) => {
        this.planSaving.set(false);
        this.tenant.set(tn);
        this.toast.success(this.t()('platform.plan.saved', { plan: tn.plan?.name ?? this.t()('platform.plan.none') }));
      },
      error: (e: unknown) => {
        this.planSaving.set(false);
        this.planError.set(toProblem(e));
      },
    });
  }

  protected setStatus(status: 'active' | 'suspended'): void {
    if (this.statusSaving()) return;
    this.statusSaving.set(true);
    this.planError.set(null);
    this.api.setStatus(this.id(), status, this.reason().trim()).subscribe({
      next: (tn) => {
        this.statusSaving.set(false);
        this.tenant.set(tn);
        this.reason.set('');
        this.toast.success(this.t()(status === 'suspended' ? 'platform.plan.suspended' : 'platform.plan.reactivated'));
      },
      error: (e: unknown) => {
        this.statusSaving.set(false);
        this.planError.set(toProblem(e));
      },
    });
  }

  protected readonly subtitle = computed(() => {
    const tn = this.tenant();
    return tn ? `${tn.slug} · ${this.t()(`platform.status.${tn.status}`)}` : '';
  });
  protected readonly zones = computed(() => timeZones(this.form().timezone).map((z) => ({ value: z, label: z })));
  protected readonly templateOptions = computed(() => [
    { value: '', label: this.t()('platform.form.noTemplate') },
    ...this.templates().map((x) => ({ value: x.code, label: x.name })),
  ]);

  constructor() {
    this.api.plans().subscribe({ next: (list) => this.plans.set(list), error: () => this.plans.set([]) });
    effect(() => {
      if (this.id()) untracked(() => this.load());
    });
  }

  protected load(): void {
    const id = this.id();
    this.loadError.set(null);
    this.tenant.set(null);
    this.api.tenant(id).subscribe({
      next: (tn) => {
        this.api.companies(id).subscribe({
          next: (list) => {
            this.companies.set(list);
            this.tenant.set(tn);
            this.planDraft.set(tn.plan?.code ?? '');
          },
          error: (e: unknown) => this.loadError.set(toProblem(e)),
        });
      },
      error: (e: unknown) => this.loadError.set(toProblem(e)),
    });
  }

  /** Opens the account as super admin and lands on its dashboard. */
  protected manage(): void {
    if (this.managing()) return;
    this.managing.set(true);
    this.manageError.set(null);
    this.api
      .startSession(this.id())
      .pipe(switchMap((s) => this.auth.startOperator(s)))
      .subscribe({
        next: () => {
          this.managing.set(false);
          void this.router.navigate(['/home']);
        },
        error: (e: unknown) => {
          this.managing.set(false);
          this.manageError.set(toProblem(e));
        },
      });
  }

  protected pickableOf(c: PlatformCompany): string[] {
    return pickable(c.modules);
  }

  // ---- add a company ----

  protected startAdd(): void {
    this.form.set(blankCompany());
    this.addErrors.set({});
    this.addError.set(null);
    this.adding.set(true);
    if (!this.templates().length) {
      this.api.industryTemplates().subscribe({ next: (list) => this.templates.set(list), error: () => this.templates.set([]) });
    }
  }

  protected setField<K extends keyof CompanyForm>(key: K, value: CompanyForm[K]): void {
    this.form.update((f) => ({ ...f, [key]: value }));
    if (this.addErrors()[key]) this.addErrors.update(({ [key]: _, ...rest }) => rest);
  }

  protected pickTemplate(code: string): void {
    const tpl = this.templates().find((x) => x.code === code) ?? null;
    this.form.update((f) => ({ ...f, industry_template: code, modules: modulesFor(tpl) }));
  }

  protected addCompany(): void {
    if (this.addSaving()) return;
    const t = this.t();
    const problems = validateCompany(this.form());
    this.addErrors.set(Object.fromEntries(Object.entries(problems).map(([f, code]) => [f, t(`platform.err.${code}`)])));
    this.addError.set(null);
    if (Object.keys(problems).length) return;
    this.addSaving.set(true);
    this.api.addCompany(this.id(), companyBody(this.form())).subscribe({
      next: (c) => {
        this.addSaving.set(false);
        this.adding.set(false);
        this.companies.update((list) => [...list, c].sort((a, b) => a.code.localeCompare(b.code)));
        this.toast.success(t('platform.account.companyAdded', { name: c.name }));
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        this.addError.set(p);
        this.addErrors.set(fieldErrors(p));
        this.addSaving.set(false);
      },
    });
  }

  // ---- modules ----

  protected editModules(c: PlatformCompany): void {
    this.draft.set(pickable(c.modules));
    this.modulesError.set(null);
    this.editing.set(c.id);
  }

  protected saveModules(c: PlatformCompany): void {
    if (this.modulesSaving()) return;
    this.modulesSaving.set(true);
    this.modulesError.set(null);
    this.api.setModules(this.id(), c.id, this.draft(), c.version).subscribe({
      next: (saved) => {
        this.modulesSaving.set(false);
        this.editing.set(null);
        this.companies.update((list) => list.map((x) => (x.id === saved.id ? saved : x)));
        this.toast.success(this.t()('platform.account.modulesSaved', { name: saved.name }));
        if (saved.added_roles?.length) this.toast.success(this.t()('platform.account.rolesAdded', { roles: saved.added_roles.join(', ') }));
      },
      error: (e: unknown) => {
        this.modulesError.set(toProblem(e));
        this.modulesSaving.set(false);
      },
    });
  }
}
