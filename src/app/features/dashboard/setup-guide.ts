import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { ApiClient } from '../../core/http/api-client';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ButtonComponent, CardComponent, IconComponent } from '../../shared/ui';

/** GET /company/setup: the first steps of a new company, by the modules it has (ADR-0057). */
export interface CompanySetup {
  items: { key: string; done: boolean }[];
  done: number;
}

/** Where each step is done and who can do it. */
const STEPS: Record<string, { route: string; permission: string }> = {
  company: { route: '/settings/companies', permission: 'core.company.edit' },
  items: { route: '/items/new', permission: 'inventory.item.create' },
  recipes: { route: '/make/recipes', permission: 'mfg.bom.view' },
  stock: { route: '/purchase/quick', permission: 'purchase.quick_purchase.create' },
  till: { route: '/pos', permission: 'pos.shift.open' },
  bins: { route: '/wms/locations', permission: 'wms.bin.create' },
  work_order: { route: '/make/work-orders', permission: 'mfg.work_order.view' },
  project: { route: '/projects', permission: 'projects.project.create' },
  employees: { route: '/people/employees', permission: 'hr.employee.create' },
  payroll: { route: '/payroll/runs', permission: 'payroll.run.view' },
  assets: { route: '/accounts/assets', permission: 'acct.fixed_asset.create' },
  sale: { route: '/sales/quick', permission: 'sales.quick_sale.post' },
};
const HIDDEN_KEY = 'erp.setup.hidden.';

/** The first steps of a new company, in order, until they are done or the owner hides them. */
@Component({
  selector: 'erp-setup-guide',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, ButtonComponent, CardComponent, IconComponent],
  template: `
    @if (steps(); as list) {
      <erp-card [title]="'setup.title' | transloco" [subtitle]="'setup.progress' | transloco: { done: done(), all: list.length }" [flush]="true">
        <button card-actions erp-button size="sm" variant="ghost" type="button" (click)="hide()">{{ 'setup.hide' | transloco }}</button>
        <ol>
          @for (s of list; track s.key) {
            <li [class.done]="s.done">
              <span class="mark" aria-hidden="true"><erp-icon [name]="s.done ? 'check' : 'right'" [class.flip]="!s.done" [size]="14" /></span>
              <span class="txt">
                <b>{{ s.text | transloco }}</b>
                @if (s.done) {
                  <small>{{ 'setup.isDone' | transloco }}</small>
                } @else {
                  <small>{{ s.text + 'Hint' | transloco }}</small>
                }
              </span>
              @if (!s.done) {
                <a erp-button size="sm" [variant]="s.key === next() ? 'primary' : 'secondary'" [routerLink]="s.route" [queryParams]="s.query" [attr.data-step]="s.key">{{ 'setup.go' | transloco }}</a>
              }
            </li>
          }
        </ol>
      </erp-card>
    }
  `,
  styles: `
    erp-card {
      display: block;
      margin-block-end: var(--sp-4);
    }
    ol {
      margin: 0;
      padding: 0;
      list-style: none;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr));
      gap: 1px;
      overflow: hidden;
    }
    li {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 12px 16px;
      box-shadow: 0 0 0 1px var(--border);
    }
    .mark {
      display: grid;
      place-items: center;
      flex: none;
      width: 26px;
      height: 26px;
      border-radius: 50%;
      background: var(--brand-50);
      color: var(--brand-500);
    }
    .done .mark {
      background: var(--success-bg);
      color: var(--success);
    }
    .txt {
      flex: 1;
      min-width: 0;
    }
    b {
      display: block;
      font-weight: 600;
    }
    .done b {
      font-weight: 500;
      color: var(--text-muted);
    }
    small {
      display: block;
      font-size: 12.5px;
      color: var(--text-muted);
    }
  `,
})
export class SetupGuideComponent {
  private readonly api = inject(ApiClient);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  private readonly setup = signal<CompanySetup | null>(null);
  private readonly hidden = signal(false);

  /** The steps this person can do; null when there is nothing (left) to show. */
  protected readonly steps = computed(() => {
    const s = this.setup();
    if (!s || this.hidden()) return null;
    const food = this.ctx.industry() === 'restaurant';
    const list = s.items
      .filter((i) => STEPS[i.key] && this.auth.can(STEPS[i.key].permission) && !(food && i.key === 'sale'))
      .map((i) => ({ ...i, route: STEPS[i.key].route, text: `setup.${food && i.key === 'items' ? 'menu' : i.key}`, query: food && i.key === 'items' ? { kind: 'combo' } : null }));
    return list.some((i) => !i.done) ? list : null;
  });
  protected readonly done = computed(() => this.steps()?.filter((s) => s.done).length ?? 0);
  protected readonly next = computed(() => this.steps()?.find((s) => !s.done)?.key);

  constructor() {
    effect(() => {
      const id = this.ctx.companyId();
      if (!id) return;
      untracked(() => {
        this.setup.set(null);
        this.hidden.set(localStorage.getItem(HIDDEN_KEY + id) === '1');
        if (this.auth.can('core.company.view')) {
          this.api.get<CompanySetup>('/company/setup', undefined, { silent: true }).subscribe({ next: (s) => this.setup.set(s), error: () => undefined });
        }
      });
    });
  }

  protected hide(): void {
    localStorage.setItem(HIDDEN_KEY + this.ctx.companyId(), '1');
    this.hidden.set(true);
  }
}
