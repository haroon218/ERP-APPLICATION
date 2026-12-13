import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { PlatformSessionStore } from '../../core/auth/platform-session.store';
import { ButtonComponent } from '../../shared/ui';

/** Frame of the operator console: a top bar with the operator and sign-out, then the routed page. */
@Component({
  selector: 'erp-platform-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, TranslocoPipe, ButtonComponent],
  template: `
    <header>
      <a class="brand" routerLink="/platform">
        <span class="logo" aria-hidden="true">◆</span>
        <span>{{ 'platform.title' | transloco }}</span>
      </a>
      <span class="who">{{ 'platform.shell.signedInAs' | transloco: { email: session.email() } }}</span>
      <button erp-button size="sm" variant="ghost" type="button" (click)="signOut()">{{ 'platform.shell.signOut' | transloco }}</button>
    </header>
    <main id="main">
      <router-outlet />
    </main>
  `,
  styles: `
    :host {
      display: block;
      min-height: 100vh;
      background: var(--bg, transparent);
    }
    header {
      display: flex;
      align-items: center;
      gap: var(--sp-4);
      padding: var(--sp-3) var(--sp-6);
      background: var(--surface);
      border-bottom: 1px solid var(--border);
    }
    .brand {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-weight: 600;
      color: inherit;
      text-decoration: none;
    }
    .who {
      margin-inline-start: auto;
      color: var(--text-muted);
      font-size: 13px;
    }
    main {
      max-width: 1100px;
      margin: 0 auto;
      padding: var(--sp-6);
    }
  `,
})
export class PlatformShellComponent {
  protected readonly session = inject(PlatformSessionStore);
  private readonly router = inject(Router);

  constructor() {
    // The session ends on sign-out or when a call comes back 401: back to the operator sign-in.
    effect(() => {
      if (!this.session.signedIn()) void this.router.navigateByUrl('/platform/sign-in');
    });
  }

  protected signOut(): void {
    this.session.signOut();
  }
}
