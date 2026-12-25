import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import {
  ButtonComponent,
  CardComponent,
  ErrorStateComponent,
  FormActionsComponent,
  FormSectionComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { loadState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { Role } from './users.api';

/** GET/PUT /security/mfa-policy (core.MFAPolicy). */
export interface MfaPolicy {
  tenant_wide: boolean;
  role_ids: string[];
}

/** Settings → Sign-in Security: who must use two-factor sign-in. */
@Component({
  selector: 'erp-security-policy-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, ErrorStateComponent, FormActionsComponent, FormSectionComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Sign-in security" subtitle="Two-factor sign-in asks for a code from the person's phone as well as the password">
      <a erp-button routerLink="/account">My own sign-in</a>
    </erp-page-header>
    @if (state.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-card><erp-skeleton [lines]="5" height="32px" /></erp-card>
    } @else {
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-card [flush]="true">
          <erp-form-section title="Who must use it" help="People who have not set it up are asked to at their next sign-in.">
            <div class="full line">
              <button class="sw" type="button" role="switch" aria-labelledby="all-on" [attr.aria-checked]="everyone()" [disabled]="!canEdit" (click)="everyone.set(!everyone())"><i></i></button>
              <span id="all-on">Everyone in this account</span>
            </div>
            @if (!everyone()) {
              <div class="full roles" role="group" aria-label="Roles that must use two-factor sign-in">
                <p class="muted">Or only people with one of these roles:</p>
                @for (r of roles(); track r.id) {
                  <label><input type="checkbox" [checked]="picked().includes(r.id)" [disabled]="!canEdit" (change)="pick(r.id, $any($event.target).checked)" /> {{ r.name }}</label>
                } @empty {
                  <p class="muted">You are not allowed to see the roles.</p>
                }
              </div>
            }
          </erp-form-section>
        </erp-card>
        @if (canEdit) {
          <erp-form-actions>
            <button erp-button type="button" [disabled]="!dirty()" (click)="fill()">Undo</button>
            <button erp-button variant="primary" type="button" [disabled]="!dirty()" [loading]="submit.saving()" (click)="save()">Save</button>
          </erp-form-actions>
        }
      </div>
    }
  `,
  styles: `
    .line {
      display: flex;
      align-items: center;
      gap: var(--sp-3);
      font-weight: 550;
    }
    .roles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
      gap: var(--sp-2) var(--sp-4);
    }
    .roles p {
      grid-column: 1 / -1;
      margin: 0;
    }
    .roles label {
      display: flex;
      align-items: center;
      gap: var(--sp-2);
      min-block-size: 32px;
    }
  `,
})
export class SecurityPolicyPage {
  private readonly api = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canEdit = this.auth.can('core.settings.manage');
  protected readonly state = loadState<{ policy: MfaPolicy; roles: { items: Role[] | null } }>();
  protected readonly submit = submitState();
  protected readonly everyone = signal(false);
  protected readonly picked = signal<string[]>([]);
  protected readonly roles = computed(() => this.state.data()?.roles.items ?? []);
  protected readonly dirty = computed(() => {
    const p = this.state.data()?.policy;
    return !!p && (p.tenant_wide !== this.everyone() || [...p.role_ids].sort().join() !== [...this.picked()].sort().join());
  });

  constructor() {
    this.load();
  }

  protected load(): void {
    this.state.run(
      forkJoin({
        policy: this.api.get<MfaPolicy>('/security/mfa-policy', undefined, { silent: true }),
        roles: this.auth.can('core.role.view') ? this.api.get<{ items: Role[] | null }>('/roles', undefined, { silent: true }) : of({ items: [] }),
      }),
      () => this.fill(),
    );
  }

  protected fill(): void {
    const p = this.state.data()?.policy;
    this.everyone.set(p?.tenant_wide ?? false);
    this.picked.set([...(p?.role_ids ?? [])]);
  }

  protected pick(id: string, on: boolean): void {
    this.picked.update((l) => (on ? [...l, id] : l.filter((x) => x !== id)));
  }

  protected save(): void {
    this.submit.run(
      () => this.api.put<MfaPolicy>('/security/mfa-policy', { tenant_wide: this.everyone(), role_ids: this.picked() }, { silent: true }),
      (p) => {
        this.state.set({ policy: p, roles: { items: this.roles() } });
        this.fill();
        this.toast.success('Saved', p.tenant_wide || p.role_ids.length ? 'It applies from the next sign-in.' : 'Two-factor sign-in is now each person\'s choice.');
      },
    );
  }
}
