import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProblemDetails } from '../../core/errors/problem';
import { IconComponent } from './icon';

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
      height: var(--control-h);
      padding: 0 14px;
      border-radius: var(--r-md);
      border: 1px solid transparent;
      font: inherit;
      font-weight: 550;
      cursor: pointer;
      white-space: nowrap;
      text-decoration: none;
      transition: background var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease);
    }
    :host(.sm) {
      height: 30px;
      padding: 0 10px;
      font-size: 13px;
    }
    :host(.lg) {
      height: 44px;
      padding: 0 var(--sp-5);
      font-size: 15px;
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
        <div>
          <h2>{{ title() }}</h2>
          @if (subtitle()) {
            <p>{{ subtitle() }}</p>
          }
        </div>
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
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--sp-2) var(--sp-3);
      min-height: 46px;
      padding: 7px var(--sp-4);
      border-bottom: 1px solid var(--border);
    }
    h2 {
      margin: 0;
      font-size: 14.5px;
      line-height: 20px;
      font-weight: 600;
    }
    p {
      margin: 0;
      font-size: 12.5px;
      color: var(--text-muted);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--sp-2);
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
  /** One line under the title: what the section is for. */
  readonly subtitle = input('');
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
      padding: 0 7px;
      height: 21px;
      border-radius: var(--r-sm);
      font-size: 12.5px;
      font-weight: 550;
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

/**
 * Page header: an optional way back, the title, a badge slot beside it, one line of help and the
 * actions. `back` is the list a record belongs to, `backLabel` its name.
 */
@Component({
  selector: 'erp-page-header',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IconComponent],
  template: `
    <div class="text">
      @if (back()) {
        <a class="back" [routerLink]="back()"><erp-icon class="flip" name="left" [size]="15" />{{ backLabel() }}</a>
      }
      <h1>{{ title() }}<ng-content select="[header-badge]" /></h1>
      @if (subtitle()) {
        <p>{{ subtitle() }}</p>
      }
    </div>
    <div class="actions"><ng-content /></div>
  `,
  styles: `
    :host {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: var(--sp-3) var(--sp-4);
      margin-bottom: 18px;
      flex-wrap: wrap;
    }
    .text {
      min-width: 0;
    }
    .back {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      margin-bottom: 2px;
      color: var(--brand-500);
      font-weight: 550;
      text-decoration: none;
    }
    .back:hover {
      text-decoration: underline;
    }
    h1 {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      margin: 0;
    }
    p {
      margin: 2px 0 0;
      max-width: 90ch;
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
  readonly back = input<string | unknown[] | null>(null);
  readonly backLabel = input('');
}

/**
 * One part of a form: its name and purpose on the left, the fields on the right (stacked on narrow
 * screens). Put several inside one flush erp-card.
 */
@Component({
  selector: 'erp-form-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="about">
      <h2>{{ title() }}</h2>
      @if (help()) {
        <p>{{ help() }}</p>
      }
    </div>
    <div class="fields" [class.wide]="wide()"><ng-content /></div>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: 220px minmax(0, 1fr);
      gap: var(--sp-4) var(--sp-8);
      padding: 20px;
      border-block-end: 1px solid var(--border);
    }
    :host(:last-child) {
      border-block-end: 0;
    }
    h2 {
      margin: 0;
      font-size: 14.5px;
      font-weight: 600;
    }
    p {
      margin: 3px 0 0;
      font-size: 12.5px;
      line-height: 18px;
      color: var(--text-muted);
    }
    .fields {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr));
      gap: 14px 16px;
      align-items: start;
      max-width: 760px;
    }
    .fields.wide {
      grid-template-columns: minmax(0, 1fr);
      max-width: none;
    }
    .fields ::ng-deep > .full {
      grid-column: 1 / -1;
    }
    @media (max-width: 900px) {
      :host {
        grid-template-columns: minmax(0, 1fr);
        padding: 16px;
      }
    }
  `,
})
export class FormSectionComponent {
  readonly title = input.required<string>();
  readonly help = input('');
  /** One column over the full width: line grids and tables. */
  readonly wide = input(false, { transform: booleanAttribute });
}

/** The buttons of a form, always in reach at the bottom of the page. Main action last. */
@Component({
  selector: 'erp-form-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="info"><ng-content select="[form-info]" /></div>
    <ng-content />
  `,
  styles: `
    :host {
      position: sticky;
      z-index: 20;
      bottom: calc(var(--page-pad-b, 0px) * -1);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--sp-2);
      margin-block-start: var(--sp-4);
      padding: 10px 16px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
      box-shadow: 0 -4px 14px rgb(16 26 52 / 0.06);
    }
    .info {
      margin-inline-end: auto;
      color: var(--text-muted);
    }
  `,
})
export class FormActionsComponent {}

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
      font-weight: 550;
      padding: 9px var(--sp-3);
      margin-bottom: -1px;
      border-bottom: 2px solid transparent;
      cursor: pointer;
      white-space: nowrap;
    }
    button.active {
      color: var(--brand-500);
      border-bottom-color: var(--brand-500);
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
