import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { EMPTY, expand, reduce } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, PageHeaderComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { csvName, saveText } from '../../shared/util/download';
import { today } from '../../shared/util/load';
import { statusTone } from '../../shared/util/status';
import { LINKS } from './link-style';
import { printTable } from './print-table';
import { ReportColumn, cellOf, columnsOf, flatRow, sortRows, totalTiles } from './report-columns';
import { ReportFiltersComponent } from './report-filters';
import { AppLink, Drill, drillLink } from './report-links';
import { ReportCheck, ReportInfo, ReportParams, ReportRow, ReportsApi, SavedView, missingFilter, ownParams, startParams } from './reports.api';
import { ScheduleFormComponent } from './schedule-form';
import { ViewFormComponent } from './view-form';

/** One report: its own filters, figures of the whole result, the rows, where each row leads, files, print, saved views and schedule. */
@Component({
  selector: 'erp-report-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, ReportFiltersComponent,
    ScheduleFormComponent, ViewFormComponent,
  ],
  template: `
    <erp-page-header [title]="info().title" [back]="['/reports']" backLabel="Reports">
      @if (views().length) {
        <erp-select class="views" [options]="viewOptions()" [value]="view()?.id ?? null" (valueChange)="openView($event)" [clearable]="true" placeholder="Saved views" ariaLabel="Saved views" />
      }
      <button erp-button type="button" (click)="editView(null)"><erp-icon name="bookmark" [size]="16" /> Save view</button>
      @if (canSchedule && canExport) {
        <button erp-button type="button" (click)="scheduling.set(true)"><erp-icon name="clock" [size]="16" /> Schedule</button>
      }
      <button erp-button type="button" [disabled]="!rows().length" [loading]="busy() === 'print'" (click)="print()"><erp-icon name="print" [size]="16" /> Print</button>
      @if (canExport) {
        <button erp-button type="button" [loading]="busy() === 'xlsx'" (click)="file('xlsx')"><erp-icon name="download" [size]="16" /> Excel</button>
        <button erp-button type="button" [loading]="busy() === 'csv'" (click)="file('csv')">CSV</button>
      }
    </erp-page-header>

    @if (info().groupings?.length) {
      <div class="seg" role="group" aria-label="Group by">
        @for (g of info().groupings; track g.key) {
          @if (g.report && titles().has(g.report)) {
            <button type="button" [attr.aria-pressed]="g.report === info().id" (click)="regroup(g.report)">{{ cap(g.label) }}</button>
          }
        }
      </div>
    }
    @if (view(); as v) {
      <p class="viewing">
        <span class="muted">View</span> <strong>{{ v.name }}</strong>
        @if (v.mine || canShare) {
          <button erp-button size="sm" variant="ghost" type="button" (click)="editView(v)">Update</button>
          <button erp-button size="sm" variant="ghost" type="button" (click)="removeView(v)">Remove</button>
        }
      </p>
    }

    @if (tiles().length) {
      <div class="kpis">
        @for (t of tiles(); track t.label) {
          <div><b>{{ t.value }}</b><span>{{ t.label }}</span></div>
        }
      </div>
    }

    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-report-filters [filters]="info().filters ?? []" [params]="params()" [seen]="seen()" (changed)="change($event)" />
        <span class="end">
          @for (c of checks(); track c.name) {
            <erp-badge [tone]="c.ok ? 'success' : 'danger'" [title]="c.message">{{ c.ok ? 'Agrees with the ledger' : 'Differs from the ledger by ' + num(c.difference) }}</erp-badge>
          }
          @if (columns().length > 3) {
            <button erp-button size="sm" variant="ghost" type="button" (click)="choosing.set(true)"><erp-icon name="cols" [size]="16" /> Columns</button>
          }
        </span>
      </div>
      @if (error(); as err) {
        <erp-error-state [problem]="err" (retry)="load(null)" />
      } @else if (needs(); as f) {
        <erp-empty-state [title]="'Choose: ' + f.label.toLowerCase()" message="This report is about one of them at a time." />
      } @else if (loading() && !rows().length) {
        <div class="pad"><erp-skeleton [lines]="8" height="24px" /></div>
      } @else if (!rows().length) {
        <erp-empty-state title="Nothing in these dates" message="Choose another period or fewer filters." />
      } @else {
        <div class="scroll" [class.old]="loading()">
          <table class="erp-table" [attr.aria-label]="info().title">
            <thead>
              <tr>
                @for (c of shown(); track c.key) {
                  <th [class.num]="c.num" [attr.aria-sort]="sort()?.key === c.key ? (sort()!.desc ? 'descending' : 'ascending') : null">
                    <button type="button" (click)="sortBy(c)">{{ c.label }}{{ sort()?.key === c.key ? (sort()!.desc ? ' ↓' : ' ↑') : '' }}</button>
                  </th>
                }
              </tr>
            </thead>
            <tbody>
              @for (r of sorted(); track $index) {
                <tr [class.strong]="isTotal(r)">
                  @for (c of shown(); track c.key; let i = $index) {
                    <td [class.num]="c.num" [class.nw]="keep(c)" [class.neg]="c.kind === 'money' && isNeg(r[c.key])">
                      @if (i === linkAt() && linkOf(r); as l) {
                        <a [routerLink]="l.route" [queryParams]="l.query">{{ text(c, r) || 'Open' }}</a>
                      } @else if (c.key === 'status') {
                        <erp-badge [tone]="tone(r[c.key])">{{ text(c, r) }}</erp-badge>
                      } @else {
                        {{ text(c, r) }}
                      }
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
        <div class="foot">
          <span class="muted">{{ rows().length }} {{ rows().length === 1 ? 'row' : 'rows' }}{{ next() ? ' so far' : '' }}{{ hiddenFigures() ? ' · "—" is a figure your role may not see' : '' }}</span>
          @if (next()) {
            <button erp-button size="sm" type="button" [loading]="loading()" (click)="load(next())">Load more</button>
          }
        </div>
      }
    </erp-card>

    <erp-dialog title="Columns" [(visible)]="choosing" width="380px">
      <div class="cols">
        @for (c of columns(); track c.key) {
          <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="!hidden().includes(c.key)" [attr.aria-label]="c.label" (click)="toggle(c.key)"><i></i></button> {{ c.label }}</label>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" [disabled]="!hidden().length" (click)="hidden.set([])">Show all</button>
        <button erp-button variant="primary" type="button" (click)="choosing.set(false)">Done</button>
      </div>
    </erp-dialog>
    <erp-view-form [report]="info().id" [view]="editing()" [config]="config()" [(visible)]="naming" (saved)="viewSaved($event)" />
    <erp-schedule-form [catalog]="catalog()" [start]="{ report: info().id, params: params() }" [(visible)]="scheduling" />
  `,
  styles: [
    LINKS,
    `
    .views {
      width: 170px;
    }
    .seg {
      margin-block-end: var(--sp-4);
    }
    .viewing {
      display: flex;
      align-items: center;
      gap: 6px;
      margin: 0 0 var(--sp-3);
    }
    .pad {
      padding: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    .old {
      opacity: 0.6;
    }
    th button {
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      cursor: pointer;
      white-space: nowrap;
    }
    td {
      max-width: 320px;
    }
    td.num,
    .nw,
    td:first-child {
      white-space: nowrap;
    }
    .strong td {
      font-weight: 600;
    }
    .neg {
      color: var(--danger);
    }
    .foot {
      display: flex;
      align-items: center;
      gap: var(--sp-3);
      padding: 10px 16px;
      font-size: 13px;
    }
    .cols {
      display: grid;
      gap: 10px;
      max-height: 55vh;
      overflow: auto;
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
    }
  `,
  ],
})
export class ReportViewComponent {
  private readonly api = inject(ReportsApi);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly canExport = this.auth.can('reports.export');
  protected readonly canSchedule = this.auth.can('reports.schedule');
  protected readonly canShare = this.auth.can('reports.view.share');

  readonly info = input.required<ReportInfo>();
  readonly catalog = input<ReportInfo[]>([]);
  /** Everything in the address: the filters, and the saved view that is open. */
  readonly query = input<ReportParams>({});

  protected readonly views = signal<SavedView[]>([]);
  private readonly viewsFor = signal('');
  protected readonly view = computed(() => this.views().find((v) => v.id === this.query()['view']) ?? null);
  protected readonly viewOptions = computed(() => this.views().map((v) => ({ value: v.id, label: v.name })));
  private readonly bare = computed(() => !Object.keys(this.query()).some((k) => k !== 'report'));
  /** The filters in use: the address, else the open view's, else this month. */
  protected readonly params = computed<ReportParams>(() => {
    const own = ownParams(this.info(), this.query());
    if (Object.keys(own).length || this.query()['all']) return own;
    return this.view() ? this.view()!.config.params : this.bare() ? startParams(this.info()) : own;
  });
  protected readonly needs = computed(() => missingFilter(this.info(), this.params()));
  protected readonly titles = computed(() => new Set(this.catalog().map((r) => r.id)));

  protected readonly rows = signal<ReportRow[]>([]);
  private readonly drills = signal<Map<ReportRow, Drill | null>>(new Map());
  protected readonly next = signal<string | null>(null);
  private readonly totals = signal<Record<string, unknown> | null>(null);
  protected readonly checks = signal<ReportCheck[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly busy = signal<'' | 'print' | 'csv' | 'xlsx'>('');

  protected readonly columns = computed(() => columnsOf(this.info().id, this.info().columns ?? [], this.rows()));
  protected readonly hidden = signal<string[]>([]);
  protected readonly shown = computed(() => this.columns().filter((c) => !this.hidden().includes(c.key)));
  protected readonly sort = signal<{ key: string; desc: boolean } | null>(null);
  protected readonly sorted = computed(() => {
    const s = this.sort();
    return s ? sortRows(this.rows(), this.columns().find((c) => c.key === s.key) ?? null, s.desc) : this.rows();
  });
  protected readonly tiles = computed(() => totalTiles(this.info().id, this.totals(), this.columns()));
  protected readonly hiddenFigures = computed(() => this.shown().some((c) => c.kind === 'money' && this.rows().some((r) => r[c.key] === null)));
  /** The document number carries the link to a document, else the first name. */
  protected readonly linkAt = computed(() => {
    const cs = this.shown();
    const at = (t: (c: ReportColumn) => boolean): number => cs.findIndex(t);
    const doc = [...this.drills().values()].some((d) => d?.doc_type) ? at((c) => /(^|_)doc_no$/.test(c.key)) : -1;
    if (doc >= 0) return doc;
    const name = at((c) => /name$|^label$/.test(c.key));
    return name >= 0 ? name : 0;
  });
  protected readonly config = computed<SavedView['config']>(() => {
    const cols = this.shown().flatMap((c) => c.header ?? []);
    const s = this.sort();
    const by = this.columns().find((c) => c.key === s?.key)?.header;
    return { params: this.params(), columns: this.hidden().length ? [...new Set(cols)] : [], group_by: [], sort: s && by ? [{ column: by, desc: s.desc }] : [] };
  });

  /** Statuses and kinds met so far in this report: a list to choose from where the filter takes a code. */
  protected readonly seen = signal<Record<string, string[]>>({});

  protected readonly choosing = signal(false);
  protected readonly naming = signal(false);
  protected readonly editing = signal<SavedView | null>(null);
  protected readonly scheduling = signal(false);
  private request = 0;

  constructor() {
    effect(() => {
      const id = this.info().id;
      this.ctx.companyId();
      untracked(() => {
        this.hidden.set([]);
        this.sort.set(null);
        this.viewsFor.set('');
        this.seen.set({});
        this.clear();
        this.loadViews(id, true);
      });
    });
    effect(() => {
      this.params();
      this.ctx.companyId();
      if (this.viewsFor() === this.info().id) untracked(() => this.load(null));
    });
    // A view decides which columns show and in which order, once the rows are here to name them.
    let applied = '';
    effect(() => {
      const v = this.view();
      const cols = this.columns();
      const key = v ? `${v.id}${v.version}` : '';
      if (key === applied || (v && !cols.length)) return;
      applied = key;
      untracked(() => {
        this.hidden.set(v?.config.columns.length ? cols.filter((c) => c.header && !v.config.columns.includes(c.header)).map((c) => c.key) : []);
        const s = v?.config.sort[0];
        const c = s && cols.find((x) => x.header === s.column);
        this.sort.set(c ? { key: c.key, desc: s.desc } : null);
      });
    });
  }

  private loadViews(id: string, first: boolean): void {
    const go = (list: SavedView[]): void => {
      if (id !== this.info().id) return;
      this.views.set(list);
      const mine = list.find((v) => v.is_default && v.mine);
      if (first && mine && this.bare()) this.openView(mine.id, true);
      this.viewsFor.set(id);
    };
    this.api.views(id).subscribe({ next: go, error: () => go([]) });
  }

  private clear(): void {
    this.rows.set([]);
    this.drills.set(new Map());
    this.next.set(null);
    this.totals.set(null);
    this.checks.set([]);
    this.error.set(null);
  }

  protected load(cursor: string | null): void {
    const mine = ++this.request;
    if (this.needs()) {
      this.clear();
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    this.api.run(this.info().id, this.params(), cursor).subscribe({
      next: (r) => {
        if (mine !== this.request) return;
        const flat = r.data.map(flatRow);
        this.drills.set(new Map([...(cursor ? this.drills() : []), ...flat.map((x, i) => [x, r.drill[i] ?? null] as const)]));
        this.rows.set(cursor ? [...this.rows(), ...flat] : flat);
        this.next.set(r.next_cursor);
        this.see(flat);
        if (!cursor) {
          this.totals.set(r.totals);
          this.checks.set(r.checks);
        }
        this.loading.set(false);
      },
      error: (e: unknown) => {
        if (mine !== this.request) return;
        this.loading.set(false);
        this.error.set(toProblem(e));
      },
    });
  }

  private see(rows: ReportRow[]): void {
    const out = { ...this.seen() };
    for (const f of this.info().filters ?? []) {
      if (f.type !== 'text' || f.name === 'q') continue;
      const found = rows.map((r) => r[f.name]).filter((v): v is string => typeof v === 'string' && v !== '');
      out[f.name] = [...new Set([...(out[f.name] ?? []), ...found])].sort();
    }
    this.seen.set(out);
  }

  protected change(c: ReportParams): void {
    this.go({ ...this.params(), ...c });
  }

  private go(params: ReportParams, report = this.info().id): void {
    const filled = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== ''));
    // "all" says the filters were cleared on purpose, so this month does not come back.
    void this.router.navigate(['/reports'], { queryParams: { ...filled, report, ...(this.view() && report === this.info().id ? { view: this.view()!.id } : {}), ...(Object.keys(filled).length ? {} : { all: 1 }) }, replaceUrl: true });
  }

  /** The same dates and filters, grouped another way. */
  protected regroup(report: string): void {
    const to = this.catalog().find((r) => r.id === report);
    if (to) this.go(ownParams(to, this.params()), report);
  }

  protected linkOf(r: ReportRow): AppLink | null {
    const l = drillLink(this.drills().get(r));
    if (!l || l.route !== '/reports') return l;
    const to = this.catalog().find((x) => x.id === l.query?.['report']);
    if (!to) return null;
    // The next report keeps the period, unless the row names its own.
    const { range, from, to: until } = this.params();
    const dated = l.query?.['from'] || l.query?.['to'];
    const period = ownParams(to, dated ? {} : { range: range ?? '', from: from ?? '', to: until ?? '' });
    return { route: l.route, query: { ...period, ...l.query } };
  }

  protected sortBy(c: ReportColumn): void {
    const s = this.sort();
    if (s?.key !== c.key) this.sort.set({ key: c.key, desc: c.num });
    else this.sort.set(s.desc === c.num ? { key: c.key, desc: !s.desc } : null);
  }

  protected toggle(key: string): void {
    const next = this.hidden().includes(key) ? this.hidden().filter((k) => k !== key) : [...this.hidden(), key];
    if (next.length < this.columns().length) this.hidden.set(next);
  }

  protected openView(id: string | null, replaceUrl = false): void {
    void this.router.navigate(['/reports'], { queryParams: { report: this.info().id, ...(id ? { view: id } : {}) }, replaceUrl });
  }

  protected editView(v: SavedView | null): void {
    this.editing.set(v);
    this.naming.set(true);
  }

  protected viewSaved(v: SavedView): void {
    this.views.update((l) => (l.some((x) => x.id === v.id) ? l.map((x) => (x.id === v.id ? v : x)) : [...l, v]));
    this.openView(v.id);
  }

  protected removeView(v: SavedView): void {
    this.api.removeView(v.id).subscribe({
      next: () => {
        this.toast.success(`View ${v.name} removed`);
        this.views.update((l) => l.filter((x) => x.id !== v.id));
        this.openView(null);
      },
      error: (e: unknown) => this.toast.problem(toProblem(e)),
    });
  }

  protected file(format: 'csv' | 'xlsx'): void {
    this.busy.set(format);
    this.api.file(this.info().id, this.params(), format, this.view()?.id ?? null).subscribe({
      next: (b) => {
        this.busy.set('');
        saveText(csvName(this.info().id, today()).replace(/csv$/, format), b);
      },
      error: (e: unknown) => {
        this.busy.set('');
        this.toast.problem(toProblem(e));
      },
    });
  }

  /** Prints the whole result, up to 2,000 rows, with the columns and order on the screen. */
  protected print(): void {
    this.busy.set('print');
    const run = (c: string | null) => this.api.run(this.info().id, this.params(), c, 200);
    let left = 10;
    run(null)
      .pipe(
        expand((r) => (r.next_cursor && --left > 0 ? run(r.next_cursor) : EMPTY)),
        reduce((all, r) => [...all, ...r.data.map(flatRow)], [] as ReportRow[]),
      )
      .subscribe({
        next: (rows) => {
          this.busy.set('');
          const s = this.sort();
          const cols = this.shown();
          const list = s ? sortRows(rows, cols.find((c) => c.key === s.key) ?? null, s.desc) : rows;
          const p = this.params();
          printTable({
            title: this.info().title,
            subtitle: [p['range'] ? p['range'].replace(/_/g, ' ') : '', p['from'] || p['to'] ? `${p['from'] ?? ''} to ${p['to'] ?? ''}` : '', ...this.tiles().map((t) => `${t.label} ${t.value}`)].filter(Boolean).join(' · '),
            company: this.ctx.company()?.name ?? '',
            columns: cols,
            rows: list.map((r) => ({ cells: cols.map((c) => this.text(c, r)), strong: this.isTotal(r) })),
          });
        },
        error: (e: unknown) => {
          this.busy.set('');
          this.toast.problem(toProblem(e));
        },
      });
  }

  protected text(c: ReportColumn, r: ReportRow): string {
    return cellOf(c.kind, r[c.key]);
  }
  /** Dates, codes and numbers of documents stay on one line. */
  protected keep(c: ReportColumn): boolean {
    return c.kind === 'date' || c.kind === 'time' || /(code|no|phone)$/.test(c.key);
  }
  protected isTotal(r: ReportRow): boolean {
    return r['section'] !== undefined && r['kind'] !== 'line';
  }
  protected num(v: string): string {
    return cellOf('money', v);
  }
  protected tone(v: unknown): ReturnType<typeof statusTone> {
    return statusTone(String(v ?? ''));
  }
  protected isNeg(v: unknown): boolean {
    return typeof v === 'string' && v.startsWith('-');
  }
  protected cap(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
  }
}
