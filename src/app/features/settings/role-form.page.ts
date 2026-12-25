import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { forkJoin } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { navItemKey } from '../../core/layout/nav';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import {
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FormActionsComponent,
  FormFieldComponent,
  FormSectionComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { IconComponent } from '../../shared/ui/icon';
import { RECORD_FORM_STYLES, problemText } from './settings-shared';
import {
  RoleForm,
  RolesApi,
  AccessLevel,
  AccessModule,
  BASE_ACTIONS,
  accessLevel,
  accessModules,
  blankRole,
  findAccess,
  roleBody,
  roleEditable,
  roleToForm,
  screenOn,
  setLevel,
  validateRole,
} from './roles.api';
import { Role } from './users.api';

/**
 * Settings → Roles & Permissions → new or edit. Each module the company has gets a level
 * (no access, view only, everything); opened, it lists single permissions by record type.
 */
@Component({
  selector: 'erp-role-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    RouterLink,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FormActionsComponent,
    FormFieldComponent,
    FormSectionComponent,
    IconComponent,
    SelectComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="before()?.name ?? ((id() ? 'settings.roles.edit' : 'settings.roles.new') | transloco)" [subtitle]="before()?.code ?? ''" back="/settings/roles" [backLabel]="'settings.roles.title' | transloco">
      @if (canDelete()) {
        <button erp-button variant="ghost" type="button" (click)="confirmDelete.set(true)">{{ 'settings.roles.delete' | transloco }}</button>
      }
    </erp-page-header>

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (loading()) {
      <erp-card><erp-skeleton [lines]="8" height="28px" /></erp-card>
    } @else {
      <form class="doc-stack" (submit)="$event.preventDefault(); save()" novalidate>
        <erp-problem-note [problem]="saveError()" />
        @if (isOwner()) {
          <div class="note note-info">{{ 'settings.roles.ownerNote' | transloco }}</div>
        } @else if (!editable()) {
          <div class="note note-info">{{ (before()?.is_system ? 'settings.roles.builtInNote' : 'settings.viewOnly') | transloco }}</div>
        } @else if (before()?.is_system) {
          <div class="note note-warning">{{ 'settings.roles.builtInEditNote' | transloco }}</div>
        }

        <erp-card [flush]="true">
          <erp-form-section [title]="'settings.sec.role' | transloco" [help]="'settings.sec.roleHelp' | transloco">
            <erp-form-field [label]="'settings.field.name' | transloco" [required]="true" [error]="errors()['name']">
              <erp-input [value]="v().name" (valueChange)="set('name', $event)" [invalid]="!!errors()['name']" [disabled]="!editable()" [ariaLabel]="'settings.field.name' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.code' | transloco" [required]="!id()" [hint]="id() ? '' : ('settings.roles.codeHint' | transloco)" [error]="errors()['code']">
              @if (id()) {
                <span class="readonly">{{ v().code }}</span>
              } @else {
                <erp-input [value]="v().code" (valueChange)="set('code', $event)" [invalid]="!!errors()['code']" [ariaLabel]="'settings.field.code' | transloco" />
              }
            </erp-form-field>
            @if (!id()) {
              <erp-form-field [label]="'settings.roles.copyFrom' | transloco" [hint]="'settings.roles.copyHint' | transloco">
                <erp-select [options]="copies()" [value]="copied()" (valueChange)="copy($event ?? '')" [ariaLabel]="'settings.roles.copyFrom' | transloco" />
              </erp-form-field>
            }
          </erp-form-section>
        </erp-card>

        @if (!isOwner()) {
          <erp-card [title]="'settings.roles.accessTitle' | transloco" [flush]="true">
            <div class="toolbar">
              <erp-input class="search" type="search" [(value)]="find" [placeholder]="'settings.roles.find' | transloco" [ariaLabel]="'settings.roles.find' | transloco" />
              <span class="end muted">{{ 'settings.roles.permissionCount' | transloco: { n: v().permissions.length } }}</span>
            </div>
            <p class="muted lead">{{ 'settings.roles.accessHint' | transloco }} {{ 'settings.roles.hiddenModules' | transloco }}</p>
            @for (m of shown(); track m.module) {
              <section class="mod">
                <div class="mod-head">
                  <button type="button" class="opener" [attr.aria-expanded]="isOpen(m.module)" (click)="flip(m.module)">
                    <erp-icon [name]="isOpen(m.module) ? 'down' : 'right'" [size]="16" />
                    <strong>{{ moduleName(m.module) }}</strong>
                    <span class="muted">{{ 'settings.roles.held' | transloco: { n: heldIn(m), total: m.permissions.length } }}</span>
                  </button>
                  <div class="seg" role="radiogroup" [attr.aria-label]="'settings.roles.levelOf' | transloco: { module: moduleName(m.module) }">
                    @for (l of levels; track l) {
                      <button type="button" role="radio" [attr.aria-checked]="levelOf(m) === l" [disabled]="!editable()" (click)="setModule(m, l)">{{ 'settings.roles.level.' + l | transloco }}</button>
                    }
                  </div>
                </div>
                @if (isOpen(m.module)) {
                  <div class="body">
                    <p class="muted">{{ 'settings.roles.opens' | transloco }}: {{ opens(m) || ('settings.roles.opensNone' | transloco) }}</p>
                    <div class="scroll">
                      <table class="erp-table">
                        <thead>
                          <tr>
                            <th>{{ 'settings.roles.record' | transloco }}</th>
                            @for (a of actionsOf(m); track a) {
                              <th class="c">{{ 'settings.roles.act.' + a | transloco }}</th>
                            }
                            @if (hasSpecial(m)) {
                              <th>{{ 'settings.roles.special' | transloco }}</th>
                            }
                          </tr>
                        </thead>
                        <tbody>
                          @for (r of m.rows; track r.resource) {
                            <tr>
                              <td class="name">{{ r.label }}</td>
                              @for (a of actionsOf(m); track a) {
                                <td class="c">
                                  @if (r.base[a]; as code) {
                                    <input type="checkbox" [checked]="held().has(code)" [disabled]="!editable()" [title]="code" [attr.aria-label]="r.label + ': ' + ('settings.roles.act.' + a | transloco)" (change)="setPermission(code, $any($event.target).checked)" />
                                  }
                                </td>
                              }
                              @if (hasSpecial(m)) {
                                <td>
                                  @for (x of r.special; track x.code) {
                                    <label class="perm" [title]="x.code"><input type="checkbox" [checked]="held().has(x.code)" [disabled]="!editable()" (change)="setPermission(x.code, $any($event.target).checked)" />{{ x.label }}</label>
                                  }
                                </td>
                              }
                            </tr>
                          }
                        </tbody>
                      </table>
                    </div>
                  </div>
                }
              </section>
            } @empty {
              <p class="muted lead">{{ 'settings.roles.noFind' | transloco }}</p>
            }
          </erp-card>
        }
        @if (editable()) {
          <erp-form-actions>
            <a erp-button routerLink="/settings/roles">{{ 'common.cancel' | transloco }}</a>
            <button erp-button variant="primary" type="submit" [loading]="saving()">{{ 'common.save' | transloco }} <kbd>Ctrl S</kbd></button>
          </erp-form-actions>
        }
      </form>
    }

    <erp-dialog [title]="'settings.roles.delete' | transloco" [(visible)]="confirmDelete">
      <p>{{ 'settings.roles.deleteConfirm' | transloco: { name: before()?.name ?? '' } }}</p>
      <erp-problem-note [problem]="deleteError()" />
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="confirmDelete.set(false)">{{ 'common.cancel' | transloco }}</button>
        <button erp-button variant="danger" type="button" [loading]="deleting()" (click)="remove()">{{ 'settings.roles.delete' | transloco }}</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: [
    RECORD_FORM_STYLES,
    `
      .lead {
        margin: 0;
        padding: var(--sp-3) var(--sp-4);
      }
      .mod {
        border-block-start: 1px solid var(--border);
      }
      .mod-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--sp-2) var(--sp-4);
        padding: 8px var(--sp-4);
      }
      .opener {
        display: flex;
        flex: 1;
        align-items: center;
        gap: var(--sp-2);
        min-block-size: 36px;
        padding: 0;
        border: 0;
        background: none;
        color: inherit;
        font: inherit;
        text-align: start;
        cursor: pointer;
      }
      .opener strong {
        font-weight: 600;
      }
      .body {
        padding: 0 var(--sp-4) var(--sp-4);
      }
      .body p {
        margin: 0 0 var(--sp-2);
      }
      .scroll {
        overflow-x: auto;
      }
      .c {
        text-align: center;
      }
      .name {
        min-width: 130px;
      }
      .perm {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        margin-inline-end: var(--sp-3);
        white-space: nowrap;
      }
    `,
  ],
})
export class RoleFormPage {
  private readonly api = inject(RolesApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  private readonly t = translator('settings');

  /** Route parameter; empty for a new role. */
  readonly id = input<string>('');

  private readonly i18n = inject(TranslocoService);
  protected readonly levels = ['none', 'view', 'all'] as const;

  protected readonly v = signal<RoleForm>(blankRole());
  protected readonly before = signal<Role | null>(null);
  protected readonly grantable = signal<string[]>([]);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  private readonly roles = signal<Role[]>([]);
  /** New role: the role its permissions were copied from. */
  protected readonly copied = signal('');
  protected readonly find = signal('');
  private readonly opened = signal<ReadonlySet<string>>(new Set());
  protected readonly confirmDelete = signal(false);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal<ProblemDetails | null>(null);

  protected readonly isOwner = computed(() => this.before()?.code === 'owner');
  protected readonly editable = computed(() =>
    roleEditable(this.before(), {
      canEdit: this.auth.can(this.id() ? 'core.role.edit' : 'core.role.create'),
      operator: !!this.auth.me()?.operator,
    }),
  );
  protected readonly canDelete = computed(() => {
    const r = this.before();
    return !!r && !r.is_system && this.auth.can('core.role.delete');
  });

  protected readonly held = computed(() => new Set(this.v().permissions));
  protected readonly copies = computed(() => [
    { value: '', label: this.t()('settings.roles.blank') },
    ...this.roles()
      .filter((r) => !r.permissions.includes('*'))
      .map((r) => ({ value: r.id, label: r.name })),
  ]);
  private readonly modules = computed(() =>
    accessModules(this.grantable(), [...this.v().permissions, ...(this.before()?.permissions ?? [])], new Set(this.auth.me()?.denied_permissions ?? [])),
  );
  protected readonly shown = computed(() => findAccess(this.modules(), this.find(), (m) => this.moduleName(m)));

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save', handler: () => this.save() }]);
    effect(() => {
      this.id();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.loading.set(true);
    this.loadError.set(null);
    forkJoin({ roles: this.api.roles(), perms: this.api.permissions() }).subscribe({
      next: ({ roles, perms }) => {
        this.grantable.set(perms);
        this.roles.set(roles);
        const id = this.id();
        if (id) {
          const r = roles.find((x) => x.id === id);
          if (!r) {
            this.loadError.set({ title: this.t()('settings.roles.notFound'), status: 404, code: 'not_found' });
            this.loading.set(false);
            return;
          }
          this.before.set(r);
          this.v.set(roleToForm(r));
        } else {
          this.before.set(null);
          this.v.set(blankRole());
        }
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loadError.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected set<K extends keyof RoleForm>(key: K, value: RoleForm[K]): void {
    this.v.update((f) => ({ ...f, [key]: value }));
    if (this.errors()[key]) this.errors.update(({ [key]: _, ...rest }) => rest);
  }

  protected moduleName(m: string): string {
    const key = `settings.roles.mod.${m}`;
    const text = this.t()(key);
    return text === key ? m : text;
  }

  /** A search opens what it finds. */
  protected isOpen(m: string): boolean {
    return !!this.find().trim() || this.opened().has(m);
  }

  protected flip(m: string): void {
    this.opened.update((s) => {
      const next = new Set(s);
      if (!next.delete(m)) next.add(m);
      return next;
    });
  }

  protected levelOf(m: AccessModule): AccessLevel {
    return accessLevel(m.permissions, this.held());
  }

  protected heldIn(m: AccessModule): number {
    return m.permissions.filter((p) => this.held().has(p)).length;
  }

  protected setModule(m: AccessModule, level: 'none' | 'view' | 'all'): void {
    this.set('permissions', setLevel(this.v().permissions, m.permissions, level));
  }

  protected opens(m: AccessModule): string {
    return m.screens
      .filter((s) => screenOn(s, this.held()))
      .map((s) => this.i18n.translate(navItemKey(s)))
      .join(', ');
  }

  protected actionsOf(m: AccessModule): string[] {
    return BASE_ACTIONS.filter((a) => m.rows.some((r) => r.base[a]));
  }

  protected hasSpecial(m: AccessModule): boolean {
    return m.rows.some((r) => r.special.length > 0);
  }

  protected copy(id: string): void {
    this.copied.set(id);
    const can = new Set(this.grantable());
    this.set('permissions', (this.roles().find((r) => r.id === id)?.permissions ?? []).filter((p) => can.has(p)));
  }

  protected setPermission(p: string, on: boolean): void {
    const set = new Set(this.v().permissions);
    if (on) set.add(p);
    else set.delete(p);
    this.set('permissions', [...set].sort());
  }

  protected save(): void {
    if (this.saving() || !this.editable()) return;
    const t = this.t();
    const before = this.before();
    const problems = validateRole(this.v(), !before);
    this.errors.set(problemText(problems, t));
    this.saveError.set(null);
    if (Object.keys(problems).length) return;
    this.saving.set(true);
    const body = roleBody(this.v(), before);
    const call = before ? this.api.update(before.id, body) : this.api.create(body);
    call.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.toast.success(t('settings.roles.saved', { name: saved.name }));
        // The signed-in user's own menu may have changed.
        this.auth.loadMe().subscribe({ error: () => undefined });
        void this.router.navigateByUrl('/settings/roles');
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        this.saveError.set(p);
        this.errors.set(fieldErrors(p));
        this.saving.set(false);
      },
    });
  }

  protected remove(): void {
    const r = this.before();
    if (!r || this.deleting()) return;
    this.deleting.set(true);
    this.deleteError.set(null);
    this.api.remove(r.id).subscribe({
      next: () => {
        this.deleting.set(false);
        this.confirmDelete.set(false);
        this.toast.success(this.t()('settings.roles.deleted', { name: r.name }));
        void this.router.navigateByUrl('/settings/roles');
      },
      error: (e: unknown) => {
        this.deleteError.set(toProblem(e));
        this.deleting.set(false);
      },
    });
  }
}
