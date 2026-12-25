import { DOCUMENT } from '@angular/common';
import { Injectable, effect, inject, signal } from '@angular/core';
import { ContextStore } from '../context/context.store';

export type ThemeMode = 'light' | 'dark';
const KEY = 'erp.theme';

/** Light/dark mode and the per-tenant brand colour. */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly doc = inject(DOCUMENT);
  private readonly ctx = inject(ContextStore);

  readonly mode = signal<ThemeMode>(initialMode());

  constructor() {
    effect(() => {
      const mode = this.mode();
      this.doc.documentElement.classList.toggle('dark', mode === 'dark');
      localStorage.setItem(KEY, mode);
    });
    effect(() => this.applyBrand(this.ctx.company()?.brand_color ?? null));
  }

  toggle(): void {
    this.mode.update((m) => (m === 'dark' ? 'light' : 'dark'));
  }

  /** Overrides the brand tokens with the company colour (hex). Null restores the defaults. */
  applyBrand(hex: string | null): void {
    const root = this.doc.documentElement.style;
    if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) {
      for (const name of ['--brand-500', '--brand-600', '--brand-50', '--rail', '--rail-on', '--rail-mark']) root.removeProperty(name);
      return;
    }
    root.setProperty('--brand-500', hex);
    root.setProperty('--brand-600', `color-mix(in srgb, ${hex} 85%, black)`);
    root.setProperty('--brand-50', `color-mix(in srgb, ${hex} 10%, var(--surface))`);
    // The rail is a very dark shade of the same colour, so white text stays readable on it.
    root.setProperty('--rail', `color-mix(in oklab, ${hex} 22%, #0b1120)`);
    root.setProperty('--rail-on', `color-mix(in oklab, ${hex} 42%, #0b1120)`);
    root.setProperty('--rail-mark', `color-mix(in oklab, ${hex} 55%, white)`);
  }
}

function initialMode(): ThemeMode {
  const saved = localStorage.getItem(KEY);
  if (saved === 'light' || saved === 'dark') return saved;
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
