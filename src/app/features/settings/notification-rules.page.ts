import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { IconComponent } from '../../shared/ui/icon';
import { submitState } from '../../shared/util/submit';
import { UserRow, UsersApi } from './users.api';

interface EventType {
  type: string;
  title: string;
  body?: string;
  fields: string[] | null;
}
interface Condition {
  field: string;
  op: string;
  value: string;
}
interface Rule {
  id: string;
  name: string;
  event_type: string;
  condition: Condition[] | null;
  recipients: { user_ids: string[] | null; role_codes: string[] | null; emails: string[] | null; payload_user: string };
  channels: string[] | null;
  title: string;
  body: string;
  is_active: boolean;
  version: number;
}

const OPS = [
  { value: 'eq', label: 'is' },
  { value: 'ne', label: 'is not' },
  { value: 'gt', label: 'is more than' },
  { value: 'lt', label: 'is less than' },
  { value: 'contains', label: 'contains' },
];

/** "Low stock: {{item.name}}" → "Low stock". */
export function eventLabel(title: string): string {
  return title.replace(/\{\{.*?\}\}/g, '').split(':')[0].trim();
}

/** "warning.item_name" → "warning item name". */
function fieldLabel(field: string): string {
  return field.replace(/[._]/g, ' ');
}

export interface RuleForm {
  name: string;
  event: string;
  roles: string[];
  people: string[];
  emails: string;
  conditions: Condition[];
  title?: string;
  body?: string;
}

/** The request for a rule; e-mail addresses switch the e-mail channel on. Unfinished conditions are left out. */
export function ruleBody(f: RuleForm): object {
  const emails = f.emails.split(/[\s,;]+/).filter(Boolean);
  return {
    name: f.name.trim(),
    event_type: f.event,
    condition: f.conditions.filter((c) => c.field && c.value.trim()).map((c) => ({ field: c.field, op: c.op || 'eq', value: c.value.trim() })),
    recipients: { role_codes: f.roles, user_ids: f.people, emails },
    channels: emails.length ? ['in_app', 'email'] : ['in_app'],
    title: f.title?.trim() || undefined,
    body: f.body?.trim() || undefined,
  };
}

/** What a rule still misses, by field; empty when it can be saved. */
export function ruleFormProblem(f: RuleForm): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.name.trim()) e['name'] = 'Give the rule a name.';
  if (!f.event) e['event_type'] = 'Choose what the rule is about.';
  if (!f.roles.length && !f.people.length && !f.emails.trim()) e['recipients'] = 'Choose who is told: a role, a person or an e-mail address.';
  return e;
}

/** Settings → Notification Rules: who is told, in the app or by e-mail, when something happens. */
@Component({
  selector: 'erp-notification-rules-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DataGridComponent,
    DialogComponent,
    FormFieldComponent,
    IconComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Notification rules" subtitle="Who is told when something happens">
      @if (canCreate) {
        <button erp-button variant="primary" type="button" (click)="edit(null)">Add rule</button>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns()"
        [rows]="rules()"
        [loading]="loading()"
        [error]="error()"
        emptyTitle="No rules yet"
        emptyMessage="Until you add a rule, nobody is told about low stock, passed credit limits and other events."
        (retry)="load()"
        (rowClick)="canEdit && edit($event)"
      />
    </erp-card>

    <erp-dialog [title]="editing() ? 'Notification rule' : 'New notification rule'" [side]="true" [(visible)]="open" width="600px">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Name" [required]="true" [error]="submit.errors()['name']"><erp-input [(value)]="name" placeholder="Low stock to the store" ariaLabel="Rule name" /></erp-form-field>
        <erp-form-field label="When this happens" [required]="true" [error]="submit.errors()['event_type']"><erp-select [options]="eventOptions()" [value]="event()" (valueChange)="setEvent($event)" placeholder="Choose" ariaLabel="Rule event" /></erp-form-field>
        @if (fieldOptions().length) {
          <div>
            <strong>Only when</strong>
            <span class="muted"> · {{ conditions().length ? 'all of these are true' : 'every time' }}</span>
            @for (c of conditions(); track $index; let i = $index) {
              <div class="cond">
                <erp-select [options]="fieldOptions()" [value]="c.field" (valueChange)="setCondition(i, { field: $event ?? '' })" placeholder="Field" ariaLabel="Condition field" />
                <erp-select [options]="ops" [value]="c.op" (valueChange)="setCondition(i, { op: $event ?? 'eq' })" ariaLabel="Condition" />
                <erp-input [value]="c.value" (valueChange)="setCondition(i, { value: $event })" ariaLabel="Condition value" />
                <button erp-button variant="ghost" size="sm" type="button" aria-label="Remove condition" (click)="dropCondition(i)"><erp-icon name="x" [size]="15" /></button>
              </div>
            }
            <div><button erp-button size="sm" type="button" (click)="addCondition()">Add a condition</button></div>
          </div>
        }
        <div>
          <strong>Who is told</strong>
          @if (submit.errors()['recipients']; as msg) {<p class="err" role="alert">{{ msg }}</p>}
          <div class="chips">
            @for (r of roles(); track r.code) {
              <label class="chip"><input type="checkbox" [checked]="picked().includes(r.code)" (change)="pick(r.code, $any($event.target).checked)" /> {{ r.name }}</label>
            }
          </div>
          @if (canUsers) {
            @if (!personOut()) {
              <erp-autocomplete [search]="searchUsers" [display]="userName" [detail]="userEmail" [selected]="null" (selectedChange)="addPerson($event)" placeholder="Add a person by name" ariaLabel="Add a person" />
            }
          }
          @for (p of people(); track p) {
            <div class="person"><span>{{ personName(p) }}</span><button erp-button variant="ghost" size="sm" type="button" (click)="dropPerson(p)">Remove</button></div>
          }
        </div>
        <erp-form-field label="Also send an e-mail to" hint="Addresses with a comma between them. Everyone else is told in the app."><erp-input [(value)]="emails" ariaLabel="Rule e-mails" /></erp-form-field>
        <erp-form-field label="Title" [hint]="'Empty uses: ' + standardTitle()"><erp-input [(value)]="title" ariaLabel="Message title" /></erp-form-field>
        @if (editing()) {
          <div class="line"><button class="sw" type="button" role="switch" aria-labelledby="nr-on" [attr.aria-checked]="active()" (click)="active.set(!active())"><i></i></button><span id="nr-on">Rule is on</span></div>
        }
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Cancel</button>
        @if (editing() && canDelete) {<button erp-button variant="ghost" type="button" (click)="confirm.set(true)">Delete</button>}
        <button erp-button variant="primary" type="button" data-save-rule [loading]="submit.saving()" (click)="save()">Save rule</button>
      </ng-container>
    </erp-dialog>
    <erp-dialog title="Delete this rule?" [(visible)]="confirm">
      <p>Nobody is told by {{ editing()?.name }} any more. To pause it, switch it off instead.</p>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="confirm.set(false)">Cancel</button>
        <button erp-button variant="danger" type="button" (click)="remove()">Delete rule</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .cond {
      display: grid;
      grid-template-columns: 1.3fr 1fr 1fr auto;
      gap: var(--sp-2);
      align-items: center;
      margin-block: var(--sp-2);
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-2);
      margin-block: var(--sp-2);
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-block-size: 32px;
      padding: 0 10px;
      border: 1px solid var(--border);
      border-radius: var(--r-md);
      font-size: 13px;
      cursor: pointer;
    }
    .person,
    .line {
      display: flex;
      align-items: center;
      gap: var(--sp-3);
    }
    .person {
      justify-content: space-between;
    }
    .err {
      margin: var(--sp-1) 0 0;
      color: var(--danger);
      font-size: 13px;
    }
    @media (max-width: 560px) {
      .cond {
        grid-template-columns: 1fr 1fr;
      }
    }
  `,
})
export class NotificationRulesPage {
  private readonly http = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  private readonly users = inject(UsersApi);
  protected readonly canCreate = this.auth.can('core.notification_rule.create');
  protected readonly canEdit = this.auth.can('core.notification_rule.edit');
  protected readonly canDelete = this.auth.can('core.notification_rule.delete');
  protected readonly canUsers = this.auth.can('core.user.view');
  protected readonly ops = OPS;
  protected readonly rules = signal<Rule[]>([]);
  private readonly events = signal<EventType[]>([]);
  protected readonly roles = signal<{ code: string; name: string }[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<ProblemDetails | null>(null);

  protected readonly open = signal(false);
  protected readonly confirm = signal(false);
  protected readonly editing = signal<Rule | null>(null);
  protected readonly submit = submitState();
  protected readonly name = signal('');
  protected readonly event = signal<string | null>(null);
  protected readonly picked = signal<string[]>([]);
  protected readonly people = signal<string[]>([]);
  protected readonly emails = signal('');
  protected readonly conditions = signal<Condition[]>([]);
  protected readonly title = signal('');
  protected readonly active = signal(true);
  /** Clears the search box after a person was added. */
  protected readonly personOut = signal(false);
  private readonly names = signal<Record<string, string>>({});

  protected readonly searchUsers = (q: string) => this.users.users(q, null).pipe(map((p) => p.data));
  protected readonly userName = (u: UserRow) => u.full_name;
  protected readonly userEmail = (u: UserRow) => u.email;

  protected readonly eventOptions = computed(() => this.events().map((e) => ({ value: e.type, label: eventLabel(e.title) })));
  protected readonly fieldOptions = computed(() => (this.events().find((e) => e.type === this.event())?.fields ?? []).map((f) => ({ value: f, label: fieldLabel(f) })));
  protected readonly standardTitle = computed(() => this.events().find((e) => e.type === this.event())?.title ?? 'the standard title');
  protected readonly columns = computed<GridColumn<Rule>[]>(() => {
    this.events();
    this.roles();
    this.names();
    return [
      { field: 'name', header: 'Name' },
      { field: 'event_type', header: 'When', format: (r) => this.eventName(r.event_type) },
      { field: 'condition', header: 'Only when', format: (r) => this.conditionText(r) || 'Every time' },
      { field: 'recipients', header: 'Who is told', format: (r) => this.who(r) },
      { field: 'is_active', header: 'State', type: 'badge', width: '90px', format: (r) => (r.is_active ? 'On' : 'Off'), tone: (r) => (r.is_active ? 'success' : 'neutral') },
    ];
  });

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
    this.http.get<{ items: EventType[] | null }>('/core/notification-rules/event-types', undefined, { silent: true }).subscribe({ next: (r) => this.events.set(r.items ?? []), error: () => undefined });
    if (this.auth.can('core.role.view')) {
      this.http.get<{ items: { code: string; name: string }[] | null }>('/roles', undefined, { silent: true }).subscribe({ next: (r) => this.roles.set(r.items ?? []), error: () => undefined });
    }
    if (this.canUsers) this.users.users('', null).subscribe({ next: (p) => this.remember(p.data), error: () => undefined });
  }

  private remember(list: UserRow[]): void {
    this.names.update((n) => ({ ...n, ...Object.fromEntries(list.map((u) => [u.id, u.full_name])) }));
  }

  protected personName(id: string): string {
    return this.names()[id] ?? 'A person';
  }

  protected setEvent(type: string | null): void {
    this.event.set(type);
    this.conditions.set([]);
  }

  protected addCondition(): void {
    this.conditions.update((l) => [...l, { field: '', op: 'eq', value: '' }]);
  }

  protected setCondition(i: number, change: Partial<Condition>): void {
    this.conditions.update((l) => l.map((c, n) => (n === i ? { ...c, ...change } : c)));
  }

  protected dropCondition(i: number): void {
    this.conditions.update((l) => l.filter((_, n) => n !== i));
  }

  protected pick(code: string, on: boolean): void {
    this.picked.update((l) => (on ? [...l, code] : l.filter((c) => c !== code)));
  }

  protected addPerson(u: UserRow | null): void {
    if (!u) return;
    this.remember([u]);
    this.people.update((l) => (l.includes(u.id) ? l : [...l, u.id]));
    this.personOut.set(true);
    setTimeout(() => this.personOut.set(false));
  }

  protected dropPerson(id: string): void {
    this.people.update((l) => l.filter((p) => p !== id));
  }

  protected eventName(type: string): string {
    const e = this.events().find((x) => x.type === type);
    return e ? eventLabel(e.title) : type;
  }

  protected conditionText(r: Rule): string {
    return (r.condition ?? []).map((c) => `${fieldLabel(c.field)} ${OPS.find((o) => o.value === c.op)?.label ?? c.op} ${c.value}`).join(', ');
  }

  protected who(r: Rule): string {
    const roles = (r.recipients.role_codes ?? []).map((c) => this.roles().find((x) => x.code === c)?.name ?? c);
    const people = (r.recipients.user_ids ?? []).map((id) => this.personName(id));
    return [...roles, ...people, ...(r.recipients.emails ?? [])].join(', ');
  }

  protected load(): void {
    this.error.set(null);
    this.loading.set(true);
    this.http.get<{ items: Rule[] | null }>('/core/notification-rules', undefined, { silent: true }).subscribe({
      next: (r) => {
        this.rules.set(r.items ?? []);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected edit(r: Rule | null): void {
    this.submit.reset();
    this.editing.set(r);
    this.name.set(r?.name ?? '');
    this.event.set(r?.event_type ?? null);
    this.conditions.set((r?.condition ?? []).map((c) => ({ ...c })));
    this.picked.set([...(r?.recipients.role_codes ?? [])]);
    this.people.set([...(r?.recipients.user_ids ?? [])]);
    this.emails.set((r?.recipients.emails ?? []).join(', '));
    const standard = this.events().find((e) => e.type === r?.event_type)?.title;
    this.title.set(r && r.title !== standard ? r.title : '');
    this.active.set(r?.is_active ?? true);
    this.open.set(true);
  }

  protected save(): void {
    const old = this.editing();
    const f: RuleForm = {
      name: this.name(),
      event: this.event() ?? '',
      roles: this.picked(),
      people: this.people(),
      emails: this.emails(),
      conditions: this.conditions(),
      title: this.title(),
      body: old && old.event_type === this.event() ? old.body : undefined,
    };
    if (!this.submit.check(ruleFormProblem(f))) return;
    const body = ruleBody(f);
    this.submit.run(
      () =>
        old
          ? this.http.put<Rule>(`/core/notification-rules/${old.id}`, { ...body, is_active: this.active(), version: old.version }, { silent: true })
          : this.http.post<Rule>('/core/notification-rules', body, { silent: true }),
      (r) => {
        this.open.set(false);
        this.toast.success(`${r.name} saved`);
        this.load();
      },
    );
  }

  protected remove(): void {
    const r = this.editing();
    if (!r) return;
    this.confirm.set(false);
    this.submit.run(
      () => this.http.delete<void>(`/core/notification-rules/${r.id}`, { silent: true }),
      () => {
        this.open.set(false);
        this.toast.success(`${r.name} deleted`);
        this.load();
      },
    );
  }
}
