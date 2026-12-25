import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthStore } from '../core/auth/auth.store';
import { ProblemDetails } from '../core/errors/problem';
import { ProblemNoteComponent } from '../shared/ui/problem-note';
import { DecimalInputComponent } from '../shared/ui/inputs';
import { today } from '../shared/util/load';
import { Terminal } from './pos.api';

/** Picks the register this PC works as. */
@Component({
  selector: 'pos-terminal-pick',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink],
  template: `
    <section class="setup">
      <h1>{{ 'pos.pick.title' | transloco }}</h1>
      <p class="muted">{{ 'pos.pick.hint' | transloco }}</p>
      @if (terminals().length === 0) {
        <p class="note note-info">
          {{ 'pos.pick.none' | transloco }}
          @if (canManage) {
            <a routerLink="/settings/pos-registers">{{ 'pos.pick.manage' | transloco }}</a>
          }
        </p>
      }
      <div class="grid">
        @for (t of terminals(); track t.id) {
          <button type="button" class="pos-btn tile" [disabled]="busy()" (click)="pick.emit(t)">
            <strong>{{ t.name }}</strong>
            <span class="muted">{{ t.code }}</span>
            @if (t.open_shift_id) {
              <span class="badge">{{ 'pos.pick.shiftOpen' | transloco }}</span>
            }
          </button>
        }
      </div>
    </section>
  `,
  styles: `
    .setup {
      max-inline-size: 760px;
      margin: 8vh auto;
      padding: var(--sp-6);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
      display: grid;
      gap: var(--sp-3);
    }
    h1 {
      margin: 0;
      font-size: 20px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
      gap: var(--sp-3);
    }
    .tile {
      flex-direction: column;
      align-items: flex-start;
      min-block-size: 96px;
      padding: var(--sp-4);
      white-space: normal;
    }
    .badge {
      font-size: 12px;
      color: var(--success);
    }
  `,
})
export class PosTerminalPickComponent {
  /** pos.PermRegisterManage: the user can add registers, so the empty message links to Settings. */
  protected readonly canManage = inject(AuthStore).can('pos.register.manage');
  readonly terminals = input.required<Terminal[]>();
  readonly busy = input(false);
  readonly pick = output<Terminal>();
}

/** Opens a shift: the float counted into the drawer and the business date. */
@Component({
  selector: 'pos-open-shift',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, DecimalInputComponent, ProblemNoteComponent],
  template: `
    <section class="setup">
      <h1>{{ 'pos.open.title' | transloco: { register: terminal().name } }}</h1>
      <p class="muted">{{ 'pos.open.hint' | transloco }}</p>
      <label class="pos-field">
        <span>{{ 'pos.open.float' | transloco }}</span>
        <erp-decimal-input [(value)]="float" [precision]="2" inputId="pos-float" (enter)="submit()" />
      </label>
      <label class="pos-field">
        <span>{{ 'pos.open.date' | transloco }}</span>
        <input class="pos-input" type="date" [value]="date()" (input)="date.set($any($event.target).value)" />
      </label>
      <label class="pos-field">
        <span>{{ 'pos.open.notes' | transloco }}</span>
        <input class="pos-input" type="text" [value]="notes()" (input)="notes.set($any($event.target).value)" />
      </label>
      <erp-problem-note [problem]="problem()" />
      <div class="pos-row">
        <button type="button" class="pos-btn primary" [disabled]="busy() || !canOpen()" (click)="submit()">{{ 'pos.open.submit' | transloco }}</button>
        <button type="button" class="pos-btn" (click)="leave.emit()">{{ 'pos.open.otherRegister' | transloco }}</button>
      </div>
      @if (!canOpen()) {
        <p class="note note-warning">{{ 'pos.open.noPermission' | transloco }}</p>
      }
    </section>
  `,
  styles: `
    .setup {
      max-inline-size: 480px;
      margin: 8vh auto;
      padding: var(--sp-6);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
      display: grid;
      gap: var(--sp-3);
    }
    h1 {
      margin: 0;
      font-size: 20px;
    }
  `,
})
export class PosOpenShiftComponent {
  readonly terminal = input.required<Terminal>();
  readonly busy = input(false);
  readonly canOpen = input(true);
  readonly problem = input<ProblemDetails | null>(null);
  readonly open = output<{ float: string; date: string; notes: string }>();
  readonly leave = output<void>();

  protected readonly float = signal('0');
  protected readonly date = signal(today());
  protected readonly notes = signal('');

  protected submit(): void {
    if (this.busy() || !this.canOpen()) return;
    this.open.emit({ float: this.float() || '0', date: this.date(), notes: this.notes() });
  }
}
