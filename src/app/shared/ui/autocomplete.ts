import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, Subject, catchError, debounceTime, of, switchMap, tap } from 'rxjs';

let nextId = 0;

/**
 * Auto-complete with server search. Keyboard: type to search, ↑/↓ to move, Enter to pick, Esc to close.
 * `search` returns matches for the text; `display` turns an option into its label.
 */
@Component({
  selector: 'erp-autocomplete',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <input
      #el
      class="erp-control"
      [class.compact]="compact()"
      type="text"
      role="combobox"
      autocomplete="off"
      [id]="inputId()"
      [value]="text()"
      [placeholder]="placeholder()"
      [disabled]="disabled()"
      [attr.aria-expanded]="open()"
      [attr.aria-controls]="listId"
      [attr.aria-activedescendant]="open() && active() >= 0 ? listId + '-' + active() : null"
      [attr.aria-invalid]="invalid() || null"
      [attr.aria-label]="ariaLabel() || null"
      (input)="onInput(el.value)"
      (focus)="onFocus()"
      (keydown)="onKey($event)"
      (blur)="onBlur()"
    />
    @if (open()) {
      <ul [id]="listId" role="listbox">
        @if (loading()) {
          <li class="note">Searching…</li>
        } @else {
          @for (o of options(); track $index; let i = $index) {
            <li
              role="option"
              [id]="listId + '-' + i"
              [class.active]="i === active()"
              [attr.aria-selected]="i === active()"
              (mousedown)="pick(o, $event)"
              (mouseenter)="active.set(i)"
            >
              <span>{{ display()(o) }}</span>
              @if (detail(); as d) {
                <span class="detail">{{ d(o) }}</span>
              }
            </li>
          } @empty {
            <li class="note">{{ emptyText() }}</li>
          }
        }
      </ul>
    }
  `,
  styles: `
    :host {
      display: block;
      position: relative;
    }
    ul {
      position: absolute;
      z-index: 40;
      inset-inline: 0;
      top: calc(100% + 2px);
      margin: 0;
      padding: var(--sp-1);
      list-style: none;
      max-height: 280px;
      min-width: 240px;
      overflow: auto;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-md);
      box-shadow: var(--shadow-2);
    }
    li {
      display: flex;
      justify-content: space-between;
      gap: var(--sp-3);
      padding: var(--sp-2) var(--sp-3);
      border-radius: var(--r-sm);
      cursor: pointer;
    }
    li.active {
      background: var(--brand-50);
    }
    .detail,
    .note {
      color: var(--text-muted);
      font-size: 12px;
    }
    .note {
      cursor: default;
    }
  `,
})
export class AutocompleteComponent<T> {
  readonly search = input.required<(query: string) => Observable<T[]>>();
  readonly display = input.required<(option: T) => string>();
  readonly detail = input<((option: T) => string) | null>(null);
  readonly selected = model<T | null>(null);
  readonly placeholder = input('Type to search');
  readonly emptyText = input('No matches');
  readonly disabled = input(false);
  readonly invalid = input(false);
  readonly compact = input(false);
  readonly ariaLabel = input('');
  readonly inputId = input(`erp-ac-${++nextId}`);
  /** Fires after the user picks an option (not when `selected` is set from outside). */
  readonly picked = output<T>();

  protected readonly listId = `erp-ac-list-${nextId}`;
  protected readonly open = signal(false);
  protected readonly loading = signal(false);
  protected readonly options = signal<T[]>([]);
  protected readonly active = signal(-1);
  private readonly typed = signal<string | null>(null);
  private readonly queries = new Subject<string>();
  private readonly el = viewChild.required<ElementRef<HTMLInputElement>>('el');

  constructor() {
    this.queries
      .pipe(
        tap(() => this.loading.set(true)),
        debounceTime(150),
        switchMap((q) => this.search()(q).pipe(catchError(() => of([] as T[])))),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((list) => {
        this.options.set(list);
        this.active.set(list.length ? 0 : -1);
        this.loading.set(false);
      });
  }

  focus(): void {
    this.el().nativeElement.focus();
  }

  protected text(): string {
    const t = this.typed();
    if (t !== null) return t;
    const s = this.selected();
    return s ? this.display()(s) : '';
  }

  protected onFocus(): void {
    queueMicrotask(() => this.el().nativeElement.select());
  }

  protected onInput(value: string): void {
    this.typed.set(value);
    if (value === '') this.selected.set(null);
    this.open.set(true);
    this.queries.next(value);
  }

  protected onKey(e: KeyboardEvent): void {
    const n = this.options().length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!this.open()) {
        this.open.set(true);
        this.queries.next(this.typed() ?? '');
      } else if (n) this.active.update((i) => (i + 1) % n);
    } else if (e.key === 'ArrowUp' && this.open() && n) {
      e.preventDefault();
      this.active.update((i) => (i - 1 + n) % n);
    } else if (e.key === 'Enter' && this.open() && this.active() >= 0 && !this.loading()) {
      e.preventDefault();
      e.stopPropagation();
      this.pick(this.options()[this.active()]);
    } else if (e.key === 'Escape' && this.open()) {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  }

  protected onBlur(): void {
    this.close();
  }

  protected pick(option: T, e?: Event): void {
    e?.preventDefault();
    this.selected.set(option);
    this.close();
    this.picked.emit(option);
  }

  private close(): void {
    this.open.set(false);
    this.typed.set(null);
    this.active.set(-1);
  }
}
