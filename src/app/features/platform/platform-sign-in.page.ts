import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { PlatformSessionStore } from '../../core/auth/platform-session.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ButtonComponent, FormFieldComponent, InputComponent } from '../../shared/ui';
import { Enrollment, PlatformApi, cleanCode, groupSecret } from './platform.api';

type Step = 'password' | 'enrol' | 'code';

/**
 * Operator sign-in: email and password, then always a second factor. The first sign-in sets up an
 * authenticator app (setup key shown for typing in, otpauth link, recovery codes), later ones ask
 * for the 6-digit code. The session is the operator's only (PlatformSessionStore).
 */
@Component({
  selector: 'erp-platform-sign-in-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink, ButtonComponent, FormFieldComponent, InputComponent],
  template: `
    <main>
      <form (submit)="submit($event)" novalidate>
        <p class="kicker">{{ 'platform.title' | transloco }}</p>
        @switch (step()) {
          @case ('password') {
            <h1>{{ 'platform.signIn.title' | transloco }}</h1>
            <p class="sub">{{ 'platform.signIn.sub' | transloco }}</p>
          }
          @case ('enrol') {
            <h1>{{ 'platform.signIn.enrolTitle' | transloco }}</h1>
          }
          @case ('code') {
            <h1>{{ 'platform.signIn.codeTitle' | transloco }}</h1>
            <p class="sub">{{ 'platform.signIn.codeSub' | transloco: { email: email().trim() } }}</p>
          }
        }

        @if (session.ended() && step() === 'password') {
          <div class="note note-info" role="status">{{ 'platform.signIn.ended' | transloco }}</div>
        }
        @if (problem(); as p) {
          <div class="alert" role="alert">
            <strong>{{ p.title }}</strong>
            @if (p.detail) {
              <span>{{ p.detail }}</span>
            }
          </div>
        }

        @if (step() === 'password') {
          <erp-form-field [label]="'platform.signIn.email' | transloco" [required]="true" [error]="errors()['email']">
            <erp-input type="email" [(value)]="email" autocomplete="username" [invalid]="!!errors()['email']" [ariaLabel]="'platform.signIn.email' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'platform.signIn.password' | transloco" [required]="true" [error]="errors()['password']">
            <erp-input
              type="password"
              [(value)]="password"
              autocomplete="current-password"
              [invalid]="!!errors()['password']"
              [ariaLabel]="'platform.signIn.password' | transloco"
              (enter)="submit()"
            />
          </erp-form-field>
          <button erp-button variant="primary" size="lg" type="submit" [loading]="busy()">{{ 'platform.signIn.continue' | transloco }}</button>
          <a class="switch" routerLink="/login">{{ 'platform.signIn.toCompany' | transloco }}</a>
        } @else {
          @if (enrollment(); as e) {
            <ol class="steps">
              <li>{{ 'platform.signIn.enrolStep1' | transloco }}</li>
              <li>
                {{ 'platform.signIn.enrolStep2' | transloco }}
                <div class="secret">
                  <span class="label">{{ 'platform.signIn.secretLabel' | transloco }}</span>
                  <code data-secret>{{ secret() }}</code>
                  <span class="label">{{ 'platform.signIn.accountLabel' | transloco }}</span>
                  <span>{{ e.account }} · {{ e.issuer }}</span>
                </div>
                <a class="switch" [href]="e.otpauth_uri">{{ 'platform.signIn.openLink' | transloco }}</a>
              </li>
              <li>{{ 'platform.signIn.enrolStep3' | transloco }}</li>
            </ol>
            @if (e.recovery_codes.length) {
              <div class="note note-warning">
                <strong>{{ 'platform.signIn.recoveryTitle' | transloco }}</strong>
                <span>{{ 'platform.signIn.recoveryHint' | transloco }}</span>
                <ul class="codes">
                  @for (c of e.recovery_codes; track c) {
                    <li><code>{{ c }}</code></li>
                  }
                </ul>
              </div>
            }
          }
          <erp-form-field [label]="'platform.signIn.code' | transloco" [required]="true" [hint]="codeHint() | transloco" [error]="errors()['code']">
            <erp-input [(value)]="code" autocomplete="one-time-code" [invalid]="!!errors()['code']" [ariaLabel]="'platform.signIn.code' | transloco" (enter)="submit()" />
          </erp-form-field>
          <button erp-button variant="primary" size="lg" type="submit" [loading]="busy()">{{ 'platform.signIn.verify' | transloco }}</button>
          <button erp-button variant="ghost" type="button" (click)="restart()">{{ 'platform.signIn.restart' | transloco }}</button>
        }
      </form>
    </main>
  `,
  styles: `
    main {
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: var(--sp-4);
    }
    form {
      width: min(460px, 100%);
      display: grid;
      gap: var(--sp-4);
      padding: var(--sp-8);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
      box-shadow: var(--shadow-2);
    }
    .kicker {
      margin: 0;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--text-muted);
    }
    h1 {
      margin: calc(var(--sp-3) * -1) 0 0;
      font-size: 24px;
      line-height: 32px;
      font-weight: 600;
    }
    .sub {
      margin: calc(var(--sp-3) * -1) 0 0;
      color: var(--text-muted);
    }
    .alert {
      display: grid;
      gap: 2px;
      padding: var(--sp-3);
      background: var(--danger-bg);
      color: var(--danger);
      border-radius: var(--r-md);
    }
    .switch {
      justify-self: center;
      font-size: 13px;
      color: var(--text-muted);
    }
    .steps {
      margin: 0;
      padding-inline-start: var(--sp-5);
      display: grid;
      gap: var(--sp-3);
    }
    .secret {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: var(--sp-1) var(--sp-3);
      margin-block: var(--sp-2);
      padding: var(--sp-3);
      background: var(--surface-2);
      border-radius: var(--r-md);
      align-items: baseline;
    }
    .secret .label {
      color: var(--text-muted);
      font-size: 12px;
    }
    .secret code {
      font-size: 18px;
      font-weight: 600;
      letter-spacing: 0.06em;
      word-break: break-word;
    }
    .codes {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 2px var(--sp-4);
      margin: var(--sp-2) 0 0;
      padding: 0;
      list-style: none;
    }
  `,
})
export class PlatformSignInPage {
  private readonly api = inject(PlatformApi);
  private readonly router = inject(Router);
  protected readonly session = inject(PlatformSessionStore);
  private readonly t = translator('platform');

  protected readonly step = signal<Step>('password');
  protected readonly email = signal('');
  protected readonly password = signal('');
  protected readonly code = signal('');
  protected readonly enrollment = signal<Enrollment | null>(null);
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  private mfaToken = '';
  /** Once enrolled, a recovery code is accepted instead of a TOTP code. */
  private readonly recoveryAllowed = signal(false);

  protected readonly secret = computed(() => groupSecret(this.enrollment()?.secret ?? ''));
  protected readonly codeHint = computed(() => (this.recoveryAllowed() && this.step() === 'code' ? 'platform.signIn.codeHintRecovery' : 'platform.signIn.codeHint'));

  constructor() {
    // Already signed in as an operator: straight to the console.
    if (this.session.token()) void this.router.navigateByUrl('/platform');
  }

  protected submit(e?: Event): void {
    e?.preventDefault();
    if (this.busy()) return;
    if (this.step() === 'password') this.signIn();
    else this.verify();
  }

  protected restart(): void {
    this.step.set('password');
    this.enrollment.set(null);
    this.code.set('');
    this.password.set('');
    this.mfaToken = '';
    this.errors.set({});
    this.problem.set(null);
  }

  private signIn(): void {
    const t = this.t();
    const local: Record<string, string> = {};
    if (!/^\S+@\S+\.\S+$/.test(this.email().trim())) local['email'] = t('platform.err.email');
    if (!this.password()) local['password'] = t('platform.err.required');
    this.errors.set(local);
    this.problem.set(null);
    if (Object.keys(local).length) return;

    this.busy.set(true);
    this.api.login(this.email().trim(), this.password()).subscribe({
      next: (res) => {
        this.mfaToken = res.mfa_token ?? '';
        this.recoveryAllowed.set((res.methods ?? []).includes('recovery_code'));
        if (!res.enrollment_required) {
          this.busy.set(false);
          this.step.set('code');
          return;
        }
        this.api.setup(this.mfaToken).subscribe({
          next: (enr) => {
            this.enrollment.set(enr);
            this.busy.set(false);
            this.step.set('enrol');
          },
          error: (err: unknown) => this.fail(err),
        });
      },
      error: (err: unknown) => {
        const p = toProblem(err);
        this.busy.set(false);
        this.problem.set(p.status === 401 ? { ...p, title: t('platform.signIn.wrong'), detail: t('platform.signIn.wrongDetail') } : p);
      },
    });
  }

  private verify(): void {
    const t = this.t();
    const code = cleanCode(this.code());
    const ok = this.recoveryAllowed() && this.step() === 'code' ? code.length > 0 : /^\d{6}$/.test(code);
    this.errors.set(ok ? {} : { code: t('platform.err.mfaCode') });
    this.problem.set(null);
    if (!ok) return;

    this.busy.set(true);
    this.api.verify(this.mfaToken, code).subscribe({
      next: (tokens) => {
        this.session.start(tokens, this.email().trim().toLowerCase());
        void this.router.navigateByUrl('/platform');
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  /** A failed second step: a wrong code stays on the step; an expired sign-in starts again. */
  private fail(err: unknown): void {
    const t = this.t();
    const p = toProblem(err);
    this.busy.set(false);
    if (p.code === 'mfa_code_invalid') {
      this.problem.set({ ...p, title: t('platform.signIn.codeWrong'), detail: t('platform.signIn.codeWrongDetail') });
      return;
    }
    if (p.code === 'mfa_token_invalid' || p.status === 401) {
      this.restart();
      this.problem.set({ ...p, title: t('platform.signIn.expired'), detail: undefined });
      return;
    }
    this.problem.set(p);
  }
}
