import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { PlatformSessionStore } from '../../core/auth/platform-session.store';
import { ThemeService } from '../../core/theme/theme.service';
import { ButtonComponent, IconComponent, IconName } from '../../shared/ui';

/** Frame of the operator console: its menu, a top bar with the operator, then the routed page. */
@Component({
  selector: 'erp-platform-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, TranslocoPipe, ButtonComponent, IconComponent],
  template: `
    <nav [attr.aria-label]="'platform.title' | transloco">
      <a class="brand" routerLink="/platform"><erp-icon name="shield" [size]="20" /><span>{{ 'platform.title' | transloco }}</span></a>
      @for (l of links; track l.path) {
        <a class="link" [routerLink]="l.path" routerLinkActive="on" [routerLinkActiveOptions]="{ exact: l.path === '/platform' }">
          <erp-icon [name]="l.icon" [size]="17" /><span>{{ 'platform.nav.' + l.key | transloco }}</span>
        </a>
      }
    </nav>
    <div class="main">
      <header>
        <span class="who">{{ 'platform.shell.signedInAs' | transloco: { email: session.email() } }}</span>
        <button class="theme" type="button" (click)="theme.toggle()" [attr.aria-label]="(theme.mode() === 'dark' ? 'shell.lightTheme' : 'shell.darkTheme') | transloco">
          <erp-icon [name]="theme.mode() === 'dark' ? 'sun' : 'moon'" />
        </button>
        <button erp-button size="sm" type="button" (click)="signOut()">{{ 'platform.shell.signOut' | transloco }}</button>
      </header>
      <main id="main"><div class="page"><router-outlet /></div></main>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      height: 100dvh;
      overflow: hidden;
    }
    nav {
      display: flex;
      flex: none;
      flex-direction: column;
      gap: 2px;
      width: 216px;
      padding: 0 8px;
      background: var(--rail);
      color: var(--rail-ink);
    }
    nav a {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 0 10px;
      border-radius: 6px;
      color: inherit;
      text-decoration: none;
    }
    nav a:focus-visible {
      outline-color: #fff;
    }
    .brand {
      height: var(--topbar-h);
      margin-bottom: 4px;
      color: #fff !important;
      font-weight: 600;
    }
    .link {
      height: 36px;
      font-weight: 500;
    }
    .link:hover {
      background: rgb(255 255 255 / 0.07);
      color: #fff;
    }
    .link.on {
      background: var(--rail-on);
      color: #fff;
    }
    .main {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-width: 0;
    }
    header {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: flex-end;
      gap: var(--sp-3);
      height: var(--topbar-h);
      padding: 0 clamp(12px, 1.8vw, 28px);
      background: var(--surface);
      border-bottom: 1px solid var(--border);
    }
    .who {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--text-muted);
    }
    .theme {
      display: grid;
      place-items: center;
      width: 34px;
      height: 34px;
      border: 0;
      border-radius: 8px;
      background: none;
      color: var(--text-muted);
      cursor: pointer;
    }
    .theme:hover {
      background: var(--surface-2);
    }
    main {
      --page-pad-b: 40px;
      flex: 1;
      overflow: auto;
    }
    .page {
      max-width: 1440px;
      margin: 0 auto;
      padding: 18px clamp(12px, 1.8vw, 28px) var(--page-pad-b);
    }
    @media (max-width: 800px) {
      :host {
        flex-direction: column;
      }
      nav {
        flex-direction: row;
        width: auto;
        overflow-x: auto;
      }
      .brand span {
        display: none;
      }
      .link {
        height: auto;
        white-space: nowrap;
      }
      .main {
        min-height: 0;
        flex: 1;
      }
    }
  `,
})
export class PlatformShellComponent {
  protected readonly session = inject(PlatformSessionStore);
  protected readonly theme = inject(ThemeService);
  private readonly router = inject(Router);
  protected readonly links: { key: string; path: string; icon: IconName }[] = [
    { key: 'accounts', path: '/platform', icon: 'building' },
    { key: 'newAccount', path: '/platform/accounts/new', icon: 'plus' },
    { key: 'plans', path: '/platform/plans', icon: 'card' },
    { key: 'operators', path: '/platform/operators', icon: 'key' },
  ];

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
