import { Injectable, signal } from '@angular/core';
import { ProblemDetails } from '../errors/problem';

export type ToastKind = 'success' | 'info' | 'warning' | 'error';

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
  fix?: string;
  requestId?: string;
}

/** App-wide toasts. The host component in shared/ui renders `toasts()`. */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private seq = 0;
  readonly toasts = signal<Toast[]>([]);

  show(kind: ToastKind, title: string, detail?: string, extra: Partial<Toast> = {}): number {
    const id = ++this.seq;
    this.toasts.update((list) => [...list.slice(-4), { id, kind, title, detail, ...extra }]);
    const ttl = kind === 'error' ? 10_000 : 4_000;
    setTimeout(() => this.dismiss(id), ttl);
    return id;
  }

  success(title: string, detail?: string): number {
    return this.show('success', title, detail);
  }

  info(title: string, detail?: string): number {
    return this.show('info', title, detail);
  }

  warning(title: string, detail?: string): number {
    return this.show('warning', title, detail);
  }

  error(title: string, detail?: string): number {
    return this.show('error', title, detail);
  }

  problem(p: ProblemDetails): number {
    return this.show('error', p.title, p.detail, { fix: p.fix, requestId: p.request_id });
  }

  dismiss(id: number): void {
    this.toasts.update((list) => list.filter((t) => t.id !== id));
  }
}
