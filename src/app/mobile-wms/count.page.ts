import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { translator } from '../core/i18n/translator';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import { QtyPipe } from '../shared/pipes/format.pipes';
import { IconComponent } from '../shared/ui/icon';
import { DecimalInputComponent } from '../shared/ui/inputs';
import { dec } from '../shared/util/decimal';
import { CountRow, CountSheetLine, WmsApi, WmsWarehouse } from '../features/wms/wms.api';
import { ScanInputComponent, sameCode } from './scanner';

/** Sheet lines of a scanned bin. */
export function linesInBin(lines: CountSheetLine[], binCode: string): CountSheetLine[] {
  return lines.filter((l) => sameCode(l.bin_code, binCode));
}

/** Sheet lines of an item in a bin (several when the item is lot-tracked). */
export function linesForItem(lines: CountSheetLine[], binCode: string, itemId: string): CountSheetLine[] {
  return linesInBin(lines, binCode).filter((l) => l.item_id === itemId);
}

/** Counted lines and all lines of a sheet. */
export function countProgress(lines: CountSheetLine[]): { counted: number; total: number } {
  return { counted: lines.filter((l) => l.counted_qty !== null && l.counted_qty !== '').length, total: lines.length };
}

/**
 * Counting on the handheld: choose a running count, scan a bin, scan an item, type what is there
 * (POST /wms/counts/{id}/entries). Blind counts do not show the system quantity.
 */
@Component({
  selector: 'erp-mobile-count',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, QtyPipe, ScanInputComponent, DecimalInputComponent, IconComponent],
  template: `
    @if (!wh.id()) {
      <p class="m-msg warn">{{ 'scanner.chooseWarehouse' | transloco }}</p>
    } @else if (!count()) {
      <h2>{{ 'scanner.count.choose' | transloco }}</h2>
      @if (countsLoading()) {
        <p class="m-muted" role="status">{{ 'common.loading' | transloco }}</p>
      }
      @if (problem(); as p) {
        <p class="m-msg bad" role="alert">{{ p.title }}</p>
        <button class="m-btn" type="button" (click)="loadCounts()">{{ 'common.retry' | transloco }}</button>
      }
      @if (!countsLoading() && !countRows().length && !problem()) {
        <p class="m-empty"><erp-icon name="check" [size]="32" />{{ 'scanner.count.none' | transloco }}</p>
      }
      <ul class="m-list">
        @for (c of countRows(); track c.id) {
          <li>
            <button class="m-card" type="button" style="width: 100%" (click)="choose(c)">
              <div class="m-row">
                <strong>{{ c.doc_no }}</strong>
                <span class="m-tag">{{ 'scanner.count.kind.' + c.kind | transloco }}</span>
              </div>
              <span class="m-muted">{{ 'scanner.count.lines' | transloco: { n: c.lines } }}</span>
            </button>
          </li>
        }
      </ul>
    } @else if (count(); as c) {
      <div class="m-row">
        <strong>{{ c.doc_no }}</strong>
        <span class="m-tag">{{ 'scanner.count.progress' | transloco: progress() }}</span>
        <button class="m-btn" type="button" (click)="leave()">{{ 'scanner.count.change' | transloco }}</button>
      </div>
      @if (sheetLoading()) {
        <p class="m-muted" role="status">{{ 'common.loading' | transloco }}</p>
      } @else if (!bin()) {
        <h2>{{ 'scanner.count.scanBin' | transloco }}</h2>
        <erp-scan-input [label]="'scanner.task.binLabel' | transloco" [goLabel]="'scanner.go' | transloco" (scanned)="onBin($event)" />
      } @else if (!line()) {
        <h2>{{ 'scanner.count.scanItem' | transloco: { bin: bin() } }}</h2>
        <erp-scan-input [label]="'scanner.task.itemLabel' | transloco" [goLabel]="'scanner.go' | transloco" [disabled]="checking()" (scanned)="onItem($event)" />
        @if (choices().length > 1) {
          <p class="m-muted">{{ 'scanner.count.whichLot' | transloco }}</p>
          <ul class="m-list">
            @for (l of choices(); track l.line_id) {
              <li><button class="m-btn block" type="button" (click)="pick(l)">{{ l.lot_no || '—' }}</button></li>
            }
          </ul>
        }
        <button class="m-btn block" type="button" (click)="nextBin()">{{ 'scanner.count.nextBin' | transloco }}</button>
      } @else if (line(); as l) {
        <section class="m-card">
          <strong>{{ l.item_name }}</strong>
          <span class="m-muted">{{ l.item_code }} · {{ l.bin_code }}@if (l.lot_no) { · {{ 'scanner.lot' | transloco }} {{ l.lot_no }}}</span>
          @if (l.system_qty !== null) {
            <span class="m-muted">{{ 'scanner.count.system' | transloco }}: {{ l.system_qty | qty }}</span>
          }
        </section>
        <h2>{{ 'scanner.count.howMany' | transloco }}</h2>
        <erp-decimal-input [(value)]="qty" [precision]="6" [ariaLabel]="'scanner.count.qtyLabel' | transloco" (enter)="save()" />
        <button class="m-btn primary block" type="button" [disabled]="!validQty() || busy()" (click)="save()">{{ 'scanner.count.save' | transloco }}</button>
        <button class="m-btn block" type="button" (click)="line.set(null)">{{ 'scanner.task.stepBack' | transloco }}</button>
      }
      @if (message()) {
        <p class="m-msg bad" role="alert">{{ message() }}</p>
      }
      @if (again()) {
        <p class="m-msg warn" role="alert">{{ again() }}</p>
      }
      @if (saved()) {
        <p class="m-msg ok" role="status">{{ saved() }}</p>
      }
      @if (problem(); as p) {
        <p class="m-msg bad" role="alert">{{ p.title }}@if (p.detail) {: {{ p.detail }}}</p>
      }
    }
  `,
})
export class MobileCountPage {
  private readonly api = inject(WmsApi);
  protected readonly wh = inject(WmsWarehouse);
  private readonly t = translator('scanner');

  protected readonly countsLoading = signal(false);
  protected readonly countRows = signal<CountRow[]>([]);
  protected readonly count = signal<CountRow | null>(null);
  protected readonly sheet = signal<CountSheetLine[]>([]);
  protected readonly sheetLoading = signal(false);
  protected readonly bin = signal('');
  protected readonly choices = signal<CountSheetLine[]>([]);
  protected readonly line = signal<CountSheetLine | null>(null);
  protected readonly qty = signal('');
  protected readonly checking = signal(false);
  protected readonly busy = signal(false);
  protected readonly message = signal('');
  protected readonly saved = signal('');
  /** The difference was too big: the server wants a second count. */
  protected readonly again = signal('');
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly progress = computed(() => countProgress(this.sheet()));
  protected readonly validQty = computed(() => this.qty() !== '' && dec(this.qty()).gte(0));

  constructor() {
    effect(() => {
      if (this.wh.id()) this.loadCounts();
    });
  }

  protected loadCounts(): void {
    const wh = this.wh.id();
    if (!wh) return;
    this.countsLoading.set(true);
    this.problem.set(null);
    this.api.counts(wh, 'counting', null).subscribe({
      next: (p) => {
        this.countsLoading.set(false);
        this.countRows.set(p.data);
      },
      error: (e: unknown) => {
        this.countsLoading.set(false);
        this.problem.set(toProblem(e));
      },
    });
  }

  protected choose(c: CountRow): void {
    this.count.set(c);
    this.sheetLoading.set(true);
    this.problem.set(null);
    this.api.sheet(c.id).subscribe({
      next: (lines) => {
        this.sheet.set(lines);
        this.sheetLoading.set(false);
      },
      error: (e: unknown) => {
        this.sheetLoading.set(false);
        this.problem.set(toProblem(e));
      },
    });
  }

  protected leave(): void {
    this.count.set(null);
    this.sheet.set([]);
    this.nextBin();
    this.loadCounts();
  }

  protected nextBin(): void {
    this.bin.set('');
    this.line.set(null);
    this.choices.set([]);
    this.message.set('');
  }

  protected onBin(code: string): void {
    this.again.set('');
    this.saved.set('');
    if (!linesInBin(this.sheet(), code).length) {
      this.message.set(this.t()('scanner.count.binNotOnSheet', { bin: code }));
      return;
    }
    this.message.set('');
    this.bin.set(linesInBin(this.sheet(), code)[0].bin_code);
  }

  protected onItem(code: string): void {
    const wh = this.wh.id();
    if (!wh) return;
    this.again.set('');
    this.saved.set('');
    this.message.set('');
    this.checking.set(true);
    this.api.scanItem(wh, code).subscribe({
      next: (item) => {
        this.checking.set(false);
        const found = linesForItem(this.sheet(), this.bin(), item.item_id);
        this.choices.set(found);
        if (!found.length) this.message.set(this.t()('scanner.count.itemNotOnSheet', { item: item.name || code, bin: this.bin() }));
        else if (found.length === 1) this.pick(found[0]);
      },
      error: () => {
        this.checking.set(false);
        this.message.set(this.t()('scanner.task.unknownCode', { code }));
      },
    });
  }

  protected pick(l: CountSheetLine): void {
    this.choices.set([]);
    this.qty.set('');
    this.line.set(l);
  }

  protected save(): void {
    const c = this.count();
    const l = this.line();
    if (!c || !l || !this.validQty() || this.busy()) return;
    const qty = this.qty();
    this.busy.set(true);
    this.problem.set(null);
    this.api.enterCount(c.id, l.line_id, qty).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.sheet.update((all) => all.map((x) => (x.line_id === l.line_id ? { ...x, counted_qty: qty, status: r.status } : x)));
        const recount = r.status === 'recount';
        this.again.set(recount ? this.t()('scanner.count.again', { item: l.item_name }) : '');
        this.saved.set(recount ? '' : this.t()('scanner.count.saved', { item: l.item_name, qty }));
        this.line.set(null);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.problem.set(toProblem(e));
      },
    });
  }
}
