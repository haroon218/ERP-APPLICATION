import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { forkJoin } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { navGroupKey, navItemKey } from '../../core/layout/nav';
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
  SkeletonComponent,
} from '../../shared/ui';
import { SETTINGS_FORM_STYLES, problemText } from './settings-shared';
import {
  RoleForm,
  RolesApi,
  ScreenChoice,
  blankRole,
  byModule,
  permissionLabel,
  roleBody,
  roleEditable,
  roleToForm,
  screenOn,
  screenSections,
  toggleScreen,
  validateRole,
} from './roles.api';
import { Role } from './users.api';

/**
 * Settings → Roles & Permissions → new or edit. "What this role sees" switches whole screens of the
 * sidebar; "Detailed permissions" lists every permission a role can carry, by module.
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
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="(id() ? 'settings.roles.edit' : 'settings.roles.new') | transloco" [subtitle]="before()?.name ?? ''">
      <a erp-button routerLink="/settings/roles">{{ 'common.cancel' | transloco }}</a>
      @if (canDelete()) {
        <button erp-button variant="danger" type="button" (click)="confirmDelete.set(true)">{{ 'settings.roles.delete' | transloco }}</button>
      }
      @if (editable()) {
        <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">{{ 'common.save' | transloco }} <kbd>Ctrl S</kbd></button>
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

        <erp-card>
          <div class="doc-head">
            <erp-form-field [label]="'settings.field.code' | transloco" [required]="!id()" [hint]="id() ? '' : ('settings.roles.codeHint' | transloco)" [error]="errors()['code']">
              @if (id()) {
                <span class="readonly">{{ v().code }}</span>
              } @else {
                <erp-input [value]="v().code" (valueChange)="set('code', $event)" [invalid]="!!errors()['code']" [ariaLabel]="'settings.field.code' | transloco" />
              }
            </erp-form-field>
            <erp-form-field [label]="'settings.field.name' | transloco" [required]="true" [error]="errors()['name']">
              <erp-input [value]="v().name" (valueChange)="set('name', $event)" [invalid]="!!errors()['name']" [disabled]="!editable()" [ariaLabel]="'settings.field.name' | transloco" />
            </erp-form-field>
          </div>
        </erp-card>

        @if (!isOwner()) {
          <erp-card [title]="'settings.roles.screensTitle' | transloco">
            <p class="muted lead">{{ 'settings.roles.screensHint' | transloco }}</p>
            <div class="sections">
              @for (s of sections(); track s.label) {
                <fieldset class="section">
                  <legend>
                    <span>{{ groupKey(s) | transloco }}</span>
                    @if (editable()) {
                      <button type="button" class="link-btn" (click)="setSection(s.screens, !allOn(s.screens))">
                        {{ (allOn(s.screens) ? 'settings.roles.none' : 'settings.roles.all') | transloco }}
                      </button>
                    }
                  </legend>
                  @for (sc of s.screens; track sc.route) {
                    <label class="screen">
                      <input type="checkbox" [checked]="isOn(sc)" [disabled]="!editable()" (change)="setScreen(sc, $any($event.target).checked)" />
                      <span>{{ itemKey(sc) | transloco }}</span>
                    </label>
                  }
                </fieldset>
              }
            </div>
          </erp-card>

          <erp-card>
            <details [open]="detailsOpen()" (toggle)="detailsOpen.set($any($event.target).open)">
              <summary>
                <strong>{{ 'settings.roles.detailTitle' | transloco }}</strong>
                <span class="muted"> · {{ 'settings.roles.permissionCount' | transloco: { n: v().permissions.length } }}</span>
              </summary>
              <p class="muted lead">{{ 'settings.roles.detailHint' | transloco }}</p>
              <div class="modules">
                @for (m of modules(); track m.module) {
                  <fieldset class="module">
                    <legend>{{ m.module }}</legend>
                    @for (p of m.permissions; track p) {
                      <label class="perm" [title]="p">
                        <input type="checkbox" [checked]="held().has(p)" [disabled]="!editable()" (change)="setPermission(p, $any($event.target).checked)" />
                        <span>{{ label(p) }}</span>
                      </label>
                    }
                  </fieldset>
                }
              </div>
            </details>
          </erp-card>
        }
      </form>
    }

    <erp-dialog [title]="'settings.roles.delete' | transloco" [(visible)]="confirmDelete">
      <p>{{ 'settings.roles.deleteConfirm' | transloco: { name: before()?.name ?? '' } }}</p>
      <erp-problem-note [problem]="deleteError()" />
      <div class="dialog-actions">
        <button erp-button type="button" (click)="confirmDelete.set(false)">{{ 'common.cancel' | transloco }}</button>
        <button erp-button variant="danger" type="button" [loading]="deleting()" (click)="remove()">{{ 'settings.roles.delete' | transloco }}</button>
      </div>
    </erp-dialog>
  `,
  styles: [
    SETTINGS_FORM_STYLES,
    `
      form {
        max-width: 1100px;
      }
      .lead {
        margin: 0 0 var(--sp-4);
      }
      .sections {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
        gap: var(--sp-4) var(--sp-5);
      }
      fieldset {
        margin: 0;
        padding: 0;
        border: 0;
        min-width: 0;
      }
      legend {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: var(--sp-2);
        width: 100%;
        padding: 0 0 var(--sp-2);
        margin-bottom: var(--sp-1);
        border-bottom: 1px solid var(--border);
        font-weight: 600;
      }
      .link-btn {
        border: 0;
        background: none;
        padding: 0;
        color: var(--brand-500);
        font: inherit;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
      }
      .screen,
      .perm {
        display: flex;
        align-items: center;
        gap: var(--sp-2);
        padding: 5px 0;
        cursor: pointer;
      }
      .perm {
        font-size: 13px;
      }
      summary {
        cursor: pointer;
        padding: var(--sp-1) 0;
      }
      .modules {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
        gap: var(--sp-4) var(--sp-5);
      }
      .module legend {
        text-transform: capitalize;
      }
      .dialog-actions {
        display: flex;
        justify-content: flex-end;
        gap: var(--sp-2);
        margin-top: var(--sp-4);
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

  protected readonly itemKey = navItemKey;
  protected readonly groupKey = navGroupKey;
  protected readonly label = permissionLabel;

  protected readonly v = signal<RoleForm>(blankRole());
  protected readonly before = signal<Role | null>(null);
  protected readonly grantable = signal<string[]>([]);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly detailsOpen = signal(false);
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
  private readonly grantableSet = computed(() => new Set(this.grantable()));
  protected readonly sections = computed(() => screenSections(this.grantableSet()));
  /** Every grantable permission plus any the role holds that is no longer offered (still shown, so it can be removed). */
  protected readonly modules = computed(() => byModule([...new Set([...this.grantable(), ...this.v().permissions.filter((p) => p !== '*')])]));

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

  protected isOn(s: ScreenChoice): boolean {
    return screenOn(s, this.held());
  }

  protected allOn(screens: ScreenChoice[]): boolean {
    return screens.every((s) => screenOn(s, this.held()));
  }

  protected setScreen(s: ScreenChoice, on: boolean): void {
    this.set('permissions', toggleScreen(this.v().permissions, s, on));
  }

  protected setSection(screens: ScreenChoice[], on: boolean): void {
    let perms = this.v().permissions;
    for (const s of screens) perms = toggleScreen(perms, s, on);
    this.set('permissions', perms);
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
