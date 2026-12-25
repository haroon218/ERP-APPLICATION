import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, forkJoin, map, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { Query } from '../../core/http/api-client';
import { BadgeComponent, CardComponent, SkeletonComponent, Tone } from '../../shared/ui';
import { dec, formatMoney, formatQty } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { DashboardApi } from './dashboard.api';

type Row = Record<string, unknown>;

/** One line of a panel: what it is, a detail, a figure, and where it leads. */
interface PanelRow {
  title: string;
  detail: string;
  figure: string;
  tone?: Tone;
  badge?: string;
  link?: string;
}

interface Panel {
  id: string;
  title: string;
  permission: string;
  /** Trades that see the panel first. */
  trades: string[];
  path: string;
  query: Query;
  all: string;
  allQuery?: Record<string, string>;
  empty: string;
  row: (r: Row) => PanelRow;
}

const s = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

/** One small list per module: what is waiting there. Rows come from the module's own list or report. */
export const PANELS: Panel[] = [
  {
    id: 'pos',
    title: 'Tills, last 7 days',
    permission: 'reports.pos.view',
    trades: ['retail', 'restaurant', 'pharmacy', 'bakery', 'apparel'],
    path: '/reports/run/pos.daily_summary',
    query: { range: 'last_7_days' },
    all: '/reports',
    allQuery: { report: 'pos.daily_summary', range: 'last_7_days' },
    empty: 'No receipts in the last 7 days.',
    row: (r) => ({ title: s(r['date']), detail: `${s(r['terminal_code'])} · ${s(r['receipts'])} receipts`, figure: formatMoney(s(r['net'])) }),
  },
  {
    id: 'orders',
    title: 'Orders to deliver',
    permission: 'sales.order.view',
    trades: ['wholesale', 'fmcg', 'electronics'],
    path: '/sales/orders',
    query: { status: 'confirmed' },
    all: '/sales/orders',
    empty: 'Every confirmed order is delivered.',
    row: (r) => ({ title: `${s(r['doc_no'])} · ${s(r['customer_name'])}`, detail: s(r['doc_date']).slice(0, 10), figure: formatMoney(s(r['total'])), link: `/sales/orders/${s(r['id'])}` }),
  },
  {
    id: 'work',
    title: 'Work orders on the floor',
    permission: 'mfg.work_order.view',
    trades: ['manufacturing', 'process_manufacturing'],
    path: '/mfg/work-orders',
    query: { status: 'released' },
    all: '/make/work-orders',
    empty: 'No work order is released.',
    row: (r) => ({ title: s(r['item_name']), detail: `${s(r['doc_no'])} · ${s(r['date']).slice(0, 10)}`, figure: `${formatQty(s(r['qty_done']))} / ${formatQty(s(r['qty_planned']))}`, link: `/make/work-orders/${s(r['id'])}` }),
  },
  {
    id: 'projects',
    title: 'Open projects',
    permission: 'projects.project.view',
    trades: ['construction', 'services'],
    path: '/projects',
    query: { status: 'open' },
    all: '/projects',
    empty: 'No open project.',
    row: (r) => {
      const t = (r['totals'] ?? {}) as Row;
      return { title: s(r['name']), detail: `${s(r['code'])} · billed ${formatMoney(s(t['billed']), 0)} of ${formatMoney(s(r['contract_value']), 0)}`, figure: `Profit ${formatMoney(s(t['profit']), 0)}`, tone: dec(s(t['profit']) || '0').lt(0) ? 'danger' : undefined, link: `/projects/${s(r['id'])}` };
    },
  },
  {
    id: 'expiry',
    title: 'Expiring in 30 days',
    permission: 'reports.inventory.view',
    trades: ['pharmacy', 'bakery', 'fmcg', 'process_manufacturing'],
    path: '/reports/stock/expiry',
    query: { days: 30 },
    all: '/inventory/expiring',
    empty: 'No batch expires in the next 30 days.',
    row: (r) => ({ title: s(r['name']), detail: `Batch ${s(r['lot_no'])} · ${s(r['expiry_date']).slice(0, 10)}`, figure: formatQty(s(r['qty'])), tone: Number(r['days_left']) < 0 ? 'danger' : undefined }),
  },
  {
    id: 'purchase',
    title: 'Purchase orders to receive',
    permission: 'purchase.order.view',
    trades: ['wholesale', 'retail', 'electronics'],
    path: '/purchase/orders',
    query: { status: 'approved' },
    all: '/purchase/orders',
    empty: 'Nothing on order.',
    row: (r) => ({ title: `${s(r['doc_no'])} · ${s(r['vendor_name'])}`, detail: r['expected_date'] ? `Expected ${s(r['expected_date']).slice(0, 10)}` : s(r['doc_date']).slice(0, 10), figure: formatMoney(s(r['total'])), link: `/purchase/orders/${s(r['id'])}` }),
  },
  {
    id: 'leave',
    title: 'Leave to approve',
    permission: 'hr.leave_request.view',
    trades: [],
    path: '/hr/leave/requests',
    query: { status: 'submitted' },
    all: '/people/leave',
    empty: 'No leave request is waiting.',
    row: (r) => ({ title: s(r['employee_name']), detail: `${s(r['from_date']).slice(0, 10)} to ${s(r['to_date']).slice(0, 10)}`, figure: '', badge: s(r['status']) }),
  },
];

/** The panels a person may see, those of the company's trade first. */
export function panelsFor(industry: string, can: (p: string) => boolean): Panel[] {
  const mine = PANELS.filter((p) => can(p.permission) && (p.id !== 'expiry' || !industry || p.trades.includes(industry)));
  return [...mine.filter((p) => p.trades.includes(industry)), ...mine.filter((p) => !p.trades.includes(industry))];
}

/** An empty panel says something only for the company's main work: the first three stay, the others show when they have rows. */
export function shownPanels<T extends { rows: unknown[] }>(list: T[]): T[] {
  return list.filter((p, i) => p.rows.length > 0 || i < 3);
}

/** What is waiting in each module the company uses. A module that is switched off has no panel. */
@Component({
  selector: 'erp-module-panels',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BadgeComponent, CardComponent, SkeletonComponent],
  template: `
    @if (state.data(); as list) {
      @for (p of list; track p.id) {
        <erp-card [title]="p.title" [flush]="true">
          <a card-actions class="all" [routerLink]="p.all" [queryParams]="p.allQuery">See all</a>
          <ul class="rows">
            @for (r of p.rows; track $index) {
              <li>
                <span class="what">
                  @if (r.link) {
                    <a [routerLink]="r.link">{{ r.title }}</a>
                  } @else {
                    <b>{{ r.title }}</b>
                  }
                  <span class="muted">{{ r.detail }}</span>
                </span>
                @if (r.badge) {
                  <erp-badge [tone]="tone(r.badge)">{{ label(r.badge) }}</erp-badge>
                }
                <span class="num" [class.bad]="r.tone === 'danger'">{{ r.figure }}</span>
              </li>
            } @empty {
              <li class="muted">{{ p.empty }}</li>
            }
          </ul>
        </erp-card>
      }
    } @else if (panels().length) {
      <erp-card><erp-skeleton [lines]="5" /></erp-card>
    }
  `,
  styles: `
    :host {
      display: block;
      columns: 3 320px;
      column-gap: var(--sp-4);
      margin-block-end: calc(var(--sp-4) * -1);
    }
    erp-card {
      break-inside: avoid;
      margin-block-end: var(--sp-4);
    }
    .all,
    .what a {
      color: var(--brand-500);
      font-weight: 550;
      text-decoration: none;
    }
    .all {
      font-size: 13px;
    }
    a:hover {
      text-decoration: underline;
    }
    .what {
      display: grid;
      flex: 1;
      min-width: 0;
    }
    .what > * {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .what b {
      font-weight: 550;
    }
    .what .muted {
      font-size: 12.5px;
    }
    .bad {
      color: var(--danger);
    }
  `,
})
export class ModulePanelsComponent {
  private readonly api = inject(DashboardApi);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);

  /** Panels to keep, for a role that works in part of the business. Empty = all. */
  readonly only = input<string[]>([]);

  protected readonly tone = statusTone;
  protected readonly label = statusLabel;
  protected readonly panels = computed(() => panelsFor(this.ctx.industry(), (p) => this.auth.can(p)).filter((p) => !this.only().length || this.only().includes(p.id)));
  protected readonly state = loadState<(Panel & { rows: PanelRow[] })[]>();

  constructor() {
    effect(() => {
      const list = this.panels();
      this.ctx.companyId();
      untracked(() => {
        this.state.set(null);
        if (!list.length) return;
        // A panel that cannot load is left out: the rest of the page stays useful.
        const calls = list.map((p) => this.api.rows(p.path, p.query).pipe(map((rows) => ({ ...p, rows: rows.map(p.row) })), catchError(() => of(null))));
        this.state.run(forkJoin(calls).pipe(map((r) => shownPanels(r.filter((p) => p !== null)))));
      });
    });
  }
}
