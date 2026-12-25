import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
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
  DialogComponent,
  IconComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { switchModule } from '../../core/auth/modules';
import { BusinessTypePickerComponent } from './business-type-picker';
import { ModulePickerComponent } from './module-picker';
import {
  CompanyForm,
  PICKABLE_MODULES,
  STATUS_TONE,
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
 * One company account: what it uses of its plan, its companies with a switch for every module,
 * its plan, owners and status. Route parameter `id` is the account (tenant) id.
 */
@Component({
  selector: 'erp-platform-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    IconComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    BusinessTypePickerComponent,
    ModulePickerComponent,
  ],
  template: `
    <erp-page-header [title]="tenant()?.name ?? ('platform.account.title' | transloco)" back="/platform" [backLabel]="'platform.account.back' | transloco" [subtitle]="subtitle()">
      @if (tenant(); as tn) {
        <erp-badge header-badge [tone]="statusTone[tn.status]">{{ 'platform.status.' + tn.status | transloco }}</erp-badge>
      }
      @if (tenant()) {
        <button erp-button type="button" (click)="startAdd()"><erp-icon name="plus" [size]="16" />{{ 'platform.account.addCompany' | transloco }}</button>
        <button erp-button variant="primary" type="button" [loading]="managing()" [title]="'platform.account.manageHint' | transloco" (click)="manage()">
          {{ 'platform.account.manage' | transloco }}<erp-icon class="flip" name="right" [size]="16" />
        </button>
      }
    </erp-page-header>
    <erp-problem-note [problem]="manageError()" />

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!tenant()) {
      <erp-card><erp-skeleton [lines]="5" height="28px" /></erp-card>
    } @else {
      <section class="kpis">
        @for (k of limitKinds; track k) {
          <div [class.bad]="atLimit(k)">
            <b>{{ (tenant()!.usage[k] ?? 0) + ' / ' + (tenant()!.plan?.limits?.[k] ?? '∞') }}</b>
            <span>{{ 'platform.plan.' + k | transloco }}</span>
          </div>
        }
      </section>
      @if (tenant()!.status === 'suspended') {
        <div class="note note-warning stop" role="status">
          <strong>{{ 'platform.plan.suspended' | transloco }}</strong>
          <span>{{ tenant()!.status_reason }}</span>
        </div>
      }
      <div class="cols">
        <div class="doc-stack">
          <erp-problem-note [problem]="modulesError()" />
          @for (c of companies(); track c.id) {
            <erp-card [title]="c.code + ' · ' + c.name" [subtitle]="about(c)" [flush]="true">
              <span card-actions class="count">{{ 'platform.account.modulesOn' | transloco: { on: pickableOf(c).length, all: moduleCount } }}</span>
              <erp-module-picker
                [value]="shownModules(c)"
                [allowed]="allowed()"
                [disabled]="modulesSaving() !== null"
                [legend]="'platform.account.modulesOf' | transloco: { name: c.name }"
                (flipped)="flip(c, $event.key, $event.on)"
              />
            </erp-card>
          } @empty {
            <erp-card><p class="muted">{{ 'platform.account.noCompanies' | transloco }}</p></erp-card>
          }
        </div>

        <div class="doc-stack">
          <erp-card [title]="'platform.plan.label' | transloco">
            <erp-problem-note [problem]="planError()" />
            <p class="plan">{{ tenant()!.plan?.name ?? ('platform.plan.none' | transloco) }}</p>
            @if (tenant()!.plan?.description; as d) {
              <p class="muted">{{ d }}</p>
            }
            <div class="stack">
              <erp-form-field [label]="'platform.plan.change' | transloco">
                <erp-select [options]="planOptions()" [value]="planDraft()" (valueChange)="planDraft.set($event ?? '')" [ariaLabel]="'platform.plan.change' | transloco" />
              </erp-form-field>
              <button erp-button type="button" [loading]="planSaving()" [disabled]="planDraft() === (tenant()!.plan?.code ?? '')" (click)="savePlan()">{{ 'platform.plan.save' | transloco }}</button>
            </div>
          </erp-card>

          <erp-card [title]="'platform.account.owners' | transloco" [flush]="true">
            <ul class="rows">
              @for (e of tenant()!.owner_emails; track e) {
                <li><erp-icon name="user" [size]="16" /><span class="mail">{{ e }}</span></li>
              } @empty {
                <li class="muted">{{ 'platform.account.noOwners' | transloco }}</li>
              }
              <li class="muted">{{ 'platform.account.signInHint' | transloco: { slug: tenant()!.slug } }}</li>
            </ul>
          </erp-card>

          <erp-card [title]="'platform.plan.status' | transloco">
            @if (tenant()!.status === 'suspended') {
              <button erp-button variant="primary" type="button" [loading]="statusSaving()" (click)="setStatus('active')">{{ 'platform.plan.reactivate' | transloco }}</button>
            } @else {
              <div class="stack">
                <erp-form-field [label]="'platform.plan.reason' | transloco" [hint]="'platform.plan.reasonHint' | transloco">
                  <erp-input [value]="reason()" (valueChange)="reason.set($event)" [ariaLabel]="'platform.plan.reason' | transloco" />
                </erp-form-field>
                <button erp-button variant="danger" type="button" [loading]="statusSaving()" [disabled]="!reason().trim()" (click)="setStatus('suspended')">{{ 'platform.plan.suspend' | transloco }}</button>
              </div>
            }
          </erp-card>
        </div>
      </div>
    }

    <erp-dialog [visible]="!!offer()" (visibleChange)="$event || cancelOff()" [title]="offer() ? ('platform.account.offTitle' | transloco: { module: moduleName(offer()!.key) }) : ''" width="460px">
      <p class="ask">{{ 'platform.account.offText' | transloco: { name: offer()?.company?.name ?? '' } }}</p>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="cancelOff()">{{ 'platform.cancel' | transloco }}</button>
        <button erp-button variant="danger" type="button" (click)="confirmOff()">{{ 'platform.account.offYes' | transloco }}</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog [visible]="adding()" (visibleChange)="adding.set($event)" [side]="true" width="min(680px, 100vw)" [title]="tenant() ? ('platform.account.addTitle' | transloco: { slug: tenant()!.slug }) : ''">
      @if (adding()) {
        <form id="add-company" class="add" (submit)="$event.preventDefault(); addCompany()" novalidate>
          <erp-problem-note [problem]="addError()" />
          <div class="doc-head">
            <erp-form-field [label]="'platform.form.companyName' | transloco" [required]="true" [error]="addErrors()['name']">
              <erp-input [value]="form().name" (valueChange)="setField('name', $event)" [invalid]="!!addErrors()['name']" [ariaLabel]="'platform.form.companyName' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'platform.account.code' | transloco" [required]="true" [hint]="'platform.account.codeHint' | transloco" [error]="addErrors()['code']">
              <erp-input [value]="form().code" (valueChange)="setField('code', $event)" [invalid]="!!addErrors()['code']" [ariaLabel]="'platform.account.code' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'platform.form.currency' | transloco" [required]="true" [hint]="'platform.form.currencyHint' | transloco" [error]="addErrors()['base_currency']">
              <erp-input [value]="form().base_currency" (valueChange)="setField('base_currency', $event)" [invalid]="!!addErrors()['base_currency']" [ariaLabel]="'platform.form.currency' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'platform.form.timezone' | transloco" [required]="true" [error]="addErrors()['timezone']">
              <erp-select [options]="zones()" [value]="form().timezone" (valueChange)="setField('timezone', $event ?? '')" [ariaLabel]="'platform.form.timezone' | transloco" />
            </erp-form-field>
          </div>
          <h2>{{ 'platform.type.title' | transloco }}</h2>
          @if (addErrors()['industry_template']; as e) {
            <p class="field-error" role="alert">{{ e }}</p>
          }
          <erp-business-type-picker [types]="templates()" [value]="form().industry_template" (valueChange)="pickTemplate($event)" />
          <h2>{{ 'platform.form.cardModules' | transloco }}</h2>
          <p class="muted lead">{{ 'platform.form.modulesHint' | transloco }}</p>
          @if (addErrors()['modules']; as e) {
            <p class="field-error" role="alert">{{ e }}</p>
          }
          <erp-module-picker [value]="form().modules" [allowed]="allowed()" (valueChange)="setField('modules', $event)" [legend]="'platform.form.cardModules' | transloco" />
        </form>
      }
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="adding.set(false)">{{ 'platform.cancel' | transloco }}</button>
        <button erp-button variant="primary" type="submit" form="add-company" [loading]="addSaving()">{{ 'platform.account.addSave' | transloco }}</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .add h2 {
      margin: var(--sp-5, 24px) 0 var(--sp-2);
      font-size: 15px;
    }
    .cols {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 340px;
      gap: var(--sp-4);
      align-items: start;
    }
    .stop {
      margin-bottom: var(--sp-4);
    }
    .count {
      color: var(--text-muted);
    }
    .plan {
      margin: 0;
      font-size: 17px;
      font-weight: 600;
    }
    .plan + .muted {
      margin: 2px 0 0;
    }
    .stack {
      display: grid;
      gap: var(--sp-3);
    }
    .plan ~ .stack {
      margin-top: var(--sp-4);
    }
    .mail {
      font-weight: 550;
      overflow-wrap: anywhere;
    }
    .add {
      display: grid;
      gap: var(--sp-4);
    }
    .lead,
    .ask {
      margin: 0;
    }
    .field-error {
      margin: 0;
      color: var(--danger);
    }
    @media (max-width: 1100px) {
      .cols {
        grid-template-columns: minmax(0, 1fr);
      }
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

  protected readonly moduleCount = PICKABLE_MODULES.length;
  protected readonly statusTone = STATUS_TONE;
  /** The company whose modules are being saved, with the wanted list shown meanwhile. */
  protected readonly modulesSaving = signal<{ id: string; modules: string[] } | null>(null);
  /** A module about to be switched off, waiting for the answer. */
  protected readonly offer = signal<{ company: PlatformCompany; key: string } | null>(null);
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
    return tn ? this.t()('platform.account.subtitle', { slug: tn.slug, date: tn.created_at.slice(0, 10) }) : '';
  });
  protected readonly zones = computed(() => timeZones(this.form().timezone).map((z) => ({ value: z, label: z })));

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
    const allowed = this.allowed();
    this.setField('industry_template', code);
    this.setField('modules', modulesFor(tpl).filter((k) => !allowed || allowed.includes(k)));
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

  // ---- modules: each switch saves at once ----

  /** The plan's modules, or null when every module may be switched on. */
  protected readonly allowed = computed(() => {
    const list = this.tenant()?.plan?.modules;
    return list?.length ? list : null;
  });

  protected about(c: PlatformCompany): string {
    return [c.base_currency, c.timezone, c.industry_template].filter(Boolean).join(' · ');
  }

  protected moduleName(key: string): string {
    return this.t()(`platform.modules.${key}`);
  }

  /** What the switches show: the wanted list while a save runs or a question is open, else the server's. */
  protected shownModules(c: PlatformCompany): string[] {
    const saving = this.modulesSaving();
    if (saving?.id === c.id) return saving.modules;
    const offer = this.offer();
    const on = pickable(c.modules);
    return offer?.company.id === c.id ? switchModule(on, offer.key, false) : on;
  }

  protected flip(c: PlatformCompany, key: string, on: boolean): void {
    if (on) this.saveModules(c, switchModule(c.modules, key, true));
    else this.offer.set({ company: c, key });
  }

  protected cancelOff(): void {
    this.offer.set(null);
  }

  protected confirmOff(): void {
    const o = this.offer();
    this.offer.set(null);
    if (o) this.saveModules(o.company, switchModule(o.company.modules, o.key, false));
  }

  private saveModules(c: PlatformCompany, modules: string[]): void {
    if (this.modulesSaving()) return;
    this.modulesSaving.set({ id: c.id, modules: pickable(modules) });
    this.modulesError.set(null);
    this.api.setModules(this.id(), c.id, modules, c.version).subscribe({
      next: (saved) => {
        this.modulesSaving.set(null);
        this.companies.update((list) => list.map((x) => (x.id === saved.id ? saved : x)));
        this.toast.success(this.t()('platform.account.modulesSaved', { name: saved.name }));
        if (saved.added_roles?.length) this.toast.success(this.t()('platform.account.rolesAdded', { roles: saved.added_roles.join(', ') }));
      },
      error: (e: unknown) => {
        this.modulesError.set(toProblem(e));
        this.modulesSaving.set(null);
        // Someone else changed the company meanwhile: show what it has now.
        this.api.companies(this.id()).subscribe({ next: (list) => this.companies.set(list), error: () => undefined });
      },
    });
  }
}
