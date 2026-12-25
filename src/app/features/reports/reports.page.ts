import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { CardComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { loadState } from '../../shared/util/load';
import { ReportLibraryComponent } from './report-library';
import { ReportViewComponent } from './report-view';
import { ReportInfo, ReportParams, ReportsApi } from './reports.api';

/** /reports is the library; /reports?report=stock.valuation&… opens that report with the filters in the address. */
@Component({
  selector: 'erp-reports-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CardComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent, ReportLibraryComponent, ReportViewComponent],
  template: `
    @if (catalog.error(); as err) {
      <erp-page-header title="Reports" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!catalog.data()) {
      <erp-page-header title="Reports" />
      <erp-card><erp-skeleton [lines]="8" height="24px" /></erp-card>
    } @else if (current(); as r) {
      <erp-report-view [info]="r" [catalog]="catalog.data()!" [query]="query()" />
    } @else if (selected()) {
      <erp-page-header title="Reports" [back]="['/reports']" backLabel="Reports" />
      <erp-card><erp-empty-state title="This report is not open to you" message="It belongs to a module that is switched off, or your role may not see it." /></erp-card>
    } @else {
      <erp-report-library [catalog]="catalog.data()!" (chosen)="selected.set($event.id)" />
    }
  `,
})
export class ReportsPage {
  private readonly api = inject(ReportsApi);
  private readonly ctx = inject(ContextStore);
  readonly report = input<string | undefined>();
  protected readonly selected = linkedSignal<string | null>(() => this.report() ?? null);
  protected readonly query = toSignal(inject(ActivatedRoute).queryParams.pipe(map((q) => q as ReportParams)), { initialValue: {} as ReportParams });
  protected readonly catalog = loadState<ReportInfo[]>();
  protected readonly current = computed(() => (this.catalog.data() ?? []).find((r) => r.id === this.selected()) ?? null);

  constructor() {
    effect(() => {
      this.ctx.companyId();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.catalog.run(this.api.catalog());
  }
}
