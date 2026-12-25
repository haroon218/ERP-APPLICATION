import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ButtonComponent, EmptyStateComponent, IconComponent, IconName, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { packFor } from './report-packs';
import { ReportInfo, ReportsApi, SavedView, findReports, groupCatalog } from './reports.api';

/** Every report the person may open: the ones their kind of business uses first, saved views, then all by area. */
@Component({
  selector: 'erp-report-library',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, EmptyStateComponent, IconComponent, InputComponent, PageHeaderComponent],
  template: `
    <erp-page-header title="Reports" [subtitle]="'Choose a report · ' + catalog().length + ' you may open'">
      @if (canGroup) {
        <a erp-button routerLink="/reports/companies">Group reports</a>
      }
      @if (canSchedule) {
        <a erp-button routerLink="/reports/schedules">Scheduled reports</a>
      }
    </erp-page-header>

    <div class="find"><erp-input type="search" [(value)]="q" placeholder="Find a report: stock, overdue, by customer…" ariaLabel="Find a report" /></div>

    @if (!q().trim()) {
      @if (pack().length) {
        <h2>For your business</h2>
        <div class="tiles">
          @for (r of pack(); track r.id) {
            <a class="tile" [routerLink]="['/reports']" [queryParams]="{ report: r.id }" (click)="chosen.emit(r)">
              <erp-icon [name]="icon(r.id)" [size]="18" />
              <span>{{ r.title }}</span>
            </a>
          }
        </div>
      }
      @if (views().length) {
        <h2>Saved views</h2>
        <div class="tiles">
          @for (v of views(); track v.id) {
            <a class="tile" [routerLink]="['/reports']" [queryParams]="{ report: v.report_id, view: v.id }">
              <erp-icon name="bookmark" [size]="18" />
              <span>{{ v.name }}<small>{{ titleOf(v) }}{{ v.is_shared ? ' · shared' : '' }}</small></span>
            </a>
          }
        </div>
      }
      <h2>All reports</h2>
    }
    @if (!catalog().length) {
      <erp-empty-state title="No reports" message="Ask an administrator for a reports permission." />
    } @else if (!groups().length) {
      <erp-empty-state title="No report found" message="Try another word, such as sales, stock or vendor." />
    }
    <div class="groups">
      @for (g of groups(); track g.label) {
        <section>
          <h3>{{ g.label }}</h3>
          <ul>
            @for (r of g.reports; track r.id) {
              <li><a [routerLink]="['/reports']" [queryParams]="{ report: r.id }" (click)="chosen.emit(r)">{{ r.title }}</a></li>
            }
          </ul>
        </section>
      }
    </div>
  `,
  styles: `
    .find {
      max-width: 440px;
    }
    h2 {
      margin: var(--sp-5) 0 var(--sp-3);
      font-size: 15px;
      font-weight: 600;
    }
    .tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
      gap: var(--sp-3);
    }
    .tile {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 52px;
      padding: 8px 14px;
      border: 1px solid var(--border);
      border-radius: var(--r-md);
      background: var(--surface);
      color: var(--text);
      font-weight: 500;
      text-decoration: none;
    }
    .tile:hover {
      border-color: var(--brand-500);
    }
    .tile erp-icon {
      color: var(--brand-500);
    }
    small {
      display: block;
      color: var(--text-muted);
      font-size: 12px;
      font-weight: 400;
    }
    .groups {
      columns: 3 280px;
      column-gap: var(--sp-4);
      margin-block-start: var(--sp-3);
    }
    section {
      break-inside: avoid;
      margin-block-end: var(--sp-4);
      padding: 12px 8px 8px;
      border: 1px solid var(--border);
      border-radius: var(--r-md);
      background: var(--surface);
    }
    h3 {
      margin: 0 8px 6px;
      font-size: 14px;
      font-weight: 600;
    }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li a {
      display: block;
      padding: 6px 8px;
      border-radius: var(--r-sm, 6px);
      color: var(--text);
      text-decoration: none;
    }
    li a:hover {
      background: var(--surface-2);
      color: var(--brand-500);
    }
  `,
})
export class ReportLibraryComponent {
  private readonly api = inject(ReportsApi);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  protected readonly canGroup = this.auth.can('reports.consolidated.view');
  protected readonly canSchedule = this.auth.can('reports.schedule');
  readonly catalog = input<ReportInfo[]>([]);
  readonly chosen = output<ReportInfo>();
  protected readonly q = signal('');
  protected readonly pack = computed(() => packFor(this.ctx.industry(), this.catalog()));
  protected readonly groups = computed(() => groupCatalog(findReports(this.catalog(), this.q())));
  private readonly allViews = toSignal(this.api.views().pipe(catchError(() => of([] as SavedView[]))), { initialValue: [] as SavedView[] });
  protected readonly views = computed(() => this.allViews().filter((v) => this.catalog().some((r) => r.id === v.report_id)));

  protected titleOf(v: SavedView): string {
    return this.catalog().find((r) => r.id === v.report_id)?.title ?? '';
  }

  protected icon(id: string): IconName {
    const k = id.split('.')[0];
    const icons: Record<string, IconName> = { stock: 'box', inventory: 'box', acct: 'book', credit: 'card', pos: 'till', mfg: 'factory', projects: 'flag', purchase: 'truck', purchases: 'truck' };
    return icons[k] ?? 'chart';
  }
}
