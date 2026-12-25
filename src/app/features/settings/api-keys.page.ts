import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { submitState } from '../../shared/util/submit';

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
  imports: [DataGridComponent, DatePipe, ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-page-header title="API keys" subtitle="Let another program read or write this company's data">
      @if (canCreate) {
        <button erp-button variant="primary" type="button" (click)="add()">Make a key</button>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns"
        [rows]="keys()"
        [loading]="loading()"
        [error]="error()"
        emptyTitle="No keys yet"
        emptyMessage="Make one key for each program, so you can switch one off without touching the others."
        (retry)="load()"
        (rowClick)="selected.set($event)"
      />
    </erp-card>

    <erp-dialog [title]="selected()?.name ?? ''" [side]="true" [visible]="!!selected()" (visibleChange)="$event || selected.set(null)" width="480px">
      @if (selected(); as k) {
        <div class="doc-stack">
          <dl class="facts">
            <div><dt>Starts with</dt><dd><code>{{ k.prefix }}</code></dd></div>
            <div><dt>State</dt><dd>{{ stateText(k) }}</dd></div>
            <div><dt>Last used</dt><dd>{{ k.last_used_at ? (k.last_used_at | date: 'yyyy-MM-dd HH:mm') : 'Never' }}</dd></div>
            <div><dt>Stops on</dt><dd>{{ k.expires_at ? (k.expires_at | date: 'yyyy-MM-dd') : 'Never' }}</dd></div>
          </dl>
          <div>
            <strong>It may ({{ (k.scopes ?? []).length }})</strong>
            <p class="codes">{{ (k.scopes ?? []).join(', ') }}</p>
          </div>
        </div>
      }
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="selected.set(null)">Close</button>
        @if (canRevoke && selected()?.status === 'active') {<button erp-button variant="danger" type="button" (click)="confirm.set(true)">Switch off</button>}
      </ng-container>
    </erp-dialog>
    <erp-dialog title="Switch this key off?" [(visible)]="confirm">
      <p>The program using {{ selected()?.name }} stops working at once. A key cannot be switched on again.</p>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="confirm.set(false)">Cancel</button>
        <button erp-button variant="danger" type="button" (click)="revoke()">Switch off</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="fresh() ? 'Your new key' : 'Make a key'" [side]="true" [visible]="open()" (visibleChange)="$event || close()" width="480px">
      <div class="doc-stack">
        @if (fresh(); as k) {
          <div class="note note-warning" data-new-key>
            <strong>Copy this key now. It is not shown again.</strong>
            <code class="key">{{ k }}</code>
          </div>
          <div><button erp-button type="button" (click)="copy(k)">Copy key</button></div>
        } @else {
          <erp-problem-note [problem]="submit.problem()" />
          <erp-form-field label="Name" [required]="true" [error]="submit.errors()['name']" hint="What will use it, like Web shop."><erp-input [(value)]="name" ariaLabel="Key name" /></erp-form-field>
          <erp-form-field label="It may"><erp-select [options]="access" [(value)]="level" ariaLabel="Key access" /></erp-form-field>
          <erp-form-field label="Stops working on" hint="Empty means never."><erp-input type="date" [(value)]="expires" ariaLabel="Key end date" /></erp-form-field>
        }
      </div>
      <ng-container dialog-footer>
        @if (fresh()) {
          <button erp-button variant="primary" type="button" (click)="close()">I have copied it</button>
        } @else {
          <button erp-button type="button" (click)="close()">Cancel</button>
          <button erp-button variant="primary" type="button" data-make-key [loading]="submit.saving()" (click)="make()">Make key</button>
        }
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .key,
    .codes {
      overflow-wrap: anywhere;
    }
    .codes {
      margin: var(--sp-1) 0 0;
      color: var(--text-muted);
      font-size: 12px;
    }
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
  protected readonly loading = signal(true);
  protected readonly open = signal(false);
  protected readonly confirm = signal(false);
  protected readonly selected = signal<ApiKey | null>(null);
  protected readonly submit = submitState();
  protected readonly columns: GridColumn<ApiKey>[] = [
    { field: 'name', header: 'Name' },
    { field: 'prefix', header: 'Starts with', width: '150px' },
    { field: 'scopes', header: 'It may', width: '150px', format: (k) => `${(k.scopes ?? []).length} permissions` },
    { field: 'last_used_at', header: 'Last used', type: 'date', width: '120px' },
    { field: 'expires_at', header: 'Stops on', type: 'date', width: '120px' },
    { field: 'status', header: 'State', type: 'badge', width: '120px', format: (k) => this.stateText(k), tone: (k) => (k.status === 'active' ? 'success' : 'neutral') },
  ];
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
    this.loading.set(true);
    this.http.get<{ items: ApiKey[] | null }>('/core/api-keys', undefined, { silent: true }).subscribe({
      next: (r) => {
        this.keys.set(r.items ?? []);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected stateText(k: ApiKey): string {
    return k.status === 'active' ? 'On' : k.status === 'expired' ? 'Expired' : 'Off';
  }

  protected add(): void {
    this.submit.reset();
    this.name.set('');
    this.expires.set('');
    this.fresh.set('');
    this.open.set(true);
  }

  protected close(): void {
    this.fresh.set('');
    this.open.set(false);
  }

  protected make(): void {
    const scopes = keyScopes(this.level() ?? 'read', this.grantable, (p) => this.auth.can(p));
    const problem = !this.name().trim() ? 'Give the key a name.' : !scopes.length ? 'You hold no permission this key could carry.' : '';
    if (!this.submit.check(problem ? { name: problem } : {})) return;
    const body = { name: this.name().trim(), scopes, expires_at: this.expires() ? `${this.expires()}T23:59:59Z` : undefined };
    this.submit.run(
      () => this.http.post<ApiKey>('/core/api-keys', body, { silent: true }),
      (k) => {
        this.fresh.set(k.key ?? '');
        this.load();
      },
    );
  }

  protected copy(text: string): void {
    void navigator.clipboard?.writeText(text).then(() => this.toast.success('Copied'));
  }

  protected revoke(): void {
    const k = this.selected();
    if (!k) return;
    this.confirm.set(false);
    this.http.post<ApiKey>(`/core/api-keys/${k.id}/revoke`, {}, { silent: true }).subscribe({
      next: () => {
        this.selected.set(null);
        this.toast.success(`${k.name} switched off`);
        this.load();
      },
      error: (e: unknown) => this.toast.error('Not switched off', toProblem(e).detail),
    });
  }
}
