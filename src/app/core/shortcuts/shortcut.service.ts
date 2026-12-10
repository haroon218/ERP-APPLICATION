import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';

export interface Shortcut {
  /** Normalised combo, e.g. "ctrl+k", "alt+n", "f2", "ctrl+s". */
  combo: string;
  description: string;
  handler: (e: KeyboardEvent) => void;
  /** Also fire while typing in an input. Default true for combos with a modifier or F-keys. */
  inInputs?: boolean;
}

/** Normalises a keyboard event to a combo string. */
export function comboOf(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('ctrl');
  if (e.altKey) parts.push('alt');
  if (e.shiftKey) parts.push('shift');
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  if (!['control', 'alt', 'shift', 'meta'].includes(key)) parts.push(key);
  return parts.join('+');
}

/** Keyboard registry. The most recently registered handler for a combo wins (screens override the shell). */
@Injectable({ providedIn: 'root' })
export class ShortcutService {
  private readonly doc = inject(DOCUMENT);
  private readonly stack: Shortcut[] = [];
  readonly registered = signal<Shortcut[]>([]);

  constructor() {
    this.doc.addEventListener('keydown', (e) => this.onKey(e));
  }

  /** Registers a shortcut. Returns a function that removes it. */
  register(shortcut: Shortcut): () => void {
    const s = { ...shortcut, combo: shortcut.combo.toLowerCase() };
    this.stack.push(s);
    this.registered.set([...this.stack]);
    return () => {
      const i = this.stack.indexOf(s);
      if (i >= 0) this.stack.splice(i, 1);
      this.registered.set([...this.stack]);
    };
  }

  /** Registers shortcuts for the lifetime of the calling component. */
  registerFor(destroyRef: DestroyRef, shortcuts: Shortcut[]): void {
    const removers = shortcuts.map((s) => this.register(s));
    destroyRef.onDestroy(() => removers.forEach((r) => r()));
  }

  private onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || !e.key) return;
    const combo = comboOf(e);
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const s = this.stack[i];
      if (s.combo !== combo) continue;
      const hasModifier = combo.includes('+') || /^f\d+$/.test(combo) || combo === 'escape';
      const typing = isTypingTarget(e.target);
      if (typing && !(s.inInputs ?? hasModifier)) return;
      e.preventDefault();
      s.handler(e);
      return;
    }
  }
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
}
