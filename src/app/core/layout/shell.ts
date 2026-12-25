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
import { IconComponent, IconName } from '../../shared/ui/icon';
import { CommandPaletteComponent } from './command-palette';
import { NavGroup, bySub, navForTrade, navGroupKey, navItemKey, navSlug, navSubKey, visibleNav } from './nav';
import { MODULE_ICON, screenIcon } from './nav-icons';

interface AppNotification {
  id: string;
  kind: string;
  title: string;
  body?: string | null;
  read_at?: string | null;
  created_at: string;
}

const SLIM_KEY = 'erp.sidebar.collapsed';
/** A window that gets the focus back asks for the user's modules again, at most this often. */
const RECHECK_MS = 15_000;

/** "+ New" in the top bar: the records people make all day. */
const CREATES: { key: string; route: string; icon: IconName; permission: string }[] = [
  { key: 'newSale', route: '/sales/quick', icon: 'bag', permission: 'sales.quick_sale.post' },
  { key: 'newPayment', route: '/credit/receive', icon: 'cash', permission: 'acct.receipt.post' },
  { key: 'newPurchase', route: '/purchase/quick', icon: 'truck', permission: 'purchase.quick_purchase.create' },
  { key: 'newExpense', route: '/accounts/expenses/new', icon: 'card', permission: 'acct.expense.create' },
  { key: 'newItem', route: '/items/new', icon: 'box', permission: 'inventory.item.create' },
  { key: 'newCustomer', route: '/parties/customers/new', icon: 'users', permission: 'core.party.create' },
  { key: 'newVendor', route: '/parties/vendors/new', icon: 'store', permission: 'core.party.create' },
];

/** Screens that belong to a menu entry with another route. */
const UNDER: Record<string, string> = { '/credit/customers': '/parties/customers', '/credit/lend': '/credit/loans' };

/** The menu entry whose route matches the URL best (longest prefix). */
function bestMatch(groups: NavGroup[], url: string): { label: string; route: string } | null {
  let path = url.split(/[?#]/)[0];
  for (const [from, to] of Object.entries(UNDER)) if (path === from || path.startsWith(from + '/')) path = to;
  let best: { label: string; route: string } | null = null;
  for (const g of groups) {
    if (path === `/menu/${navSlug(g)}`) return { label: g.label, route: path };
    for (const i of g.items) {
      if ((path === i.route || path.startsWith(i.route + '/')) && (!best || i.route.length > best.route.length)) {
        best = { label: g.label, route: i.route };
      }
    }
  }
  return best;
}

/** The group whose entry matches the URL best (longest route prefix), if any. */
export function activeGroup(groups: NavGroup[], url: string): string | null {
  return bestMatch(groups, url)?.label ?? null;
}

/**
 * App shell: a rail with the modules the company has, a menu with the screens of the module being
 * looked at, the top bar, the command palette and the routed page. In super admin mode (ADR-0032)
 * a strip above the top bar says whose account is open and leads back to the console.
 */
@Component({
  selector: 'erp-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, TranslocoPipe, CommandPaletteComponent, IconComponent],
  host: { '(document:click)': 'away($event)', '(document:keydown.escape)': 'open.set(null)', '(window:focus)': 'recheck()' },
  template: `
    <a class="skip" href="#main">{{ 'shell.skip' | transloco }}</a>
    <div class="shell" [class.slim]="slim()" [class.drawer-open]="drawer()">
      <aside [attr.aria-label]="'shell.mainNav' | transloco" [class.peek]="peek()" [class.docked]="docked()" (mouseleave)="peek.set(false)">
        <nav class="rail">
          <a class="mark" routerLink="/home" [title]="auth.me()?.tenant?.name ?? 'ERP'" (click)="leaveMenu()">
            <span aria-hidden="true">{{ tenantMark() }}</span>
            <span class="sr-only">{{ auth.me()?.tenant?.name || 'ERP' }}</span>
          </a>
          @for (g of groups(); track g.label) {
            @if (g.items.length === 1) {
              <a class="mod" [routerLink]="g.items[0].route" [class.on]="current() === g.label" [class.look]="shown()?.label === g.label" (click)="leaveMenu()">
                <erp-icon [name]="icon(g)" [size]="21" /><span>{{ groupKey(g) | transloco }}</span>
              </a>
            } @else {
              <button
                type="button"
                class="mod"
                [class.on]="current() === g.label"
                [class.look]="shown()?.label === g.label"
                [attr.aria-expanded]="shown()?.label === g.label && (docked() || peek())"
                aria-controls="erp-module-menu"
                (click)="look(g.label)"
              >
                <erp-icon [name]="icon(g)" [size]="21" /><span>{{ groupKey(g) | transloco }}</span>
              </button>
            }
          }
          <button type="button" class="fold" (click)="toggleSidebar()" [attr.aria-label]="(slim() ? 'shell.showMenu' : 'shell.hideMenu') | transloco">
            <erp-icon class="flip" [name]="slim() ? 'right' : 'left'" />
          </button>
        </nav>
        @if (shown(); as g) {
          @if (g.items.length > 1) {
            <div class="menu" id="erp-module-menu" role="navigation" [attr.aria-label]="groupKey(g) | transloco">
              <h2>{{ groupKey(g) | transloco }}</h2>
              <a [routerLink]="['/menu', slug(g)]" routerLinkActive="active" (click)="leaveMenu()"><erp-icon name="grid" [size]="17" /><span>{{ 'shell.overview' | transloco }}</span></a>
              @for (s of menu(); track s.sub) {
                @if (s.sub) {
                  <h3>{{ subKey(s.sub) | transloco }}</h3>
                }
                @for (item of s.items; track item.route) {
                  <a [routerLink]="item.route" [class.active]="activeRoute() === item.route" [attr.aria-current]="activeRoute() === item.route ? 'page' : null" (click)="leaveMenu()">
                    <erp-icon [name]="itemIcon(item.route)" [size]="17" /><span>{{ itemKey(item) | transloco }}</span>
                  </a>
                }
              }
            </div>
          }
        }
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
          <button type="button" class="icon-btn burger" (click)="drawer.set(true)" [attr.aria-label]="'shell.showMenu' | transloco" [attr.aria-expanded]="drawer()">
            <erp-icon name="menu" [size]="20" />
          </button>
          <div class="ctx">
            @if (ctx.companies().length > 1) {
              <label class="sr-only" for="erp-company">{{ 'shell.company' | transloco }}</label>
              <select id="erp-company" class="erp-control compact" [value]="ctx.companyId() ?? ''" (change)="switchCompany($any($event.target).value)">
                @for (c of ctx.companies(); track c.id) {
                  <option [value]="c.id" [selected]="c.id === ctx.companyId()">{{ c.name }}</option>
                }
              </select>
            } @else {
              <strong class="where">{{ ctx.company()?.name ?? auth.me()?.tenant?.name }}</strong>
            }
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
            <erp-icon name="search" [size]="16" />
            <span class="search-text">{{ 'shell.searchJump' | transloco }}</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div class="right">
            @if (creates().length) {
              <div class="menu-box">
                <button type="button" class="new" (click)="toggle('new')" [attr.aria-expanded]="open() === 'new'" aria-haspopup="menu">
                  <erp-icon name="plus" [size]="16" /><span>{{ 'shell.create' | transloco }}</span>
                </button>
                @if (open() === 'new') {
                  <div class="dropdown" role="menu" [attr.aria-label]="'shell.quickActions' | transloco">
                    @for (c of creates(); track c.route) {
                      <a role="menuitem" [routerLink]="c.route" (click)="open.set(null)"><erp-icon [name]="c.icon" [size]="16" />{{ 'shell.' + c.key | transloco }}</a>
                    }
                  </div>
                }
              </div>
            }
            <div class="menu-box">
              <button type="button" class="icon-btn" (click)="toggle('notif')" [attr.aria-expanded]="open() === 'notif'" [attr.aria-label]="'shell.notifications' | transloco">
                <erp-icon name="bell" />
                @if (unread() > 0) {
                  <span class="dot">{{ unread() > 99 ? '99+' : unread() }}</span>
                }
              </button>
              @if (open() === 'notif') {
                <div class="dropdown wide" role="region" [attr.aria-label]="'shell.notifications' | transloco">
                  @if (unread() > 0) {
                    <button type="button" class="all-read" (click)="markAllRead()">{{ 'shell.markAllRead' | transloco }}</button>
                  }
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
            <div class="menu-box">
              <button type="button" class="face" (click)="toggle('user')" [attr.aria-expanded]="open() === 'user'" [attr.aria-label]="('shell.account' | transloco) + ': ' + (auth.me()?.user?.full_name ?? '')">{{ initials() }}</button>
              @if (open() === 'user') {
                <div class="dropdown user">
                  <p class="who">
                    <strong>{{ auth.me()?.user?.full_name }}</strong>
                    <span>{{ auth.me()?.user?.email }}</span>
                  </p>
                  <div class="seg" role="group" [attr.aria-label]="'shell.theme' | transloco">
                    <button type="button" [attr.aria-pressed]="theme.mode() === 'light'" (click)="theme.mode.set('light')">{{ 'shell.light' | transloco }}</button>
                    <button type="button" [attr.aria-pressed]="theme.mode() === 'dark'" (click)="theme.mode.set('dark')">{{ 'shell.dark' | transloco }}</button>
                  </div>
                  <div class="seg" role="group" [attr.aria-label]="'shell.language' | transloco">
                    @for (l of languages; track l.id) {
                      <button type="button" [attr.data-lang]="l.id" [attr.aria-pressed]="l.id === language.lang()" (click)="setLang(l.id)">{{ l.label }}</button>
                    }
                  </div>
                  @if (!auth.operatorAccount()) {
                    <a class="line" routerLink="/account" (click)="open.set(null)"><erp-icon name="user" [size]="16" />{{ 'shell.myAccount' | transloco }}</a>
                  }
                  <button type="button" class="line" (click)="auth.logout()">
                    <erp-icon class="flip" name="out" [size]="16" />{{ (auth.operatorAccount() ? 'shell.backToConsole' : 'shell.signOut') | transloco }}
                  </button>
                </div>
              }
            </div>
          </div>
        </header>
        <main id="main" tabindex="-1">
          <div class="page"><router-outlet /></div>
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
  protected readonly subKey = navSubKey;
  protected readonly slug = navSlug;
  protected readonly itemIcon = screenIcon;
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly shortcuts = inject(ShortcutService);

  /** Wide screens: only the rail stays; the menu opens over the page. */
  protected readonly slim = signal(localStorage.getItem(SLIM_KEY) === '1');
  /** Narrow screens: rail and menu slide over the page. */
  protected readonly drawer = signal(false);
  /** The menu is open over the page. */
  protected readonly peek = signal(false);
  protected readonly palette = signal(false);
  protected readonly open = signal<'new' | 'notif' | 'user' | null>(null);
  protected readonly notifications = signal<AppNotification[]>([]);
  /** All unread ones, also those older than the 20 in the list. */
  protected readonly unread = signal(0);

  protected readonly groups = computed(() => visibleNav((p) => this.auth.can(p)));
  protected readonly creates = computed(() => CREATES.filter((c) => this.auth.can(c.permission)));
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  private readonly match = computed(() => bestMatch(this.groups(), this.url()));
  /** The module holding the page on screen, and the menu entry of that page. */
  protected readonly current = computed(() => this.match()?.label ?? null);
  protected readonly activeRoute = computed(() => this.match()?.route ?? '');
  /** The module picked on the rail; its menu shows before any of its pages is opened. */
  private readonly picked = signal<string | null>(null);
  protected readonly shown = computed(() => {
    const label = this.picked() ?? this.current();
    return this.groups().find((g) => g.label === label) ?? null;
  });
  /** The menu has its own column when the page belongs to a module with several screens. */
  protected readonly docked = computed(() => {
    const here = this.groups().find((g) => g.label === this.current());
    return !this.slim() && !!here && here.items.length > 1;
  });
  /** The module's screens for this trade, and always the one that is open. */
  protected readonly menu = computed(() => {
    const industry = this.ctx.industry();
    return bySub((this.shown()?.items ?? []).filter((i) => navForTrade(i, industry) || i.route === this.activeRoute()));
  });
  private checkedAt = Date.now();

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
      if (this.ctx.companyId() && this.auth.can('core.branch.view')) this.ctx.loadBranches();
    });
    this.router.events
      .pipe(
        filter((e) => e instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        this.open.set(null);
        this.picked.set(null);
      });
    this.loadNotifications();
  }

  protected icon(g: NavGroup): IconName {
    return MODULE_ICON[g.label] ?? 'grid';
  }

  /** Shows a module's menu; a second click on the same module closes a menu that lies over the page. */
  protected look(label: string): void {
    const again = this.shown()?.label === label;
    this.picked.set(label);
    if (!this.docked()) this.peek.set(!(this.peek() && again));
  }

  /** A menu entry was chosen: put away whatever lies over the page. */
  protected leaveMenu(): void {
    this.drawer.set(false);
    this.peek.set(false);
    this.picked.set(null);
  }

  protected toggle(which: 'new' | 'notif' | 'user'): void {
    this.open.update((o) => (o === which ? null : which));
    if (this.open() === 'notif') this.loadNotifications();
  }

  protected away(e: MouseEvent): void {
    const el = e.target as HTMLElement;
    if (this.open() && !el.closest?.('.menu-box')) this.open.set(null);
  }

  /**
   * The super admin may have switched a module on or off meanwhile. /auth/me says which modules
   * the company has, so the menu, the guards and the buttons follow without a new sign-in.
   */
  protected recheck(): void {
    if (Date.now() - this.checkedAt < RECHECK_MS || !this.auth.isAuthenticated()) return;
    this.checkedAt = Date.now();
    this.auth.loadMe().subscribe({ error: () => undefined });
  }

  protected setLang(id: string): void {
    this.language.use(id as LangId);
  }

  protected toggleSidebar(): void {
    if (window.matchMedia?.('(max-width: 900px)').matches) {
      this.drawer.update((d) => !d);
      return;
    }
    this.slim.update((c) => !c);
    this.peek.set(false);
    localStorage.setItem(SLIM_KEY, this.slim() ? '1' : '0');
  }

  protected switchCompany(id: string): void {
    this.ctx.setCompany(id);
    // Every screen holds company data: go home so nothing from the old company stays on screen.
    void this.router.navigateByUrl('/home');
    this.loadNotifications();
  }

  protected markRead(n: AppNotification): void {
    if (n.read_at) return;
    this.notifications.update((list) => list.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)));
    this.unread.update((c) => Math.max(0, c - 1));
    this.api.post<void>(`/core/notifications/${n.id}/read`, {}, { silent: true }).subscribe({ error: () => undefined });
  }

  protected markAllRead(): void {
    const at = new Date().toISOString();
    this.notifications.update((list) => list.map((x) => ({ ...x, read_at: x.read_at ?? at })));
    this.unread.set(0);
    this.api.post<unknown>('/core/notifications/read-all', {}, { silent: true }).subscribe({ error: () => this.loadNotifications() });
  }

  private loadNotifications(): void {
    this.api.get<{ unread: number }>('/core/notifications/unread-count', undefined, { silent: true }).subscribe({ next: (r) => this.unread.set(r.unread ?? 0), error: () => undefined });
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
