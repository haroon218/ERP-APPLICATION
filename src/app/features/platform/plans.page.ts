import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { BadgeComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { LIMIT_KINDS, Plan, PlatformApi, pickable } from './platform.api';

/** The subscription plans side by side: how much an account may have and which modules it may use. */
@Component({
  selector: 'erp-platform-plans-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, BadgeComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    <erp-page-header [title]="'platform.plans.title' | transloco" [subtitle]="'platform.plans.subtitle' | transloco" />
    @if (error(); as e) {
      <erp-error-state [problem]="e" (retry)="load()" />
    } @else if (plans(); as list) {
      <div class="grid">
        @for (p of list; track p.id) {
          <erp-card [title]="p.name" [subtitle]="p.description">
            <dl>
              @for (k of kinds; track k) {
                <div>
                  <dt>{{ 'platform.plan.' + k | transloco }}</dt>
                  <dd>{{ k in p.limits ? p.limits[k] : ('platform.plans.noLimit' | transloco) }}</dd>
                </div>
              }
            </dl>
            <h3>{{ 'platform.plans.modules' | transloco }}</h3>
            <div class="mods">
              @for (m of modules(p); track m) {
                <erp-badge>{{ 'platform.modules.' + m | transloco }}</erp-badge>
              } @empty {
                <erp-badge tone="brand">{{ 'platform.plans.allModules' | transloco }}</erp-badge>
              }
            </div>
          </erp-card>
        } @empty {
          <erp-card><erp-empty-state [title]="'platform.plans.empty' | transloco" /></erp-card>
        }
      </div>
    } @else {
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    }
  `,
  styles: `
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr));
      gap: var(--sp-4);
      align-items: start;
    }
    dl {
      margin: 0;
    }
    dl div {
      display: flex;
      justify-content: space-between;
      padding: 7px 0;
      border-bottom: 1px solid var(--border);
    }
    dt {
      color: var(--text-muted);
    }
    dd {
      margin: 0;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    h3 {
      margin: var(--sp-4) 0 var(--sp-2);
      font-size: 13px;
      font-weight: 600;
    }
    .mods {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
  `,
})
export class PlatformPlansPage {
  private readonly api = inject(PlatformApi);
  protected readonly kinds = LIMIT_KINDS;
  protected readonly plans = signal<Plan[] | null>(null);
  protected readonly error = signal<ProblemDetails | null>(null);

  constructor() {
    this.load();
  }

  protected modules(p: Plan): string[] {
    return pickable(p.modules);
  }

  protected load(): void {
    this.error.set(null);
    this.api.plans().subscribe({ next: (list) => this.plans.set(list), error: (e: unknown) => this.error.set(toProblem(e)) });
  }
}
