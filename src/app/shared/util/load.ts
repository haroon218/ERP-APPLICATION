import { Signal, signal } from '@angular/core';
import { Observable, Subscription } from 'rxjs';
import { ProblemDetails, toProblem } from '../../core/errors/problem';

/** Loading / data / error state of one request, as signals. */
export interface LoadState<T> {
  readonly data: Signal<T | null>;
  readonly loading: Signal<boolean>;
  readonly error: Signal<ProblemDetails | null>;
  /** Runs a request. A newer run cancels an older one that is still in flight. */
  run(source: Observable<T>, onDone?: (value: T) => void): void;
  set(value: T | null): void;
}

export function loadState<T>(initial: T | null = null): LoadState<T> {
  const data = signal<T | null>(initial);
  const loading = signal(false);
  const error = signal<ProblemDetails | null>(null);
  let sub: Subscription | null = null;
  return {
    data: data.asReadonly(),
    loading: loading.asReadonly(),
    error: error.asReadonly(),
    run(source, onDone) {
      sub?.unsubscribe();
      loading.set(true);
      error.set(null);
      sub = source.subscribe({
        next: (v) => {
          data.set(v);
          loading.set(false);
          onDone?.(v);
        },
        error: (e: unknown) => {
          error.set(toProblem(e));
          loading.set(false);
        },
      });
    },
    set(value) {
      data.set(value);
    },
  };
}

/** Keyset list state: rows accumulate as the user loads more. */
export interface ListState<T> {
  readonly rows: Signal<T[]>;
  readonly loading: Signal<boolean>;
  readonly error: Signal<ProblemDetails | null>;
  readonly hasMore: Signal<boolean>;
  /** Loads the first page (after a filter or sort change). */
  reload(): void;
  /** Loads the next keyset page. */
  more(): void;
}

export function listState<T>(
  fetch: (cursor: string | null) => Observable<{ data: T[]; next_cursor: string | null }>,
): ListState<T> {
  const rows = signal<T[]>([]);
  const loading = signal(false);
  const error = signal<ProblemDetails | null>(null);
  const cursor = signal<string | null>(null);
  const hasMore = signal(false);
  let sub: Subscription | null = null;

  const load = (reset: boolean): void => {
    sub?.unsubscribe();
    loading.set(true);
    error.set(null);
    sub = fetch(reset ? null : cursor()).subscribe({
      next: (page) => {
        rows.update((old) => (reset ? page.data : [...old, ...page.data]));
        cursor.set(page.next_cursor);
        hasMore.set(page.next_cursor !== null);
        loading.set(false);
      },
      error: (e: unknown) => {
        error.set(toProblem(e));
        loading.set(false);
      },
    });
  };

  return {
    rows: rows.asReadonly(),
    loading: loading.asReadonly(),
    error: error.asReadonly(),
    hasMore: hasMore.asReadonly(),
    reload: () => load(true),
    more: () => {
      if (hasMore() && !loading()) load(false);
    },
  };
}

/** Today's date as YYYY-MM-DD in local time. */
export function today(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
