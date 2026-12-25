import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { forkJoin } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import {
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
  FormActionsComponent,
  FormSectionComponent,
} from '../../shared/ui';
import { loadState } from '../../shared/util/load';
import { RECORD_FORM_STYLES, problemText } from './settings-shared';
import {
  MIN_PASSWORD,
  PendingGrant,
  Role,
  RoleAssignment,
  UserForm,
  UserRow,
  UsersApi,
  blankUser,
  grantOf,
  passwordProblem,
  scopeKey,
  scopeLabel,
  scopeOptions,
  userBody,
  userToForm,
  validateUser,
} from './users.api';

type Reset = 'mfa' | 'pin';

/**
 * Settings → Users → new or edit. On a new user the roles go with the first save; on an existing
 * user each role is given or taken away at once. Password, two-factor and PIN resets are separate
 * actions (core.user.reset_password).
 */
@Component({
  selector: 'erp-user-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    TranslocoPipe,
    RouterLink,
    FormSectionComponent,
    FormActionsComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="before()?.full_name ?? ((id() ? 'settings.users.edit' : 'settings.users.new') | transloco)" [subtitle]="before()?.email ?? ''" back="/settings/users" [backLabel]="'settings.users.title' | transloco">
    </erp-page-header>

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (loading()) {
      <erp-card><erp-skeleton [lines]="5" height="36px" /></erp-card>
    } @else {
      <form class="doc-stack" (submit)="$event.preventDefault(); save()" novalidate>
        <erp-problem-note [problem]="saveError()" />
        @if (locked()) {
          <div class="note note-info">{{ 'settings.viewOnly' | transloco }}</div>
        }
        <erp-card [flush]="true">
          <erp-form-section [title]="'settings.sec.person' | transloco" [help]="'settings.sec.personHelp' | transloco">
            <erp-form-field [label]="'settings.field.email' | transloco" [required]="!id()" [hint]="id() ? '' : ('settings.users.emailHint' | transloco)" [error]="errors()['email']">
              @if (id()) {
                <span class="readonly">{{ v().email }}</span>
              } @else {
                <erp-input type="email" [value]="v().email" (valueChange)="set('email', $event)" [invalid]="!!errors()['email']" [ariaLabel]="'settings.field.email' | transloco" />
              }
            </erp-form-field>
            <erp-form-field [label]="'settings.field.fullName' | transloco" [required]="true" [error]="errors()['full_name']">
              <erp-input [value]="v().full_name" (valueChange)="set('full_name', $event)" [invalid]="!!errors()['full_name']" [disabled]="locked()" [ariaLabel]="'settings.field.fullName' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.phone' | transloco" [error]="errors()['phone']">
              <erp-input type="tel" [value]="v().phone" (valueChange)="set('phone', $event)" [disabled]="locked()" [ariaLabel]="'settings.field.phone' | transloco" />
            </erp-form-field>
            @if (!id()) {
              <erp-form-field [label]="'settings.field.password' | transloco" [required]="true" [hint]="'settings.users.passwordHint' | transloco: { n: minPassword }" [error]="errors()['password']">
                <erp-input type="password" autocomplete="new-password" [value]="v().password" (valueChange)="set('password', $event)" [invalid]="!!errors()['password']" [ariaLabel]="'settings.field.password' | transloco" />
              </erp-form-field>
            } @else {
              <erp-form-field [label]="'settings.field.lastSignIn' | transloco">
                <span class="readonly">
                  @if (before()?.last_login_at; as at) {
                    {{ at | date: 'yyyy-MM-dd HH:mm' }}
                  } @else {
                    {{ 'settings.users.never' | transloco }}
                  }
                </span>
              </erp-form-field>
            }
            @if (id()) {
              <div class="switch full"><button class="sw" type="button" role="switch" aria-labelledby="is-active" [attr.aria-checked]="v().is_active" [disabled]="locked()" (click)="set('is_active', !v().is_active)"><i></i></button><span id="is-active">{{ 'settings.users.canSignIn' | transloco }}</span></div>
            }
          </erp-form-section>
          <erp-form-section [title]="'settings.users.rolesTitle' | transloco" [help]="'settings.users.rolesHint' | transloco" [wide]="true">
            <div class="full">
          @if (errors()['roles']; as msg) {
            <p class="field-error" role="alert">{{ msg }}</p>
          }
          <erp-problem-note [problem]="roleError()" />
          <ul class="roles">
            @for (r of roleRows(); track r.key) {
              <li>
                <span>
                  <strong>{{ r.name }}</strong>
                  <span class="muted"> · {{ r.scope }}</span>
                </span>
                @if (canEditRoles()) {
                  <button erp-button size="sm" variant="ghost" type="button" [disabled]="roleBusy()" (click)="removeRole(r.key)">{{ 'settings.users.removeRole' | transloco }}</button>
                }
              </li>
            } @empty {
              <li class="muted">{{ 'settings.users.noRoles' | transloco }}</li>
            }
          </ul>
          @if (canEditRoles()) {
            @if (catalog.error(); as p) {
              <erp-problem-note [problem]="p" />
            } @else {
              <div class="add-role">
                <erp-form-field [label]="'settings.field.role' | transloco">
                  <erp-select [options]="roleOptions()" [(value)]="newRole" [placeholder]="'settings.users.pickRole' | transloco" [ariaLabel]="'settings.field.role' | transloco" />
                </erp-form-field>
                <erp-form-field [label]="'settings.field.scope' | transloco" [hint]="'settings.users.scopeHint' | transloco">
                  <erp-select [options]="scopes()" [(value)]="newScope" [ariaLabel]="'settings.field.scope' | transloco" />
                </erp-form-field>
                <button erp-button type="button" [disabled]="!newRole()" [loading]="roleBusy()" (click)="addRole()">{{ 'settings.users.addRole' | transloco }}</button>
              </div>
            }
          }
            </div>
          </erp-form-section>
          @if (before() && canReset()) {
          <erp-form-section [title]="'settings.users.securityTitle' | transloco" [wide]="true">
            <div class="full">
            <erp-problem-note [problem]="securityError()" />
            <div class="resets">
              <div>
                <button erp-button type="button" (click)="openPassword()">{{ 'settings.users.resetPassword' | transloco }}</button>
                <p class="muted">{{ 'settings.users.resetPasswordHint' | transloco }}</p>
              </div>
              @if (!isSelf()) {
                <div>
                  <button erp-button type="button" (click)="confirm.set('mfa')">{{ 'settings.users.resetMfa' | transloco }}</button>
                  <p class="muted">{{ 'settings.users.resetMfaHint' | transloco }}</p>
                </div>
                <div>
                  <button erp-button type="button" (click)="confirm.set('pin')">{{ 'settings.users.resetPin' | transloco }}</button>
                  <p class="muted">{{ 'settings.users.resetPinHint' | transloco }}</p>
                </div>
              }
            </div>
            </div>
          </erp-form-section>
          }
        </erp-card>
        @if (!locked()) {
          <erp-form-actions>
            <a erp-button routerLink="/settings/users">{{ 'common.cancel' | transloco }}</a>
            <button erp-button variant="primary" type="submit" [loading]="saving()">{{ 'common.save' | transloco }} <kbd>Ctrl S</kbd></button>
          </erp-form-actions>
        }
      </form>
    }

    <erp-dialog [title]="'settings.users.resetPassword' | transloco" [(visible)]="passwordOpen">
      <erp-form-field [label]="'settings.users.newPassword' | transloco" [hint]="'settings.users.passwordHint' | transloco: { n: minPassword }" [error]="passwordError()">
        <erp-input
          type="password"
          autocomplete="new-password"
          [value]="newPassword()"
          (valueChange)="newPassword.set($event); passwordError.set('')"
          (enter)="resetPassword()"
          [invalid]="!!passwordError()"
          [ariaLabel]="'settings.users.newPassword' | transloco"
        />
      </erp-form-field>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="passwordOpen.set(false)">{{ 'common.cancel' | transloco }}</button>
        <button erp-button variant="primary" type="button" [loading]="resetting()" (click)="resetPassword()">{{ 'settings.users.setPassword' | transloco }}</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="(confirm() === 'pin' ? 'settings.users.resetPin' : 'settings.users.resetMfa') | transloco" [visible]="confirm() !== null" (visibleChange)="$event || confirm.set(null)">
      <p>{{ (confirm() === 'pin' ? 'settings.users.resetPinText' : 'settings.users.resetMfaText') | transloco: { name: before()?.full_name ?? '' } }}</p>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="confirm.set(null)">{{ 'common.cancel' | transloco }}</button>
        <button erp-button variant="danger" type="button" [loading]="resetting()" (click)="resetFactor()">{{ 'settings.users.reset' | transloco }}</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: [
    RECORD_FORM_STYLES,
    `
      .muted {
        color: var(--text-muted);
        margin: 0;
      }
      .field-error {
        color: var(--danger);
        font-size: 12px;
        margin: var(--sp-2) 0 0;
      }
      .roles {
        list-style: none;
        margin: 0 0 var(--sp-4);
        padding: 0;
        display: grid;
        gap: var(--sp-1);
      }
      .roles li {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--sp-3);
        padding: var(--sp-2) 0;
        border-bottom: 1px solid var(--border);
      }
      .add-role {
        display: grid;
        grid-template-columns: minmax(180px, 1fr) minmax(180px, 1fr) auto;
        gap: var(--sp-3);
        align-items: start;
      }
      @media (max-width: 720px) {
        .add-role {
          grid-template-columns: 1fr;
        }
      }
      .add-role > button {
        margin-top: 22px;
      }
      .resets {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
        gap: var(--sp-4);
      }
      .resets p {
        margin-top: var(--sp-2);
        font-size: 12px;
      }
    `,
  ],
})
export class UserFormPage {
  private readonly api = inject(UsersApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  private readonly t = translator('settings');

  /** Route parameter; empty for a new user. */
  readonly id = input<string>('');

  protected readonly minPassword = MIN_PASSWORD;
  protected readonly v = signal<UserForm>(blankUser());
  protected readonly before = signal<UserRow | null>(null);
  /** Roles of the saved user (edit). */
  protected readonly assignments = signal<RoleAssignment[]>([]);
  /** Roles picked for the new user, sent with the first save (new). */
  protected readonly pending = signal<PendingGrant[]>([]);
  /** Every role of the account, for the role picker. */
  protected readonly catalog = loadState<Role[]>();
  protected readonly newRole = signal<string | null>(null);
  protected readonly newScope = signal<string | null>('');

  protected readonly errors = signal<Record<string, string>>({});
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly roleBusy = signal(false);
  protected readonly roleError = signal<ProblemDetails | null>(null);

  protected readonly passwordOpen = signal(false);
  protected readonly newPassword = signal('');
  protected readonly passwordError = signal('');
  protected readonly confirm = signal<Reset | null>(null);
  protected readonly resetting = signal(false);
  protected readonly securityError = signal<ProblemDetails | null>(null);

  protected readonly locked = computed(() => !!this.id() && !this.auth.can('core.user.edit'));
  /** A new user's roles go with core.user.create; changing a saved user's roles needs core.user.edit. */
  protected readonly canEditRoles = computed(() => !this.id() || this.auth.can('core.user.edit'));
  protected readonly canReset = computed(() => this.auth.can('core.user.reset_password'));
  /** The server refuses resetting one's own two-factor or PIN (they are changed in one's own settings). */
  protected readonly isSelf = computed(() => !!this.before() && this.before()?.id === this.auth.me()?.user.id);

  protected readonly roleOptions = computed(() => (this.catalog.data() ?? []).map((r) => ({ value: r.id, label: r.name })));
  protected readonly scopes = computed(() => scopeOptions(this.ctx.companies(), this.ctx.companyId(), this.ctx.branches(), this.t()));

  /** The roles shown: the saved user's assignments, or the ones picked for a new user. */
  protected readonly roleRows = computed(() => {
    const t = this.t();
    const names = new Map((this.catalog.data() ?? []).map((r) => [r.id, r.name]));
    const companies = this.ctx.companies();
    const branches = this.ctx.branches();
    if (this.id()) {
      return this.assignments().map((a) => ({
        key: a.id,
        name: a.role_name || names.get(a.role_id) || a.role_code || '',
        scope: scopeLabel(a, companies, branches, t),
      }));
    }
    return this.pending().map((p) => ({
      key: `${p.role_id}|${p.scope}`,
      name: names.get(p.role_id) ?? '',
      scope: scopeLabel(grantOf(p.role_id, p.scope), companies, branches, t),
    }));
  });

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save', handler: () => this.save() }]);
    queueMicrotask(() => this.load());
  }

  protected load(): void {
    this.loadError.set(null);
    // The company in use is the usual place a new role applies.
    this.newScope.set(scopeKey(this.ctx.companyId(), null));
    if (this.canEditRoles()) this.catalog.run(this.api.roles());
    const id = this.id();
    if (!id) {
      this.v.set(blankUser());
      return;
    }
    this.loading.set(true);
    forkJoin({ user: this.api.user(id), roles: this.api.userRoles(id) }).subscribe({
      next: ({ user, roles }) => {
        this.before.set(user);
        this.v.set(userToForm(user));
        this.assignments.set(roles);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loadError.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected set<K extends keyof UserForm>(key: K, value: UserForm[K]): void {
    this.v.update((v) => ({ ...v, [key]: value }));
    if (this.errors()[key]) this.errors.update(({ [key]: _, ...rest }) => rest);
  }

  protected save(): void {
    if (this.saving() || this.loading() || this.locked()) return;
    const form = this.v();
    const before = this.before();
    const errors = problemText(validateUser(form, !before, this.pending().length), this.t());
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) return;
    this.saving.set(true);
    const body = userBody(
      form,
      before,
      this.pending().map((p) => grantOf(p.role_id, p.scope)),
    );
    (before ? this.api.updateUser(before.id, body) : this.api.createUser(body)).subscribe({
      next: (u) => {
        const t = this.t();
        this.toast.success(before ? t('settings.saved') : t('settings.users.added', { name: u.full_name }));
        void this.router.navigateByUrl('/settings/users');
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        this.saveError.set(p);
        this.errors.set(fieldErrors(p));
        this.saving.set(false);
      },
    });
  }

  /** New user: adds the role to the list sent on save. Saved user: gives the role now. */
  protected addRole(): void {
    const role = this.newRole();
    const scope = this.newScope() ?? '';
    if (!role || this.roleBusy()) return;
    this.roleError.set(null);
    const before = this.before();
    if (!before) {
      if (!this.pending().some((p) => p.role_id === role && p.scope === scope)) this.pending.update((list) => [...list, { role_id: role, scope }]);
      this.newRole.set(null);
      if (this.errors()['roles']) this.errors.update(({ roles: _, ...rest }) => rest);
      return;
    }
    this.roleBusy.set(true);
    this.api.assignRole(before.id, grantOf(role, scope)).subscribe({
      next: (a) => {
        this.assignments.update((list) => [...list, a]);
        this.newRole.set(null);
        this.roleBusy.set(false);
        this.toast.success(this.t()('settings.users.roleAdded', { role: a.role_name ?? '' }));
      },
      error: (e: unknown) => {
        this.roleError.set(toProblem(e));
        this.roleBusy.set(false);
      },
    });
  }

  /** New user: drops the role from the list. Saved user: takes the role away now (the server keeps the last owner). */
  protected removeRole(key: string): void {
    if (this.roleBusy()) return;
    this.roleError.set(null);
    const before = this.before();
    if (!before) {
      this.pending.update((list) => list.filter((p) => `${p.role_id}|${p.scope}` !== key));
      return;
    }
    const a = this.assignments().find((x) => x.id === key);
    if (!a) return;
    this.roleBusy.set(true);
    this.api.removeRole(before.id, a.id).subscribe({
      next: () => {
        this.assignments.update((list) => list.filter((x) => x.id !== a.id));
        this.roleBusy.set(false);
        this.toast.success(this.t()('settings.users.roleRemoved', { role: a.role_name ?? '' }));
      },
      error: (e: unknown) => {
        this.roleError.set(toProblem(e));
        this.roleBusy.set(false);
      },
    });
  }

  protected openPassword(): void {
    this.newPassword.set('');
    this.passwordError.set('');
    this.securityError.set(null);
    this.passwordOpen.set(true);
  }

  protected resetPassword(): void {
    const user = this.before();
    if (!user || this.resetting()) return;
    const problem = passwordProblem(this.newPassword());
    if (problem) {
      this.passwordError.set(this.t()(`settings.err.${problem}`));
      return;
    }
    this.resetting.set(true);
    this.api.resetPassword(user.id, this.newPassword()).subscribe({
      next: () => {
        this.resetting.set(false);
        this.passwordOpen.set(false);
        this.newPassword.set('');
        this.toast.success(this.t()('settings.users.passwordReset', { name: user.full_name }));
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        this.resetting.set(false);
        // A refused password stays in the dialog; anything else is shown on the page.
        if (fieldErrors(p)['password']) {
          this.passwordError.set(p.detail || p.title);
        } else {
          this.passwordOpen.set(false);
          this.securityError.set(p);
        }
      },
    });
  }

  protected resetFactor(): void {
    const user = this.before();
    const which = this.confirm();
    if (!user || !which || this.resetting()) return;
    this.resetting.set(true);
    this.securityError.set(null);
    (which === 'mfa' ? this.api.resetMfa(user.id) : this.api.resetPin(user.id)).subscribe({
      next: () => {
        this.resetting.set(false);
        this.confirm.set(null);
        this.toast.success(this.t()(which === 'mfa' ? 'settings.users.mfaReset' : 'settings.users.pinReset', { name: user.full_name }));
      },
      error: (e: unknown) => {
        this.resetting.set(false);
        this.confirm.set(null);
        this.securityError.set(toProblem(e));
      },
    });
  }
}
