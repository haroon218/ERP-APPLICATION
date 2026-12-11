import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { SupervisorService } from '../../core/auth/supervisor.service';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { formatMoney } from '../util/decimal';

const EMAIL_KEY = 'erp.supervisor';

/**
 * Supervisor PIN dialog. Place it once on a screen that asks for approvals; it opens when
 * SupervisorService.requestOverride is called. No PrimeNG, so the POS bundle can use it.
 * Enter and Escape are marked handled so the screen's own shortcuts (Enter = complete) do not fire.
 */
@Component({
  selector: 'erp-supervisor-pin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    @if (svc.pending(); as ask) {
      <div class="scrim" (click)="cancel()"></div>
      <section class="pin" role="dialog" aria-modal="true" aria-labelledby="pin-title" (keydown.escape)="$event.preventDefault(); cancel()">
        <h2 id="pin-title">{{ 'supervisor.title' | transloco }}</h2>
        <p class="what">
          {{ 'supervisor.action' | transloco }}: <strong>{{ 'supervisor.actions.' + ask.action | transloco }}</strong>
          @if (ask.amount !== '0' && ask.amount !== '0.0000') {
            · {{ 'supervisor.amount' | transloco }}: <strong class="num">{{ money(ask.amount) }}</strong>
          }
        </p>
        <label for="pin-email">{{ 'supervisor.email' | transloco }}</label>
        <input #emailEl id="pin-email" class="erp-control" type="email" autocomplete="off" [value]="email()" (input)="email.set(emailEl.value)" (keydown.enter)="$event.preventDefault(); pinEl.focus()" />
        <label for="pin-pin">{{ 'supervisor.pin' | transloco }}</label>
        <input
          #pinEl
          id="pin-pin"
          class="erp-control pin-input"
          type="password"
          inputmode="numeric"
          maxlength="6"
          autocomplete="off"
          [value]="pin()"
          (input)="pin.set(pinEl.value)"
          (keydown.enter)="$event.preventDefault(); approve()"
        />
        @if (problem(); as p) {
          <p class="err" role="alert">{{ p.detail || p.title }}</p>
        }
        <div class="actions">
          <button type="button" class="btn ghost" (click)="cancel()">{{ 'common.cancel' | transloco }}</button>
          <button type="button" class="btn primary" [disabled]="busy() || !email().trim() || pin().length < 4" (click)="approve()">
            {{ 'supervisor.approve' | transloco }}
          </button>
        </div>
      </section>
    }
  `,
  styles: `
    .scrim {
      position: fixed;
      inset: 0;
      background: rgb(0 0 0 / 0.45);
      z-index: 90;
    }
    .pin {
      position: fixed;
      inset-block-start: 15vh;
      inset-inline: 0;
      margin-inline: auto;
      width: min(380px, 92vw);
      background: var(--surface);
      color: var(--text);
      border-radius: var(--r-lg);
      box-shadow: var(--shadow-3, 0 10px 30px rgb(0 0 0 / 0.3));
      padding: var(--sp-5);
      z-index: 91;
      display: grid;
      gap: var(--sp-2);
    }
    h2 {
      margin: 0;
      font-size: 18px;
    }
    .what {
      margin: 0 0 var(--sp-2);
      color: var(--text-muted);
    }
    .pin-input {
      font-size: 24px;
      letter-spacing: 0.4em;
      text-align: center;
    }
    .err {
      margin: 0;
      color: var(--danger);
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--sp-2);
      margin-block-start: var(--sp-2);
    }
    .btn {
      min-height: 48px;
      padding-inline: var(--sp-5);
      border-radius: var(--r-md);
      border: 1px solid var(--border-strong);
      background: var(--surface);
      color: var(--text);
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    .btn.primary {
      background: var(--brand-500);
      border-color: var(--brand-500);
      color: var(--on-brand);
    }
    .btn[disabled] {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .num {
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class SupervisorPinComponent {
  protected readonly svc = inject(SupervisorService);
  protected readonly email = signal(readEmail());
  protected readonly pin = signal('');
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  private readonly emailEl = viewChild<ElementRef<HTMLInputElement>>('emailEl');
  private readonly pinEl = viewChild<ElementRef<HTMLInputElement>>('pinEl');

  constructor() {
    // Each new approval starts clean, with the cursor where the supervisor types next.
    effect(() => {
      if (!this.svc.pending()) return;
      this.pin.set('');
      this.problem.set(null);
      queueMicrotask(() => (this.email().trim() ? this.pinEl() : this.emailEl())?.nativeElement.focus());
    });
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected approve(): void {
    if (this.busy() || !this.email().trim() || this.pin().length < 4) return;
    this.busy.set(true);
    this.problem.set(null);
    this.svc.approve(this.email(), this.pin()).subscribe({
      next: () => {
        this.busy.set(false);
        saveEmail(this.email().trim());
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.pin.set('');
        this.problem.set(toProblem(e));
        this.pinEl()?.nativeElement.focus();
      },
    });
  }

  protected cancel(): void {
    this.svc.cancel();
  }
}

function readEmail(): string {
  try {
    return localStorage.getItem(EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveEmail(v: string): void {
  try {
    localStorage.setItem(EMAIL_KEY, v);
  } catch {
    // Storage blocked: the email is asked for again next time.
  }
}
