import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ContextStore } from '../../core/context/context.store';
import { ApiClient } from '../../core/http/api-client';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState } from '../../shared/util/load';

/** GET /core/job-runs item: one run of a background job. */
export interface JobRun {
  id: string;
  company_id?: string;
  job: string;
  slot_at?: string;
  started_at: string;
  finished_at?: string;
  status: string;
  error?: string;
  rows?: number;
  worker?: string;
  duration_ms?: number;
}

const STATES: Record<string, { label: string; tone: 'success' | 'danger' | 'warning' | 'info' | 'neutral' }> = {
  succeeded: { label: 'Done', tone: 'success' },
  running: { label: 'Running', tone: 'info' },
  failed: { label: 'Failed', tone: 'danger' },
  abandoned: { label: 'Stopped midway', tone: 'warning' },
  skipped: { label: 'Skipped', tone: 'neutral' },
};

export function jobState(status: string): (typeof STATES)[string] {
  return STATES[status] ?? { label: status, tone: 'neutral' };
}

/** "inventory.expiry_block" → "Expiry block". */
export function jobLabel(job: string): string {
  const w = (job.split('.').pop() ?? job).replace(/[_-]/g, ' ');
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** 950 → "1 s", 95000 → "1 min 35 s". */
export function durationText(ms: number | undefined): string {
  if (ms === undefined || ms === null) return '';
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** Settings → Background Jobs: nightly and timed work (reminders, reports, expiry checks), and what failed. */
@Component({
  selector: 'erp-job-runs-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, BadgeComponent, ButtonComponent, CardComponent, DataGridComponent, DialogComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Background jobs" subtitle="Work the system does by itself: reminders, scheduled reports, expiry checks">
      <button erp-button type="button" (click)="list.reload()">Refresh</button>
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-select class="filter" [options]="jobs()" [(value)]="job" ariaLabel="Job" />
        <erp-select class="filter" [options]="states" [(value)]="status" ariaLabel="State" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No job has run"
        emptyMessage="Jobs show here after the background worker has run them."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="selected.set($event)"
      />
    </erp-card>
    <erp-dialog [title]="selected() ? jobLabel(selected()!.job) : ''" [side]="true" [visible]="!!selected()" (visibleChange)="$event || selected.set(null)" width="480px">
      @if (selected(); as r) {
        <div class="doc-stack">
          <div><erp-badge [tone]="state(r.status).tone">{{ state(r.status).label }}</erp-badge></div>
          @if (r.error) {<div class="note note-danger">{{ r.error }}</div>}
          <dl class="facts">
            <div><dt>Job</dt><dd>{{ r.job }}</dd></div>
            @if (r.slot_at) {<div><dt>Planned for</dt><dd>{{ r.slot_at | date: 'yyyy-MM-dd HH:mm' }}</dd></div>}
            <div><dt>Started</dt><dd>{{ r.started_at | date: 'yyyy-MM-dd HH:mm:ss' }}</dd></div>
            <div><dt>Finished</dt><dd>{{ r.finished_at ? (r.finished_at | date: 'yyyy-MM-dd HH:mm:ss') : 'Not yet' }}</dd></div>
            <div><dt>Took</dt><dd>{{ duration(r.duration_ms) }}</dd></div>
            <div><dt>Rows</dt><dd>{{ r.rows ?? 0 }}</dd></div>
          </dl>
        </div>
      }
      <ng-container dialog-footer><button erp-button type="button" (click)="selected.set(null)">Close</button></ng-container>
    </erp-dialog>
  `,
})
export class JobRunsPage {
  private readonly api = inject(ApiClient);
  private readonly ctx = inject(ContextStore);
  protected readonly state = jobState;
  protected readonly jobLabel = jobLabel;
  protected readonly duration = durationText;
  protected readonly job = signal<string | null>('');
  protected readonly status = signal<string | null>('');
  protected readonly list = listState<JobRun>((cursor) => this.api.list<JobRun>('/core/job-runs', { job: this.job() || null, status: this.status() || null, cursor, limit: 50 }, { silent: true }));
  protected readonly selected = signal<JobRun | null>(null);
  protected readonly states = [{ value: '', label: 'Every state' }, ...Object.entries(STATES).map(([value, s]) => ({ value, label: s.label }))];
  /** Jobs seen so far: there is no list of jobs to ask for. */
  private readonly seen = signal<string[]>([]);
  protected readonly jobs = computed(() => [{ value: '', label: 'Every job' }, ...this.seen().map((j) => ({ value: j, label: jobLabel(j) }))]);
  protected readonly columns: GridColumn<JobRun>[] = [
    { field: 'started_at', header: 'Started', width: '150px', format: (r) => new Date(r.started_at).toLocaleString('sv').slice(0, 16) },
    { field: 'job', header: 'Job', format: (r) => jobLabel(r.job) },
    { field: 'duration_ms', header: 'Took', width: '110px', format: (r) => durationText(r.duration_ms) },
    { field: 'rows', header: 'Rows', width: '90px', format: (r) => String(r.rows ?? 0) },
    { field: 'error', header: 'Problem' },
    { field: 'status', header: 'State', type: 'badge', width: '130px', format: (r) => jobState(r.status).label, tone: (r) => jobState(r.status).tone },
  ];

  constructor() {
    effect(() => {
      this.job();
      this.status();
      if (this.ctx.companyId()) untracked(() => this.list.reload());
    });
    effect(() => {
      const now = this.list.rows().map((r) => r.job);
      untracked(() => {
        const all = [...new Set([...this.seen(), ...now])].sort();
        if (all.length !== this.seen().length) this.seen.set(all);
      });
    });
  }
}
