import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';

interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: string[] | null;
  expires_at: string | null;
  last_used_at: string | null;
  status: string;
  /** Only in the answer to "create". */
  key?: string;
}

const ACCESS = [
  { value: 'read', label: 'Read only' },
  { value: 'all', label: 'Everything I can do' },
];

/** What a key may do: the permissions the maker holds, all of them or only the "view" ones. */
export function keyScopes(access: string, grantable: string[], can: (p: string) => boolean): string[] {
  return grantable.filter((p) => can(p) && (access === 'all' || p.endsWith('.view')));
}

/** Settings → API Keys: keys for other programs (a web shop, a script) to use this company's data. */
@Component({
  selector: 'erp-api-keys-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="API Keys" subtitle="Let another program read or write this company's data" />
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <div class="doc-stack">
        @if (canCreate) {
          <erp-card title="Make a key">
            <div class="row">
              <erp-form-field label="Name" hint="What will use it, like Web shop."><erp-input [(value)]="name" ariaLabel="Key name" /></erp-form-field>
              <erp-form-field label="It may"><erp-select [options]="access" [(value)]="level" ariaLabel="Key access" /></erp-form-field>
              <erp-form-field label="Stops working on" hint="Empty = never."><erp-input type="date" [(value)]="expires" ariaLabel="Key end date" /></erp-form-field>
              <button erp-button variant="primary" type="button" data-make-key [loading]="busy()" (click)="make()">Make key</button>
            </div>
            @if (formError()) {<p class="err" role="alert">{{ formError() }}</p>}
            @if (fresh(); as k) {
              <div class="note" data-new-key>
                <strong>Copy this key now. It is not shown again.</strong>
                <code>{{ k }}</code>
                <button erp-button size="sm" type="button" (click)="copy(k)">Copy</button>
              </div>
            }
          </erp-card>
        }
        <erp-card [flush]="true">
          <table class="erp-table" aria-label="API keys">
            <thead><tr><th>Name</th><th>Starts with</th><th>It may</th><th>Last used</th><th>Stops on</th><th>State</th><th></th></tr></thead>
            <tbody>
              @for (k of keys(); track k.id) {
                <tr>
                  <td>{{ k.name }}</td>
                  <td><code>{{ k.prefix }}</code></td>
                  <td>{{ (k.scopes ?? []).length }} permission(s)</td>
                  <td>{{ k.last_used_at ? (k.last_used_at | date: 'mediumDate') : 'Never' }}</td>
                  <td>{{ k.expires_at ? (k.expires_at | date: 'mediumDate') : 'Never' }}</td>
                  <td>{{ k.status }}</td>
                  <td class="acts">@if (canRevoke && k.status === 'active') {<button erp-button size="sm" variant="danger" type="button" (click)="revoke(k)">Switch off</button>}</td>
                </tr>
              } @empty {
                <tr><td colspan="7" class="muted">No keys yet.</td></tr>
              }
            </tbody>
          </table>
        </erp-card>
      </div>
    }
  `,
  styles: `
    .row { display: flex; gap: var(--sp-3); align-items: flex-end; flex-wrap: wrap; }
    .note { display: flex; gap: var(--sp-3); align-items: center; flex-wrap: wrap; margin-top: var(--sp-3); }
    .note code { word-break: break-all; }
    .acts { text-align: right; }
    .err { color: var(--danger); }
  `,
})
export class ApiKeysPage {
  private readonly http = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('core.api_key.create');
  protected readonly canRevoke = this.auth.can('core.api_key.delete');
  protected readonly access = ACCESS;
  protected readonly keys = signal<ApiKey[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly name = signal('');
  protected readonly level = signal<string | null>('read');
  protected readonly expires = signal('');
  protected readonly fresh = signal('');
  protected readonly formError = signal('');
  protected readonly busy = signal(false);
  private grantable: string[] = [];

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
    this.http.get<{ items: string[] | null }>('/permissions', undefined, { silent: true }).subscribe({
      next: (r) => (this.grantable = r.items ?? []),
      // Without the catalog: the permissions the person holds by name.
      error: () => (this.grantable = [...this.auth.permissions()].filter((p) => p !== '*')),
    });
  }

  protected load(): void {
    this.error.set(null);
    this.http.get<{ items: ApiKey[] | null }>('/core/api-keys', undefined, { silent: true }).subscribe({
      next: (r) => this.keys.set(r.items ?? []),
      error: (e: unknown) => this.error.set(toProblem(e)),
    });
  }

  protected make(): void {
    if (!this.name().trim()) return this.formError.set('Give the key a name.');
    const scopes = keyScopes(this.level() ?? 'read', this.grantable, (p) => this.auth.can(p));
    if (!scopes.length) return this.formError.set('You hold no permission this key could carry.');
    this.busy.set(true);
    const body = { name: this.name().trim(), scopes, expires_at: this.expires() ? `${this.expires()}T23:59:59Z` : undefined };
    this.http.post<ApiKey>('/core/api-keys', body, { silent: true }).subscribe({
      next: (k) => {
        this.busy.set(false);
        this.name.set('');
        this.expires.set('');
        this.formError.set('');
        this.fresh.set(k.key ?? '');
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.formError.set(pr.detail || pr.title);
      },
    });
  }

  protected copy(text: string): void {
    void navigator.clipboard?.writeText(text).then(() => this.toast.success('Copied'));
  }

  protected revoke(k: ApiKey): void {
    this.http.post<ApiKey>(`/core/api-keys/${k.id}/revoke`, {}, { silent: true }).subscribe({
      next: () => {
        this.toast.success(`${k.name} switched off`);
        this.load();
      },
      error: (e: unknown) => this.toast.error('Not switched off', toProblem(e).detail),
    });
  }
}
