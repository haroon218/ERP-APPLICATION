import { Injectable, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { NAV } from './nav';

const FAV_KEY = 'erp.nav.favorites';
const RECENT_KEY = 'erp.nav.recent';

function read(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Favorite and recently visited pages, kept per browser. */
@Injectable({ providedIn: 'root' })
export class NavHistoryService {
  private readonly router = inject(Router);
  private readonly known = new Set(NAV.flatMap((g) => g.items.map((i) => i.route)));

  readonly favorites = signal<string[]>(read(FAV_KEY));
  readonly recent = signal<string[]>(read(RECENT_KEY));

  constructor() {
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => {
      const path = e.urlAfterRedirects.split('?')[0];
      if (!this.known.has(path)) return;
      this.recent.update((list) => [path, ...list.filter((r) => r !== path)].slice(0, 5));
      localStorage.setItem(RECENT_KEY, JSON.stringify(this.recent()));
    });
  }

  isFavorite(route: string): boolean {
    return this.favorites().includes(route);
  }

  toggleFavorite(route: string): void {
    this.favorites.update((list) => (list.includes(route) ? list.filter((r) => r !== route) : [...list, route]));
    localStorage.setItem(FAV_KEY, JSON.stringify(this.favorites()));
  }
}
