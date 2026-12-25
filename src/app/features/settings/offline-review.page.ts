import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { map } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';

interface Conflict {
  id: string;
  code: string;
  line_no?: number;
  details: Record<string, unknown>;
  doc_no?: string;
  /** The receipt is waiting and has not posted. */
  held?: boolean;
  status: 'open' | 'resolved';
  resolution?: string;
  resolution_note?: string;
  created_at: string;
}

interface FailedReceipt {
  id: string;
  seq: number;
  error_code: string;
  error_detail: string;
  created_at: string;
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Settings → Offline receipts: what a till sold while offline is posted as rung up; every rule it broke
 * waits here for a supervisor. A receipt held for stock is posted or dropped from here.
 */
@Component({
  selector: 'erp-offline-review-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, DataGridComponent],
  styles: `
    .stack { display: grid; gap: var(--sp-4); }
    dl { display: grid; grid-template-columns: auto 1fr; gap: var(--sp-2) var(--sp-4); margin: 0; }
    dt { color: var(--text-muted); }
    dd { margin: 0; text-align: end; }
  `,
  template: `
    <erp-page-header [title]="'settings.review.title' | transloco" [subtitle]="'settings.review.subtitle' | transloco">
      <div class="seg" role="group">
        @for (s of states; track s) {
          <button type="button" [attr.aria-pressed]="state() === s" (click)="state.set(s)">{{ 'settings.review.' + s | transloco }}</button>
        }
      </div>
    </erp-page-header>
    <div class="doc-stack">
      <erp-card [flush]="true">
        <erp-data-grid
          [columns]="columns()"
          [rows]="list.data() ?? []"
          [loading]="list.loading()"
          [error]="list.error()"
          [emptyTitle]="'settings.review.empty' | transloco"
          [emptyMessage]="'settings.review.emptyHint' | transloco"
          (retry)="load()"
          (rowClick)="pick($event)"
        />
      </erp-card>
      @if (failed.data()?.length) {
        <erp-card [flush]="true" [title]="'settings.review.failed' | transloco">
          <erp-data-grid [columns]="failedColumns()" [rows]="failed.data() ?? []" />
        </erp-card>
        <p class="muted">{{ 'settings.review.failedHint' | transloco }}</p>
      }
    </div>

    <erp-dialog [side]="true" width="440px" [title]="current()?.doc_no || ('settings.review.receipt' | transloco)" [visible]="!!current()" (visibleChange)="!$event && current.set(null)">
      @if (current(); as c) {
        <div class="stack">
          <dl>
            <dt>{{ 'settings.review.problem' | transloco }}</dt>
            <dd>{{ 'settings.review.code.' + c.code | transloco }}</dd>
            <dt>{{ 'settings.review.when' | transloco }}</dt>
            <dd>{{ when(c.created_at) }}</dd>
            @for (d of details(c); track d[0]) {
              <dt>{{ d[0] }}</dt>
              <dd>{{ d[1] }}</dd>
            }
            @if (c.status === 'resolved') {
              <dt>{{ 'settings.review.result' | transloco }}</dt>
              <dd>{{ 'settings.review.' + c.resolution | transloco }}</dd>
              <dt>{{ 'settings.review.note' | transloco }}</dt>
              <dd>{{ c.resolution_note || '—' }}</dd>
            }
          </dl>
          @if (c.status === 'open') {
            @if (canResolve()) {
              <erp-form-field [label]="'settings.review.note' | transloco" [hint]="c.held ? ('settings.review.noteNeeded' | transloco) : ''">
                <erp-input [value]="note()" (valueChange)="note.set($event)" [ariaLabel]="'settings.review.note' | transloco" />
              </erp-form-field>
            } @else {
              <p class="note note-info">{{ 'settings.review.noPermission' | transloco }}</p>
            }
          }
          <erp-problem-note [problem]="problem()" />
        </div>
      }
      <ng-container dialog-footer>
        @if (current()?.status === 'open' && canResolve()) {
          @if (current()?.held) {
            <button erp-button variant="danger" type="button" [disabled]="busy() || !note().trim()" (click)="resolve('dismiss')">{{ 'settings.review.dismiss' | transloco }}</button>
            <button erp-button variant="primary" type="button" [disabled]="busy()" (click)="resolve('post')">{{ 'settings.review.post' | transloco }}</button>
          } @else {
            <button erp-button variant="primary" type="button" [disabled]="busy()" (click)="resolve('accept')">{{ 'settings.review.accept' | transloco }}</button>
          }
        }
      </ng-container>
    </erp-dialog>
  `,
})
export class OfflineReviewPage {
  private readonly api = inject(ApiClient);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('settings');

  protected readonly states = ['open', 'resolved'] as const;
  protected readonly state = signal<'open' | 'resolved'>('open');
  protected readonly list = loadState<Conflict[]>();
  protected readonly failed = loadState<FailedReceipt[]>();
  protected readonly current = signal<Conflict | null>(null);
  protected readonly note = signal('');
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly canResolve = computed(() => this.auth.can('pos.override.grant'));
  protected readonly when = when;

  protected readonly columns = computed<GridColumn<Conflict>[]>(() => {
    const t = this.t();
    return [
      { field: 'doc_no', header: t('settings.review.receipt'), width: '160px', format: (c) => c.doc_no || '—' },
      { field: 'code', header: t('settings.review.problem'), format: (c) => t('settings.review.code.' + c.code) },
      { field: 'created_at', header: t('settings.review.when'), width: '180px', format: (c) => when(c.created_at) },
      {
        field: 'status',
        header: t('settings.review.status'),
        width: '180px',
        type: 'badge',
        format: (c) => t('settings.review.' + (c.status === 'resolved' ? (c.resolution ?? 'resolved') : c.held ? 'held' : 'posted')),
        tone: (c) => (c.status === 'resolved' ? 'neutral' : c.held ? 'warning' : 'info'),
      },
    ];
  });

  protected readonly failedColumns = computed<GridColumn<FailedReceipt>[]>(() => {
    const t = this.t();
    return [
      { field: 'created_at', header: t('settings.review.when'), width: '180px', format: (f) => when(f.created_at) },
      { field: 'error_detail', header: t('settings.review.error'), format: (f) => f.error_detail || f.error_code },
    ];
  });

  constructor() {
    effect(() => {
      this.state();
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.list.run(this.api.get<{ items: Conflict[] }>('/pos/sync/conflicts', { status: this.state(), limit: 200 }).pipe(map((p) => p.items)));
    this.failed.run(this.api.get<{ items: FailedReceipt[] }>('/pos/sync/failed').pipe(map((p) => p.items)));
  }

  protected pick(c: Conflict): void {
    this.note.set('');
    this.problem.set(null);
    this.current.set(c);
  }

  /** Plain values of the entry ("balance: -2"); ids say nothing to a person. */
  protected details(c: Conflict): [string, string][] {
    return Object.entries(c.details ?? {})
      .filter(([k, v]) => v !== null && typeof v !== 'object' && !k.endsWith('_id') && k !== 'policy')
      .map(([k, v]) => [k === 'detail' ? this.t()('settings.review.detail') : k.replace(/_/g, ' '), String(v)]);
  }

  protected resolve(action: 'accept' | 'post' | 'dismiss'): void {
    const c = this.current();
    if (!c || this.busy()) return;
    this.busy.set(true);
    this.problem.set(null);
    this.api.post(`/pos/sync/conflicts/${c.id}/resolve`, { action, note: this.note().trim() }).subscribe({
      next: () => {
        this.busy.set(false);
        this.current.set(null);
        this.toast.success(this.t()('settings.review.saved'));
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.problem.set(toProblem(e));
      },
    });
  }
}
