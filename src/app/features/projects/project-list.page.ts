import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, InputComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { LINKS } from '../reports/link-style';
import { Project, ProjectsApi, billedPct, budgetUsed, projectSums } from './projects.api';

/** Projects (X11, ADR-0056): every project with what it has billed, cost and made. */
@Component({
  selector: 'erp-project-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, InputComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Projects" subtitle="Jobs and sites: budget, costs, bills to the customer and profit">
      @if (canReport) {<a erp-button [routerLink]="['/reports']" [queryParams]="{ report: 'projects.profit' }">Project profit</a>}
      @if (canCreate) {<a erp-button variant="primary" data-new-project [routerLink]="['/projects/new']">New project</a>}
    </erp-page-header>
    @if (rows().length) {
      @let s = sums();
      <div class="kpis">
        <div><b>{{ s.contract | money }}</b><span>Contracts</span></div>
        <div><b>{{ s.billed | money }}</b><span>Billed</span></div>
        <div><b>{{ s.cost | money }}</b><span>Cost so far</span></div>
        <div [class.bad]="negative(s.profit)"><b>{{ s.profit | money }}</b><span>Profit so far</span></div>
        @if (s.over) {<div class="bad"><b>{{ s.over }}</b><span>Over budget</span></div>} @else {<div><b>{{ s.held | money }}</b><span>Held back by customers</span></div>}
      </div>
    }
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="q" placeholder="Code, project or customer" ariaLabel="Search projects" />
        <div class="seg" role="group" aria-label="Status">
          @for (o of statuses; track o.value) {<button type="button" [attr.aria-pressed]="status() === o.value" (click)="status.set(o.value)">{{ o.label }}</button>}
        </div>
      </div>
      @if (list.error(); as p) {
        <erp-error-state [problem]="p" (retry)="load()" />
      } @else if (!list.data()) {
        <div class="pad"><erp-skeleton [lines]="4" height="28px" /></div>
      } @else if (!rows().length) {
        <erp-empty-state [title]="q() || status() ? 'No project in this view' : 'No projects yet'" message="A project collects the materials, labour, subcontractors and bills of one job, and shows what it makes.">
          @if (canCreate && !q()) {<a erp-button routerLink="/projects/new">New project</a>}
        </erp-empty-state>
      } @else {
        <div class="wide">
          <table class="erp-table" aria-label="Projects">
            <thead><tr><th>Project</th><th>Customer</th><th>Ends</th><th class="num">Contract</th><th class="num">Billed</th><th class="num">Cost</th><th>Budget used</th><th class="num">Profit</th><th>Status</th></tr></thead>
            <tbody>
              @for (p of rows(); track p.id) {
                <tr class="go" (click)="open(p)">
                  <td><a [routerLink]="['/projects', p.id]" [attr.data-project]="p.code">{{ p.name }}</a><small class="muted">{{ p.code }}</small></td>
                  <td>{{ p.customer_name || '—' }}</td>
                  <td [class.late]="late(p)">{{ day(p.end_date) || '—' }}</td>
                  <td class="num">{{ p.contract_value | money }}</td>
                  <td class="num">{{ p.totals.billed | money }}@if (billed(p) !== null) {<small class="muted">{{ billed(p) }}%</small>}</td>
                  <td class="num">{{ p.totals.cost | money }}</td>
                  <td>@if (used(p); as u) {<span class="bar" [class.over]="u > 100"><i [style.width.%]="u > 100 ? 100 : u"></i></span>{{ u }}%} @else {<span class="muted">{{ used(p) === null ? 'No budget' : '0%' }}</span>}</td>
                  <td class="num" [class.late]="negative(p.totals.profit)">{{ p.totals.profit | money }}</td>
                  <td><erp-badge [tone]="p.status === 'open' ? 'success' : 'neutral'">{{ p.status === 'open' ? 'Open' : 'Closed' }}</erp-badge></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </erp-card>
  `,
  styles: [LINKS, `
    .pad { padding: 12px 18px; }
    .wide { overflow-x: auto; }
    .go { cursor: pointer; }
    td { white-space: nowrap; }
    td a + small.muted { margin: 0; }
    td small { display: block; font-size: 12px; }
    .late { color: var(--danger); }
    .bar { display: inline-block; width: 70px; height: 6px; margin-inline-end: 8px; border-radius: 3px; background: var(--border); vertical-align: middle; overflow: hidden; }
    .bar i { display: block; height: 100%; background: var(--brand-500); }
    .bar.over i { background: var(--danger); }
  `],
})
export class ProjectListPage {
  private readonly api = inject(ProjectsApi);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  protected readonly canCreate = this.auth.can('projects.project.create');
  protected readonly canReport = this.auth.can('reports.projects.view');
  protected readonly statuses = [
    { value: '', label: 'All' },
    { value: 'open', label: 'Open' },
    { value: 'closed', label: 'Closed' },
  ];
  protected readonly status = signal('');
  protected readonly q = signal('');
  protected readonly list = loadState<Project[]>();
  protected readonly rows = computed(() => {
    const q = this.q().trim().toLowerCase();
    return (this.list.data() ?? []).filter((p) => !q || `${p.code} ${p.name} ${p.customer_name}`.toLowerCase().includes(q));
  });
  protected readonly sums = computed(() => projectSums(this.rows()));
  protected readonly used = budgetUsed;
  protected readonly billed = billedPct;
  protected readonly day = dateOnly;

  constructor() {
    effect(() => {
      this.status();
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.list.run(this.api.list(this.status()));
  }

  protected open(p: Project): void {
    void this.router.navigate(['/projects', p.id]);
  }

  protected negative(v: string): boolean {
    return dec(v || '0').lt(0);
  }

  protected late(p: Project): boolean {
    return p.status === 'open' && !!p.end_date && dateOnly(p.end_date) < today();
  }
}
