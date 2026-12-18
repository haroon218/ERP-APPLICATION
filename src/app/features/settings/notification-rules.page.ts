import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';

interface EventType {
  type: string;
  title: string;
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

/** The request for a new rule; e-mail addresses switch the e-mail channel on. */
export function ruleBody(f: { name: string; event: string; role: string; emails: string; field: string; op: string; value: string }): object {
  const emails = f.emails.split(/[\s,;]+/).filter(Boolean);
  return {
    name: f.name.trim(),
    event_type: f.event,
    condition: f.field && f.value.trim() ? [{ field: f.field, op: f.op || 'eq', value: f.value.trim() }] : [],
    recipients: { role_codes: f.role ? [f.role] : [], emails },
    channels: emails.length ? ['in_app', 'email'] : ['in_app'],
  };
}

/** Problem with a new rule, or null. */
export function ruleFormProblem(f: { name: string; event: string; role: string; emails: string }): string | null {
  if (!f.name.trim()) return 'Give the rule a name.';
  if (!f.event) return 'Choose what the rule is about.';
  if (!f.role && !f.emails.trim()) return 'Choose who is told: a role, or an e-mail address.';
  return null;
}

/** Settings → Notification Rules: who is told, in the app or by e-mail, when something happens. */
@Component({
  selector: 'erp-notification-rules-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Notification Rules" subtitle="Who is told when something happens" />
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <div class="doc-stack">
        @if (canCreate) {
          <erp-card title="Add a rule">
            <div class="row">
              <erp-form-field label="Name"><erp-input [(value)]="name" ariaLabel="Rule name" /></erp-form-field>
              <erp-form-field label="When"><erp-select [options]="eventOptions()" [value]="event()" (valueChange)="setEvent($event)" placeholder="Choose" ariaLabel="Rule event" /></erp-form-field>
              <erp-form-field label="Tell everyone who is"><erp-select [options]="roleOptions()" [(value)]="role" [clearable]="true" placeholder="No role" ariaLabel="Rule role" /></erp-form-field>
              <erp-form-field label="Also e-mail" hint="Addresses, comma between them."><erp-input [(value)]="emails" ariaLabel="Rule e-mails" /></erp-form-field>
            </div>
            @if (fieldOptions().length) {
              <div class="row">
                <erp-form-field label="Only when" hint="Leave empty for every time."><erp-select [options]="fieldOptions()" [(value)]="field" [clearable]="true" placeholder="Always" ariaLabel="Condition field" /></erp-form-field>
                @if (field()) {
                  <erp-form-field label="&nbsp;"><erp-select [options]="ops" [(value)]="op" ariaLabel="Condition" /></erp-form-field>
                  <erp-form-field label="&nbsp;"><erp-input [(value)]="value" ariaLabel="Condition value" /></erp-form-field>
                }
              </div>
            }
            <button erp-button variant="primary" type="button" data-save-rule [loading]="busy()" (click)="save()">Add rule</button>
            @if (formError()) {<p class="err" role="alert">{{ formError() }}</p>}
          </erp-card>
        }
        <erp-card [flush]="true">
          <table class="erp-table" aria-label="Notification rules">
            <thead><tr><th>Name</th><th>When</th><th>Only when</th><th>Who is told</th><th>State</th><th></th></tr></thead>
            <tbody>
              @for (r of rules(); track r.id) {
                <tr>
                  <td>{{ r.name }}</td>
                  <td>{{ eventName(r.event_type) }}</td>
                  <td>{{ conditionText(r) }}</td>
                  <td>{{ who(r) }}</td>
                  <td>{{ r.is_active ? 'On' : 'Off' }}</td>
                  <td class="acts">
                    @if (canEdit) {<button erp-button size="sm" type="button" (click)="toggle(r)">{{ r.is_active ? 'Switch off' : 'Switch on' }}</button>}
                    @if (canDelete) {<button erp-button size="sm" variant="danger" type="button" (click)="remove(r)">Delete</button>}
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="6" class="muted">No rules yet. Nobody is told about anything.</td></tr>
              }
            </tbody>
          </table>
        </erp-card>
      </div>
    }
  `,
  styles: `
    .row { display: flex; gap: var(--sp-3); align-items: flex-end; flex-wrap: wrap; margin-bottom: var(--sp-3); }
    .acts { display: flex; gap: var(--sp-2); justify-content: flex-end; }
    .err { color: var(--danger); }
  `,
})
export class NotificationRulesPage {
  private readonly http = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('core.notification_rule.create');
  protected readonly canEdit = this.auth.can('core.notification_rule.edit');
  protected readonly canDelete = this.auth.can('core.notification_rule.delete');
  protected readonly ops = OPS;
  protected readonly rules = signal<Rule[]>([]);
  private readonly events = signal<EventType[]>([]);
  private readonly roles = signal<{ code: string; name: string }[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly name = signal('');
  protected readonly event = signal<string | null>(null);
  protected readonly role = signal<string | null>(null);
  protected readonly emails = signal('');
  protected readonly field = signal<string | null>(null);
  protected readonly op = signal<string | null>('eq');
  protected readonly value = signal('');
  protected readonly formError = signal('');
  protected readonly busy = signal(false);
  protected readonly eventOptions = computed(() => this.events().map((e) => ({ value: e.type, label: eventLabel(e.title) })));
  protected readonly roleOptions = computed(() => this.roles().map((r) => ({ value: r.code, label: r.name })));
  protected readonly fieldOptions = computed(() => (this.events().find((e) => e.type === this.event())?.fields ?? []).map((f) => ({ value: f, label: f.replace(/[._]/g, ' ') })));

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
    this.http.get<{ items: EventType[] | null }>('/core/notification-rules/event-types', undefined, { silent: true }).subscribe({ next: (r) => this.events.set(r.items ?? []), error: () => undefined });
    this.http.get<{ items: { code: string; name: string }[] | null }>('/roles', undefined, { silent: true }).subscribe({ next: (r) => this.roles.set(r.items ?? []), error: () => undefined });
  }

  protected setEvent(type: string | null): void {
    this.event.set(type);
    this.field.set(null);
    this.value.set('');
  }

  protected eventName(type: string): string {
    const e = this.events().find((x) => x.type === type);
    return e ? eventLabel(e.title) : type;
  }

  protected conditionText(r: Rule): string {
    return (r.condition ?? []).map((c) => `${c.field.replace(/[._]/g, ' ')} ${OPS.find((o) => o.value === c.op)?.label ?? c.op} ${c.value}`).join(', ');
  }

  protected who(r: Rule): string {
    const roles = (r.recipients.role_codes ?? []).map((c) => this.roles().find((x) => x.code === c)?.name ?? c);
    const people = (r.recipients.user_ids ?? []).length;
    return [...roles, ...(r.recipients.emails ?? []), ...(people ? [`${people} person(s)`] : [])].join(', ');
  }

  protected load(): void {
    this.error.set(null);
    this.http.get<{ items: Rule[] | null }>('/core/notification-rules', undefined, { silent: true }).subscribe({
      next: (r) => this.rules.set(r.items ?? []),
      error: (e: unknown) => this.error.set(toProblem(e)),
    });
  }

  protected save(): void {
    const f = { name: this.name(), event: this.event() ?? '', role: this.role() ?? '', emails: this.emails(), field: this.field() ?? '', op: this.op() ?? 'eq', value: this.value() };
    const p = ruleFormProblem(f);
    if (p) return this.formError.set(p);
    this.busy.set(true);
    this.http.post<Rule>('/core/notification-rules', ruleBody(f), { silent: true }).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.name.set('');
        this.emails.set('');
        this.value.set('');
        this.field.set(null);
        this.formError.set('');
        this.toast.success(`${r.name} added`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.formError.set(pr.detail || pr.title);
      },
    });
  }

  protected toggle(r: Rule): void {
    const body = { name: r.name, event_type: r.event_type, condition: r.condition ?? [], recipients: r.recipients, channels: r.channels ?? ['in_app'], title: r.title, body: r.body, is_active: !r.is_active, version: r.version };
    this.http.put<Rule>(`/core/notification-rules/${r.id}`, body, { silent: true }).subscribe({
      next: () => this.load(),
      error: (e: unknown) => this.toast.error('Not changed', toProblem(e).detail),
    });
  }

  protected remove(r: Rule): void {
    this.http.delete<void>(`/core/notification-rules/${r.id}`, { silent: true }).subscribe({
      next: () => {
        this.toast.success(`${r.name} deleted`);
        this.load();
      },
      error: (e: unknown) => this.toast.error('Not deleted', toProblem(e).detail),
    });
  }
}
