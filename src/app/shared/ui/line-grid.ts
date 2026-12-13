import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, model, output } from '@angular/core';
import { Observable } from 'rxjs';
import { AutocompleteComponent } from './autocomplete';
import { DecimalInputComponent } from './inputs';
import { SelectOption } from './prime-wrappers';

/** A row of an editable document grid. `_id` is a client-side key. */
export interface LineRow {
  _id: number;
  [key: string]: unknown;
}

export interface LineColumn<R extends LineRow = LineRow> {
  key: string;
  header: string;
  type: 'lookup' | 'decimal' | 'select' | 'text' | 'date' | 'readonly';
  width?: string;
  /** Decimals for a decimal cell; may depend on the row (unit precision). */
  precision?: number | ((row: R) => number);
  /** Options for a select cell. */
  options?: (row: R) => SelectOption[];
  /** Text of a readonly cell. */
  format?: (row: R) => string;
  /** Small second line under a readonly cell, e.g. what a bag line comes to in kg. */
  sub?: (row: R) => string;
  /** Lookup cell: server search and label. */
  search?: (query: string) => Observable<unknown[]>;
  display?: (option: unknown) => string;
  detail?: (option: unknown) => string;
  placeholder?: string;
  numeric?: boolean;
  /** False shows the cell as not applicable to the row (a dash); missing means always editable. */
  enabled?: (row: R) => boolean;
  /** Per-cell error message for inline validation. */
  error?: (row: R, index: number) => string | null | undefined;
}

let rowSeq = 0;
/** Returns a fresh client row id. */
export function newRowId(): number {
  return ++rowSeq;
}

/**
 * Inline-editable lines grid for document screens.
 * Keyboard: Enter moves to the next cell and adds a row after the last cell; Ctrl+Delete removes the row.
 */
@Component({
  selector: 'erp-line-grid',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, DecimalInputComponent],
  template: `
    <div class="scroll">
      <table class="erp-table" [style.min-width.px]="minWidth()">
        <thead>
          <tr>
            <th class="idx">#</th>
            @for (c of columns(); track c.key) {
              <th [style.width]="c.width" [class.num]="c.numeric || c.type === 'decimal'">{{ c.header }}</th>
            }
            <th class="act"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row._id; let r = $index) {
            <tr (keydown.control.delete)="remove(r)">
              <td class="idx">{{ r + 1 }}</td>
              @for (c of columns(); track c.key; let ci = $index) {
                <td [attr.data-cell]="r + '-' + ci" [class.num]="c.numeric || c.type === 'decimal'">
                  @if (c.enabled && !c.enabled(row)) {
                    <span class="ro na" aria-hidden="true">–</span>
                  } @else {
                  @switch (c.type) {
                    @case ('lookup') {
                      <erp-autocomplete
                        [compact]="true"
                        [search]="c.search!"
                        [display]="c.display!"
                        [detail]="c.detail ?? null"
                        [selected]="$any(row[c.key]) ?? null"
                        [placeholder]="c.placeholder ?? 'Search'"
                        [ariaLabel]="c.header + ' row ' + (r + 1)"
                        [invalid]="!!cellError(c, row, r)"
                        (picked)="onPicked(r, ci, c.key, $event)"
                        (selectedChange)="set(r, c.key, $event)"
                      />
                    }
                    @case ('decimal') {
                      <erp-decimal-input
                        [compact]="true"
                        [value]="$any(row[c.key]) ?? ''"
                        [precision]="precisionOf(c, row)"
                        [ariaLabel]="c.header + ' row ' + (r + 1)"
                        [invalid]="!!cellError(c, row, r)"
                        (valueChange)="set(r, c.key, $event)"
                        (enter)="next(r, ci)"
                      />
                    }
                    @case ('select') {
                      <select
                        class="erp-control compact"
                        [attr.aria-label]="c.header + ' row ' + (r + 1)"
                        [disabled]="!(c.options ? c.options(row).length : 0)"
                        [value]="$any(row[c.key]) ?? ''"
                        (change)="set(r, c.key, $any($event.target).value)"
                        (keydown.enter)="$event.preventDefault(); next(r, ci)"
                      >
                        @for (o of c.options ? c.options(row) : []; track o.value) {
                          <option [value]="o.value" [selected]="o.value === row[c.key]">{{ o.label }}</option>
                        }
                      </select>
                    }
                    @case ('text') {
                      <input
                        class="erp-control compact"
                        type="text"
                        [attr.aria-label]="c.header + ' row ' + (r + 1)"
                        [value]="$any(row[c.key]) ?? ''"
                        [placeholder]="c.placeholder ?? ''"
                        (input)="set(r, c.key, $any($event.target).value)"
                        (keydown.enter)="next(r, ci)"
                      />
                    }
                    @case ('date') {
                      <input
                        class="erp-control compact"
                        type="date"
                        [attr.aria-label]="c.header + ' row ' + (r + 1)"
                        [attr.aria-invalid]="!!cellError(c, row, r)"
                        [class.invalid]="!!cellError(c, row, r)"
                        [value]="$any(row[c.key]) ?? ''"
                        (input)="set(r, c.key, $any($event.target).value)"
                        (keydown.enter)="next(r, ci)"
                      />
                    }
                    @default {
                      <span class="ro">{{ c.format ? c.format(row) : row[c.key] }}</span>
                      @if (c.sub && c.sub(row); as note) {
                        <span class="sub">{{ note }}</span>
                      }
                    }
                  }
                  }
                  @if (cellError(c, row, r); as msg) {
                    <p class="err" role="alert">{{ msg }}</p>
                  }
                </td>
              }
              <td class="act">
                <button type="button" class="del" [attr.aria-label]="'Remove row ' + (r + 1)" title="Remove (Ctrl+Delete)" (click)="remove(r)">×</button>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
    <button type="button" class="add" (click)="add(true)">+ Add line</button>
  `,
  styles: `
    :host {
      display: block;
    }
    .scroll {
      overflow-x: auto;
    }
    td {
      vertical-align: top;
      padding: var(--sp-1) var(--sp-2) !important;
    }
    .idx {
      width: 32px;
      color: var(--text-muted);
      padding-top: var(--sp-3) !important;
    }
    .act {
      width: 36px;
    }
    .ro {
      display: inline-block;
      padding-top: 6px;
      font-variant-numeric: tabular-nums;
    }
    .sub {
      display: block;
      font-size: 12px;
      color: var(--text-muted);
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    .ro.na {
      color: var(--text-muted);
    }
    .del {
      border: 0;
      background: none;
      color: var(--text-muted);
      font-size: 18px;
      cursor: pointer;
      height: 32px;
      width: 32px;
      border-radius: var(--r-sm);
    }
    .del:hover {
      background: var(--danger-bg);
      color: var(--danger);
    }
    .add {
      margin: var(--sp-2);
      border: 1px dashed var(--border-strong);
      background: none;
      color: var(--brand-500);
      border-radius: var(--r-md);
      height: 32px;
      padding: 0 var(--sp-3);
      cursor: pointer;
      font: inherit;
    }
    .err {
      margin: 2px 0 0;
      font-size: 11px;
      line-height: 14px;
      color: var(--danger);
      text-align: start;
    }
  `,
})
export class LineGridComponent<R extends LineRow = LineRow> {
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly columns = input.required<LineColumn<R>[]>();
  /** Fixed widths add up, plus 220px for each free column (the item): more columns scroll instead of squeezing. */
  protected readonly minWidth = computed(() => Math.max(640, 68 + this.columns().reduce((n, c) => n + (parseInt(c.width ?? '', 10) || 220), 0)));
  readonly rows = model.required<R[]>();
  /** Creates a blank row. */
  readonly newRow = input.required<() => R>();
  /** Fires when a lookup cell gets a value, so the parent can default price, unit and so on. */
  readonly lookupPicked = output<{ index: number; key: string; option: unknown }>();

  protected precisionOf(c: LineColumn<R>, row: R): number {
    return typeof c.precision === 'function' ? c.precision(row) : (c.precision ?? 2);
  }

  protected cellError(c: LineColumn<R>, row: R, index: number): string | null | undefined {
    return c.error ? c.error(row, index) : null;
  }

  protected set(index: number, key: string, value: unknown): void {
    this.rows.update((list) => list.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  }

  protected onPicked(index: number, col: number, key: string, option: unknown): void {
    this.lookupPicked.emit({ index, key, option });
    this.next(index, col);
  }

  /** Moves focus to the next editable cell; adds a row after the last one. */
  protected next(row: number, col: number): void {
    const cols = this.columns();
    for (let c = col + 1; c < cols.length; c++) {
      if (cols[c].type !== 'readonly') return this.focusCell(row, c);
    }
    if (row === this.rows().length - 1) this.add(false);
    const first = cols.findIndex((c) => c.type !== 'readonly');
    this.focusCell(row + 1, Math.max(first, 0));
  }

  protected add(focus: boolean): void {
    this.rows.update((list) => [...list, this.newRow()()]);
    if (focus) {
      const first = this.columns().findIndex((c) => c.type !== 'readonly');
      this.focusCell(this.rows().length - 1, Math.max(first, 0));
    }
  }

  protected remove(index: number): void {
    this.rows.update((list) => {
      const next = list.filter((_, i) => i !== index);
      return next.length ? next : [this.newRow()()];
    });
    this.focusCell(Math.max(index - 1, 0), 0);
  }

  /** Focuses the control inside a cell after the view has rendered. */
  focusCell(row: number, col: number): void {
    setTimeout(() => {
      const el = this.host.nativeElement.querySelector<HTMLElement>(
        `[data-cell="${row}-${col}"] input, [data-cell="${row}-${col}"] select`,
      );
      el?.focus();
    });
  }
}
