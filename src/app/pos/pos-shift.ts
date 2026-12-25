import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ProblemDetails } from '../core/errors/problem';
import { ProblemNoteComponent } from '../shared/ui/problem-note';
import { dec, formatMoney } from '../shared/util/decimal';
import { DENOMINATIONS, countedTotal } from './pos-cart';
import { Denomination, ShiftReport } from './pos.api';

/**
 * Close shift: a blind count by denomination (the expected cash is not shown, docs/10 §6),
 * then the server works out the variance and returns the Z report.
 */
@Component({
  selector: 'pos-close-shift',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ProblemNoteComponent],
  template: `
    <p class="muted">{{ 'pos.closeShift.hint' | transloco }}</p>
    @if (waiting() > 0) {
      <p class="note note-warning">{{ 'pos.closeShift.waiting' | transloco: { count: waiting() } }}</p>
    }
    <table class="erp-table count">
      <thead>
        <tr>
          <th>{{ 'pos.closeShift.note' | transloco }}</th>
          <th class="num">{{ 'pos.closeShift.count' | transloco }}</th>
          <th class="num">{{ 'pos.closeShift.value' | transloco }}</th>
        </tr>
      </thead>
      <tbody>
        @for (r of rows(); track r.value; let i = $index) {
          <tr>
            <td class="num">{{ money(r.value, 0) }}</td>
            <td class="num">
              <input
                class="pos-input num"
                inputmode="numeric"
                [attr.aria-label]="'pos.closeShift.countOf' | transloco: { note: r.value }"
                [value]="r.count || ''"
                (input)="setCount(i, $any($event.target).value)"
                (focus)="$any($event.target).select()"
              />
            </td>
            <td class="num">{{ money(lineValue(r)) }}</td>
          </tr>
        }
      </tbody>
      <tfoot>
        <tr>
          <th>{{ 'pos.closeShift.counted' | transloco }}</th>
          <th></th>
          <th class="num">{{ money(counted()) }}</th>
        </tr>
      </tfoot>
    </table>
    <label class="pos-field">
      <span>{{ 'pos.closeShift.notes' | transloco }}</span>
      <input class="pos-input" type="text" [value]="notes()" (input)="notes.set($any($event.target).value)" />
    </label>
    @if (askedEmpty()) {
      <p class="note note-warning" role="alert">{{ 'pos.closeShift.nothingCounted' | transloco }}</p>
    }
    <erp-problem-note [problem]="problem()" />
    <div class="pos-row end">
      <button type="button" class="pos-btn danger" [disabled]="busy()" (click)="submit()">{{ 'pos.closeShift.submit' | transloco }}</button>
    </div>
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--sp-3);
    }
    .count input {
      max-inline-size: 120px;
      block-size: 40px;
    }
    .end {
      justify-content: flex-end;
    }
    p {
      margin: 0;
    }
  `,
})
export class PosCloseShiftComponent {
  readonly busy = input(false);
  readonly waiting = input(0);
  readonly problem = input<ProblemDetails | null>(null);
  readonly close = output<{ denominations: Denomination[]; notes: string }>();

  protected readonly rows = signal<Denomination[]>(DENOMINATIONS.map((value) => ({ value, count: 0 })));
  protected readonly notes = signal('');
  /** Closing with nothing counted takes a second press: it is usually a slip. */
  protected readonly askedEmpty = signal(false);
  protected readonly counted = computed(() => countedTotal(this.rows()));

  protected money(v: string, dp = 2): string {
    return formatMoney(v, dp);
  }

  protected lineValue(r: Denomination): string {
    return dec(r.value).times(r.count || 0).toFixed(2);
  }

  protected setCount(i: number, raw: string): void {
    this.askedEmpty.set(false);
    const n = /^\d+$/.test(raw.trim()) ? parseInt(raw.trim(), 10) : 0;
    this.rows.update((list) => list.map((r, j) => (j === i ? { ...r, count: n } : r)));
  }

  protected submit(): void {
    if (this.busy()) return;
    // The server needs at least one row; an empty drawer is counted as zero.
    const counted = this.rows().filter((r) => r.count > 0);
    if (!counted.length && !this.askedEmpty()) {
      this.askedEmpty.set(true);
      return;
    }
    this.close.emit({ denominations: counted.length ? counted : [{ value: '1', count: 0 }], notes: this.notes().trim() });
  }
}

/** X report (open shift snapshot) or Z report (at close). */
@Component({
  selector: 'pos-shift-report',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, DatePipe],
  template: `
    @let r = report();
    <p class="muted">
      {{ r.terminal_code }} · {{ 'pos.shiftNo' | transloco: { no: r.shift_no } }} · {{ r.business_date | date: 'mediumDate' : 'UTC' }}
      @if (r.first_receipt) {
        · {{ r.first_receipt }} – {{ r.last_receipt }}
      }
    </p>
    <dl class="totals">
      <dt>{{ 'pos.report.receipts' | transloco }}</dt>
      <dd>{{ r.receipts }}</dd>
      <dt>{{ 'pos.report.gross' | transloco }}</dt>
      <dd>{{ money(r.gross_sales) }}</dd>
      <dt>{{ 'pos.report.discounts' | transloco }}</dt>
      <dd>{{ money(r.discounts) }}</dd>
      <dt>{{ 'pos.report.returns' | transloco }} ({{ r.returns }})</dt>
      <dd>{{ money(r.returns_total) }}</dd>
      <dt>{{ 'pos.report.voids' | transloco }} ({{ r.voids }})</dt>
      <dd>{{ money(r.void_total) }}</dd>
      <dt class="grand">{{ 'pos.report.net' | transloco }}</dt>
      <dd class="grand">{{ money(r.net_sales) }}</dd>
      <dt>{{ 'pos.report.credit' | transloco }}</dt>
      <dd>{{ money(r.credit_sales) }}</dd>
    </dl>
    @if (r.tenders?.length) {
      <h3>{{ 'pos.report.tenders' | transloco }}</h3>
      <dl class="totals">
        @for (t of r.tenders; track t.method) {
          <dt>{{ 'pos.tender.' + t.method | transloco }} ({{ t.count }})</dt>
          <dd>{{ money(t.amount) }}</dd>
        }
      </dl>
    }
    <h3>{{ 'pos.report.drawer' | transloco }}</h3>
    <dl class="totals">
      <dt>{{ 'pos.report.float' | transloco }}</dt>
      <dd>{{ money(r.opening_float) }}</dd>
      <dt>{{ 'pos.report.cashSales' | transloco }}</dt>
      <dd>{{ money(r.cash_sales) }}</dd>
      <dt>{{ 'pos.report.cashRefunds' | transloco }}</dt>
      <dd>{{ money(r.cash_refunds) }}</dd>
      <dt>{{ 'pos.report.cashIn' | transloco }}</dt>
      <dd>{{ money(r.cash_in) }}</dd>
      <dt>{{ 'pos.report.cashOut' | transloco }}</dt>
      <dd>{{ money(r.cash_out) }}</dd>
      <dt>{{ 'pos.report.drops' | transloco }}</dt>
      <dd>{{ money(r.drops) }}</dd>
      <dt class="grand">{{ 'pos.report.expected' | transloco }}</dt>
      <dd class="grand">{{ money(r.expected_cash) }}</dd>
      @if (r.counted_cash !== undefined && r.counted_cash !== null) {
        <dt>{{ 'pos.report.counted' | transloco }}</dt>
        <dd>{{ money(r.counted_cash) }}</dd>
        <dt>{{ 'pos.report.variance' | transloco }}</dt>
        <dd [class.bad]="isShort(r.variance)">{{ money(r.variance ?? '0') }}</dd>
      }
    </dl>
    @if (r.held_carts) {
      <p class="note note-info">{{ 'pos.report.held' | transloco: { count: r.held_carts } }}</p>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--sp-3);
    }
    h3 {
      margin: var(--sp-2) 0 0;
      font-size: 14px;
    }
    p {
      margin: 0;
    }
    .bad {
      color: var(--danger);
    }
  `,
})
export class PosShiftReportComponent {
  readonly report = input.required<ShiftReport>();

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected isShort(v: string | undefined): boolean {
    return dec(v).lt(0);
  }
}
