import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';

interface Webhook {
  id: string;
  name: string;
  url: string;
  events: string[] | null;
  is_active: boolean;
  failing_since: string | null;
  disabled_reason: string | null;
  version: number;
  /** Only in the answer to "create". */
  secret?: string;
}

interface Delivery {
  id: string;
  event_type: string;
  status: string;
  attempts: number;
  last_status_code: number | null;
  last_error: string | null;
  created_at: string;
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
  imports: [DatePipe, ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent],
  template: `
    <erp-page-header title="Webhooks" subtitle="Tell another program when something happens here" />
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <div class="doc-stack">
        @if (canCreate) {
          <erp-card title="Add a webhook">
            <div class="row">
              <erp-form-field label="Name"><erp-input [(value)]="name" ariaLabel="Webhook name" /></erp-form-field>
              <erp-form-field label="Send to" hint="An https address." class="wide"><erp-input [(value)]="url" ariaLabel="Webhook address" /></erp-form-field>
              <erp-form-field label="What to send" hint="Empty = everything. Or like sales.*, purchase.bill.posted"><erp-input [(value)]="events" ariaLabel="Webhook events" /></erp-form-field>
              <button erp-button variant="primary" type="button" data-save-webhook [loading]="busy()" (click)="save()">Add webhook</button>
            </div>
            @if (formError()) {<p class="err" role="alert">{{ formError() }}</p>}
            @if (secret(); as s) {
              <div class="note" data-new-secret>
                <strong>Copy the signing secret now. It is not shown again.</strong>
                <code>{{ s }}</code>
              </div>
            }
          </erp-card>
        }
        <erp-card [flush]="true">
          <table class="erp-table" aria-label="Webhooks">
            <thead><tr><th>Name</th><th>Sends to</th><th>What</th><th>State</th><th></th></tr></thead>
            <tbody>
              @for (w of hooks(); track w.id) {
                <tr>
                  <td>{{ w.name }}</td>
                  <td class="url">{{ w.url }}</td>
                  <td>{{ (w.events ?? []).join(', ') }}</td>
                  <td>{{ state(w) }}</td>
                  <td class="acts">
                    <button erp-button size="sm" type="button" (click)="showDeliveries(w)">Sent</button>
                    @if (canEdit) {
                      <button erp-button size="sm" type="button" data-test-webhook (click)="test(w)">Send a test</button>
                      <button erp-button size="sm" type="button" (click)="toggle(w)">{{ w.is_active ? 'Switch off' : 'Switch on' }}</button>
                    }
                    @if (canDelete) {<button erp-button size="sm" variant="danger" type="button" (click)="remove(w)">Delete</button>}
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="5" class="muted">No webhooks yet.</td></tr>
              }
            </tbody>
          </table>
        </erp-card>
        @if (shown(); as w) {
          <erp-card [title]="'Sent to ' + w.name" [flush]="true">
            <table class="erp-table" aria-label="Webhook deliveries">
              <thead><tr><th>When</th><th>What</th><th>State</th><th class="num">Tries</th><th>Answer</th><th></th></tr></thead>
              <tbody>
                @for (d of deliveries(); track d.id) {
                  <tr>
                    <td>{{ d.created_at | date: 'short' }}</td>
                    <td>{{ d.event_type }}</td>
                    <td>{{ d.status }}</td>
                    <td class="num">{{ d.attempts }}</td>
                    <td>{{ d.last_status_code ?? '' }} {{ d.last_error ?? '' }}</td>
                    <td class="acts">@if (canEdit && d.status !== 'delivered') {<button erp-button size="sm" type="button" (click)="retry(d)">Send again</button>}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="muted">Nothing sent yet.</td></tr>
                }
              </tbody>
            </table>
          </erp-card>
        }
      </div>
    }
  `,
  styles: `
    .row { display: flex; gap: var(--sp-3); align-items: flex-end; flex-wrap: wrap; }
    .wide { min-width: 300px; }
    .note { display: flex; gap: var(--sp-3); align-items: center; flex-wrap: wrap; margin-top: var(--sp-3); }
    .note code, .url { word-break: break-all; }
    .acts { display: flex; gap: var(--sp-2); justify-content: flex-end; flex-wrap: wrap; }
    .err { color: var(--danger); }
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
  protected readonly hooks = signal<Webhook[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly name = signal('');
  protected readonly url = signal('');
  protected readonly events = signal('');
  protected readonly secret = signal('');
  protected readonly formError = signal('');
  protected readonly busy = signal(false);
  protected readonly shown = signal<Webhook | null>(null);
  protected readonly deliveries = signal<Delivery[]>([]);

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected state(w: Webhook): string {
    if (!w.is_active) return w.disabled_reason ? `Off: ${w.disabled_reason}` : 'Off';
    return w.failing_since ? 'Failing' : 'On';
  }

  protected load(): void {
    this.error.set(null);
    this.http.get<{ items: Webhook[] | null }>('/core/webhooks', undefined, { silent: true }).subscribe({
      next: (r) => this.hooks.set(r.items ?? []),
      error: (e: unknown) => this.error.set(toProblem(e)),
    });
  }

  protected save(): void {
    const p = webhookProblem(this.name(), this.url());
    if (p) return this.formError.set(p);
    this.busy.set(true);
    this.http.post<Webhook>('/core/webhooks', { name: this.name().trim(), url: this.url().trim(), events: eventList(this.events()) }, { silent: true }).subscribe({
      next: (w) => {
        this.busy.set(false);
        this.name.set('');
        this.url.set('');
        this.events.set('');
        this.formError.set('');
        this.secret.set(w.secret ?? '');
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.formError.set(Object.values(fieldErrors(pr)).join(' ') || pr.detail || pr.title);
      },
    });
  }

  private act(send: () => import('rxjs').Observable<unknown>, done: string): void {
    send().subscribe({
      next: () => {
        this.toast.success(done);
        this.load();
        const w = this.shown();
        if (w) this.showDeliveries(w);
      },
      error: (e: unknown) => this.toast.error('That did not work', toProblem(e).detail),
    });
  }

  protected test(w: Webhook): void {
    this.shown.set(w);
    this.act(() => this.http.post(`/core/webhooks/${w.id}/test`, {}, { silent: true }), 'Test queued');
  }

  protected toggle(w: Webhook): void {
    this.act(() => this.http.put(`/core/webhooks/${w.id}`, { name: w.name, url: w.url, events: w.events ?? ['*'], is_active: !w.is_active, version: w.version }, { silent: true }), w.is_active ? 'Switched off' : 'Switched on');
  }

  protected remove(w: Webhook): void {
    if (this.shown()?.id === w.id) this.shown.set(null);
    this.act(() => this.http.delete(`/core/webhooks/${w.id}`, { silent: true }), `${w.name} deleted`);
  }

  protected retry(d: Delivery): void {
    this.act(() => this.http.post(`/core/webhook-deliveries/${d.id}/retry`, {}, { silent: true }), 'Sending again');
  }

  protected showDeliveries(w: Webhook): void {
    this.shown.set(w);
    this.http.get<{ items: Delivery[] | null }>(`/core/webhooks/${w.id}/deliveries`, undefined, { silent: true }).subscribe({
      next: (r) => this.deliveries.set(r.items ?? []),
      error: () => this.deliveries.set([]),
    });
  }
}
