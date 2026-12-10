import { Signal, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';

/**
 * State of one save button: saving flag, the last problem, field messages and the idempotency key.
 *
 * The key is kept while a reply may have been lost (network error, 5xx) so that a retry cannot post
 * twice. A 4xx means nothing was saved: the corrected request is a new request and gets a new key.
 */
export interface SubmitState {
  readonly saving: Signal<boolean>;
  readonly problem: Signal<ProblemDetails | null>;
  readonly errors: Signal<Record<string, string>>;
  /** Sends one request. `onError` may return true to say it handled the problem itself. */
  run<T>(send: (idempotencyKey: string) => Observable<T>, onOk: (value: T) => void, onError?: (p: ProblemDetails) => boolean | void): void;
  /** Client-side messages. Returns true when there are none. */
  check(errors: Record<string, string>): boolean;
  /** Clears messages and starts a new key (a new document). */
  reset(): void;
}

export function submitState(): SubmitState {
  const saving = signal(false);
  const problem = signal<ProblemDetails | null>(null);
  const errors = signal<Record<string, string>>({});
  let key = newIdempotencyKey();
  return {
    saving: saving.asReadonly(),
    problem: problem.asReadonly(),
    errors: errors.asReadonly(),
    run(send, onOk, onError) {
      if (saving()) return;
      saving.set(true);
      problem.set(null);
      send(key).subscribe({
        next: (v) => {
          saving.set(false);
          key = newIdempotencyKey();
          onOk(v);
        },
        error: (e: unknown) => {
          const p = toProblem(e);
          saving.set(false);
          if (p.status >= 400 && p.status < 500) key = newIdempotencyKey();
          if (onError?.(p) === true) return;
          problem.set(p);
          errors.set(fieldErrors(p));
        },
      });
    },
    check(next) {
      errors.set(next);
      problem.set(null);
      return Object.keys(next).length === 0;
    },
    reset() {
      key = newIdempotencyKey();
      saving.set(false);
      problem.set(null);
      errors.set({});
    },
  };
}
