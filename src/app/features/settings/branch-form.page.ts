import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi } from '../../shared/data/lookup.api';
import {
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SkeletonComponent,
  FormActionsComponent,
  FormSectionComponent,
  ProblemNoteComponent,
} from '../../shared/ui';
import { Branch, BranchForm, SettingsApi, blankBranch, branchBody, branchToForm, validateBranch } from './settings.api';
import { RECORD_FORM_STYLES, problemText } from './settings-shared';

/** Settings → Branches → new or edit. A branch with warehouses cannot be deleted; close it instead. */
@Component({
  selector: 'erp-branch-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    RouterLink,
    ProblemNoteComponent,
    FormSectionComponent,
    FormActionsComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="before()?.name ?? ((id() ? 'settings.branches.edit' : 'settings.branches.new') | transloco)" [subtitle]="before()?.code ?? ''" back="/settings/branches" [backLabel]="'settings.branches.title' | transloco">
      @if (canDelete()) {
        <button erp-button variant="ghost" type="button" (click)="confirmDelete.set(true)">{{ 'settings.branches.delete' | transloco }}</button>
      }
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
          <erp-form-section [title]="'settings.sec.branch' | transloco" [help]="'settings.sec.branchHelp' | transloco">
            <erp-form-field [label]="'settings.field.code' | transloco" [required]="true" [hint]="'settings.branches.codeHint' | transloco" [error]="errors()['code']">
              <erp-input [value]="v().code" (valueChange)="set('code', $event)" [invalid]="!!errors()['code']" [disabled]="locked()" [ariaLabel]="'settings.field.code' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.name' | transloco" [required]="true" [error]="errors()['name']">
              <erp-input [value]="v().name" (valueChange)="set('name', $event)" [invalid]="!!errors()['name']" [disabled]="locked()" [ariaLabel]="'settings.field.name' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.phone' | transloco" [error]="errors()['phone']">
              <erp-input type="tel" [value]="v().phone" (valueChange)="set('phone', $event)" [disabled]="locked()" [ariaLabel]="'settings.field.phone' | transloco" />
            </erp-form-field>
          </erp-form-section>
          <erp-form-section [title]="'settings.branches.address' | transloco" [help]="'settings.sec.addressHelp' | transloco">
            <erp-form-field [label]="'settings.field.line1' | transloco">
              <erp-input [value]="v().line1" (valueChange)="set('line1', $event)" [disabled]="locked()" [ariaLabel]="'settings.field.line1' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.line2' | transloco">
              <erp-input [value]="v().line2" (valueChange)="set('line2', $event)" [disabled]="locked()" [ariaLabel]="'settings.field.line2' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.field.city' | transloco">
              <erp-input [value]="v().city" (valueChange)="set('city', $event)" [disabled]="locked()" [ariaLabel]="'settings.field.city' | transloco" />
            </erp-form-field>
          </erp-form-section>
          @if (id()) {
            <erp-form-section [title]="'settings.field.status' | transloco" [help]="'settings.sec.statusHelp' | transloco">
              <div class="switch full"><button class="sw" type="button" role="switch" aria-labelledby="is-active" [attr.aria-checked]="v().is_active" [disabled]="locked()" (click)="set('is_active', !v().is_active)"><i></i></button><span id="is-active">{{ 'settings.branches.open' | transloco }}</span></div>
            </erp-form-section>
          }
        </erp-card>
        @if (!locked()) {
          <erp-form-actions>
            <a erp-button routerLink="/settings/branches">{{ 'common.cancel' | transloco }}</a>
            <button erp-button variant="primary" type="submit" [loading]="saving()">{{ 'common.save' | transloco }} <kbd>Ctrl S</kbd></button>
          </erp-form-actions>
        }
      </form>
    }

    <erp-dialog [title]="'settings.branches.deleteTitle' | transloco" [(visible)]="confirmDelete">
      <p>{{ 'settings.branches.deleteText' | transloco: { name: before()?.name ?? '' } }}</p>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="confirmDelete.set(false)">{{ 'common.cancel' | transloco }}</button>
        <button erp-button variant="danger" type="button" [loading]="deleting()" (click)="remove()">{{ 'settings.branches.delete' | transloco }}</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: RECORD_FORM_STYLES,
})
export class BranchFormPage {
  private readonly api = inject(SettingsApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  private readonly lookups = inject(LookupApi);
  private readonly t = translator('settings');

  /** Route parameter; empty for a new branch. */
  readonly id = input<string>('');

  protected readonly v = signal<BranchForm>(blankBranch());
  protected readonly before = signal<Branch | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly deleting = signal(false);
  protected readonly confirmDelete = signal(false);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly saveError = signal<ProblemDetails | null>(null);

  protected readonly locked = computed(() => !!this.id() && !this.auth.can('core.branch.edit'));
  protected readonly canDelete = computed(() => !!this.before() && this.auth.can('core.branch.delete'));

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save', handler: () => this.save() }]);
    queueMicrotask(() => this.load());
  }

  protected load(): void {
    this.loadError.set(null);
    const id = this.id();
    if (!id) {
      this.v.set(blankBranch());
      return;
    }
    // There is no GET /branches/{id}: the list is small and scoped to the user.
    this.loading.set(true);
    this.api
      .branches()
      .pipe(map((list) => list.find((b) => b.id === id) ?? null))
      .subscribe({
        next: (b) => {
          if (!b) this.loadError.set({ status: 404, code: 'not_found', title: this.t()('settings.branches.notFound') });
          else {
            this.before.set(b);
            this.v.set(branchToForm(b));
          }
          this.loading.set(false);
        },
        error: (e: unknown) => {
          this.loadError.set(toProblem(e));
          this.loading.set(false);
        },
      });
  }

  protected set<K extends keyof BranchForm>(key: K, value: BranchForm[K]): void {
    this.v.update((v) => ({ ...v, [key]: value }));
    if (this.errors()[key]) this.errors.update(({ [key]: _, ...rest }) => rest);
  }

  protected save(): void {
    if (this.saving() || this.loading() || this.locked()) return;
    const form = this.v();
    const before = this.before();
    const errors = problemText(validateBranch(form), this.t());
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) return;
    this.saving.set(true);
    const body = branchBody(form, before);
    (before ? this.api.updateBranch(before.id, body) : this.api.createBranch(body)).subscribe({
      next: (b) => {
        const t = this.t();
        this.toast.success(before ? t('settings.saved') : t('settings.branches.added', { name: b.name }));
        this.changed();
        void this.router.navigateByUrl('/settings/branches');
      },
      error: (e: unknown) => this.failed(e),
    });
  }

  protected remove(): void {
    const b = this.before();
    if (!b || this.deleting()) return;
    this.deleting.set(true);
    this.api.deleteBranch(b.id, b.version).subscribe({
      next: () => {
        this.toast.success(this.t()('settings.branches.deleted', { name: b.name }));
        this.changed();
        void this.router.navigateByUrl('/settings/branches');
      },
      error: (e: unknown) => {
        this.deleting.set(false);
        this.confirmDelete.set(false);
        this.failed(e);
      },
    });
  }

  /** The branch switcher and the warehouse lists read branches: load them again. */
  private changed(): void {
    this.ctx.reloadBranches();
    this.lookups.reset();
  }

  private failed(e: unknown): void {
    const p = toProblem(e);
    this.saveError.set(p);
    this.errors.set(fieldErrors(p));
    this.saving.set(false);
  }
}
