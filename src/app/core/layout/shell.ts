import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthStore } from '../auth/auth.store';
import { ContextStore } from '../context/context.store';
import { LANGUAGES, LangId } from '../i18n/languages';
import { LanguageService } from '../i18n/language.service';
import { ApiClient } from '../http/api-client';
import { ShortcutService } from '../shortcuts/shortcut.service';
import { ThemeService } from '../theme/theme.service';
import { CommandPaletteComponent } from './command-palette';
import { NAV, NavItem, navAllowed, navGroupKey, navItemKey, visibleNav } from './nav';
import { NavHistoryService } from './nav-history.service';

interface AppNotification {
  id: string;
  kind: string;
  title: string;
  body?: string | null;
  read_at?: string | null;
  created_at: string;
}

const COLLAPSE_KEY = 'erp.sidebar.collapsed';

/** App shell: collapsible sidebar, top bar, command palette, notifications and the routed page. */
@Component({
  selector: 'erp-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, TranslocoPipe, CommandPaletteComponent],
  template: `
    <a class="skip" href="#main">{{ 'shell.skip' | transloco }}</a>
    <div class="shell" [class.collapsed]="collapsed()">
      <aside [attr.aria-label]="'shell.mainNav' | transloco">
        <div class="brand">
          <span class="logo" aria-hidden="true">◆</span>
          @if (!collapsed()) {
            <span class="name">{{ auth.me()?.tenant?.name || 'ERP' }}</span>
          }
        </div>
        <nav>
          @if (!collapsed() && pinned().length) {
            <p class="group">{{ 'shell.favorites' | transloco }}</p>
            @for (item of pinned(); track item.route) {
              <a [routerLink]="item.route" routerLinkActive="active" class="link">
                <span aria-hidden="true">{{ item.icon }}</span><span class="lbl">{{ itemKey(item) | transloco }}</span>
              </a>
            }
          }
          @if (!collapsed() && recents().length) {
            <p class="group">{{ 'shell.recent' | transloco }}</p>
            @for (item of recents(); track item.route) {
              <a [routerLink]="item.route" class="link">
                <span aria-hidden="true">{{ item.icon }}</span><span class="lbl">{{ itemKey(item) | transloco }}</span>
              </a>
            }
          }
          @for (g of groups(); track g.label) {
            @if (!collapsed()) {
              <p class="group">{{ groupKey(g) | transloco }}</p>
            }
            @for (item of g.items; track item.route) {
              @let name = itemKey(item) | transloco;
              <div class="row">
                <a [routerLink]="item.route" routerLinkActive="active" class="link" [attr.title]="collapsed() ? name : null" [attr.aria-label]="name">
                  <span aria-hidden="true">{{ item.icon }}</span>
                  @if (!collapsed()) {
                    <span class="lbl">{{ name }}</span>
                  }
                </a>
                @if (!collapsed()) {
                  <button
                    type="button"
                    class="star"
                    [class.on]="history.isFavorite(item.route)"
                    [attr.aria-pressed]="history.isFavorite(item.route)"
                    [attr.aria-label]="(history.isFavorite(item.route) ? 'shell.removeFavorite' : 'shell.addFavorite') | transloco: { item: name }"
                    (click)="history.toggleFavorite(item.route)"
                  >
                    {{ history.isFavorite(item.route) ? '★' : '☆' }}
                  </button>
                }
              </div>
            }
          }
        </nav>
        <button type="button" class="collapse" (click)="toggleSidebar()" [attr.aria-label]="(collapsed() ? 'shell.expand' : 'shell.collapse') | transloco">
          @if (collapsed()) {
            <span class="chev" aria-hidden="true">»</span>
          } @else {
            <span class="chev" aria-hidden="true">«</span> {{ 'shell.collapseShort' | transloco }}
          }
        </button>
      </aside>

      <div class="main">
        <header class="topbar">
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
            <span aria-hidden="true">🔍</span> {{ 'shell.searchJump' | transloco }} <kbd>Ctrl K</kbd>
          </button>
          <div class="right">
            <label class="sr-only" for="erp-lang">{{ 'lang.label' | transloco }}</label>
            <select id="erp-lang" class="erp-control compact lang" [value]="language.lang()" (change)="setLang($any($event.target).value)">
              @for (l of languages; track l.id) {
                <option [value]="l.id" [selected]="l.id === language.lang()">{{ l.label }}</option>
              }
            </select>
            <button type="button" class="icon-btn" (click)="theme.toggle()" [attr.aria-label]="(theme.mode() === 'dark' ? 'shell.lightTheme' : 'shell.darkTheme') | transloco">
              {{ theme.mode() === 'dark' ? '☀' : '☾' }}
            </button>
            <div class="menu">
              <button type="button" class="icon-btn" (click)="toggleNotifications()" [attr.aria-expanded]="notifOpen()" [attr.aria-label]="'shell.notifications' | transloco">
                🔔@if (unread() > 0) {<span class="dot">{{ unread() }}</span>}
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
                  <button type="button" role="menuitem" (click)="auth.logout()">{{ 'shell.signOut' | transloco }}</button>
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
  styleUrl: './shell.css',
})
export class ShellComponent {
  protected readonly auth = inject(AuthStore);
  protected readonly ctx = inject(ContextStore);
  protected readonly theme = inject(ThemeService);
  protected readonly history = inject(NavHistoryService);
  protected readonly language = inject(LanguageService);
  protected readonly languages = LANGUAGES;
  protected readonly itemKey = navItemKey;
  protected readonly groupKey = navGroupKey;
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly shortcuts = inject(ShortcutService);

  protected readonly collapsed = signal(localStorage.getItem(COLLAPSE_KEY) === '1');
  protected readonly palette = signal(false);
  protected readonly userOpen = signal(false);
  protected readonly notifOpen = signal(false);
  protected readonly notifications = signal<AppNotification[]>([]);
  protected readonly unread = computed(() => this.notifications().filter((n) => !n.read_at).length);

  protected readonly groups = computed(() => visibleNav((p) => this.auth.can(p)));
  private readonly byRoute = new Map<string, NavItem>(NAV.flatMap((g) => g.items.map((i) => [i.route, i] as const)));
  protected readonly pinned = computed(() => this.resolve(this.history.favorites()));
  protected readonly recents = computed(() => this.resolve(this.history.recent().filter((r) => !this.history.favorites().includes(r))));

  protected readonly initials = computed(() =>
    (this.auth.me()?.user.full_name ?? '?')
      .split(/\s+/)
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase(),
  );

  constructor() {
    this.shortcuts.registerFor(inject(DestroyRef), [
      { combo: 'ctrl+k', description: 'Open the command palette', handler: () => this.palette.set(true) },
      { combo: 'ctrl+b', description: 'Collapse or expand the sidebar', handler: () => this.toggleSidebar() },
      { combo: 'alt+h', description: 'Go to the dashboard', handler: () => void this.router.navigateByUrl('/home') },
    ]);
    // /auth/me lists companies only; the branch switcher needs GET /branches for the active company.
    effect(() => {
      if (this.ctx.companyId()) this.ctx.loadBranches();
    });
    this.loadNotifications();
  }

  protected setLang(id: string): void {
    this.language.use(id as LangId);
  }

  protected toggleSidebar(): void {
    this.collapsed.update((c) => !c);
    localStorage.setItem(COLLAPSE_KEY, this.collapsed() ? '1' : '0');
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

  private resolve(routes: string[]): NavItem[] {
    return routes
      .map((r) => this.byRoute.get(r))
      .filter((i): i is NavItem => !!i && navAllowed(i, (p) => this.auth.can(p)));
  }
}
