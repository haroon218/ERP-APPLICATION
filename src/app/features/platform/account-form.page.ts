import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import {
  ButtonComponent,
  CardComponent,
  FormActionsComponent,
  FormFieldComponent,
  FormSectionComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { ModulePickerComponent } from './module-picker';
import {
  AccountForm,
  IndustryTemplate,
  Plan,
  planModules,
  MIN_PASSWORD,
  PlatformApi,
  ProvisionResult,
  accountBody,
  blankAccount,
  modulesFor,
  timeZones,
  validateAccount,
} from './platform.api';

/**
 * New company account: the account (short name used at sign-in), its first company, the modules
 * that company may use and the owner's sign-in. On success the screen says who signs in where.
 */
@Component({
  selector: 'erp-platform-account-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    RouterLink,
    ButtonComponent,
    CardComponent,
    FormActionsComponent,
    FormFieldComponent,
    FormSectionComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    ModulePickerComponent,
  ],
  template: `
    @if (done(); as d) {
      <erp-page-header [title]="'platform.form.doneTitle' | transloco: { slug: d.slug }" />
      <erp-card>
        <div class="done" role="status">
          <p class="big">{{ 'platform.form.doneLine' | transloco: { slug: d.slug, email: d.email } }}</p>
          <p class="muted">{{ 'platform.form.doneHint' | transloco: { slug: d.slug } }}</p>
          <div class="actions">
            <a erp-button variant="primary" [routerLink]="['/platform/accounts', d.tenantId]">{{ 'platform.form.open' | transloco }}</a>
            <button erp-button type="button" (click)="another()">{{ 'platform.form.another' | transloco }}</button>
            <a erp-button variant="ghost" routerLink="/platform">{{ 'platform.form.toList' | transloco }}</a>
          </div>
        </div>
      </erp-card>
    } @else {
      <erp-page-header [title]="'platform.form.title' | transloco" [subtitle]="'platform.form.subtitle' | transloco" back="/platform" [backLabel]="'platform.account.back' | transloco" />
      <form (submit)="$event.preventDefault(); save()" novalidate>
        <erp-problem-note [problem]="saveError()" />
        <erp-card [flush]="true">
          <erp-form-section [title]="'platform.form.cardAccount' | transloco" [help]="'platform.form.accountHelp' | transloco">
            <erp-form-field [label]="'platform.form.companyName' | transloco" [required]="true" [error]="errors()['company_name']">
              <erp-input [value]="v().company_name" (valueChange)="set('company_name', $event)" [invalid]="!!errors()['company_name']" [ariaLabel]="'platform.form.companyName' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'platform.form.slug' | transloco" [required]="true" [hint]="'platform.form.slugHint' | transloco" [error]="errors()['slug']">
              <erp-input [value]="v().slug" (valueChange)="set('slug', $event)" [invalid]="!!errors()['slug']" [ariaLabel]="'platform.form.slug' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'platform.form.currency' | transloco" [required]="true" [hint]="'platform.form.currencyHint' | transloco" [error]="errors()['base_currency']">
              <erp-input [value]="v().base_currency" (valueChange)="set('base_currency', $event)" [invalid]="!!errors()['base_currency']" [ariaLabel]="'platform.form.currency' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'platform.form.timezone' | transloco" [required]="true" [error]="errors()['timezone']">
              <erp-select [options]="zones()" [value]="v().timezone" (valueChange)="set('timezone', $event ?? '')" [ariaLabel]="'platform.form.timezone' | transloco" />
            </erp-form-field>
          </erp-form-section>

          <erp-form-section [title]="'platform.form.cardOwner' | transloco" [help]="'platform.form.ownerHelp' | transloco">
            <erp-form-field [label]="'platform.form.ownerName' | transloco" [required]="true" [error]="errors()['owner_name']">
              <erp-input [value]="v().owner_name" (valueChange)="set('owner_name', $event)" [invalid]="!!errors()['owner_name']" [ariaLabel]="'platform.form.ownerName' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'platform.form.ownerEmail' | transloco" [required]="true" [error]="errors()['owner_email']">
              <erp-input type="email" [value]="v().owner_email" (valueChange)="set('owner_email', $event)" [invalid]="!!errors()['owner_email']" [ariaLabel]="'platform.form.ownerEmail' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'platform.form.ownerPassword' | transloco" [required]="true" [hint]="'platform.form.ownerPasswordHint' | transloco: { n: minPassword }" [error]="errors()['owner_password']">
              <erp-input
                type="password"
                autocomplete="new-password"
                [value]="v().owner_password"
                (valueChange)="set('owner_password', $event)"
                [invalid]="!!errors()['owner_password']"
                [ariaLabel]="'platform.form.ownerPassword' | transloco"
              />
            </erp-form-field>
          </erp-form-section>

          <erp-form-section [title]="'platform.form.cardModules' | transloco" [help]="'platform.form.modulesHint' | transloco" [wide]="true">
            <div class="pair">
              <erp-form-field [label]="'platform.form.template' | transloco" [hint]="template()?.description ?? ('platform.form.templateHint' | transloco)" [error]="errors()['industry_template']">
                <erp-select [options]="templateOptions()" [value]="v().industry_template" (valueChange)="pickTemplate($event ?? '')" [ariaLabel]="'platform.form.template' | transloco" />
              </erp-form-field>
              <erp-form-field [label]="'platform.plan.label' | transloco" [hint]="'platform.plan.formHint' | transloco" [error]="errors()['plan']">
                <erp-select [options]="planOptions()" [value]="v().plan" (valueChange)="pickPlan($event ?? '')" [ariaLabel]="'platform.plan.label' | transloco" />
              </erp-form-field>
            </div>
            @if (errors()['modules']; as e) {
              <p class="field-error" role="alert">{{ e }}</p>
            }
            <erp-module-picker class="box" [value]="v().modules" [allowed]="planAllows()" (valueChange)="set('modules', $event)" [legend]="'platform.form.cardModules' | transloco" />
          </erp-form-section>
        </erp-card>
        <erp-form-actions>
          <a erp-button routerLink="/platform">{{ 'platform.cancel' | transloco }}</a>
          <button erp-button variant="primary" type="submit" [loading]="saving()">{{ 'platform.form.create' | transloco }}</button>
        </erp-form-actions>
      </form>
    }
  `,
  styles: `
    .pair {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
      gap: var(--sp-4);
      max-width: 760px;
    }
    .box {
      display: block;
      overflow: hidden;
      border: 1px solid var(--border);
      border-block-width: 0;
      border-radius: var(--r-lg);
    }
    .field-error {
      margin: 0 0 var(--sp-2);
      color: var(--danger);
      font-size: 13px;
    }
    .done {
      display: grid;
      gap: var(--sp-3);
    }
    .done p {
      margin: 0;
    }
    .big {
      font-size: 16px;
      font-weight: 600;
    }
    .actions {
      display: flex;
      gap: var(--sp-2);
      flex-wrap: wrap;
    }
  `,
})
export class PlatformAccountFormPage {
  private readonly api = inject(PlatformApi);
  private readonly t = translator('platform');

  protected readonly minPassword = MIN_PASSWORD;
  protected readonly v = signal<AccountForm>(blankAccount());
  protected readonly templates = signal<IndustryTemplate[]>([]);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly done = signal<{ slug: string; email: string; tenantId: string } | null>(null);

  protected readonly zones = computed(() => timeZones(this.v().timezone).map((z) => ({ value: z, label: z })));
  protected readonly templateOptions = computed(() => [
    { value: '', label: this.t()('platform.form.noTemplate') },
    ...this.templates().map((x) => ({ value: x.code, label: x.name })),
  ]);
  protected readonly template = computed(() => this.templates().find((x) => x.code === this.v().industry_template) ?? null);
  protected readonly plans = signal<Plan[]>([]);
  protected readonly planOptions = computed(() => [
    { value: '', label: this.t()('platform.plan.none') },
    ...this.plans().map((x) => ({ value: x.code, label: x.name })),
  ]);

  protected readonly planAllows = computed(() => {
    const list = this.plans().find((x) => x.code === this.v().plan)?.modules;
    return list?.length ? list : null;
  });

  constructor() {
    this.api.plans().subscribe({ next: (list) => this.plans.set(list), error: () => this.plans.set([]) });
    this.api.industryTemplates().subscribe({ next: (list) => this.templates.set(list), error: () => this.templates.set([]) });
  }

  protected set<K extends keyof AccountForm>(key: K, value: AccountForm[K]): void {
    this.v.update((v) => ({ ...v, [key]: value }));
    if (this.errors()[key]) this.errors.update(({ [key]: _, ...rest }) => rest);
  }

  /** A template ticks its own modules; the operator can still change them. */
  protected pickTemplate(code: string): void {
    const tpl = this.templates().find((x) => x.code === code) ?? null;
    const plan = this.plans().find((x) => x.code === this.v().plan);
    this.v.update((v) => ({ ...v, industry_template: code, modules: planModules(plan, modulesFor(tpl)) }));
  }

  /** A plan keeps only the modules it allows (S2, ADR-0045). */
  protected pickPlan(code: string): void {
    const plan = this.plans().find((x) => x.code === code);
    this.v.update((v) => ({ ...v, plan: code, modules: planModules(plan, v.modules) }));
  }

  protected save(): void {
    if (this.saving()) return;
    const t = this.t();
    const form = this.v();
    const problems = validateAccount(form);
    const errors = Object.fromEntries(Object.entries(problems).map(([f, code]) => [f, t(`platform.err.${code}`, { n: MIN_PASSWORD })]));
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) return;

    this.saving.set(true);
    const body = accountBody(form);
    this.api.provision(body).subscribe({
      next: (res: ProvisionResult) => {
        this.saving.set(false);
        this.done.set({ slug: res.slug, email: body.owner_email, tenantId: res.tenant_id });
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        const fields = fieldErrors(p);
        // The server names the password field "password".
        if (fields['password']) fields['owner_password'] = fields['password'];
        this.saveError.set(p);
        this.errors.set(fields);
        this.saving.set(false);
      },
    });
  }

  protected another(): void {
    this.v.update((v) => ({ ...blankAccount(), base_currency: v.base_currency, timezone: v.timezone }));
    this.errors.set({});
    this.saveError.set(null);
    this.done.set(null);
  }
}
