import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { Observable } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, FormActionsComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent } from '../../shared/ui';

/** GET/PUT /company/modules: what is on, and what the account's plan allows (S2, ADR-0045). */
export interface CompanyModules {
  modules: string[];
  allowed: string[];
  all: string[];
  plan: string;
  version: number;
  /** Job roles the change added (S3, ADR-0046). */
  added_roles?: string[];
}

/** Quick flows are always on; the API ignores them in a modules list. */
export const ALWAYS_ON = 'quick_flows';

/** The list to send after a box is ticked or cleared, in the order of `all`. */
export function toggled(all: string[], on: string[], key: string, checked: boolean): string[] {
  const set = new Set(on);
  if (checked) set.add(key);
  else set.delete(key);
  return all.filter((k) => k !== ALWAYS_ON && set.has(k));
}

/**
 * Settings → Modules (S2, ADR-0045): the company admin switches this company's modules on and off. Modules outside
 * the account's plan stay greyed out; the super admin changes the plan in the console. Switching a module off
 * hides its screens and refuses its requests; no data is removed.
 */
@Component({
  selector: 'erp-modules-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent, CardComponent, FormActionsComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent],
  template: `
    <erp-page-header [title]="'settings.modules.title' | transloco" [subtitle]="'settings.modules.subtitle' | transloco" />
    <div class="doc-stack">
      <erp-problem-note [problem]="error()" />
      @if (data(); as d) {
        <erp-card [title]="d.plan ? ('settings.modules.plan' | transloco: { plan: d.plan }) : ('settings.modules.noPlan' | transloco)">
          <div class="grid" role="group" [attr.aria-label]="'settings.modules.title' | transloco">
            @for (k of d.all; track k) {
              <div class="mod" [class.off]="!allowed(k)">
                <span class="txt">
                  <strong [id]="'mod-' + k">{{ 'settings.modules.names.' + k | transloco }}</strong>
                  @if (k === always) {
                    <span class="muted">{{ 'settings.modules.alwaysOn' | transloco }}</span>
                  } @else if (!allowed(k)) {
                    <span class="muted">{{ 'settings.modules.notInPlan' | transloco }}</span>
                  }
                </span>
                <button class="sw" type="button" role="switch" [attr.data-module]="k" [attr.aria-labelledby]="'mod-' + k" [attr.aria-checked]="isOn(k)" [disabled]="k === always || !allowed(k) || saving()" (click)="toggle(k, !isOn(k))"><i></i></button>
              </div>
            }
          </div>
          <p class="muted hint">{{ 'settings.modules.hint' | transloco }}</p>
        </erp-card>
        <erp-form-actions>
          <button erp-button type="button" [disabled]="!dirty() || saving()" (click)="reset()">{{ 'settings.modules.undo' | transloco }}</button>
          <button erp-button variant="primary" type="button" [loading]="saving()" [disabled]="!dirty()" (click)="save()">{{ 'settings.modules.save' | transloco }}</button>
        </erp-form-actions>
      } @else if (!error()) {
        <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
      }
    </div>
  `,
  styles: `
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
      gap: var(--sp-3);
    }
    .mod {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--sp-3);
      min-block-size: 56px;
      padding: var(--sp-2) var(--sp-3);
      border: 1px solid var(--border);
      border-radius: var(--r-md);
    }
    .off {
      background: var(--surface-2);
    }
    .txt {
      display: grid;
    }
    .txt strong {
      font-weight: 550;
    }
    .txt .muted {
      font-size: 12px;
    }
    .hint {
      margin: var(--sp-4) 0 0;
    }
  `,
})
export class ModulesPage {
  private readonly api = inject(ApiClient);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('settings');

  protected readonly always = ALWAYS_ON;
  protected readonly data = signal<CompanyModules | null>(null);
  protected readonly draft = signal<string[]>([]);
  protected readonly saving = signal(false);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly dirty = computed(() => {
    const d = this.data();
    return !!d && this.draft().join() !== d.modules.filter((k) => k !== ALWAYS_ON).join();
  });

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected isOn(key: string): boolean {
    return key === ALWAYS_ON || this.draft().includes(key);
  }

  protected allowed(key: string): boolean {
    return this.data()?.allowed.includes(key) ?? false;
  }

  protected toggle(key: string, checked: boolean): void {
    const d = this.data();
    if (d) this.draft.set(toggled(d.all, this.draft(), key, checked));
  }

  protected reset(): void {
    const d = this.data();
    if (d) this.draft.set(toggled(d.all, d.modules, ALWAYS_ON, false));
  }

  protected save(): void {
    const d = this.data();
    if (!d || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.put({ modules: this.draft(), version: d.version }).subscribe({
      next: (m) => {
        this.saving.set(false);
        this.apply(m);
        this.toast.success(
          m.added_roles?.length
            ? this.t()('settings.modules.savedRoles', { roles: m.added_roles.join(', ') })
            : this.t()('settings.modules.saved'),
        );
        // The menu follows the modules: load the permissions again.
        this.auth.loadMe().subscribe({ error: () => undefined });
      },
      error: (e: unknown) => {
        this.saving.set(false);
        this.error.set(toProblem(e));
      },
    });
  }

  private load(): void {
    this.error.set(null);
    this.api.get<CompanyModules>('/company/modules', undefined, { silent: true }).subscribe({
      next: (m) => this.apply(m),
      error: (e: unknown) => this.error.set(toProblem(e)),
    });
  }

  private apply(m: CompanyModules): void {
    this.data.set(m);
    this.draft.set(toggled(m.all, m.modules, ALWAYS_ON, false));
  }

  private put(body: { modules: string[]; version: number }): Observable<CompanyModules> {
    return this.api.put<CompanyModules>('/company/modules', body, { silent: true });
  }
}
