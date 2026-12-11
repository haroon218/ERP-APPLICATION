import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { WmsTask } from '../features/wms/wms.api';
import { trimZeros } from '../shared/util/doc-lines';
import { sub, toFixed } from '../shared/util/decimal';

/** Nil UUID as Go sends an empty uuid.UUID. */
export const NIL_ID = '00000000-0000-0000-0000-000000000000';

export const isNil = (id: string | null | undefined): boolean => !id || id === NIL_ID;

/**
 * A hardware scanner in keyboard-wedge mode types the code very fast and ends it with Enter.
 * WedgeBuffer collects keys typed outside any field: keys more than `gapMs` apart start a new code,
 * and Enter returns the code when it is at least `minLength` long. People typing are slower, so
 * what they type outside a field is not taken for a scan.
 */
export class WedgeBuffer {
  private buf = '';
  private last = -Infinity;

  constructor(
    private readonly gapMs = 60,
    private readonly minLength = 3,
  ) {}

  /** Feeds one key (KeyboardEvent.key) typed at `at` ms. Returns the scanned code on Enter, else null. */
  feed(key: string, at: number): string | null {
    if (at - this.last > this.gapMs) this.buf = '';
    this.last = at;
    if (key === 'Enter') {
      const code = this.buf.trim();
      this.buf = '';
      return code.length >= this.minLength ? code : null;
    }
    if (key.length === 1) this.buf += key;
    return null;
  }

  reset(): void {
    this.buf = '';
    this.last = -Infinity;
  }
}

/** Labels compare without case and surrounding spaces ("a-01-02 " is A-01-02). */
export function sameCode(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? '').trim().toUpperCase() === (b ?? '').trim().toUpperCase();
}

export type StepKind = 'bin' | 'item' | 'qty';

/**
 * Scan order of a task. A pick starts at the bin to take from; putaway, replenishment and moves
 * start with the item in hand and end at the bin it goes into.
 */
export function taskSteps(t: Pick<WmsTask, 'task_type'>): StepKind[] {
  return t.task_type === 'pick' ? ['bin', 'item', 'qty'] : ['item', 'bin', 'qty'];
}

/** The bin the worker has to scan: the pick face for a pick, the (suggested) destination otherwise. */
export function expectedBin(t: Pick<WmsTask, 'task_type' | 'from_bin_code' | 'to_bin_code'>): string {
  return (t.task_type === 'pick' ? t.from_bin_code : t.to_bin_code) ?? '';
}

/**
 * Checks a scanned bin. A pick must come from the task's bin ('wrong' blocks the step). Putaway and
 * replenishment may go to another bin than suggested ('other' is allowed with a warning; the server
 * checks the bin when the task is confirmed).
 */
export function binCheck(t: Pick<WmsTask, 'task_type' | 'from_bin_code' | 'to_bin_code'>, scanned: string): 'ok' | 'other' | 'wrong' {
  const want = expectedBin(t);
  if (!want || sameCode(want, scanned)) return 'ok';
  return t.task_type === 'pick' ? 'wrong' : 'other';
}

/** Tasks the handheld can walk through step by step (counts are entered on the Count tab). */
export const scannable = (t: Pick<WmsTask, 'task_type'>): boolean => t.task_type !== 'count';

/** True when the key event comes from a field where the user is typing. */
function typingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

/**
 * The big scan field of the handheld screens. It takes focus on open, so a keyboard-wedge scanner
 * types into it; Enter (or the Go button) emits the code and clears the field. Scans that arrive
 * while focus is elsewhere on the page (not in another field) are caught too.
 */
@Component({
  selector: 'erp-scan-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="scan" (submit)="$event.preventDefault(); submit()">
      <input
        #el
        class="m-input"
        type="text"
        inputmode="text"
        enterkeyhint="go"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck="false"
        [attr.aria-label]="label()"
        [placeholder]="placeholder() || label()"
        [value]="text()"
        [disabled]="disabled()"
        (input)="text.set(el.value)"
      />
      <button class="m-btn primary" type="submit" [disabled]="disabled() || !text().trim()">{{ goLabel() }}</button>
    </form>
  `,
  styles: `
    .scan {
      display: flex;
      gap: 8px;
    }
    .scan input {
      flex: 1;
      min-width: 0;
    }
  `,
})
export class ScanInputComponent {
  readonly label = input.required<string>();
  readonly placeholder = input('');
  readonly goLabel = input('Go');
  readonly disabled = input(false);
  readonly scanned = output<string>();

  protected readonly text = signal('');
  private readonly el = viewChild.required<ElementRef<HTMLInputElement>>('el');
  private readonly wedge = new WedgeBuffer();

  constructor() {
    const doc = inject(DOCUMENT);
    const onKey = (e: KeyboardEvent): void => {
      if (this.disabled() || typingIn(e.target)) return;
      const code = this.wedge.feed(e.key, e.timeStamp || Date.now());
      if (code) {
        e.preventDefault();
        this.scanned.emit(code);
      }
    };
    doc.addEventListener('keydown', onKey);
    inject(DestroyRef).onDestroy(() => doc.removeEventListener('keydown', onKey));
    afterNextRender(() => this.focus());
  }

  focus(): void {
    this.el().nativeElement.focus();
  }

  protected submit(): void {
    const code = this.text().trim();
    if (!code || this.disabled()) return;
    this.text.set('');
    this.el().nativeElement.value = '';
    this.scanned.emit(code);
    this.focus();
  }
}

/** Quantity of a task still to move (never below zero), without trailing zeros. */
export function qtyLeft(t: Pick<WmsTask, 'qty' | 'qty_done'>): string {
  const left = sub(t.qty, t.qty_done);
  return trimZeros(toFixed(left.gt(0) ? left : 0, 6));
}
