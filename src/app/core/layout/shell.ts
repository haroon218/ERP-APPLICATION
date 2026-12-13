import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { filter, map } from 'rxjs';
import { AuthStore } from '../auth/auth.store';
import { ContextStore } from '../context/context.store';
import { LANGUAGES, LangId } from '../i18n/languages';
import { LanguageService } from '../i18n/language.service';
import { ApiClient } from '../http/api-client';
import { ShortcutService } from '../shortcuts/shortcut.service';
import { ThemeService } from '../theme/theme.service';
import { CommandPaletteComponent } from './command-palette';
import { NavGroup, navGroupKey, navItemKey, visibleNav } from './nav';

interface AppNotification {
  id: string;
  kind: string;
  title: string;
  body?: string | null;
  read_at?: string | null;
  created_at: string;
}

const HIDDEN_KEY = 'erp.sidebar.collapsed';
const OPEN_KEY = 'erp.nav.open';

function readOpen(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** The group whose entry matches the URL best (longest route prefix), if any. */
export function activeGroup(groups: NavGroup[], url: string): string | null {
  const path = url.split(/[?#]/)[0];
  let best: { label: string; len: number } | null = null;
  for (const g of groups) {
    for (const i of g.items) {
      if ((path === i.route || path.startsWith(i.route + '/')) && (!best || i.route.length > best.len)) {
        best = { label: g.label, len: i.route.length };
      }
    }
  }
  return best?.label ?? null;
}

/**
 * App shell: the sidebar (sections that open into their screens; a section with one screen is a
 * plain link), the top bar, the command palette, notifications and the routed page. In super admin
 * mode (ADR-0032) a strip above the top bar says whose account is open and leads back to the console.
 */
@Component({
  selector: 'erp-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, TranslocoPipe, CommandPaletteComponent],
  template: `
    <a class="skip" href="#main">{{ 'shell.skip' | transloco }}</a>
    <div class="shell" [class.hidden]="hidden()" [class.drawer-open]="drawer()">
      <aside [attr.aria-label]="'shell.mainNav' | transloco">
        <div class="brand">
          <span class="mark" aria-hidden="true">{{ tenantMark() }}</span>
          <span class="names">
            <span class="tenant">{{ auth.me()?.tenant?.name || 'ERP' }}</span>
            @if (ctx.company(); as c) {
              @if (c.name !== auth.me()?.tenant?.name) {
                <span class="company">{{ c.name }}</span>
              }
            }
          </span>
        </div>
        <nav>
          @for (g of groups(); track g.label) {
            @if (g.items.length === 1) {
              @let only = g.items[0];
              <a class="top" [routerLink]="only.route" routerLinkActive="active" (click)="drawer.set(false)">{{ itemKey(only) | transloco }}</a>
            } @else {
              @let section = groupKey(g) | transloco;
              @let open = isOpen(g.label);
              <div class="section" [class.current]="current() === g.label">
                <button
                  type="button"
                  class="head"
                  [attr.aria-expanded]="open"
                  [attr.aria-controls]="'nav-' + g.label"
                  (click)="toggleGroup(g.label)"
                >
                  <span>{{ section }}</span>
                  <span class="chev" [class.open]="open" aria-hidden="true"></span>
                </button>
                @if (open) {
                  <ul class="items" [id]="'nav-' + g.label">
                    @for (item of g.items; track item.route) {
                      <li>
                        <a [routerLink]="item.route" routerLinkActive="active" (click)="drawer.set(false)">{{ itemKey(item) | transloco }}</a>
                      </li>
                    }
                  </ul>
                }
              </div>
            }
          }
        </nav>
      </aside>
      <div class="scrim" (click)="drawer.set(false)"></div>

      <div class="main">
        @if (auth.operatorAccount(); as acct) {
          <div class="operator" role="status">
            <strong>{{ 'shell.operator' | transloco }}</strong>
            <span>{{ 'shell.operatorManaging' | transloco: { account: acct.name } }}</span>
            <button type="button" (click)="auth.logout()">{{ 'shell.backToConsole' | transloco }}</button>
          </div>
        }
        <header class="topbar">
          <button
            type="button"
            class="icon-btn"
            (click)="toggleSidebar()"
            [attr.aria-label]="(hidden() ? 'shell.showMenu' : 'shell.hideMenu') | transloco"
            [attr.aria-expanded]="!hidden()"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12" /></svg>
          </button>
          <div class="ctx">
            <label class="sr-only" for="erp-company">{{ 'shell.company' | transloco }}</label>
            <select id="erp-company" class="erp-control compact" [value]="ctx.companyId() ?? ''" (change)="switchCompany($any($event.target).value)">
              @for (c of ctx.companies(); track c.id) {
                <option [value]="c.id" [selected]="c.id === ctx.companyId()">{{ c.name }}</option>
              }
            </select>
            @if (ctx.branches().length > 1) {
              <label class="sr-only" for="erp-branch">{{ 'shell.branch' | transloco }}</label>
              <select id="erp-branch" class="erp-control compact" [value]="ctx.branchId()" (change)="ctx.setBranch($any($event.target).value)">
                @for (b of ctx.branches(); track b.id) {
                  <option [value]="b.id" [selected]="b.id === ctx.branchId()">{{ b.name }}</option>
                }
              </select>
            }
          </div>
          <button type="button" class="search" (click)="palette.set(true)" [attr.aria-label]="'shell.openPalette' | transloco">
            <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5 14 14" /></svg>
            <span class="search-text">{{ 'shell.searchJump' | transloco }}</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div class="right">
            <label class="sr-only" for="erp-lang">{{ 'lang.label' | transloco }}</label>
            <select id="erp-lang" class="erp-control compact lang" [value]="language.lang()" (change)="setLang($any($event.target).value)">
              @for (l of languages; track l.id) {
                <option [value]="l.id" [selected]="l.id === language.lang()">{{ l.label }}</option>
              }
            </select>
            <button type="button" class="icon-btn" (click)="theme.toggle()" [attr.aria-label]="(theme.mode() === 'dark' ? 'shell.lightTheme' : 'shell.darkTheme') | transloco">
              @if (theme.mode() === 'dark') {
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="8" cy="8" r="3" />
                  <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" />
                </svg>
              } @else {
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 9.5A5.5 5.5 0 0 1 6.5 2.5a5.5 5.5 0 1 0 7 7Z" /></svg>
              }
            </button>
            <div class="menu">
              <button type="button" class="icon-btn" (click)="toggleNotifications()" [attr.aria-expanded]="notifOpen()" [attr.aria-label]="'shell.notifications' | transloco">
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 11V7a4 4 0 0 1 8 0v4l1.2 1.5H2.8L4 11Z" />
                  <path d="M6.5 14a1.5 1.5 0 0 0 3 0" />
                </svg>
                @if (unread() > 0) {
                  <span class="dot">{{ unread() }}</span>
                }
              </button>
              @if (notifOpen()) {
                <div class="dropdown wide" role="region" [attr.aria-label]="'shell.notifications' | transloco">
                  @for (n of notifications(); track n.id) {
                    <button type="button" class="notif" [class.unread]="!n.read_at" (click)="markRead(n)">
                      <strong>{{ n.title }}</strong>
                      @if (n.body) {
                        <span>{{ n.body }}</span>
                      }
                    </button>
                  } @empty {
                    <p class="none">{{ 'shell.noNotifications' | transloco }}</p>
                  }
                </div>
              }
            </div>
            <div class="menu">
              <button type="button" class="user" (click)="userOpen.set(!userOpen())" [attr.aria-expanded]="userOpen()">
                <span class="avatar" aria-hidden="true">{{ initials() }}</span>
                <span class="uname">{{ auth.me()?.user?.full_name }}</span>
              </button>
              @if (userOpen()) {
                <div class="dropdown" role="menu">
                  <p class="none">{{ auth.me()?.user?.email }}</p>
                  <button type="button" role="menuitem" (click)="auth.logout()">
                    {{ (auth.operatorAccount() ? 'shell.backToConsole' : 'shell.signOut') | transloco }}
                  </button>
                </div>
              }
            </div>
          </div>
        </header>
        <main id="main" tabindex="-1">
          <router-outlet />
        </main>
      </div>
    </div>
    <erp-command-palette [(open)]="palette" />
  `,
  styleUrls: ['./shell.css', './topbar.css'],
})
export class ShellComponent {
  protected readonly auth = inject(AuthStore);
  protected readonly ctx = inject(ContextStore);
  protected readonly theme = inject(ThemeService);
  protected readonly language = inject(LanguageService);
  protected readonly languages = LANGUAGES;
  protected readonly itemKey = navItemKey;
  protected readonly groupKey = navGroupKey;
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly shortcuts = inject(ShortcutService);

  /** Desktop: the sidebar is put away. Narrow screens use the drawer instead. */
  protected readonly hidden = signal(localStorage.getItem(HIDDEN_KEY) === '1');
  /** Narrow screens: the sidebar slides over the page. */
  protected readonly drawer = signal(false);
  protected readonly palette = signal(false);
  protected readonly userOpen = signal(false);
  protected readonly notifOpen = signal(false);
  protected readonly notifications = signal<AppNotification[]>([]);
  protected readonly unread = computed(() => this.notifications().filter((n) => !n.read_at).length);

  protected readonly groups = computed(() => visibleNav((p) => this.auth.can(p)));
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  /** The section holding the page on screen. */
  protected readonly current = computed(() => activeGroup(this.groups(), this.url()));
  private readonly opened = signal<string[]>(readOpen());

  protected readonly tenantMark = computed(() => initialsOf(this.auth.me()?.tenant?.name ?? 'ERP'));
  protected readonly initials = computed(() => initialsOf(this.auth.me()?.user.full_name ?? '?'));

  constructor() {
    this.shortcuts.registerFor(inject(DestroyRef), [
      { combo: 'ctrl+k', description: 'Open the command palette', handler: () => this.palette.set(true) },
      { combo: 'ctrl+b', description: 'Show or hide the menu', handler: () => this.toggleSidebar() },
      { combo: 'alt+h', description: 'Go to the dashboard', handler: () => void this.router.navigateByUrl('/home') },
    ]);
    // /auth/me lists companies only; the branch switcher needs GET /branches for the active company.
    effect(() => {
      if (this.ctx.companyId()) this.ctx.loadBranches();
    });
    // The section of the page on screen is always open.
    effect(() => {
      const g = this.current();
      if (g && !this.opened().includes(g)) this.opened.update((list) => [...list, g]);
    });
    this.router.events
      .pipe(
        filter((e) => e instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        this.userOpen.set(false);
        this.notifOpen.set(false);
      });
    this.loadNotifications();
  }

  protected isOpen(label: string): boolean {
    return this.opened().includes(label);
  }

  protected toggleGroup(label: string): void {
    this.opened.update((list) => (list.includes(label) ? list.filter((l) => l !== label) : [...list, label]));
    localStorage.setItem(OPEN_KEY, JSON.stringify(this.opened()));
  }

  protected setLang(id: string): void {
    this.language.use(id as LangId);
  }

  protected toggleSidebar(): void {
    if (window.matchMedia?.('(max-width: 900px)').matches) {
      this.drawer.update((d) => !d);
      return;
    }
    this.hidden.update((c) => !c);
    localStorage.setItem(HIDDEN_KEY, this.hidden() ? '1' : '0');
  }

  protected switchCompany(id: string): void {
    this.ctx.setCompany(id);
    // Every screen holds company data: go home so nothing from the old company stays on screen.
    void this.router.navigateByUrl('/home');
    this.loadNotifications();
  }

  protected toggleNotifications(): void {
    this.notifOpen.update((o) => !o);
    if (this.notifOpen()) this.loadNotifications();
  }

  protected markRead(n: AppNotification): void {
    if (n.read_at) return;
    this.notifications.update((list) => list.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)));
    this.api.post<void>(`/core/notifications/${n.id}/read`, {}, { silent: true }).subscribe({ error: () => undefined });
  }

  private loadNotifications(): void {
    this.api
      .list<AppNotification>('/core/notifications', { limit: 20 }, { silent: true })
      .subscribe({ next: (p) => this.notifications.set(p.data), error: () => undefined });
  }
}

function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || '?'
  );
}
