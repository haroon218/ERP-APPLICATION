import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { ButtonComponent, FormFieldComponent, InputComponent } from '../../shared/ui';
import { AuthFrameComponent } from './auth-frame';

const TENANT_KEY = 'erp.tenant';

@Component({
  selector: 'erp-login-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, AuthFrameComponent, ButtonComponent, FormFieldComponent, InputComponent],
  template: `
    <erp-auth-frame>
      <form (submit)="submit($event)" novalidate>
        <h1>{{ 'auth.title' | transloco }}</h1>
        <p class="sub">{{ 'auth.sub' | transloco }}</p>
        @if (problem(); as p) {
          <div class="note note-danger" role="alert">
            <strong>{{ p.title }}</strong>
            @if (p.detail) {
              <span>{{ p.detail }}</span>
            }
          </div>
        }
        <erp-form-field [label]="'auth.tenant' | transloco" [error]="errors()['tenant']" [hint]="'auth.tenantHint' | transloco">
          <erp-input [(value)]="tenant" autocomplete="organization" [invalid]="!!errors()['tenant']" [ariaLabel]="'auth.tenant' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'auth.email' | transloco" [error]="errors()['email']">
          <erp-input type="email" [(value)]="email" autocomplete="username" [invalid]="!!errors()['email']" [ariaLabel]="'auth.email' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'auth.password' | transloco" [error]="errors()['password']" [hint]="caps() ? ('auth.caps' | transloco) : ''">
          <span class="pw" (keyup)="caps.set($any($event).getModifierState?.('CapsLock') === true)">
            <erp-input [type]="see() ? 'text' : 'password'" [(value)]="password" autocomplete="current-password" [invalid]="!!errors()['password']" [ariaLabel]="'auth.password' | transloco" (enter)="submit()" />
            <button type="button" (click)="see.set(!see())" [attr.aria-pressed]="see()">{{ (see() ? 'auth.hide' : 'auth.show') | transloco }}</button>
          </span>
        </erp-form-field>
        <button erp-button variant="primary" size="lg" type="submit" [loading]="busy()">{{ 'auth.submit' | transloco }}</button>
        <p class="help">{{ 'auth.forgot' | transloco }}</p>
        <a class="platform" routerLink="/platform">{{ 'auth.platform' | transloco }}</a>
      </form>
    </erp-auth-frame>
  `,
  styleUrl: './auth.css',
})
export class LoginPage {
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  private readonly i18n = inject(TranslocoService);

  protected readonly see = signal(false);
  protected readonly caps = signal(false);
  protected readonly tenant = signal(localStorage.getItem(TENANT_KEY) ?? '');
  protected readonly email = signal('');
  protected readonly password = signal('');
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});

  protected submit(e?: Event): void {
    e?.preventDefault();
    if (this.busy()) return;
    const local: Record<string, string> = {};
    if (!this.tenant().trim()) local['tenant'] = this.i18n.translate('auth.needTenant');
    if (!/^\S+@\S+\.\S+$/.test(this.email().trim())) local['email'] = this.i18n.translate('auth.needEmail');
    if (!this.password()) local['password'] = this.i18n.translate('auth.needPassword');
    this.errors.set(local);
    this.problem.set(null);
    if (Object.keys(local).length) return;

    this.busy.set(true);
    this.auth.login({ tenant: this.tenant().trim(), email: this.email().trim(), password: this.password() }).subscribe({
      next: () => {
        localStorage.setItem(TENANT_KEY, this.tenant().trim());
        const next = this.route.snapshot.queryParamMap.get('next');
        void this.router.navigateByUrl(next && next.startsWith('/') && !next.startsWith('//') ? next : '/home');
      },
      error: (err: unknown) => {
        const p = toProblem(err);
        this.problem.set(p.status === 401 ? { ...p, title: this.i18n.translate('auth.wrong'), detail: this.i18n.translate('auth.wrongDetail') } : p);
        this.errors.set(fieldErrors(p));
        this.busy.set(false);
      },
    });
  }
}
