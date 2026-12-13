import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { ButtonComponent, FormFieldComponent, InputComponent } from '../../shared/ui';

const TENANT_KEY = 'erp.tenant';

@Component({
  selector: 'erp-login-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, FormFieldComponent, InputComponent],
  template: `
    <main>
      <form (submit)="submit($event)" novalidate>
        <h1>Sign in</h1>
        <p class="sub">Use your work account.</p>
        @if (problem(); as p) {
          <div class="alert" role="alert">
            <strong>{{ p.title }}</strong>
            @if (p.detail) {
              <span>{{ p.detail }}</span>
            }
          </div>
        }
        <erp-form-field label="Company account" [required]="true" [error]="errors()['tenant']" hint="The short name your business signed up with.">
          <erp-input [(value)]="tenant" autocomplete="organization" [invalid]="!!errors()['tenant']" ariaLabel="Company account" />
        </erp-form-field>
        <erp-form-field label="Email" [required]="true" [error]="errors()['email']">
          <erp-input type="email" [(value)]="email" autocomplete="username" [invalid]="!!errors()['email']" ariaLabel="Email" />
        </erp-form-field>
        <erp-form-field label="Password" [required]="true" [error]="errors()['password']">
          <erp-input type="password" [(value)]="password" autocomplete="current-password" [invalid]="!!errors()['password']" ariaLabel="Password" (enter)="submit()" />
        </erp-form-field>
        <button erp-button variant="primary" size="lg" type="submit" [loading]="busy()">Sign in</button>
        <a class="platform" routerLink="/platform">Platform admin</a>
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
      width: min(400px, 100%);
      display: grid;
      gap: var(--sp-4);
      padding: var(--sp-8);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
      box-shadow: var(--shadow-2);
    }
    h1 {
      margin: 0;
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
    .platform {
      justify-self: center;
      font-size: 12px;
      color: var(--text-muted);
    }
  `,
})
export class LoginPage {
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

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
    if (!this.tenant().trim()) local['tenant'] = 'Enter your company account name.';
    if (!/^\S+@\S+\.\S+$/.test(this.email().trim())) local['email'] = 'Enter a valid email address.';
    if (!this.password()) local['password'] = 'Enter your password.';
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
        this.problem.set(p.status === 401 ? { ...p, title: 'Email or password is not correct', detail: 'Check them and try again.' } : p);
        this.errors.set(fieldErrors(p));
        this.busy.set(false);
      },
    });
  }
}
