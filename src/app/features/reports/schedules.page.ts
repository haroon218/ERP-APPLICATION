import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { csvName, saveText } from '../../shared/util/download';
import { listState, loadState } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { LINKS } from './link-style';
import { cellOf } from './report-columns';
import { ReportInfo, ReportSchedule, ReportsApi, ScheduleRun } from './reports.api';
import { ScheduleFormComponent } from './schedule-form';
import { whenText } from './schedule-text';

/** Scheduled reports: what is made on its own, when it runs next, and every run with its file. */
@Component({
  selector: 'erp-schedules-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent, ScheduleFormComponent],
  template: `
    <erp-page-header title="Scheduled reports" subtitle="Reports made on their own and sent by e-mail" [back]="['/reports']" backLabel="Reports">
      <button erp-button variant="primary" type="button" (click)="edit(null)">Schedule a report</button>
    </erp-page-header>

    <erp-card [flush]="true">
      @if (list.error(); as err) {
        <erp-error-state [problem]="err" (retry)="list.reload()" />
      } @else if (list.loading() && !list.rows().length) {
        <div class="pad"><erp-skeleton [lines]="4" height="26px" /></div>
      } @else if (!list.rows().length) {
        <erp-empty-state title="Nothing is scheduled" message="Have the sales of the day or the overdue customers in your inbox every morning.">
          <button erp-button variant="primary" type="button" (click)="edit(null)">Schedule a report</button>
        </erp-empty-state>
      } @else {
        <div class="scroll">
          <table class="erp-table" aria-label="Scheduled reports">
            <thead><tr><th>Name</th><th>Report</th><th>When</th><th>Sent to</th><th>Next run</th><th>Last run</th><th>Status</th><th><span class="sr-only">Action</span></th></tr></thead>
            <tbody>
              @for (s of list.rows(); track s.id) {
                <tr>
                  <td><strong>{{ s.name }}</strong></td>
                  <td><a [routerLink]="['/reports']" [queryParams]="link(s)">{{ title(s.report_id) }}</a></td>
                  <td>{{ when(s) }}</td>
                  <td>{{ s.recipients.length ? s.recipients[0] + (s.recipients.length > 1 ? ' and ' + (s.recipients.length - 1) + ' more' : '') : 'Kept here' }}</td>
                  <td>{{ s.is_active ? time(s.next_run_at) : '' }}</td>
                  <td>{{ s.last_run_at ? time(s.last_run_at) : 'Not yet' }}</td>
                  <td><erp-badge [tone]="s.is_active ? 'success' : 'neutral'">{{ s.is_active ? 'Active' : 'Paused' }}</erp-badge></td>
                  <td class="act">
                    <button erp-button size="sm" variant="ghost" type="button" (click)="open(s)">Runs</button>
                    <button erp-button size="sm" variant="ghost" type="button" (click)="edit(s)">Change</button>
                    <button erp-button size="sm" variant="ghost" type="button" (click)="ask(s)">Remove</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (list.hasMore()) {
          <div class="pad"><button erp-button size="sm" type="button" [loading]="list.loading()" (click)="list.more()">Load more</button></div>
        }
      }
    </erp-card>

    <erp-schedule-form [catalog]="catalog.data() ?? []" [schedule]="current()" [(visible)]="formOpen" (saved)="list.reload()" />

    <erp-dialog [title]="'Runs of ' + (current()?.name ?? '')" [(visible)]="runsOpen" [side]="true" width="560px">
      @if (runs.error(); as err) {
        <erp-error-state [problem]="err" (retry)="runs.reload()" />
      } @else if (!runs.rows().length) {
        <erp-empty-state [title]="runs.loading() ? 'Loading…' : 'It has not run yet'" [message]="current()?.is_active ? 'The first run is on ' + time(current()!.next_run_at) + '.' : 'It is paused.'" />
      } @else {
        <table class="erp-table" aria-label="Runs">
          <thead><tr><th>Started</th><th>Result</th><th class="num">Rows</th><th></th></tr></thead>
          <tbody>
            @for (r of runs.rows(); track r.id) {
              <tr>
                <td>{{ time(r.started_at) }}</td>
                <td>
                  <erp-badge [tone]="r.status === 'done' ? 'success' : r.status === 'failed' ? 'danger' : 'info'">{{ label(r.status) }}</erp-badge>
                  @if (r.error) {
                    <small class="muted">{{ r.error }}</small>
                  } @else if (r.delivered_to?.length) {
                    <small class="muted">to {{ r.delivered_to!.join(', ') }}</small>
                  }
                </td>
                <td class="num">{{ r.row_count }}</td>
                <td class="num">
                  @if (r.status === 'done') {
                    <button erp-button size="sm" type="button" (click)="download(r)">Download</button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
        @if (runs.hasMore()) {
          <div class="pad"><button erp-button size="sm" type="button" [loading]="runs.loading()" (click)="runs.more()">Load more</button></div>
        }
      }
    </erp-dialog>

    <erp-dialog title="Remove this schedule?" [(visible)]="removeOpen" width="420px">
      <p>{{ current()?.name }} is no longer made or sent.</p>
      <div dialog-footer>
        <button erp-button type="button" (click)="removeOpen.set(false)">Keep it</button>
        <button erp-button variant="danger" type="button" (click)="remove()">Remove</button>
      </div>
    </erp-dialog>
  `,
  styles: [
    LINKS,
    `
    .pad {
      padding: var(--sp-3) var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    .scroll table {
      min-width: 1000px;
    }
    .act {
      width: 1%;
      white-space: nowrap;
    }
    small {
      display: block;
      margin-block-start: 2px;
    }
  `,
  ],
})
export class SchedulesPage {
  private readonly api = inject(ReportsApi);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  protected readonly when = (s: ReportSchedule): string => whenText(s.cron);
  protected readonly time = (s: string): string => cellOf('time', s);
  protected readonly label = statusLabel;
  protected readonly catalog = loadState<ReportInfo[]>();
  protected readonly list = listState<ReportSchedule>((c) => this.api.schedules(c));
  protected readonly current = signal<ReportSchedule | null>(null);
  protected readonly formOpen = signal(false);
  protected readonly runsOpen = signal(false);
  protected readonly removeOpen = signal(false);
  protected readonly runs = listState<ScheduleRun>((c) => this.api.scheduleRuns(this.current()!.id, c));
  private readonly titles = computed(() => new Map((this.catalog.data() ?? []).map((r) => [r.id, r.title])));

  constructor() {
    effect(() => {
      this.ctx.companyId();
      untracked(() => {
        this.catalog.run(this.api.catalog());
        this.list.reload();
      });
    });
  }

  protected title(id: string): string {
    return this.titles().get(id) ?? id;
  }

  protected link(s: ReportSchedule): Record<string, string> {
    return { ...s.params, report: s.report_id };
  }

  protected edit(s: ReportSchedule | null): void {
    this.current.set(s);
    this.formOpen.set(true);
  }

  protected open(s: ReportSchedule): void {
    this.current.set(s);
    this.runsOpen.set(true);
    this.runs.reload();
  }

  protected ask(s: ReportSchedule): void {
    this.current.set(s);
    this.removeOpen.set(true);
  }

  protected remove(): void {
    this.api.removeSchedule(this.current()!.id).subscribe({
      next: () => {
        this.removeOpen.set(false);
        this.toast.success('Schedule removed');
        this.list.reload();
      },
      error: (e: unknown) => this.toast.problem(toProblem(e)),
    });
  }

  protected download(r: ScheduleRun): void {
    this.api.runOutput(r.id).subscribe({ next: (t) => saveText(csvName(this.current()!.name, r.started_at.slice(0, 10)), t), error: (e: unknown) => this.toast.problem(toProblem(e)) });
  }
}
