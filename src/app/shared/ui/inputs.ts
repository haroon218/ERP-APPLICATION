import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { formatDecimal, isValidDecimal } from '../util/decimal';

let nextId = 0;

/** Label + control + hint or error. Put one control inside. */
@Component({
  selector: 'erp-form-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label [attr.for]="for() || null">
      <span class="label">{{ label() }}@if (required()) {<span class="req" aria-hidden="true"> *</span>}</span>
      <ng-content />
    </label>
    @if (error()) {
      <p class="error" role="alert">{{ error() }}</p>
    } @else if (hint()) {
      <p class="hint">{{ hint() }}</p>
    }
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    label {
      display: grid;
      gap: 5px;
    }
    .label {
      font-size: 13px;
      line-height: 18px;
      font-weight: 550;
      color: var(--text);
    }
    .req {
      color: var(--danger);
    }
    p {
      margin: var(--sp-1) 0 0;
      font-size: 12.5px;
      line-height: 17px;
    }
    .hint {
      color: var(--text-disabled);
    }
    .error {
      color: var(--danger);
    }
  `,
})
export class FormFieldComponent {
  readonly label = input.required<string>();
  readonly for = input('');
  readonly hint = input('');
  readonly error = input<string | null | undefined>('');
  readonly required = input(false);
}

/** Text input with two-way `value`. */
@Component({
  selector: 'erp-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <input
      #el
      class="erp-control"
      [class.compact]="compact()"
      [id]="inputId()"
      [type]="type()"
      [value]="value()"
      [placeholder]="placeholder()"
      [disabled]="disabled()"
      [attr.aria-invalid]="invalid() || null"
      [attr.aria-label]="ariaLabel() || null"
      [attr.autocomplete]="autocomplete()"
      (input)="value.set(el.value)"
      (keydown.enter)="enter.emit()"
      (blur)="blurred.emit()"
    />
  `,
  styles: `
    :host {
      display: block;
    }
  `,
})
export class InputComponent {
  readonly value = model('');
  readonly type = input<'text' | 'password' | 'email' | 'date' | 'datetime-local' | 'month' | 'time' | 'search' | 'tel'>('text');
  readonly placeholder = input('');
  readonly disabled = input(false);
  readonly invalid = input(false);
  readonly compact = input(false);
  readonly ariaLabel = input('');
  readonly autocomplete = input('off');
  readonly inputId = input(`erp-in-${++nextId}`);
  readonly enter = output<void>();
  readonly blurred = output<void>();
  private readonly el = viewChild.required<ElementRef<HTMLInputElement>>('el');

  focus(): void {
    this.el().nativeElement.focus();
  }
}

/**
 * Decimal input for money and quantity. The value is a string; nothing is parsed to a JS number.
 * Typing is restricted to digits and `precision` decimals. On blur the text is normalised.
 */
@Component({
  selector: 'erp-decimal-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap">
      <input
        #el
        class="erp-control num"
        [class.compact]="compact()"
        [id]="inputId()"
        type="text"
        inputmode="decimal"
        [value]="text()"
        [placeholder]="placeholder()"
        [disabled]="disabled()"
        [attr.aria-invalid]="invalid() || bad() || null"
        [attr.aria-label]="ariaLabel() || null"
        autocomplete="off"
        (focus)="onFocus()"
        (input)="onInput(el.value)"
        (blur)="onBlur()"
        (keydown.enter)="enter.emit()"
      />
      @if (suffix()) {
        <span class="suffix">{{ suffix() }}</span>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .wrap {
      position: relative;
    }
    .suffix {
      position: absolute;
      inset-inline-end: var(--sp-2);
      top: 50%;
      transform: translateY(-50%);
      font-size: 12px;
      color: var(--text-muted);
      pointer-events: none;
    }
    .wrap:has(.suffix) input {
      padding-inline-end: var(--sp-10);
    }
  `,
})
export class DecimalInputComponent {
  /** API string value, e.g. "7.5". Empty string means no value. */
  readonly value = model('');
  /** Decimals allowed: 2 for money entry, the unit precision for quantity. */
  readonly precision = input(2);
  readonly allowNegative = input(false);
  readonly placeholder = input('0');
  readonly suffix = input('');
  readonly disabled = input(false);
  readonly invalid = input(false);
  readonly compact = input(false);
  readonly ariaLabel = input('');
  readonly inputId = input(`erp-dec-${++nextId}`);
  readonly enter = output<void>();
  readonly blurred = output<void>();

  private readonly editing = signal(false);
  private readonly draft = signal('');
  protected readonly bad = signal(false);
  private readonly el = viewChild.required<ElementRef<HTMLInputElement>>('el');

  /** While editing show what the user typed; otherwise show the grouped value. */
  protected readonly text = computed(() => {
    if (this.editing()) return this.draft();
    const v = this.value();
    return v === '' ? '' : formatDecimal(v, this.fractionDigits(v));
  });

  focus(): void {
    this.el().nativeElement.focus();
  }

  protected onFocus(): void {
    this.draft.set(this.value());
    this.editing.set(true);
    // The plain number goes in now: written later by the template it would drop the selection, and typing would add to the old amount.
    const el = this.el().nativeElement;
    el.value = this.draft();
    queueMicrotask(() => el.select());
  }

  protected onInput(raw: string): void {
    const ok = isValidDecimal(raw, this.precision(), this.allowNegative());
    this.bad.set(!ok && raw.trim() !== '');
    this.draft.set(raw);
    if (ok) this.value.set(normalise(raw));
  }

  protected onBlur(): void {
    this.editing.set(false);
    this.bad.set(false);
    this.blurred.emit();
  }

  private fractionDigits(v: string): number {
    const i = v.indexOf('.');
    const have = i < 0 ? 0 : v.length - i - 1;
    return Math.min(Math.max(have, 0), this.precision());
  }
}

/** "1,250." → "1250"; ".5" → "0.5"; "" stays "". */
function normalise(raw: string): string {
  let s = raw.trim().replace(/,/g, '');
  if (s === '' || s === '-') return '';
  if (s.endsWith('.')) s = s.slice(0, -1);
  if (s.startsWith('.')) s = '0' + s;
  if (s.startsWith('-.')) s = '-0' + s.slice(1);
  return s;
}
