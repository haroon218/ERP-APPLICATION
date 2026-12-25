import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ApiClient } from '../../core/http/api-client';
import { AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState, today } from '../../shared/util/load';
import { addDays } from '../../shared/util/dates';
import { UserRow, UsersApi } from './users.api';

/** GET /audit/log item (platform/audit Entry): who did what to which record. */
export interface AuditEntry {
  id: string;
  occurred_at: string;
  user_id?: string;
  api_key_id?: string;
  entity: string;
  entity_id?: string;
  action: string;
  before?: unknown;
  after?: unknown;
  ip?: string;
  user_agent?: string;
  request_id?: string;
}

const ACTIONS = ['create', 'update', 'delete', 'post', 'approve', 'cancel', 'override', 'print', 'export', 'login'];

/** Record types people look up most; those of the rows on screen are added. */
const COMMON = ['acct.journal', 'core.company', 'core.party', 'core.role', 'core.user', 'inventory.item', 'payroll.run', 'purchase.purchase_order', 'purchase.vendor_bill', 'sales.invoice', 'sales.sales_return'];

/** "sales.sales_return" → "Sales return"; "acct.journal" → "Journal". */
export function entityLabel(entity: string): string {
  const words = (entity.split('.')[1] ?? entity).replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const show = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Field by field: what it was and what it became. With both sides, only what changed; ids of the row itself are left out. */
export function auditChanges(before: unknown, after: unknown): { field: string; before: string; after: string }[] {
  const b = (before && typeof before === 'object' ? before : {}) as Record<string, unknown>;
  const a = (after && typeof after === 'object' ? after : {}) as Record<string, unknown>;
  const both = !!before && !!after;
  return [...new Set([...Object.keys(b), ...Object.keys(a)])]
    .filter((k) => !['company_id', 'tenant_id'].includes(k))
    .map((k) => ({ field: k.replace(/_/g, ' '), before: show(b[k]), after: show(a[k]) }))
    .filter((r) => (both ? r.before !== r.after : r.before !== '' || r.after !== ''));
}

/** Settings → Audit Log: every change in the company, with who made it, when and from where. */
@Component({
  selector: 'erp-audit-log-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DataGridComponent, DialogComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Audit log" subtitle="Who changed what, and when. Nothing here can be edited or deleted." />
    <erp-card [flush]="true">
      <div class="toolbar">
        @if (canUsers) {
          <erp-autocomplete class="search" [search]="searchUsers" [display]="userName" [detail]="userEmail" [(selected)]="user" placeholder="Anyone" ariaLabel="Person" />
        }
        <erp-select class="filter" [options]="entities()" [(value)]="entity" ariaLabel="Record type" />
        <erp-select class="filter" [options]="actions" [(value)]="action" ariaLabel="Action" />
        <erp-input class="filter" type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input class="filter" type="date" [(value)]="to" ariaLabel="To date" />
        @if (record()) {<button erp-button type="button" (click)="record.set('')">One record only: show all</button>}
      </div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="Nothing happened that matches"
        emptyMessage="Change the person, record type or dates."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="selected.set($event)"
      />
    </erp-card>

    <erp-dialog [title]="selected() ? entityLabel(selected()!.entity) : ''" [side]="true" [visible]="!!selected()" (visibleChange)="$event || selected.set(null)" width="640px">
      @if (selected(); as e) {
        <div class="doc-stack">
          <div><erp-badge [tone]="tone(e.action)">{{ actionLabel(e.action) }}</erp-badge></div>
          <dl class="facts">
            <div><dt>When</dt><dd>{{ e.occurred_at | date: 'yyyy-MM-dd HH:mm:ss' }}</dd></div>
            <div><dt>Who</dt><dd>{{ who(e) }}</dd></div>
            <div><dt>From address</dt><dd>{{ e.ip || 'Not recorded' }}</dd></div>
            <div><dt>Request</dt><dd class="wrap">{{ e.request_id || 'Not recorded' }}</dd></div>
          </dl>
          <div class="scroll">
            <table class="erp-table" aria-label="Changes">
              <thead><tr><th>Field</th>@if (e.before) {<th>Before</th>}<th>{{ e.before ? 'After' : 'Value' }}</th></tr></thead>
              <tbody>
                @for (c of changes(); track c.field) {
                  <tr><td>{{ c.field }}</td>@if (e.before) {<td class="wrap">{{ c.before }}</td>}<td class="wrap">{{ c.after }}</td></tr>
                } @empty {
                  <tr><td colspan="3" class="muted">No field values were recorded.</td></tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }
      <ng-container dialog-footer>
        @if (selected()?.entity_id) {<button erp-button type="button" (click)="history()">History of this record</button>}
        <button erp-button type="button" (click)="selected.set(null)">Close</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .wrap {
      overflow-wrap: anywhere;
    }
    .scroll {
      overflow-x: auto;
    }
  `,
})
export class AuditLogPage {
  private readonly api = inject(ApiClient);
  private readonly ctx = inject(ContextStore);
  private readonly users = inject(UsersApi);
  protected readonly canUsers = inject(AuthStore).can('core.user.view');
  protected readonly entityLabel = entityLabel;
  protected readonly searchUsers = (q: string) => this.users.users(q, null).pipe(map((p) => p.data));
  protected readonly userName = (u: UserRow) => u.full_name;
  protected readonly userEmail = (u: UserRow) => u.email;

  protected readonly user = signal<UserRow | null>(null);
  protected readonly entity = signal<string | null>('');
  protected readonly action = signal<string | null>('');
  protected readonly from = signal(addDays(today(), -30));
  protected readonly to = signal(today());
  /** Only this record's history. */
  protected readonly record = signal('');
  private readonly names = signal<Record<string, string>>({});

  protected readonly list = listState<AuditEntry>((cursor) =>
    this.api.list<AuditEntry>(
      '/audit/log',
      {
        user_id: this.user()?.id ?? null,
        entity: this.entity() || null,
        action: this.action() || null,
        entity_id: this.record() || null,
        // The history of one record goes back to its start.
        from: this.record() ? null : this.from() || null,
        // The API reads "to" as the start of that day, so the day after includes the day chosen.
        to: this.to() ? addDays(this.to(), 1) : null,
        cursor,
        limit: 50,
      },
      { silent: true },
    ),
  );
  protected readonly selected = signal<AuditEntry | null>(null);
  protected readonly changes = computed(() => auditChanges(this.selected()?.before, this.selected()?.after));
  protected readonly entities = computed(() => {
    const seen = [...new Set([...COMMON, ...this.list.rows().map((r) => r.entity), ...(this.entity() ? [this.entity()!] : [])])];
    return [{ value: '', label: 'Every record type' }, ...seen.map((e) => ({ value: e, label: entityLabel(e) })).sort((a, b) => a.label.localeCompare(b.label))];
  });
  protected readonly actions = [{ value: '', label: 'Every action' }, ...ACTIONS.map((a) => ({ value: a, label: this.actionLabel(a) }))];
  protected readonly columns = computed<GridColumn<AuditEntry>[]>(() => {
    this.names();
    return [
      { field: 'occurred_at', header: 'When', width: '150px', format: (e) => new Date(e.occurred_at).toLocaleString('sv').slice(0, 16) },
      { field: 'user_id', header: 'Who', format: (e) => this.who(e) },
      { field: 'action', header: 'Action', type: 'badge', width: '120px', format: (e) => this.actionLabel(e.action), tone: (e) => this.tone(e.action) },
      { field: 'entity', header: 'Record type', format: (e) => entityLabel(e.entity) },
      { field: 'after', header: 'Details', format: (e) => this.summary(e) },
    ];
  });

  constructor() {
    if (this.canUsers) {
      this.users.users('', null).subscribe({ next: (p) => this.names.set(Object.fromEntries(p.data.map((u) => [u.id, u.full_name]))), error: () => undefined });
    }
    effect(() => {
      this.user();
      this.entity();
      this.action();
      this.from();
      this.to();
      this.record();
      if (this.ctx.companyId()) untracked(() => this.list.reload());
    });
  }

  protected actionLabel(a: string): string {
    const w = a.replace(/_/g, ' ');
    return w.charAt(0).toUpperCase() + w.slice(1);
  }

  protected tone(a: string): 'success' | 'danger' | 'warning' | 'neutral' {
    return a === 'create' || a === 'post' || a === 'approve' ? 'success' : a === 'delete' || a === 'cancel' ? 'danger' : a === 'override' ? 'warning' : 'neutral';
  }

  protected who(e: AuditEntry): string {
    if (e.api_key_id) return 'API key';
    if (!e.user_id) return 'System';
    return this.names()[e.user_id] ?? (this.user()?.id === e.user_id ? this.user()!.full_name : 'Another user');
  }

  private summary(e: AuditEntry): string {
    const v = { ...((e.before ?? {}) as Record<string, unknown>), ...((e.after ?? {}) as Record<string, unknown>) };
    return ['doc_no', 'name', 'full_name', 'code', 'reason', 'total'].map((k) => show(v[k])).filter(Boolean).slice(0, 2).join(' · ');
  }

  protected history(): void {
    const e = this.selected();
    if (!e?.entity_id) return;
    this.selected.set(null);
    this.entity.set(e.entity);
    this.action.set('');
    this.record.set(e.entity_id);
  }
}
