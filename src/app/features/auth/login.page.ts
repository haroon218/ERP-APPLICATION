import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { AuthStore, MfaEnrollment, needsCode } from '../../core/auth/auth.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { ButtonComponent, FormFieldComponent, InputComponent } from '../../shared/ui';
import { AuthFrameComponent } from './auth-frame';
import { MfaSetupComponent, cleanCode } from './mfa-setup';

const TENANT_KEY = 'erp.tenant';

@Component({
  selector: 'erp-login-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, AuthFrameComponent, ButtonComponent, FormFieldComponent, InputComponent, MfaSetupComponent],
  template: `
    <erp-auth-frame>
      <form (submit)="submit($event)" novalidate>
        @if (step() === 'password') {
          <h1>{{ 'auth.title' | transloco }}</h1>
          <p class="sub">{{ 'auth.sub' | transloco }}</p>
        } @else {
          <h1>{{ (enrollment() ? 'mfa.setupTitle' : 'mfa.codeTitle') | transloco }}</h1>
          <p class="sub">{{ (enrollment() ? 'mfa.setupSub' : 'mfa.codeSub') | transloco }}</p>
        }
        @if (problem(); as p) {
          <div class="note note-danger" role="alert">
            <strong>{{ p.title }}</strong>
            @if (p.detail) {
              <span>{{ p.detail }}</span>
            }
          </div>
        }
        @if (step() === 'password') {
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
        } @else {
          @if (enrollment(); as e) {
            <erp-mfa-setup [enrollment]="e" />
          }
          <erp-form-field [label]="'mfa.code' | transloco" [error]="errors()['code']" [hint]="recovery() ? ('mfa.codeHintRecovery' | transloco) : ('mfa.codeHint' | transloco)">
            <erp-input [(value)]="code" autocomplete="one-time-code" [invalid]="!!errors()['code']" [ariaLabel]="'mfa.code' | transloco" (enter)="submit()" />
          </erp-form-field>
          <button erp-button variant="primary" size="lg" type="submit" [loading]="busy()">{{ 'mfa.verify' | transloco }}</button>
          <button erp-button variant="ghost" type="button" (click)="restart()">{{ 'mfa.restart' | transloco }}</button>
        }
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
  protected readonly step = signal<'password' | 'code'>('password');
  protected readonly enrollment = signal<MfaEnrollment | null>(null);
  protected readonly code = signal('');
  /** A recovery code is accepted too. */
  protected readonly recovery = signal(false);
  private mfaToken = '';
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});

  protected submit(e?: Event): void {
    e?.preventDefault();
    if (this.busy()) return;
    if (this.step() === 'code') return this.verify();
    const local: Record<string, string> = {};
    if (!this.tenant().trim()) local['tenant'] = this.i18n.translate('auth.needTenant');
    if (!/^\S+@\S+\.\S+$/.test(this.email().trim())) local['email'] = this.i18n.translate('auth.needEmail');
    if (!this.password()) local['password'] = this.i18n.translate('auth.needPassword');
    this.errors.set(local);
    this.problem.set(null);
    if (Object.keys(local).length) return;

    this.busy.set(true);
    this.auth.login({ tenant: this.tenant().trim(), email: this.email().trim(), password: this.password() }).subscribe({
      next: (r) => {
        localStorage.setItem(TENANT_KEY, this.tenant().trim());
        if (needsCode(r)) this.second(r.mfa_token, !!r.enrollment_required, r.methods ?? []);
        else this.enter();
      },
      error: (err: unknown) => {
        const p = toProblem(err);
        this.problem.set(p.status === 401 ? { ...p, title: this.i18n.translate('auth.wrong'), detail: this.i18n.translate('auth.wrongDetail') } : p);
        this.errors.set(fieldErrors(p));
        this.busy.set(false);
      },
    });
  }

  protected restart(): void {
    this.step.set('password');
    this.enrollment.set(null);
    this.password.set('');
    this.code.set('');
    this.errors.set({});
    this.problem.set(null);
    this.busy.set(false);
  }

  private enter(): void {
    const next = this.route.snapshot.queryParamMap.get('next');
    void this.router.navigateByUrl(next && next.startsWith('/') && !next.startsWith('//') ? next : '/home');
  }

  private second(token: string, enrol: boolean, methods: string[]): void {
    this.mfaToken = token;
    this.recovery.set(!enrol && methods.includes('recovery_code'));
    this.code.set('');
    if (!enrol) {
      this.busy.set(false);
      this.step.set('code');
      return;
    }
    this.auth.setupMfa(token).subscribe({
      next: (e) => {
        this.enrollment.set(e);
        this.busy.set(false);
        this.step.set('code');
      },
      error: (err: unknown) => this.failed(err),
    });
  }

  private verify(): void {
    const code = cleanCode(this.code());
    const ok = this.recovery() ? code.length >= 6 : /^\d{6}$/.test(code);
    this.errors.set(ok ? {} : { code: this.i18n.translate('mfa.needCode') });
    this.problem.set(null);
    if (!ok) return;
    this.busy.set(true);
    this.auth.verifyMfa(this.mfaToken, code).subscribe({ next: () => this.enter(), error: (err: unknown) => this.failed(err) });
  }

  /** A wrong code stays on the step; an expired sign-in starts again. */
  private failed(err: unknown): void {
    const p = toProblem(err);
    this.busy.set(false);
    if (p.code === 'mfa_code_invalid') {
      this.problem.set({ ...p, title: this.i18n.translate('mfa.wrong'), detail: this.i18n.translate('mfa.wrongDetail') });
    } else if (p.code === 'mfa_token_invalid' || p.status === 401) {
      this.restart();
      this.problem.set({ ...p, title: this.i18n.translate('mfa.expired'), detail: undefined });
    } else {
      this.problem.set(p);
    }
  }
}
