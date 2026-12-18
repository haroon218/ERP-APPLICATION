import { packFor } from './report-packs';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { catchError, of, tap } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ContextStore } from '../../core/context/context.store';
import { LookupApi } from '../../shared/data/lookup.api';
import {
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { csvName, saveText } from '../../shared/util/download';
import { listState, loadState, today } from '../../shared/util/load';
import {
  ReportFilter,
  ReportInfo,
  ReportRow,
  ReportsApi,
  blankReportFilter,
  groupCatalog,
  isNumericColumn,
  reportCell,
  reportColumns,
  reportHeader,
} from './reports.api';

/** Reports: every report the user may run, with filters, totals and a CSV download. */
@Component({
  selector: 'erp-reports-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonComponent,
    CardComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    DataGridComponent,
  ],
  template: `
    <erp-page-header title="Reports" [subtitle]="current()?.title ?? 'Choose a report'">
      @if (current() && canExport) {
        <button erp-button type="button" [loading]="exporting()" (click)="exportCsv()">Download CSV</button>
      }
    </erp-page-header>

    <div class="layout">
      <erp-card title="Reports" [flush]="true">
        @if (catalog.error(); as err) {
          <erp-error-state [problem]="err" (retry)="loadCatalog()" />
        } @else if (catalog.loading() && !catalog.data()) {
          <div class="pad"><erp-skeleton [lines]="6" height="18px" /></div>
        } @else if (!groups().length) {
          <erp-empty-state title="No reports" message="Ask an administrator for a reports permission." />
        } @else {
          <nav class="list" aria-label="Reports">
            @for (g of groups(); track g.label) {
              <p class="group">{{ g.label }}</p>
              @for (r of g.reports; track r.id) {
                <button type="button" class="pick" [class.on]="r.id === selected()" [attr.aria-current]="r.id === selected() ? 'page' : null" (click)="choose(r)">{{ r.title }}</button>
              }
            }
          </nav>
        }
      </erp-card>

      <div class="doc-stack">
        @if (current(); as r) {
          <erp-card>
            <div class="filters">
              <erp-form-field label="From"><erp-input type="date" [value]="filter().from" (valueChange)="set('from', $event)" ariaLabel="From date" /></erp-form-field>
              <erp-form-field label="To"><erp-input type="date" [value]="filter().to" (valueChange)="set('to', $event)" ariaLabel="To date" /></erp-form-field>
              <erp-form-field label="As of" hint="Stock and balances on a day"><erp-input type="date" [value]="filter().as_of" (valueChange)="set('as_of', $event)" ariaLabel="As of date" /></erp-form-field>
              <erp-form-field label="Search"><erp-input type="search" [value]="filter().q" (valueChange)="set('q', $event)" ariaLabel="Search" /></erp-form-field>
              <erp-form-field label="Warehouse">
                <erp-select [options]="warehouseOptions()" [value]="filter().warehouse_id" (valueChange)="set('warehouse_id', $event)" [clearable]="true" placeholder="All" ariaLabel="Warehouse" />
              </erp-form-field>
              <erp-form-field label="Category">
                <erp-select [options]="categoryOptions()" [value]="filter().category_id" (valueChange)="set('category_id', $event)" [clearable]="true" placeholder="All" ariaLabel="Category" />
              </erp-form-field>
              <erp-form-field label="Days" hint="Slow stock, expiry"><erp-input [value]="filter().days" (valueChange)="set('days', $event)" ariaLabel="Days" /></erp-form-field>
              <erp-form-field label="Zero lines">
                <label class="chk"><input type="checkbox" [checked]="filter().show_zero" (change)="set('show_zero', $any($event.target).checked)" /> Show</label>
              </erp-form-field>
            </div>
            <p class="muted small">Each report uses the filters that apply to it. "—" is a figure your role may not see.</p>
          </erp-card>

          <erp-problem-note [problem]="exportError()" />

          @if (totals().length) {
            <erp-card>
              <dl class="totals">
                @for (t of totals(); track t.key) {
                  <div><dt>{{ t.label }}</dt><dd class="num">{{ t.value }}</dd></div>
                }
              </dl>
            </erp-card>
          }

          <erp-card [title]="r.title" [flush]="true">
            <erp-data-grid
              [columns]="columns()"
              [rows]="list.rows()"
              [loading]="list.loading()"
              [error]="list.error()"
              [hasMore]="list.hasMore()"
              emptyTitle="Nothing to show"
              emptyMessage="No lines match these filters."
              (loadMore)="list.more()"
              (retry)="list.reload()"
            />
          </erp-card>
        } @else {
          <erp-card><erp-empty-state title="Choose a report" message="Pick a report on the left. Any report can be downloaded as CSV." /></erp-card>
        }
      </div>
    </div>
  `,
  styles: `
    .layout {
      display: grid;
      grid-template-columns: 260px minmax(0, 1fr);
      gap: var(--sp-4);
      align-items: start;
    }
    @media (max-width: 900px) {
      .layout {
        grid-template-columns: 1fr;
      }
    }
    .pad {
      padding: var(--sp-4);
    }
    .list {
      display: flex;
      flex-direction: column;
      padding: var(--sp-2);
    }
    .group {
      margin: var(--sp-3) var(--sp-2) var(--sp-1);
      color: var(--text-muted);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .pick {
      text-align: left;
      border: 0;
      background: none;
      padding: var(--sp-2);
      border-radius: 6px;
      cursor: pointer;
      color: inherit;
      font: inherit;
    }
    .pick:hover,
    .pick:focus-visible {
      background: var(--surface-hover, rgba(0, 0, 0, 0.05));
    }
    .pick.on {
      background: var(--primary-soft, rgba(37, 99, 235, 0.1));
      font-weight: 600;
    }
    .filters {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
      gap: var(--sp-3);
    }
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      min-height: 36px;
    }
    .small {
      margin: var(--sp-2) 0 0;
      font-size: 12px;
    }
    .totals {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-5);
      margin: 0;
    }
    .totals dt {
      color: var(--text-muted);
      font-size: 12px;
    }
    .totals dd {
      margin: 0;
      font-size: 18px;
      font-weight: 600;
    }
  `,
})
export class ReportsPage {
  private readonly api = inject(ReportsApi);
  private readonly lookups = inject(LookupApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly canExport = inject(AuthStore).can('reports.export');

  /** ?report=stock.valuation opens a report directly. */
  readonly report = input<string | undefined>();
  protected readonly selected = linkedSignal<string | null>(() => this.report() ?? null);

  protected readonly catalog = loadState<ReportInfo[]>();
  /** The template's own reports first (phase T), then every report by area. */
  protected readonly groups = computed(() => {
    const all = this.catalog.data() ?? [];
    const pack = packFor(this.ctx.industry(), all);
    return [...(pack.length ? [{ label: 'For your business', reports: pack }] : []), ...groupCatalog(all)];
  });
  protected readonly current = computed(() => (this.catalog.data() ?? []).find((r) => r.id === this.selected()) ?? null);
  protected readonly filter = signal<ReportFilter>(blankReportFilter());
  private readonly rawTotals = signal<Record<string, unknown> | null>(null);
  protected readonly totals = computed(() =>
    Object.entries(this.rawTotals() ?? {})
      .filter(([k, v]) => typeof v !== 'object' || v === null)
      .map(([key, v]) => ({ key, label: reportHeader(key), value: reportCell(key, v) })),
  );
  protected readonly exporting = signal(false);
  protected readonly exportError = signal<ProblemDetails | null>(null);

  private readonly warehouses = toSignal(this.lookups.warehouses().pipe(catchError(() => of([]))), { initialValue: [] });
  private readonly categories = toSignal(this.lookups.categories().pipe(catchError(() => of([]))), { initialValue: [] });
  protected readonly warehouseOptions = computed(() => this.warehouses().map((w) => ({ value: w.id, label: w.name })));
  protected readonly categoryOptions = computed(() => this.categories().map((c) => ({ value: c.id, label: c.name })));

  protected readonly list = listState<ReportRow>((cursor) =>
    this.api.run(this.selected()!, this.filter(), cursor).pipe(
      tap((p) => {
        if (!cursor) this.rawTotals.set(p.totals);
      }),
    ),
  );
  protected readonly columns = computed<GridColumn<ReportRow>[]>(() =>
    reportColumns(this.list.rows()).map((key) => ({
      field: key,
      header: reportHeader(key),
      type: isNumericColumn(key) ? 'qty' : 'text',
      format: (row: ReportRow) => reportCell(key, row[key]),
    })),
  );

  constructor() {
    this.loadCatalog();
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      const id = this.selected();
      this.filter();
      this.ctx.companyId();
      clearTimeout(timer);
      this.exportError.set(null);
      if (!id) return;
      timer = setTimeout(() => {
        this.rawTotals.set(null);
        this.list.reload();
      }, 250);
    });
  }

  protected loadCatalog(): void {
    this.catalog.run(this.api.catalog());
  }

  protected choose(r: ReportInfo): void {
    this.selected.set(r.id);
    void this.router.navigate([], { queryParams: { report: r.id }, replaceUrl: true });
  }

  protected set<K extends keyof ReportFilter>(key: K, value: ReportFilter[K] | null): void {
    this.filter.update((f) => ({ ...f, [key]: value ?? (typeof f[key] === 'boolean' ? false : key.endsWith('_id') ? null : '') }));
  }

  protected exportCsv(): void {
    const r = this.current();
    if (!r) return;
    this.exporting.set(true);
    this.exportError.set(null);
    this.api.csv(r.id, this.filter()).subscribe({
      next: (csv) => {
        this.exporting.set(false);
        saveText(csvName(r.id, today()), csv);
      },
      error: (e: unknown) => {
        this.exporting.set(false);
        this.exportError.set(toProblem(e));
      },
    });
  }
}
