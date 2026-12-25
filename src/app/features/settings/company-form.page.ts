import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { LanguageService } from '../../core/i18n/language.service';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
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
  Company,
  CompanyForm,
  IndustryTemplate,
  SettingsApi,
  VALUATION_METHODS,
  blankCompany,
  companyBody,
  companyToForm,
  monthNames,
  timeZones,
  validateCompany,
} from './settings.api';
import { RECORD_FORM_STYLES, problemText } from './settings-shared';

/** Settings → Companies → new or edit. A new company comes with a Head Office branch and a Main warehouse. */
@Component({
  selector: 'erp-company-form-page',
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
    <erp-page-header [title]="before()?.name ?? ((id() ? 'settings.companies.edit' : 'settings.companies.new') | transloco)" [subtitle]="before()?.code ?? ''" back="/settings/companies" [backLabel]="'settings.companies.title' | transloco">
    </erp-page-header>

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (loading()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {
      <form class="doc-stack" (submit)="$event.preventDefault(); save()" novalidate>
        <erp-problem-note [problem]="saveError()" />
        @if (locked()) {
          <div class="note note-info">{{ 'settings.viewOnly' | transloco }}</div>
        }
        @if (!id()) {
          <div class="note note-info">{{ 'settings.companies.createsWith' | transloco }}</div>
        }

        <erp-card [flush]="true">
          <erp-form-section [title]="'settings.sec.company' | transloco" [help]="'settings.sec.companyHelp' | transloco">
            <erp-form-field [label]="'settings.field.code' | transloco" [required]="!id()" [hint]="id() ? '' : ('settings.companies.codeHint' | transloco)" [error]="errors()['code']">
              @if (id()) {
                <span class="readonly">{{ v().code }}</span>
              } @else {
                <erp-input [value]="v().code" (valueChange)="set('code', $event)" [invalid]="!!errors()['code']" [ariaLabel]="'settings.field.code' | transloco" />
              }
            </erp-form-field>
            <erp-form-field [label]="'settings.field.name' | transloco" [required]="true" [error]="errors()['name']">
              <erp-input [value]="v().name" (valueChange)="set('name', $event)" [invalid]="!!errors()['name']" [disabled]="locked()" [ariaLabel]="'settings.field.name' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.legalName' | transloco" [hint]="'settings.companies.legalNameHint' | transloco">
              <erp-input [value]="v().legal_name" (valueChange)="set('legal_name', $event)" [disabled]="locked()" [ariaLabel]="'settings.field.legalName' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.taxId' | transloco" [hint]="'settings.companies.taxIdHint' | transloco" [error]="errors()['tax_id']">
              <erp-input [value]="v().tax_id" (valueChange)="set('tax_id', $event)" [disabled]="locked()" [ariaLabel]="'settings.field.taxId' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.country' | transloco" [hint]="'settings.companies.countryHint' | transloco" [error]="errors()['country']">
              <erp-input [value]="v().country" (valueChange)="set('country', $event)" [invalid]="!!errors()['country']" [disabled]="locked()" [ariaLabel]="'settings.field.country' | transloco" />
            </erp-form-field>
          </erp-form-section>
          <erp-form-section [title]="'settings.sec.money' | transloco" [help]="'settings.sec.moneyHelp' | transloco">
            <erp-form-field [label]="'settings.field.currency' | transloco" [required]="!id()" [hint]="id() ? ('settings.companies.currencyFixed' | transloco) : ('settings.companies.currencyHint' | transloco)" [error]="errors()['base_currency']">
              @if (id()) {
                <span class="readonly">{{ v().base_currency }}</span>
              } @else {
                <erp-input [value]="v().base_currency" (valueChange)="set('base_currency', $event)" [invalid]="!!errors()['base_currency']" [ariaLabel]="'settings.field.currency' | transloco" />
              }
            </erp-form-field>
            <erp-form-field [label]="'settings.field.timezone' | transloco" [required]="true" [error]="errors()['timezone']">
              <erp-select [options]="zones()" [value]="v().timezone" (valueChange)="set('timezone', $event ?? '')" [disabled]="locked()" [ariaLabel]="'settings.field.timezone' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.fiscalStart' | transloco" [hint]="'settings.companies.fiscalHint' | transloco" [error]="errors()['fiscal_year_start_month']">
              <erp-select [options]="months()" [value]="v().fiscal_year_start_month" (valueChange)="set('fiscal_year_start_month', $event ?? 1)" [disabled]="locked()" [ariaLabel]="'settings.field.fiscalStart' | transloco" />
            </erp-form-field>
            @if (id()) {
              <erp-form-field [label]="'settings.field.valuation' | transloco" [hint]="'settings.companies.valuationHint' | transloco" [error]="errors()['valuation']">
                <erp-select [options]="valuations()" [value]="v().valuation" (valueChange)="set('valuation', $event ?? 'wavg')" [disabled]="locked()" [ariaLabel]="'settings.field.valuation' | transloco" />
              </erp-form-field>
            }
          </erp-form-section>
          <erp-form-section [title]="'settings.sec.brand' | transloco" [help]="'settings.sec.brandHelp' | transloco">
            <erp-form-field [label]="'settings.field.brandColor' | transloco" [hint]="'settings.companies.colorHint' | transloco" [error]="errors()['brand_color']">
              <div class="color">
                <erp-input [value]="v().brand_color" (valueChange)="set('brand_color', $event)" [invalid]="!!errors()['brand_color']" [disabled]="locked()" [ariaLabel]="'settings.field.brandColor' | transloco" />
                @if (swatch(); as c) {
                  <span class="swatch" [style.background]="c" aria-hidden="true"></span>
                }
              </div>
            </erp-form-field>
          </erp-form-section>
          @if (!id()) {
            <erp-form-section [title]="'settings.sec.template' | transloco" [help]="'settings.sec.templateHelp' | transloco">
              <erp-form-field [label]="'settings.field.industry' | transloco" [error]="errors()['industry_template']">
                <erp-select [options]="templateOptions()" [value]="v().industry_template" (valueChange)="set('industry_template', $event ?? '')" [ariaLabel]="'settings.field.industry' | transloco" />
              </erp-form-field>
              @if (template(); as tpl) {
                <p class="muted tpl full">{{ tpl.description }}</p>
              }
            </erp-form-section>
          } @else if (before()?.industry_template; as code) {
            <erp-form-section [title]="'settings.sec.template' | transloco" [help]="'settings.sec.templateHelp' | transloco">
              <span class="readonly">{{ code }}</span>
            </erp-form-section>
          }
        </erp-card>
        @if (!locked()) {
          <erp-form-actions>
            <a erp-button routerLink="/settings/companies">{{ 'common.cancel' | transloco }}</a>
            <button erp-button variant="primary" type="submit" [loading]="saving()">{{ 'common.save' | transloco }} <kbd>Ctrl S</kbd></button>
          </erp-form-actions>
        }
      </form>
    }
  `,
  styles: [
    RECORD_FORM_STYLES,
    `
      .color {
        display: flex;
        gap: var(--sp-2);
        align-items: center;
      }
      .color erp-input {
        flex: 1;
      }
      .swatch {
        inline-size: 28px;
        block-size: 28px;
        border-radius: var(--r-sm);
        border: 1px solid var(--border);
        flex: none;
      }
      .tpl {
        margin: 0;
      }
    `,
  ],
})
export class CompanyFormPage {
  private readonly api = inject(SettingsApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  private readonly language = inject(LanguageService);
  private readonly t = translator('settings');

  /** Route parameter; empty for a new company. */
  readonly id = input<string>('');

  protected readonly v = signal<CompanyForm>(blankCompany());
  protected readonly before = signal<Company | null>(null);
  protected readonly templates = signal<IndustryTemplate[]>([]);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly saveError = signal<ProblemDetails | null>(null);

  /** An existing company can be viewed without the right to change it. */
  protected readonly locked = computed(() => !!this.id() && !this.auth.can('core.company.edit'));

  protected readonly zones = computed(() => timeZones(this.v().timezone).map((z) => ({ value: z, label: z })));
  protected readonly months = computed(() => monthNames(this.language.lang()).map((label, i) => ({ value: i + 1, label })));
  protected readonly valuations = computed(() => VALUATION_METHODS.map((m) => ({ value: m, label: this.t()(`settings.valuation.${m}`) })));
  protected readonly templateOptions = computed(() => [
    { value: '', label: this.t()('settings.companies.noTemplate') },
    ...this.templates().map((x) => ({ value: x.code, label: x.name })),
  ]);
  protected readonly template = computed(() => this.templates().find((x) => x.code === this.v().industry_template) ?? null);
  protected readonly swatch = computed(() => (/^#[0-9a-fA-F]{6}$/.test(this.v().brand_color.trim()) ? this.v().brand_color.trim() : null));

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save', handler: () => this.save() }]);
    queueMicrotask(() => this.load());
  }

  protected load(): void {
    this.loadError.set(null);
    const id = this.id();
    if (!id) {
      this.v.set(blankCompany());
      this.api.industryTemplates().subscribe({ next: (list) => this.templates.set(list), error: () => this.templates.set([]) });
      return;
    }
    this.loading.set(true);
    this.api.company(id).subscribe({
      next: (c) => {
        this.before.set(c);
        this.v.set(companyToForm(c));
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loadError.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected set<K extends keyof CompanyForm>(key: K, value: CompanyForm[K]): void {
    this.v.update((v) => ({ ...v, [key]: value }));
    if (this.errors()[key]) this.errors.update(({ [key]: _, ...rest }) => rest);
  }

  protected save(): void {
    if (this.saving() || this.loading() || this.locked()) return;
    const form = this.v();
    const before = this.before();
    const errors = problemText(validateCompany(form, !before), this.t());
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) return;
    this.saving.set(true);
    const body = companyBody(form, before);
    (before ? this.api.updateCompany(before.id, body) : this.api.createCompany(body)).subscribe({
      next: (c) => {
        const t = this.t();
        this.toast.success(before ? t('settings.saved') : t('settings.companies.added', { name: c.name }));
        // The company switcher reads /auth/me: refresh it for a new company or a new name.
        if (!before || before.id === this.ctx.companyId()) this.auth.loadMe().subscribe({ error: () => undefined });
        void this.router.navigateByUrl('/settings/companies');
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        if (p.code === 'has_stock') {
          // ADR-0034: the valuation is locked once stock is held; say so on the field itself.
          this.errors.set({ valuation: this.t()('settings.err.valuationLocked') });
        } else {
          this.saveError.set(p);
          this.errors.set(fieldErrors(p));
        }
        this.saving.set(false);
      },
    });
  }
}
