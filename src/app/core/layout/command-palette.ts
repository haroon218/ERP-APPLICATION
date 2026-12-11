import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, model, signal, viewChild, effect } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { AuthStore } from '../auth/auth.store';
import { LanguageService } from '../i18n/language.service';
import { NavItem, navItemKey, visibleNav } from './nav';

/**
 * Ranks nav entries for a query: label prefix first, then label contains, then keywords. The label
 * shown to the user (translated) and the English label both match.
 */
export function searchNav(items: NavItem[], query: string, shown: (item: NavItem) => string = (i) => i.label): NavItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const scored = items
    .map((item) => {
      const labels = [shown(item).toLowerCase(), item.label.toLowerCase()];
      const score = labels.some((l) => l.startsWith(q)) ? 0 : labels.some((l) => l.includes(q)) ? 1 : (item.keywords ?? '').toLowerCase().includes(q) ? 2 : -1;
      return { item, score };
    })
    .filter((s) => s.score >= 0);
  scored.sort((a, b) => a.score - b.score);
  return scored.map((s) => s.item);
}

/** Ctrl+K command palette: jump to any screen by typing. */
@Component({
  selector: 'erp-command-palette',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    @if (open()) {
      <div class="backdrop" (mousedown)="open.set(false)"></div>
      <div class="panel" role="dialog" aria-modal="true" [attr.aria-label]="'palette.title' | transloco">
        <input
          #box
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="erp-palette-list"
          [placeholder]="'palette.placeholder' | transloco"
          autocomplete="off"
          [value]="query()"
          (input)="query.set(box.value); active.set(0)"
          (keydown)="onKey($event)"
        />
        <ul id="erp-palette-list" role="listbox">
          @for (item of results(); track item.route; let i = $index) {
            <li role="option" [class.active]="i === active()" [attr.aria-selected]="i === active()" (mousedown)="go(item)" (mouseenter)="active.set(i)">
              <span aria-hidden="true">{{ item.icon }}</span> {{ shown(item) }}
            </li>
          } @empty {
            <li class="none">{{ 'palette.none' | transloco: { query: query() } }}</li>
          }
        </ul>
        <footer>
          <kbd>↑</kbd><kbd>↓</kbd> {{ 'palette.move' | transloco }} · <kbd>Enter</kbd> {{ 'palette.open' | transloco }} · <kbd>Esc</kbd> {{ 'palette.close' | transloco }}
        </footer>
      </div>
    }
  `,
  styles: `
    .backdrop {
      position: fixed;
      inset: 0;
      z-index: 1000;
      background: rgba(10, 14, 20, 0.45);
    }
    .panel {
      position: fixed;
      z-index: 1001;
      top: 12vh;
      left: 50%;
      transform: translateX(-50%);
      width: min(560px, calc(100vw - 32px));
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
      box-shadow: var(--shadow-3);
      overflow: hidden;
    }
    input {
      width: 100%;
      height: 48px;
      border: 0;
      border-bottom: 1px solid var(--border);
      padding: 0 var(--sp-4);
      font: inherit;
      font-size: 16px;
      background: transparent;
      color: var(--text);
      outline: none;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: var(--sp-1);
      max-height: 320px;
      overflow: auto;
    }
    li {
      padding: var(--sp-2) var(--sp-3);
      border-radius: var(--r-sm);
      cursor: pointer;
    }
    li.active {
      background: var(--brand-50);
    }
    li.none {
      color: var(--text-muted);
      cursor: default;
    }
    footer {
      padding: var(--sp-2) var(--sp-4);
      border-top: 1px solid var(--border);
      color: var(--text-muted);
      font-size: 12px;
    }
    kbd {
      border: 1px solid var(--border);
      border-radius: var(--r-sm);
      padding: 0 4px;
      margin-inline-end: 2px;
      font-family: inherit;
    }
  `,
})
export class CommandPaletteComponent {
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStore);
  private readonly i18n = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  readonly open = model(false);
  protected readonly query = signal('');
  protected readonly active = signal(0);
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');

  private readonly all = computed(() => visibleNav((p) => this.auth.can(p)).flatMap((g) => g.items));
  protected readonly results = computed(() => {
    this.language.lang();
    return searchNav(this.all(), this.query(), (i) => this.shown(i));
  });

  /** The entry's label in the user's language. */
  protected shown(item: NavItem): string {
    return this.i18n.translate(navItemKey(item));
  }

  constructor() {
    effect(() => {
      if (this.open()) {
        this.query.set('');
        this.active.set(0);
        queueMicrotask(() => this.box()?.nativeElement.focus());
      }
    });
  }

  protected onKey(e: KeyboardEvent): void {
    const n = this.results().length;
    if (e.key === 'ArrowDown' && n) {
      e.preventDefault();
      this.active.update((i) => (i + 1) % n);
    } else if (e.key === 'ArrowUp' && n) {
      e.preventDefault();
      this.active.update((i) => (i - 1 + n) % n);
    } else if (e.key === 'Enter' && n) {
      e.preventDefault();
      this.go(this.results()[this.active()]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this.open.set(false);
    }
  }

  protected go(item: NavItem): void {
    this.open.set(false);
    void this.router.navigateByUrl(item.route);
  }
}
