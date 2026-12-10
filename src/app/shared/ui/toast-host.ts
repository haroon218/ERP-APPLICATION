import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from '../../core/notify/toast.service';

const ICON: Record<string, string> = { success: '✓', info: 'i', warning: '!', error: '✕' };

/** Renders the toasts. Errors use role="alert"; the rest are polite. */
@Component({
  selector: 'erp-toast-host',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stack" aria-live="polite">
      @for (t of toast.toasts(); track t.id) {
        <div class="toast" [class]="t.kind" [attr.role]="t.kind === 'error' ? 'alert' : 'status'">
          <span class="icon" aria-hidden="true">{{ icon(t.kind) }}</span>
          <div class="text">
            <strong>{{ t.title }}</strong>
            @if (t.detail) {
              <p>{{ t.detail }}</p>
            }
            @if (t.fix) {
              <p class="fix">{{ t.fix }}</p>
            }
            @if (t.requestId) {
              <p class="rid">Request id: {{ t.requestId }}</p>
            }
          </div>
          <button type="button" aria-label="Dismiss" (click)="toast.dismiss(t.id)">×</button>
        </div>
      }
    </div>
  `,
  styles: `
    .stack {
      position: fixed;
      z-index: 1200;
      inset-block-end: var(--sp-4);
      inset-inline-end: var(--sp-4);
      display: grid;
      gap: var(--sp-2);
      width: min(380px, calc(100vw - 32px));
    }
    .toast {
      display: flex;
      gap: var(--sp-3);
      padding: var(--sp-3);
      background: var(--surface);
      border: 1px solid var(--border);
      border-inline-start: 4px solid var(--info);
      border-radius: var(--r-md);
      box-shadow: var(--shadow-3);
    }
    .toast.success {
      border-inline-start-color: var(--success);
    }
    .toast.warning {
      border-inline-start-color: var(--warning);
    }
    .toast.error {
      border-inline-start-color: var(--danger);
    }
    .icon {
      display: grid;
      place-items: center;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background: var(--surface-2);
      font-size: 12px;
      font-weight: 700;
      flex: none;
    }
    .text {
      flex: 1;
      min-width: 0;
    }
    p {
      margin: 2px 0 0;
      color: var(--text-muted);
      font-size: 13px;
      line-height: 18px;
    }
    .fix {
      color: var(--text);
    }
    .rid {
      font-size: 11px;
    }
    button {
      border: 0;
      background: none;
      color: var(--text-muted);
      font-size: 18px;
      line-height: 18px;
      cursor: pointer;
      align-self: flex-start;
    }
  `,
})
export class ToastHostComponent {
  protected readonly toast = inject(ToastService);
  protected icon(kind: string): string {
    return ICON[kind] ?? 'i';
  }
}
