import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { BadgeComponent, ButtonComponent, CardComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { Project, ProjectsApi } from './projects.api';

/** Projects (X11, ADR-0056): every project with what it has billed, cost and made. */
@Component({
  selector: 'erp-project-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BadgeComponent, ButtonComponent, CardComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Projects" subtitle="Jobs and sites: budget, costs, bills to the customer and profit.">
      @if (canReport) {<a erp-button [routerLink]="['/reports']" [queryParams]="{ report: 'projects.profit' }">Project profit</a>}
      @if (canCreate) {<a erp-button variant="primary" data-new-project [routerLink]="['/projects/new']">New project</a>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar"><erp-select [options]="statuses" [value]="status()" (valueChange)="status.set($event ?? '')" ariaLabel="Status" /></div>
      @if (error(); as p) {<p class="err" role="alert">{{ p.detail || p.title }}</p>}
      <table class="erp-table" aria-label="Projects">
        <thead><tr><th>Code</th><th>Project</th><th>Customer</th><th class="num">Contract</th><th class="num">Billed</th><th class="num">Cost</th><th class="num">Profit</th><th>Status</th></tr></thead>
        <tbody>
          @for (p of rows(); track p.id) {
            <tr>
              <td><a [routerLink]="['/projects', p.id]" [attr.data-project]="p.code">{{ p.code }}</a></td>
              <td>{{ p.name }}</td>
              <td>{{ p.customer_name }}</td>
              <td class="num">{{ money(p.contract_value) }}</td>
              <td class="num">{{ money(p.totals.billed) }}</td>
              <td class="num">{{ money(p.totals.cost) }}</td>
              <td class="num">{{ money(p.totals.profit) }}</td>
              <td><erp-badge [tone]="p.status === 'open' ? 'success' : 'neutral'">{{ p.status === 'open' ? 'Open' : 'Closed' }}</erp-badge></td>
            </tr>
          } @empty {
            <tr><td colspan="8" class="muted">No projects yet. A project collects the materials, labour, subcontractors and bills of one job.</td></tr>
          }
        </tbody>
      </table>
    </erp-card>
  `,
  styles: `
    .bar { max-width: 260px; padding: var(--sp-3); }
    .err { color: var(--danger); margin: var(--sp-2) var(--sp-3); }
  `,
})
export class ProjectListPage {
  private readonly api = inject(ProjectsApi);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('projects.project.create');
  protected readonly canReport = this.auth.can('reports.projects.view');
  protected readonly statuses = [
    { value: '', label: 'All' },
    { value: 'open', label: 'Open' },
    { value: 'closed', label: 'Closed' },
  ];
  protected readonly status = signal('');
  protected readonly rows = signal<Project[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);

  constructor() {
    effect(() => {
      const status = this.status();
      if (this.ctx.companyId())
        untracked(() => {
          this.error.set(null);
          this.api.list(status).subscribe({ next: (r) => this.rows.set(r), error: (e: unknown) => this.error.set(toProblem(e)) });
        });
    });
  }

  protected money(v: string): string {
    return formatMoney(v);
  }
}
