import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, output, signal, viewChildren } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ProblemDetails } from '../core/errors/problem';
import { ShortcutService } from '../core/shortcuts/shortcut.service';
import { ProblemNoteComponent } from '../shared/ui/problem-note';
import { dec, formatMoney } from '../shared/util/decimal';
import { TENDERS, TenderLine, fillTender, payState, quickCash } from './pos-cart';
import { TenderMethod } from './pos.api';

/**
 * Pay dialog (docs/10 §4): any mix of tenders, quick cash amounts, change in large type.
 * Keys: F1 cash, F2 card, F3 bank, F4 wallet fill that tender with what is still due;
 * Enter completes. Whatever is not paid goes on the named customer's account.
 */
@Component({
  selector: 'pos-pay',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ProblemNoteComponent],
  template: `
    <div class="pay">
      <p class="due">
        <span>{{ 'pos.pay.due' | transloco }}</span>
        <strong class="num">{{ money(total()) }}</strong>
      </p>
      <p class="muted">{{ customer() || ('pos.walkIn' | transloco) }}</p>
      @if (shares().length) {
        <p class="shares">{{ 'pos.bill.eachPays' | transloco: { n: shares().length } }} <strong class="num">{{ shareText() }}</strong></p>
      }

      <div class="tenders">
        @for (t of tenderList(); track t.method; let i = $index) {
          <label class="tender">
            <button type="button" class="pos-btn" (click)="fill(t.method)">
              {{ 'pos.tender.' + t.method | transloco }} <kbd>{{ t.key }}</kbd>
            </button>
            <input
              #amount
              class="pos-input num"
              inputmode="decimal"
              [attr.aria-label]="'pos.tender.' + t.method | transloco"
              [value]="amountOf(t.method)"
              (input)="set(t.method, $any($event.target).value)"
              (focus)="$any($event.target).select()"
            />
          </label>
          @if (t.method === 'points') {
            <p class="muted ref">{{ 'pos.pay.pointsWorth' | transloco: { value: money(points() || '0') } }}</p>
          }
          @if (t.method !== 'cash' && t.method !== 'cod' && t.method !== 'points' && amountOf(t.method)) {
            <input
              class="pos-input ref"
              [attr.aria-label]="(t.method === 'gift_card' || t.method === 'store_credit' ? 'pos.pay.cardNumber' : 'pos.pay.reference') | transloco"
              [placeholder]="(t.method === 'gift_card' || t.method === 'store_credit' ? 'pos.pay.cardNumber' : 'pos.pay.reference') | transloco"
              [value]="refOf(t.method)"
              (input)="setRef(t.method, $any($event.target).value)"
            />
          }
        }
      </div>

      @if (quick().length) {
        <div class="pos-row quick">
          <button type="button" class="pos-btn" (click)="exact()">{{ 'pos.pay.exact' | transloco }}</button>
          @for (q of quick(); track q) {
            <button type="button" class="pos-btn" (click)="cash(q)">{{ money(q) }}</button>
          }
        </div>
      }

      <dl class="totals">
        <dt>{{ 'pos.pay.paid' | transloco }}</dt>
        <dd>{{ money(state().paid) }}</dd>
        @if (onCredit()) {
          <dt>{{ 'pos.pay.onCredit' | transloco }}</dt>
          <dd>{{ money(state().onCredit) }}</dd>
        }
      </dl>
      <p class="change" [class.zero]="!hasChange()">
        <span>{{ 'pos.pay.change' | transloco }}</span>
        <strong class="num">{{ money(state().change) }}</strong>
      </p>

      @if (state().overpaid) {
        <p class="note note-danger">{{ 'pos.pay.overpaid' | transloco }}</p>
      } @else if (onCredit() && !customer()) {
        <p class="note note-warning">{{ 'pos.pay.walkInFull' | transloco }}</p>
      }
      <erp-problem-note [problem]="problem()" />

      <div class="pos-row end">
        <button type="button" class="pos-btn" (click)="cancel.emit()">{{ 'pos.pay.back' | transloco }} <kbd>Esc</kbd></button>
        <button type="button" class="pos-btn primary big" [disabled]="busy() || !canComplete()" (click)="done()">
          {{ 'pos.pay.complete' | transloco }} <kbd>Enter</kbd>
        </button>
      </div>
    </div>
  `,
  styles: `
    .pay {
      display: grid;
      gap: var(--sp-3);
    }
    .due,
    .change {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin: 0;
    }
    .due strong {
      font-size: 32px;
    }
    .change strong {
      font-size: 32px;
      color: var(--success);
    }
    .change.zero strong {
      color: var(--text-muted);
    }
    .tenders {
      display: grid;
      gap: var(--sp-2);
    }
    .tender {
      display: grid;
      grid-template-columns: 160px 1fr;
      gap: var(--sp-2);
    }
    .tender .pos-btn {
      justify-content: space-between;
    }
    .ref {
      margin-inline-start: calc(160px + var(--sp-2));
      inline-size: calc(100% - 160px - var(--sp-2));
    }
    .end {
      justify-content: flex-end;
    }
    .big {
      min-inline-size: 220px;
      font-size: 18px;
    }
    p {
      margin: 0;
    }
  `,
})
export class PosPayComponent {
  readonly total = input.required<string>();
  readonly customer = input<string | null>(null);
  readonly busy = input(false);
  readonly problem = input<ProblemDetails | null>(null);
  readonly complete = output<TenderLine[]>();
  readonly cancel = output<void>();

  /** A delivery may be paid at the door: cash on delivery (F5). */
  readonly cod = input(false);
  /** Equal split (R5): what each guest pays. */
  readonly shares = input<string[]>([]);
  protected readonly shareText = computed(() => this.shares().map((x) => formatMoney(x)).join(' · '));
  /** Stored value (X1): a named customer's points, worth this much (null: no points to spend). */
  readonly points = input<string | null>(null);
  protected readonly tenderList = computed(() => [
    ...TENDERS,
    ...(this.cod() ? [{ method: 'cod' as TenderMethod, key: 'F5' }] : []),
    { method: 'gift_card' as TenderMethod, key: 'Alt+J' },
    { method: 'store_credit' as TenderMethod, key: 'Alt+O' },
    ...(this.points() && dec(this.points()!).gt(0) ? [{ method: 'points' as TenderMethod, key: 'Alt+Y' }] : []),
  ]);
  /** A gift card needs its number; points cannot pay more than they are worth. */
  private readonly storedValueOk = computed(() =>
    this.tenders().every((t) =>
      t.method === 'gift_card' || t.method === 'store_credit' ? !dec(t.amount || '0').gt(0) || !!t.reference?.trim() : t.method === 'points' ? !dec(t.amount || '0').gt(dec(this.points() || '0')) : true,
    ),
  );
  protected readonly tenders = signal<TenderLine[]>([]);
  protected readonly state = computed(() => payState(this.total(), this.tenders()));
  protected readonly quick = computed(() => quickCash(this.total()));
  protected readonly onCredit = computed(() => dec(this.state().onCredit).gt(0));
  protected readonly hasChange = computed(() => dec(this.state().change).gt(0));
  protected readonly canComplete = computed(() => !this.state().overpaid && this.storedValueOk() && (!this.onCredit() || !!this.customer()));
  private readonly amounts = viewChildren<ElementRef<HTMLInputElement>>('amount');

  constructor() {
    const keys = TENDERS.map((t) => ({ combo: t.key.toLowerCase(), description: `Pay by ${t.method}`, handler: () => this.fill(t.method) }));
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      ...keys,
      { combo: 'f5', description: 'Cash on delivery', handler: () => this.cod() && this.fill('cod') },
      { combo: 'alt+j', description: 'Pay by gift card', handler: () => this.fill('gift_card') },
      { combo: 'alt+o', description: 'Pay by store credit voucher', handler: () => this.fill('store_credit') },
      { combo: 'alt+y', description: 'Pay with points', handler: () => this.points() && this.fillPoints() },
      { combo: 'enter', description: 'Complete the sale', inInputs: true, handler: () => this.done() },
      { combo: 'f12', description: 'Exact cash and complete', handler: () => this.exactAndComplete() },
    ]);
    queueMicrotask(() => this.amounts()[0]?.nativeElement.focus());
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected amountOf(method: TenderMethod): string {
    return this.tenders().find((t) => t.method === method)?.amount ?? '';
  }

  protected refOf(method: TenderMethod): string {
    return this.tenders().find((t) => t.method === method)?.reference ?? '';
  }

  /** Fills a tender with what is still due and puts the cursor in it. */
  fill(method: TenderMethod): void {
    this.tenders.set(fillTender(this.tenders(), method, this.total()));
    const i = this.tenderList().findIndex((t) => t.method === method);
    queueMicrotask(() => this.amounts()[i]?.nativeElement.select());
  }

  protected set(method: TenderMethod, raw: string): void {
    const v = raw.replace(/,/g, '').trim();
    const others = this.tenders().filter((t) => t.method !== method);
    const ref = this.refOf(method);
    this.tenders.set(v === '' || !/^\d*\.?\d{0,2}$/.test(v) ? others : [...others, { method, amount: v, reference: ref || undefined }]);
  }

  protected setRef(method: TenderMethod, ref: string): void {
    this.tenders.update((list) => list.map((t) => (t.method === method ? { ...t, reference: ref } : t)));
  }

  /** Points pay what is due, up to what they are worth. */
  private fillPoints(): void {
    this.fill('points');
    const worth = dec(this.points() || '0');
    const t = this.tenders().find((x) => x.method === 'points');
    if (t && dec(t.amount).gt(worth)) this.set('points', worth.toFixed(2));
  }

  protected cash(amount: string): void {
    this.set('cash', amount);
  }

  protected exact(): void {
    this.fill('cash');
  }

  /** F12: the rest in cash, exactly, and finish. */
  exactAndComplete(): void {
    if (dec(this.state().paid).lt(dec(this.total()))) this.fill('cash');
    this.done();
  }

  protected done(): void {
    if (this.busy() || !this.canComplete()) return;
    this.complete.emit(this.tenders().filter((t) => dec(t.amount).gt(0)));
  }
}
