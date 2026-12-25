import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState, loadState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';

/** core.Webhook */
interface Webhook {
  id: string;
  name: string;
  url: string;
  events: string[] | null;
  is_active: boolean;
  failing_since?: string | null;
  disabled_reason?: string | null;
  previous_secret_valid_until?: string | null;
  version: number;
  /** Only in the answer to "create" and "rotate-secret". */
  secret?: string;
}

/** core.WebhookDelivery; status is pending, succeeded or failed. */
interface Delivery {
  id: string;
  event_type: string;
  status: string;
  attempts: number;
  next_attempt_at?: string | null;
  last_status_code?: number | null;
  last_error?: string | null;
  created_at: string;
}
interface DeliveryDetail extends Delivery {
  payload?: unknown;
  attempt_log?: { attempt: number; status_code?: number | null; error?: string | null; response?: string | null; duration_ms: number; attempted_at: string }[] | null;
}

const STATES: Record<string, { label: string; tone: 'success' | 'danger' | 'warning' }> = {
  succeeded: { label: 'Received', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  pending: { label: 'Waiting', tone: 'warning' },
};

/** A delivery's state in plain words. */
export function deliveryState(status: string): { label: string; tone: 'success' | 'danger' | 'warning' } {
  return STATES[status] ?? { label: status, tone: 'warning' };
}

/** "sales.*, purchase.bill.posted" → the list to send; empty means everything. */
export function eventList(text: string): string[] {
  const list = text.split(/[\s,]+/).filter(Boolean);
  return list.length ? list : ['*'];
}

/** Problem with a new webhook, or null. */
export function webhookProblem(name: string, url: string): string | null {
  if (!name.trim()) return 'Give it a name.';
  if (!/^https:\/\/\S+\.\S+/.test(url.trim())) return 'The address must start with https://';
  return null;
}

/** Settings → Webhooks: tell another program when something happens here (an invoice posted, stock changed). */
@Component({
  selector: 'erp-webhooks-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DataGridComponent,
    DialogComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Webhooks" subtitle="Tell another program when something happens here">
      @if (canCreate) {
        <button erp-button variant="primary" type="button" (click)="edit(null)">Add webhook</button>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns"
        [rows]="hooks()"
        [loading]="loading()"
        [error]="error()"
        emptyTitle="No webhooks yet"
        emptyMessage="Add the address of a program that should hear about invoices, payments or stock."
        (retry)="load()"
        (rowClick)="show($event)"
      />
    </erp-card>

    <erp-dialog [title]="shown()?.name ?? ''" [side]="true" [visible]="!!shown()" (visibleChange)="$event || shown.set(null)" width="760px">
      @if (shown(); as w) {
        <div class="doc-stack">
          <erp-problem-note [problem]="action.problem()" />
          @if (w.failing_since) {<div class="note note-warning">The other side has not answered properly since {{ w.failing_since | date: 'yyyy-MM-dd HH:mm' }}.</div>}
          @if (w.disabled_reason && !w.is_active) {<div class="note note-danger">Switched off: {{ w.disabled_reason }}</div>}
          <dl class="facts">
            <div><dt>Sends to</dt><dd class="url">{{ w.url }}</dd></div>
            <div><dt>What</dt><dd>{{ (w.events ?? []).join(', ') === '*' ? 'Everything' : (w.events ?? []).join(', ') }}</dd></div>
            <div><dt>State</dt><dd>{{ state(w) }}</dd></div>
          </dl>
          @if (canEdit) {
            <div class="btns">
              <button erp-button type="button" data-test-webhook (click)="test(w)">Send a test</button>
              <button erp-button type="button" (click)="edit(w)">Change</button>
              <button erp-button type="button" (click)="confirm.set('rotate')">New signing secret</button>
              @if (canDelete) {<button erp-button variant="ghost" type="button" (click)="confirm.set('delete')">Delete</button>}
            </div>
          }
          <strong>Sent</strong>
          <erp-data-grid
            [columns]="sentColumns"
            [rows]="deliveries.rows()"
            [loading]="deliveries.loading()"
            [error]="deliveries.error()"
            [hasMore]="deliveries.hasMore()"
            emptyTitle="Nothing sent yet"
            emptyMessage="Send a test to check the address."
            (loadMore)="deliveries.more()"
            (retry)="deliveries.reload()"
            (rowClick)="openDelivery($event)"
          />
        </div>
      }
    </erp-dialog>

    <erp-dialog [title]="picked()?.event_type ?? ''" [side]="true" [visible]="!!picked()" (visibleChange)="$event || picked.set(null)" width="560px">
      @if (picked(); as d) {
        <div class="doc-stack">
          <div class="btns"><erp-badge [tone]="stateOf(d.status).tone">{{ stateOf(d.status).label }}</erp-badge><span class="muted">{{ d.created_at | date: 'yyyy-MM-dd HH:mm:ss' }}</span></div>
          @if (detail.data(); as x) {
            <strong>Tries</strong>
            <ul class="rows tries">
              @for (a of x.attempt_log ?? []; track a.attempt) {
                <li>
                  <span>{{ a.attempted_at | date: 'HH:mm:ss' }} · {{ a.status_code ? 'answer ' + a.status_code : 'no answer' }} · {{ a.duration_ms }} ms</span>
                  @if (a.error || a.response) {<span class="muted url">{{ a.error || a.response }}</span>}
                </li>
              } @empty {
                <li class="muted">Not tried yet.</li>
              }
            </ul>
            <strong>What was sent</strong>
            <pre>{{ pretty(x.payload) }}</pre>
          } @else if (detail.loading()) {
            <erp-skeleton [lines]="4" height="20px" />
          } @else if (detail.error()) {
            <erp-problem-note [problem]="detail.error()" />
          }
        </div>
      }
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="picked.set(null)">Close</button>
        @if (canEdit && picked()?.status !== 'succeeded') {<button erp-button variant="primary" type="button" [loading]="action.saving()" (click)="retry()">Send again</button>}
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="secret() ? 'Signing secret' : editing() ? 'Change webhook' : 'New webhook'" [side]="true" [visible]="open()" (visibleChange)="$event || close()" width="520px">
      <div class="doc-stack">
        @if (secret(); as x) {
          <div class="note note-warning" data-new-secret>
            <strong>Copy the signing secret now. It is not shown again.</strong>
            <code class="url">{{ x }}</code>
            <span>The other program checks each message with it.{{ until() ? ' The old secret also works until ' + (until() | date: 'yyyy-MM-dd HH:mm') + '.' : '' }}</span>
          </div>
          <div><button erp-button type="button" (click)="copy(x)">Copy secret</button></div>
        } @else {
          <erp-problem-note [problem]="submit.problem()" />
          <erp-form-field label="Name" [required]="true" [error]="submit.errors()['name']"><erp-input [(value)]="name" placeholder="Web shop" ariaLabel="Webhook name" /></erp-form-field>
          <erp-form-field label="Send to" [required]="true" hint="An https address." [error]="submit.errors()['url']"><erp-input [(value)]="url" placeholder="https://" ariaLabel="Webhook address" /></erp-form-field>
          <erp-form-field label="What to send" hint="Empty sends everything. Or name some: sales.*, purchase.bill.posted" [error]="submit.errors()['events']"><erp-input [(value)]="events" ariaLabel="Webhook events" /></erp-form-field>
          @if (editing()) {
            <div class="btns"><button class="sw" type="button" role="switch" aria-labelledby="wh-on" [attr.aria-checked]="active()" (click)="active.set(!active())"><i></i></button><span id="wh-on">Webhook is on</span></div>
          }
        }
      </div>
      <ng-container dialog-footer>
        @if (secret()) {
          <button erp-button variant="primary" type="button" (click)="close()">I have copied it</button>
        } @else {
          <button erp-button type="button" (click)="close()">Cancel</button>
          <button erp-button variant="primary" type="button" data-save-webhook [loading]="submit.saving()" (click)="save()">Save webhook</button>
        }
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="confirm() === 'delete' ? 'Delete this webhook?' : 'Make a new signing secret?'" [visible]="!!confirm()" (visibleChange)="$event || confirm.set(null)">
      <p>{{ confirm() === 'delete' ? 'Nothing more is sent to ' + (shown()?.url ?? '') + '.' : 'Give the new secret to the other program. The old one keeps working for a short time.' }}</p>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="confirm.set(null)">Cancel</button>
        <button erp-button [variant]="confirm() === 'delete' ? 'danger' : 'primary'" type="button" (click)="confirmed()">{{ confirm() === 'delete' ? 'Delete webhook' : 'Make new secret' }}</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .url {
      overflow-wrap: anywhere;
    }
    .btns {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--sp-2);
    }
    .tries > li {
      display: grid;
      padding-inline: 0;
      font-size: 13px;
    }
    pre {
      max-block-size: 320px;
      margin: 0;
      padding: var(--sp-3);
      overflow: auto;
      border-radius: var(--r-md);
      background: var(--surface-2);
      font-size: 12px;
    }
  `,
})
export class WebhooksPage {
  private readonly http = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('core.webhook.create');
  protected readonly canEdit = this.auth.can('core.webhook.edit');
  protected readonly canDelete = this.auth.can('core.webhook.delete');
  protected readonly stateOf = deliveryState;

  protected readonly hooks = signal<Webhook[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly columns: GridColumn<Webhook>[] = [
    { field: 'name', header: 'Name' },
    { field: 'url', header: 'Sends to' },
    { field: 'events', header: 'What', format: (w) => ((w.events ?? []).join() === '*' ? 'Everything' : (w.events ?? []).join(', ')) },
    { field: 'is_active', header: 'State', type: 'badge', width: '110px', format: (w) => this.state(w), tone: (w) => (!w.is_active ? 'neutral' : w.failing_since ? 'danger' : 'success') },
  ];

  protected readonly shown = signal<Webhook | null>(null);
  protected readonly deliveries = listState<Delivery>((cursor) => this.http.list<Delivery>(`/core/webhooks/${this.shown()?.id}/deliveries`, { cursor, limit: 25 }, { silent: true }));
  protected readonly sentColumns: GridColumn<Delivery>[] = [
    { field: 'created_at', header: 'When', width: '150px', format: (d) => new Date(d.created_at).toLocaleString('sv').slice(0, 16) },
    { field: 'event_type', header: 'What' },
    { field: 'attempts', header: 'Tries', width: '70px', format: (d) => String(d.attempts) },
    { field: 'last_status_code', header: 'Answer', width: '90px', format: (d) => String(d.last_status_code ?? '') },
    { field: 'status', header: 'State', type: 'badge', width: '110px', format: (d) => deliveryState(d.status).label, tone: (d) => deliveryState(d.status).tone },
  ];
  protected readonly picked = signal<Delivery | null>(null);
  protected readonly detail = loadState<DeliveryDetail>();
  protected readonly action = submitState();
  protected readonly confirm = signal<'delete' | 'rotate' | null>(null);

  protected readonly open = signal(false);
  protected readonly editing = signal<Webhook | null>(null);
  protected readonly submit = submitState();
  protected readonly name = signal('');
  protected readonly url = signal('');
  protected readonly events = signal('');
  protected readonly active = signal(true);
  protected readonly secret = signal('');
  protected readonly until = signal('');

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected state(w: Webhook): string {
    return !w.is_active ? 'Off' : w.failing_since ? 'Failing' : 'On';
  }

  protected pretty(v: unknown): string {
    return JSON.stringify(v ?? null, null, 2);
  }

  protected load(): void {
    this.error.set(null);
    this.loading.set(true);
    this.http.get<{ items: Webhook[] | null }>('/core/webhooks', undefined, { silent: true }).subscribe({
      next: (r) => {
        this.hooks.set(r.items ?? []);
        this.loading.set(false);
        const id = this.shown()?.id;
        if (id) this.shown.set(this.hooks().find((w) => w.id === id) ?? null);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected show(w: Webhook): void {
    this.action.reset();
    this.shown.set(w);
    this.deliveries.reload();
  }

  protected openDelivery(d: Delivery): void {
    this.picked.set(d);
    this.detail.set(null);
    this.detail.run(this.http.get<DeliveryDetail>(`/core/webhook-deliveries/${d.id}`, undefined, { silent: true }));
  }

  protected edit(w: Webhook | null): void {
    this.submit.reset();
    this.secret.set('');
    this.until.set('');
    this.editing.set(w);
    this.name.set(w?.name ?? '');
    this.url.set(w?.url ?? '');
    this.events.set((w?.events ?? []).filter((e) => e !== '*').join(', '));
    this.active.set(w?.is_active ?? true);
    this.open.set(true);
  }

  protected close(): void {
    this.secret.set('');
    this.open.set(false);
  }

  protected save(): void {
    const p = webhookProblem(this.name(), this.url());
    if (!this.submit.check(p ? { [this.name().trim() ? 'url' : 'name']: p } : {})) return;
    const old = this.editing();
    const body = { name: this.name().trim(), url: this.url().trim(), events: eventList(this.events()) };
    this.submit.run(
      () =>
        old
          ? this.http.put<Webhook>(`/core/webhooks/${old.id}`, { ...body, is_active: this.active(), version: old.version }, { silent: true })
          : this.http.post<Webhook>('/core/webhooks', body, { silent: true }),
      (w) => {
        if (w.secret) this.secret.set(w.secret);
        else this.close();
        this.toast.success(`${w.name} saved`);
        this.load();
      },
    );
  }

  protected copy(text: string): void {
    void navigator.clipboard?.writeText(text).then(() => this.toast.success('Copied'));
  }

  protected test(w: Webhook): void {
    this.action.run(
      () => this.http.post(`/core/webhooks/${w.id}/test`, {}, { silent: true }),
      () => {
        this.toast.success('Test sent', 'The answer shows in the list in a moment.');
        this.deliveries.reload();
      },
    );
  }

  protected retry(): void {
    const d = this.picked();
    if (!d) return;
    this.action.run(
      () => this.http.post(`/core/webhook-deliveries/${d.id}/retry`, {}, { silent: true }),
      () => {
        this.picked.set(null);
        this.toast.success('Sending again');
        this.deliveries.reload();
      },
      () => this.picked.set(null),
    );
  }

  protected confirmed(): void {
    const w = this.shown();
    const what = this.confirm();
    this.confirm.set(null);
    if (!w || !what) return;
    if (what === 'delete') {
      this.action.run(
        () => this.http.delete(`/core/webhooks/${w.id}`, { silent: true }),
        () => {
          this.shown.set(null);
          this.toast.success(`${w.name} deleted`);
          this.load();
        },
      );
      return;
    }
    this.action.run(
      () => this.http.post<Webhook>(`/core/webhooks/${w.id}/rotate-secret`, {}, { silent: true }),
      (r) => {
        this.edit(w);
        this.secret.set(r.secret ?? '');
        this.until.set(r.previous_secret_valid_until ?? '');
        this.load();
      },
    );
  }
}
