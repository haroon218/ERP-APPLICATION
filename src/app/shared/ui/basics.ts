import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input, output } from '@angular/core';
import { ProblemDetails } from '../../core/errors/problem';

/** Button. Use on a native element: `<button erp-button variant="primary">Save</button>`. */
@Component({
  selector: 'button[erp-button], a[erp-button]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class]': 'classes()',
    '[attr.aria-busy]': 'loading() || null',
    '[attr.disabled]': 'loading() || disabled() ? true : null',
  },
  template: `
    @if (loading()) {
      <span class="spinner" aria-hidden="true"></span>
    }
    <ng-content />
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: var(--sp-2);
      height: 36px;
      padding: 0 var(--sp-4);
      border-radius: var(--r-md);
      border: 1px solid transparent;
      font: inherit;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      text-decoration: none;
      transition: background var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease);
    }
    :host(.sm) {
      height: 32px;
      padding: 0 var(--sp-3);
      font-size: 13px;
    }
    :host(.lg) {
      height: 48px;
      padding: 0 var(--sp-6);
      font-size: 16px;
    }
    :host(.primary) {
      background: var(--brand-500);
      color: var(--on-brand);
    }
    :host(.primary:hover) {
      background: var(--brand-600);
    }
    :host(.secondary) {
      background: var(--surface);
      color: var(--text);
      border-color: var(--border-strong);
    }
    :host(.secondary:hover) {
      background: var(--surface-2);
    }
    :host(.ghost) {
      background: transparent;
      color: var(--text);
    }
    :host(.ghost:hover) {
      background: var(--surface-2);
    }
    :host(.danger) {
      background: var(--danger);
      color: var(--surface);
    }
    :host([disabled]) {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .spinner {
      width: 14px;
      height: 14px;
      border-radius: 50%;
      border: 2px solid currentColor;
      border-right-color: transparent;
      animation: spin 0.7s linear infinite;
    }
    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }
  `,
})
export class ButtonComponent {
  readonly variant = input<'primary' | 'secondary' | 'ghost' | 'danger'>('secondary');
  readonly size = input<'sm' | 'md' | 'lg'>('md');
  readonly loading = input(false);
  /** An input, not the DOM property: the host binding above would clear a plain [disabled]. */
  readonly disabled = input(false, { transform: booleanAttribute });
  protected readonly classes = computed(() => `${this.variant()} ${this.size()}`);
}

/** Card: a surface with an optional title and actions slot. */
@Component({
  selector: 'erp-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (title()) {
      <header>
        <h2>{{ title() }}</h2>
        <div class="actions"><ng-content select="[card-actions]" /></div>
      </header>
    }
    <div class="body" [class.flush]="flush()"><ng-content /></div>
  `,
  styles: `
    :host {
      display: block;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
      box-shadow: var(--shadow-1);
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: var(--sp-3) var(--sp-4);
      border-bottom: 1px solid var(--border);
    }
    h2 {
      margin: 0;
      font-size: 16px;
      line-height: 24px;
      font-weight: 500;
    }
    .body {
      padding: var(--sp-4);
    }
    .body.flush {
      padding: 0;
    }
  `,
})
export class CardComponent {
  readonly title = input('');
  readonly flush = input(false);
}

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand';

/** Badge: status is never colour alone, the label is always shown. */
@Component({
  selector: 'erp-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': 'tone()' },
  template: `<ng-content />`,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: var(--sp-1);
      padding: 0 var(--sp-2);
      height: 22px;
      border-radius: var(--r-full);
      font-size: 12px;
      font-weight: 500;
      background: var(--surface-2);
      color: var(--text-muted);
      white-space: nowrap;
    }
    :host(.success) {
      background: var(--success-bg);
      color: var(--success);
    }
    :host(.warning) {
      background: var(--warning-bg);
      color: var(--warning);
    }
    :host(.danger) {
      background: var(--danger-bg);
      color: var(--danger);
    }
    :host(.info) {
      background: var(--info-bg);
      color: var(--info);
    }
    :host(.brand) {
      background: var(--brand-50);
      color: var(--brand-500);
    }
  `,
})
export class BadgeComponent {
  readonly tone = input<Tone>('neutral');
}

/** Skeleton loader. `lines` renders several text rows; otherwise one block of the given height. */
@Component({
  selector: 'erp-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'status', 'aria-label': 'Loading' },
  template: `
    @for (i of rows(); track i) {
      <div class="bar" [style.height]="height()" [style.width]="i === rows().length - 1 && rows().length > 1 ? '60%' : '100%'"></div>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--sp-2);
    }
    .bar {
      border-radius: var(--r-sm);
      background: var(--surface-2);
      animation: erp-pulse 1.4s ease-in-out infinite;
    }
  `,
})
export class SkeletonComponent {
  readonly lines = input(1);
  readonly height = input('16px');
  protected readonly rows = computed(() => Array.from({ length: Math.max(1, this.lines()) }, (_, i) => i));
}

/**
 * Empty state with a call to action. It draws one quiet outline for every screen; the `icon` input
 * is kept so existing screens still compile, but no emoji is shown.
 */
@Component({
  selector: 'erp-empty-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 13.5 6.2 6.6A1.5 1.5 0 0 1 7.6 5.5h8.8a1.5 1.5 0 0 1 1.4 1.1L20 13.5V18a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18v-4.5Z" />
      <path d="M4 13.5h4.5l1 2h5l1-2H20" />
    </svg>
    <h3>{{ title() }}</h3>
    @if (message()) {
      <p>{{ message() }}</p>
    }
    <div class="actions"><ng-content /></div>
  `,
  styles: `
    :host {
      display: grid;
      justify-items: center;
      gap: var(--sp-2);
      padding: var(--sp-10) var(--sp-4);
      text-align: center;
    }
    .icon {
      width: 36px;
      height: 36px;
      fill: none;
      stroke: var(--text-disabled);
      stroke-width: 1.4;
      stroke-linejoin: round;
      stroke-linecap: round;
      margin-bottom: var(--sp-1);
    }
    h3 {
      margin: 0;
      font-size: 16px;
      font-weight: 500;
    }
    p {
      margin: 0;
      color: var(--text-muted);
      max-width: 48ch;
    }
    .actions {
      margin-top: var(--sp-2);
      display: flex;
      gap: var(--sp-2);
    }
  `,
})
export class EmptyStateComponent {
  /** Ignored (see the class comment). */
  readonly icon = input('');
  readonly title = input.required<string>();
  readonly message = input('');
}

/** Error state: what went wrong, how to fix it, and a retry. */
@Component({
  selector: 'erp-error-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent],
  host: { role: 'alert' },
  template: `
    <h3>{{ problem()?.title || 'Could not load this' }}</h3>
    @if (problem()?.detail) {
      <p>{{ problem()?.detail }}</p>
    }
    @if (problem()?.fix) {
      <p class="fix">{{ problem()?.fix }}</p>
    }
    @if (problem()?.request_id) {
      <p class="rid">Request id: {{ problem()?.request_id }}</p>
    }
    <button erp-button variant="secondary" type="button" (click)="retry.emit()">Try again</button>
  `,
  styles: `
    :host {
      display: grid;
      justify-items: center;
      gap: var(--sp-2);
      padding: var(--sp-8) var(--sp-4);
      text-align: center;
      background: var(--danger-bg);
      border: 1px solid var(--danger);
      border-radius: var(--r-lg);
    }
    h3 {
      margin: 0;
      font-size: 16px;
      font-weight: 600;
      color: var(--danger);
    }
    p {
      margin: 0;
      max-width: 60ch;
    }
    .fix {
      font-weight: 500;
    }
    .rid {
      font-size: 12px;
      color: var(--text-muted);
    }
  `,
})
export class ErrorStateComponent {
  readonly problem = input<ProblemDetails | null>(null);
  readonly retry = output<void>();
}

/** Page header: title, optional subtitle and an actions slot. */
@Component({
  selector: 'erp-page-header',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div>
      <h1>{{ title() }}</h1>
      @if (subtitle()) {
        <p>{{ subtitle() }}</p>
      }
    </div>
    <div class="actions"><ng-content /></div>
  `,
  styles: `
    :host {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: var(--sp-4);
      margin-bottom: var(--sp-4);
      flex-wrap: wrap;
    }
    h1 {
      margin: 0;
      font-size: 20px;
      line-height: 28px;
      font-weight: 600;
    }
    p {
      margin: 0;
      color: var(--text-muted);
    }
    .actions {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      flex-wrap: wrap;
    }
  `,
})
export class PageHeaderComponent {
  readonly title = input.required<string>();
  readonly subtitle = input('');
}

/** Status stepper for document screens: draft → submitted → approved → posted. */
@Component({
  selector: 'erp-status-stepper',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol>
      @for (s of steps(); track s; let i = $index) {
        <li [class.done]="i < index()" [class.current]="i === index()" [attr.aria-current]="i === index() ? 'step' : null">
          <span class="dot" aria-hidden="true">{{ i < index() ? '✓' : i + 1 }}</span>
          <span>{{ s.split('_').join(' ') }}</span>
        </li>
      }
    </ol>
  `,
  styles: `
    ol {
      display: flex;
      gap: var(--sp-4);
      list-style: none;
      margin: 0;
      padding: 0;
      flex-wrap: wrap;
    }
    li {
      display: flex;
      align-items: center;
      gap: var(--sp-2);
      color: var(--text-muted);
      text-transform: capitalize;
    }
    .dot {
      display: grid;
      place-items: center;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      border: 1px solid var(--border-strong);
      font-size: 12px;
    }
    li.done .dot {
      background: var(--success);
      border-color: var(--success);
      color: var(--surface);
    }
    li.current {
      color: var(--text);
      font-weight: 600;
    }
    li.current .dot {
      background: var(--brand-500);
      border-color: var(--brand-500);
      color: var(--on-brand);
    }
  `,
})
export class StatusStepperComponent {
  readonly steps = input<string[]>(['draft', 'submitted', 'approved', 'posted']);
  readonly current = input.required<string>();
  protected readonly index = computed(() => this.steps().indexOf(this.current()));
}

export interface TabItem {
  id: string;
  label: string;
}

/** Tabs with arrow-key navigation. */
@Component({
  selector: 'erp-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div role="tablist" (keydown)="onKey($event)">
      @for (t of tabs(); track t.id) {
        <button
          type="button"
          role="tab"
          [attr.aria-selected]="t.id === active()"
          [attr.tabindex]="t.id === active() ? 0 : -1"
          [class.active]="t.id === active()"
          (click)="activeChange.emit(t.id)"
        >
          {{ t.label }}
        </button>
      }
    </div>
  `,
  styles: `
    div {
      display: flex;
      gap: var(--sp-1);
      border-bottom: 1px solid var(--border);
      overflow-x: auto;
    }
    button {
      border: 0;
      background: none;
      color: var(--text-muted);
      font: inherit;
      padding: var(--sp-2) var(--sp-3);
      border-bottom: 2px solid transparent;
      cursor: pointer;
      white-space: nowrap;
    }
    button.active {
      color: var(--brand-500);
      border-bottom-color: var(--brand-500);
      font-weight: 600;
    }
  `,
})
export class TabsComponent {
  readonly tabs = input.required<TabItem[]>();
  readonly active = input.required<string>();
  readonly activeChange = output<string>();

  protected onKey(e: KeyboardEvent): void {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const list = this.tabs();
    const i = list.findIndex((t) => t.id === this.active());
    const next = list[(i + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length];
    if (next) {
      e.preventDefault();
      this.activeChange.emit(next.id);
      const buttons = (e.currentTarget as HTMLElement).querySelectorAll('button');
      (buttons[list.indexOf(next)] as HTMLElement | undefined)?.focus();
    }
  }
}
