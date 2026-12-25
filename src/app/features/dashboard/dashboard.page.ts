import { SetupGuideComponent } from './setup-guide';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthStore } from '../../core/auth/auth.store';
import { REPORT_PERMISSIONS } from '../../core/auth/report-permissions';
import { ContextStore } from '../../core/context/context.store';
import { navForTrade, navItemKey, visibleNav } from '../../core/layout/nav';
import { screenIcon } from '../../core/layout/nav-icons';
import { ButtonComponent, CardComponent, IconComponent, PageHeaderComponent } from '../../shared/ui';
import { loadState } from '../../shared/util/load';
import { packFor } from '../reports/report-packs';
import { ReportInfo, ReportsApi } from '../reports/reports.api';
import { DashboardView, viewsFor } from './dashboard.api';
import { ModulePanelsComponent } from './module-panels';
import { OwnerViewComponent } from './owner-view';
import { AccountantViewComponent, CashierViewComponent, StoreViewComponent } from './role-views';

const VIEW_KEY = 'erp.home.view';

function monthRange(offset: number): { from: string; to: string; label: string } {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  const iso = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { from: iso(first), to: iso(last), label: first.toLocaleString(undefined, { month: 'long', year: 'numeric' }) };
}

/**
 * Home. Each person gets the dashboard of their work (owner, accounts, store, till: the permission
 * decides) and what waits in the modules their company uses. Somebody with no dashboard gets the
 * screens they may open.
 */
@Component({
  selector: 'erp-dashboard-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SetupGuideComponent, 
    RouterLink,
    TranslocoPipe,
    ButtonComponent,
    CardComponent,
    IconComponent,
    PageHeaderComponent,
    ModulePanelsComponent,
    OwnerViewComponent,
    AccountantViewComponent,
    CashierViewComponent,
    StoreViewComponent,
  ],
  template: `
    <erp-page-header title="Dashboard" [subtitle]="view() === 'owner' ? range().label : dayLabel">
      @if (views().length > 1) {
        <div class="seg" role="group" aria-label="Dashboard">
          @for (v of views(); track v.id) {
            <button type="button" [attr.aria-pressed]="v.id === view()" (click)="pick(v.id)">{{ v.label }}</button>
          }
        </div>
      }
      @if (view() === 'owner') {
        <span class="month">
          <button erp-button type="button" (click)="offset.set(offset() - 1)" aria-label="Previous month"><erp-icon class="flip" name="left" [size]="16" /></button>
          <button erp-button type="button" [disabled]="offset() === 0" (click)="offset.set(0)">This month</button>
          <button erp-button type="button" [disabled]="offset() >= 0" (click)="offset.set(offset() + 1)" aria-label="Next month"><erp-icon class="flip" name="right" [size]="16" /></button>
        </span>
      }
    </erp-page-header>
    <erp-setup-guide />

    @switch (view()) {
      @case ('owner') {
        <erp-owner-view [from]="range().from" [to]="range().to"><erp-module-panels /></erp-owner-view>
      }
      @case ('accountant') {
        <erp-accountant-view />
      }
      @case ('storekeeper') {
        <erp-store-view />
        <erp-module-panels class="below" [only]="storePanels" />
      }
      @case ('cashier') {
        <erp-cashier-view />
      }
      @default {
        <erp-card title="Your screens" [flush]="true">
          <ul class="screens">
            @for (i of screens(); track i.route) {
              <li><a [routerLink]="i.route"><erp-icon [name]="icon(i.route)" />{{ key(i) | transloco }}</a></li>
            }
          </ul>
        </erp-card>
        <erp-module-panels class="below" />
      }
    }

    @if (pack().length && view() !== 'cashier') {
      <erp-card class="below" title="Reports for your business" [flush]="true">
        <a card-actions class="more" routerLink="/reports">All reports</a>
        <nav class="screens" aria-label="Reports for your business">
          @for (r of pack(); track r.id) {
            <a routerLink="/reports" [queryParams]="{ report: r.id }"><erp-icon name="chart" [size]="16" />{{ r.title }}</a>
          }
        </nav>
      </erp-card>
    }
  `,
  styles: `
    .month {
      display: inline-flex;
      gap: 4px;
    }
    .month button {
      padding-inline: 10px;
    }
    .below {
      margin-block-start: var(--sp-4);
    }
    .more {
      color: var(--brand-500);
      font-size: 13px;
      font-weight: 550;
      text-decoration: none;
    }
    .screens {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr));
      list-style: none;
      margin: 0;
      padding: 6px;
    }
    .screens a {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 38px;
      padding: 0 10px;
      border-radius: var(--r-md);
      color: var(--text);
      text-decoration: none;
    }
    .screens a:hover {
      background: var(--brand-50);
      color: var(--brand-500);
    }
    .screens erp-icon {
      color: var(--text-muted);
    }
  `,
})
export class DashboardPage {
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  private readonly reports = inject(ReportsApi);
  private readonly can = (p: string): boolean => this.auth.can(p);

  protected readonly icon = screenIcon;
  protected readonly key = navItemKey;
  protected readonly storePanels = ['orders', 'purchase', 'expiry', 'work'];
  protected readonly dayLabel = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  private readonly chosen = signal(localStorage.getItem(VIEW_KEY) as DashboardView | null);
  protected readonly views = computed(() => viewsFor(this.can));
  protected readonly view = computed(() => {
    const list = this.views();
    return (list.find((v) => v.id === this.chosen()) ?? list[0])?.id ?? null;
  });

  protected readonly offset = signal(0);
  protected readonly range = computed(() => monthRange(this.offset()));
  protected readonly screens = computed(() => visibleNav(this.can).flatMap((g) => g.items).filter((i) => i.route !== '/home' && navForTrade(i, this.ctx.industry())));

  /** The template's report pack, limited to what the person may open (phase T). */
  private readonly catalog = loadState<ReportInfo[]>();
  protected readonly pack = computed(() => packFor(this.ctx.industry(), this.catalog.data() ?? []));

  constructor() {
    effect(() => {
      this.ctx.companyId();
      const open = REPORT_PERMISSIONS.some(this.can);
      untracked(() => open && this.catalog.run(this.reports.catalog()));
    });
  }

  protected pick(id: DashboardView): void {
    localStorage.setItem(VIEW_KEY, id);
    this.chosen.set(id);
  }
}
