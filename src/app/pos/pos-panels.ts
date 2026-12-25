import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ProblemDetails } from '../core/errors/problem';
import { ProblemNoteComponent } from '../shared/ui/problem-note';
import { DecimalInputComponent } from '../shared/ui/inputs';
import { dec, formatMoney, formatQty, mul, sum, toFixed } from '../shared/util/decimal';
import { HeldEntry } from './pos-register.service';
import { LocalReceipt, OutboxEntry, SyncRow } from './pos-sync.service';
import { TenderLine } from './pos-cart';
import { CashKind, ReturnRequest, TenderMethod } from './pos.api';

const money = (v: string | null | undefined): string => formatMoney(v ?? '0');
const time = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Held carts: recall (F7) or discard. */
@Component({
  selector: 'pos-held',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    @if (carts().length === 0) {
      <p class="muted">{{ 'pos.held.none' | transloco }}</p>
    }
    <ul class="list">
      @for (h of carts(); track h.id) {
        <li>
          <div>
            <strong>{{ h.label }}</strong>
            <span class="muted">
              {{ time(h.created_at) }}
              @if (h.cart) {
                · {{ 'pos.items' | transloco: { count: h.cart.lines.length } }}
              }
              @if (h.local) {
                · {{ 'pos.held.onThisPc' | transloco }}
              }
            </span>
          </div>
          <div class="pos-row">
            <button type="button" class="pos-btn primary" [disabled]="busy()" (click)="recall.emit(h)">{{ 'pos.held.recall' | transloco }}</button>
            <button type="button" class="pos-btn" [disabled]="busy()" (click)="discard.emit(h)">{{ 'pos.held.discard' | transloco }}</button>
          </div>
        </li>
      }
    </ul>
  `,
  styles: `
    .list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: var(--sp-2);
    }
    li {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: var(--sp-3);
      padding-block: var(--sp-2);
      border-block-end: 1px solid var(--border);
    }
    li div:first-child {
      display: grid;
    }
  `,
})
export class PosHeldComponent {
  readonly carts = input.required<HeldEntry[]>();
  readonly busy = input(false);
  readonly recall = output<HeldEntry>();
  readonly discard = output<HeldEntry>();
  protected readonly time = time;
}

/** Cash in (float top-up), out (petty expense) and drop (to the safe); the no-sale drawer opening. */
@Component({
  selector: 'pos-cash',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, DecimalInputComponent, ProblemNoteComponent],
  template: `
    <div class="pos-row" role="radiogroup" [attr.aria-label]="'pos.cash.kind' | transloco">
      @for (k of kinds; track k) {
        <button type="button" class="pos-btn" role="radio" [attr.aria-checked]="kind() === k" [class.primary]="kind() === k" (click)="kind.set(k)">
          {{ 'pos.cash.' + k | transloco }}
        </button>
      }
    </div>
    <label class="pos-field">
      <span>{{ 'pos.cash.amount' | transloco }}</span>
      <erp-decimal-input [(value)]="amount" [precision]="2" inputId="pos-cash-amount" />
    </label>
    <label class="pos-field">
      <span>{{ 'pos.cash.reason' | transloco }}{{ kind() === 'out' ? ' *' : '' }}</span>
      <input class="pos-input" type="text" [value]="reason()" (input)="reason.set($any($event.target).value)" />
    </label>
    @if (!canMove()) {
      <p class="note note-warning">{{ 'pos.needsSupervisorSignIn' | transloco }}</p>
    }
    <erp-problem-note [problem]="problem()" />
    <div class="pos-row">
      <button type="button" class="pos-btn primary" [disabled]="busy() || !valid() || !canMove()" (click)="submit()">{{ 'pos.cash.submit' | transloco }}</button>
      <button type="button" class="pos-btn" [disabled]="busy()" (click)="drawer.emit(reason())">{{ 'pos.cash.noSale' | transloco }}</button>
    </div>
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--sp-3);
    }
    p {
      margin: 0;
    }
  `,
})
export class PosCashComponent {
  readonly busy = input(false);
  readonly canMove = input(true);
  readonly problem = input<ProblemDetails | null>(null);
  readonly move = output<{ kind: CashKind; amount: string; reason: string }>();
  readonly drawer = output<string>();

  protected readonly kinds: CashKind[] = ['in', 'out', 'drop'];
  protected readonly kind = signal<CashKind>('drop');
  protected readonly amount = signal('');
  protected readonly reason = signal('');
  protected readonly valid = computed(() => dec(this.amount()).gt(0) && (this.kind() !== 'out' || this.reason().trim() !== ''));

  protected submit(): void {
    if (!this.valid() || this.busy()) return;
    this.move.emit({ kind: this.kind(), amount: this.amount(), reason: this.reason().trim() });
  }
}

/** This shift's receipts on this register: reprint, void (same shift only). */
@Component({
  selector: 'pos-receipts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ProblemNoteComponent],
  template: `
    @if (receipts().length === 0) {
      <p class="muted">{{ 'pos.receipts.none' | transloco }}</p>
    }
    <table class="erp-table">
      <tbody>
        @for (r of receipts(); track r.client_uuid) {
          <tr [class.void]="r.status === 'void'">
            <td>
              <strong>{{ r.doc_no || r.local_no }}</strong>
              <div class="muted">{{ time(r.at) }} · {{ r.customer || ('pos.walkIn' | transloco) }}</div>
            </td>
            <td class="num">{{ money(r.total) }}</td>
            <td>{{ 'pos.receiptStatus.' + r.status | transloco }}</td>
            <td class="actions">
              <button type="button" class="pos-btn" (click)="reprint.emit(r)">{{ 'pos.receipts.reprint' | transloco }}</button>
              @if (r.status === 'posted' && r.invoice_id) {
                <button type="button" class="pos-btn danger" [disabled]="busy()" (click)="voiding.set(r)">{{ 'pos.receipts.void' | transloco }}</button>
              }
            </td>
          </tr>
        }
      </tbody>
    </table>
    @if (voiding(); as v) {
      <div class="confirm">
        <p>
          <strong>{{ 'pos.receipts.voidTitle' | transloco: { no: v.doc_no || v.local_no } }}</strong>
          · {{ money(v.total) }}
        </p>
        <label class="pos-field">
          <span>{{ 'pos.receipts.reason' | transloco }} *</span>
          <input class="pos-input" type="text" [value]="reason()" (input)="reason.set($any($event.target).value)" (keydown.enter)="confirm(v)" />
        </label>
        @if (!canVoid()) {
          <p class="note note-info">{{ 'pos.receipts.supervisorWillApprove' | transloco }}</p>
        }
        <erp-problem-note [problem]="problem()" />
        <div class="pos-row">
          <button type="button" class="pos-btn danger" [disabled]="busy() || !reason().trim()" (click)="confirm(v)">{{ 'pos.receipts.confirmVoid' | transloco }}</button>
          <button type="button" class="pos-btn" (click)="voiding.set(null)">{{ 'pos.back' | transloco }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--sp-3);
    }
    .actions {
      display: flex;
      gap: var(--sp-2);
      justify-content: flex-end;
    }
    tr.void td {
      text-decoration: line-through;
      color: var(--text-muted);
    }
    .confirm {
      display: grid;
      gap: var(--sp-2);
      padding: var(--sp-3);
      border: 1px solid var(--danger);
      border-radius: var(--r-md);
    }
    p {
      margin: 0;
    }
  `,
})
export class PosReceiptsComponent {
  readonly receipts = input.required<LocalReceipt[]>();
  readonly busy = input(false);
  /** Whether the cashier may void without a supervisor. */
  readonly canVoid = input(true);
  readonly problem = input<ProblemDetails | null>(null);
  readonly reprint = output<LocalReceipt>();
  readonly voidReceipt = output<{ receipt: LocalReceipt; reason: string }>();

  protected readonly voiding = signal<LocalReceipt | null>(null);
  protected readonly reason = signal('');
  protected readonly money = money;
  protected readonly time = time;

  protected confirm(r: LocalReceipt): void {
    if (this.busy() || !this.reason().trim()) return;
    this.voidReceipt.emit({ receipt: r, reason: this.reason().trim() });
  }
}

interface ReturnRow {
  line_no: number;
  name: string;
  sold: string;
  price: string;
  qty: string;
}

/**
 * Return against a receipt (docs/10 §5): the receipt number as printed; lines of a receipt from
 * this register are listed, any other receipt is returned by line number.
 */
@Component({
  selector: 'pos-return',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ProblemNoteComponent],
  template: `
    <label class="pos-check" data-no-receipt>
      <input type="checkbox" [checked]="noReceipt()" (change)="noReceipt.set($any($event.target).checked)" /> {{ 'pos.return.noReceipt' | transloco }}
    </label>
    @if (noReceipt()) {
      <div class="pos-row">
        <label class="pos-field grow">
          <span>{{ 'pos.return.scan' | transloco }}</span>
          <input class="pos-input" type="text" data-nr-scan [value]="scanCode()" (input)="scanCode.set($any($event.target).value)" (keydown.enter)="addCode()" />
        </label>
        <button type="button" class="pos-btn" (click)="addCode()">{{ 'pos.return.add' | transloco }}</button>
      </div>
      <table class="erp-table">
        <thead>
          <tr>
            <th>{{ 'pos.item' | transloco }}</th>
            <th class="num">{{ 'pos.return.qty' | transloco }}</th>
            <th class="num">{{ 'pos.return.price' | transloco }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          @for (r of nrItems(); track r.item_id; let i = $index) {
            <tr>
              <td>{{ r.name }}</td>
              <td class="num"><input class="pos-input num qty" inputmode="decimal" [attr.aria-label]="'pos.return.qtyOf' | transloco: { item: r.name }" [value]="r.qty" (input)="setNr(i, 'qty', $any($event.target).value)" /></td>
              <td class="num"><input class="pos-input num qty" inputmode="decimal" [attr.aria-label]="'pos.return.priceOf' | transloco: { item: r.name }" [value]="r.price" (input)="setNr(i, 'price', $any($event.target).value)" /></td>
              <td><button type="button" class="pos-btn" (click)="dropNr(i)" [attr.aria-label]="'pos.return.remove' | transloco: { item: r.name }">×</button></td>
            </tr>
          } @empty {
            <tr><td colspan="4" class="muted">{{ 'pos.return.noReceiptHint' | transloco }}</td></tr>
          }
        </tbody>
      </table>
    } @else {
    <div class="pos-row">
      <label class="pos-field grow">
        <span>{{ 'pos.return.receiptNo' | transloco }}</span>
        <input class="pos-input" type="text" [value]="receiptNo()" (input)="receiptNo.set($any($event.target).value)" (keydown.enter)="find.emit(receiptNo())" />
      </label>
      <button type="button" class="pos-btn" (click)="find.emit(receiptNo())">{{ 'pos.return.find' | transloco }}</button>
    </div>
    @if (rows().length) {
      <table class="erp-table">
        <thead>
          <tr>
            <th>#</th>
            <th>{{ 'pos.item' | transloco }}</th>
            <th class="num">{{ 'pos.return.sold' | transloco }}</th>
            <th class="num">{{ 'pos.return.qty' | transloco }}</th>
          </tr>
        </thead>
        <tbody>
          @for (r of rows(); track r.line_no; let i = $index) {
            <tr>
              <td>{{ r.line_no }}</td>
              <td>{{ r.name }}</td>
              <td class="num">{{ qty(r.sold) }}</td>
              <td class="num">
                <input
                  class="pos-input num qty"
                  inputmode="decimal"
                  [attr.aria-label]="'pos.return.qtyOf' | transloco: { item: r.name }"
                  [value]="r.qty"
                  (input)="setQty(i, $any($event.target).value)"
                />
              </td>
            </tr>
          }
        </tbody>
      </table>
    } @else {
      <p class="muted">{{ 'pos.return.byLineHint' | transloco }}</p>
      <div class="pos-row">
        <label class="pos-field">
          <span>{{ 'pos.return.lineNo' | transloco }}</span>
          <input class="pos-input num" inputmode="numeric" [value]="manualLine()" (input)="manualLine.set($any($event.target).value)" />
        </label>
        <label class="pos-field">
          <span>{{ 'pos.return.qty' | transloco }}</span>
          <input class="pos-input num" inputmode="decimal" [value]="manualQty()" (input)="manualQty.set($any($event.target).value)" />
        </label>
      </div>
    }
    }
    @if (cartItems() > 0) {
      <label class="pos-check" data-exchange>
        <input type="checkbox" [checked]="swap()" (change)="swap.set($any($event.target).checked)" /> {{ 'pos.return.swap' | transloco: { count: cartItems(), amount: money(cartTotal()) } }}
      </label>
    }
    <div class="pos-row">
      @if (exchanging()) {
      <label class="pos-field">
        <span>{{ (due().gt(0) ? 'pos.return.payBy' : 'pos.return.giveBack') | transloco }}</span>
        @if (due().gt(0)) {
          <select class="pos-input" [value]="payBy()" (change)="payBy.set($any($event.target).value)">
            @for (m of payMethods; track m) {
              <option [value]="m">{{ 'pos.tender.' + m | transloco }}</option>
            }
          </select>
        } @else {
          <select class="pos-input" [value]="payOut()" (change)="payOut.set($any($event.target).value)">
            <option value="cash">{{ 'pos.tender.cash' | transloco }}</option>
            <option value="store_credit">{{ 'pos.tender.store_credit' | transloco }}</option>
          </select>
        }
      </label>
      } @else {
      <label class="pos-field">
        <span>{{ 'pos.return.refund' | transloco }}</span>
        <select class="pos-input" [value]="refund()" (change)="refund.set($any($event.target).value)">
          <option value="">{{ 'pos.return.refundAuto' | transloco }}</option>
          <option value="cash">{{ 'pos.tender.cash' | transloco }}</option>
          <option value="bank">{{ 'pos.tender.bank' | transloco }}</option>
          <option value="store_credit">{{ 'pos.tender.store_credit' | transloco }}</option>
        </select>
      </label>
      }
      <label class="pos-field grow">
        <span>{{ 'pos.return.reason' | transloco }} *</span>
        <input class="pos-input" type="text" [value]="reason()" (input)="reason.set($any($event.target).value)" />
      </label>
    </div>
    @if (estimate() !== null && !exchanging()) {
      <p>{{ 'pos.return.estimate' | transloco }}: <strong class="num">{{ money(estimate()) }}</strong></p>
    }
    @if (exchanging() && estimate() !== null) {
      <dl class="swap">
        <div><dt>{{ 'pos.return.newItems' | transloco }}</dt><dd class="num">{{ money(cartTotal()) }}</dd></div>
        <div><dt>{{ 'pos.return.estimate' | transloco }}</dt><dd class="num">−{{ money(estimate()) }}</dd></div>
        <div class="grand"><dt>{{ (due().gte(0) ? 'pos.return.toPay' : 'pos.return.toGive') | transloco }}</dt><dd class="num">{{ money(due().abs().toFixed(2)) }}</dd></div>
      </dl>
    }
    @if (!canReturn()) {
      <p class="note note-warning">{{ 'pos.needsSupervisorSignIn' | transloco }}</p>
    }
    <erp-problem-note [problem]="problem()" />
    <div class="pos-row">
      <button type="button" class="pos-btn primary" [disabled]="busy() || !canReturn() || !request()" (click)="submit()">{{ (exchanging() ? 'pos.return.submitSwap' : 'pos.return.submit') | transloco }}</button>
    </div>
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--sp-3);
    }
    .grow {
      flex: 1;
    }
    .swap {
      margin: 0;
      padding: var(--sp-3) var(--sp-4);
      border-radius: var(--r-lg);
      background: var(--surface-2);
    }
    .swap div {
      display: flex;
      justify-content: space-between;
      padding-block: 4px;
    }
    .swap dd {
      margin: 0;
    }
    .swap .grand {
      font-size: 18px;
      font-weight: 700;
    }
    .qty {
      max-inline-size: 120px;
      block-size: 40px;
    }
    p {
      margin: 0;
    }
  `,
})
export class PosReturnComponent {
  /** The receipt found on this register, if any. */
  readonly receipt = input<LocalReceipt | null>(null);
  readonly shiftId = input.required<string>();
  readonly busy = input(false);
  readonly canReturn = input(true);
  readonly problem = input<ProblemDetails | null>(null);
  readonly find = output<string>();
  readonly send = output<ReturnRequest>();
  /** New goods already in the cart: they can leave against the goods coming back. */
  readonly cartItems = input(0);
  readonly cartTotal = input('0');
  readonly exchange = output<{ back: ReturnRequest; tenders: TenderLine[]; payOut: 'cash' | 'store_credit' }>();
  protected readonly swap = signal(true);
  protected readonly exchanging = computed(() => this.cartItems() > 0 && this.swap());
  protected readonly payMethods: TenderMethod[] = ['cash', 'card', 'bank', 'wallet'];
  protected readonly payBy = signal<TenderMethod>('cash');
  protected readonly payOut = signal<'cash' | 'store_credit'>('cash');
  /** What the customer still pays; below zero it is paid out. */
  protected readonly due = computed(() => dec(this.cartTotal()).minus(dec(this.estimate() ?? '0')));
  /** Looks an item up by code or barcode, for a return without a receipt. */
  readonly lookup = input<((code: string) => Promise<{ item_id: string; name: string; price: string } | null>) | null>(null);

  /** Without a receipt (X6): items scanned here come back at today's price, which may be changed. */
  protected readonly noReceipt = signal(false);
  protected readonly scanCode = signal('');
  protected readonly nrItems = signal<{ item_id: string; name: string; qty: string; price: string }[]>([]);

  protected readonly receiptNo = signal('');
  protected readonly manualLine = signal('');
  protected readonly manualQty = signal('1');
  protected readonly refund = signal<'' | 'cash' | 'bank' | 'store_credit'>('');
  protected readonly reason = signal('');
  private readonly edits = signal<Record<number, string>>({});

  protected readonly rows = computed<ReturnRow[]>(() =>
    (this.receipt()?.lines ?? []).map((l) => ({ line_no: l.line_no, name: l.name, sold: l.qty, price: dec(l.total).div(dec(l.qty).gt(0) ? dec(l.qty) : 1).toFixed(4), qty: this.edits()[l.line_no] ?? '' })),
  );

  /** What the customer gets back, at the receipt's prices (the server is the authority). */
  protected readonly estimate = computed(() => {
    if (this.noReceipt()) {
      const items = this.nrItems().filter((r) => dec(r.qty).gt(0));
      return items.length ? toFixed(sum(items.map((r) => mul(r.qty, r.price || '0'))), 2) : null;
    }
    const rows = this.rows().filter((r) => dec(r.qty).gt(0));
    return rows.length ? toFixed(sum(rows.map((r) => mul(r.qty, r.price))), 2) : null;
  });

  readonly request = computed<ReturnRequest | null>(() => {
    if (this.noReceipt()) {
      const items = this.nrItems().filter((r) => dec(r.qty).gt(0));
      if (!items.length || !this.reason().trim()) return null;
      const body: ReturnRequest = {
        shift_id: this.shiftId(),
        no_receipt: true,
        lines: [],
        items: items.map((r) => ({ item_id: r.item_id, qty: dec(r.qty).toFixed(6), ...(r.price !== '' ? { unit_price: dec(r.price).toFixed(4) } : {}) })),
        reason: this.reason().trim(),
      };
      if (this.refund()) body.refund_method = this.refund();
      return body;
    }
    const no = (this.receipt()?.doc_no ?? this.receiptNo()).trim();
    if (!no || !this.reason().trim()) return null;
    const lines = this.rows().length
      ? this.rows()
          .filter((r) => dec(r.qty).gt(0))
          .map((r) => ({ line_no: r.line_no, qty: dec(r.qty).toFixed(6) }))
      : /^\d+$/.test(this.manualLine().trim()) && dec(this.manualQty()).gt(0)
        ? [{ line_no: parseInt(this.manualLine().trim(), 10), qty: dec(this.manualQty()).toFixed(6) }]
        : [];
    if (lines.length === 0) return null;
    const body: ReturnRequest = { shift_id: this.shiftId(), receipt_no: no, lines, reason: this.reason().trim() };
    if (this.refund()) body.refund_method = this.refund();
    return body;
  });

  protected readonly money = money;

  protected qty(v: string): string {
    return formatQty(v);
  }

  protected setQty(i: number, raw: string): void {
    const row = this.rows()[i];
    const v = raw.replace(/,/g, '').trim();
    if (!row || (v !== '' && !/^\d*\.?\d{0,6}$/.test(v))) return;
    const capped = dec(v).gt(dec(row.sold)) ? row.sold : v;
    this.edits.update((e) => ({ ...e, [row.line_no]: capped }));
  }

  protected async addCode(): Promise<void> {
    const code = this.scanCode().trim();
    const find = this.lookup();
    if (!code || !find) return;
    this.scanCode.set('');
    const it = await find(code);
    if (!it) return;
    const at = this.nrItems().findIndex((r) => r.item_id === it.item_id);
    if (at >= 0) this.setNr(at, 'qty', toFixed(dec(this.nrItems()[at].qty || '0').plus(1), 0));
    else this.nrItems.set([...this.nrItems(), { item_id: it.item_id, name: it.name, qty: '1', price: it.price }]);
  }

  protected setNr(i: number, key: 'qty' | 'price', raw: string): void {
    const v = raw.replace(/,/g, '').trim();
    if (v !== '' && !/^\d*\.?\d{0,6}$/.test(v)) return;
    this.nrItems.update((list) => list.map((r, k) => (k === i ? { ...r, [key]: v } : r)));
  }

  protected dropNr(i: number): void {
    this.nrItems.update((list) => list.filter((_, k) => k !== i));
  }

  protected submit(): void {
    const body = this.request();
    if (!body || this.busy() || !this.canReturn()) return;
    if (!this.exchanging()) return this.send.emit(body);
    const due = this.due();
    this.exchange.emit({ back: body, tenders: due.gt(0) ? [{ method: this.payBy(), amount: due.toFixed(2) }] : [], payOut: this.payOut() });
  }
}

/** Receipts waiting to sync and the per-receipt results of the last sync. */
@Component({
  selector: 'pos-sync-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ProblemNoteComponent],
  template: `
    <p>
      @if (online()) {
        {{ 'pos.sync.online' | transloco }}
      } @else {
        {{ 'pos.sync.offline' | transloco }}
      }
      · {{ 'pos.sync.waiting' | transloco: { count: outbox().length } }}
    </p>
    <div class="pos-row">
      <button type="button" class="pos-btn primary" [disabled]="syncing() || outbox().length === 0" (click)="syncNow.emit(false)">{{ 'pos.sync.now' | transloco }}</button>
      @if (kept() > 0) {
        <button type="button" class="pos-btn" [disabled]="syncing()" (click)="syncNow.emit(true)">{{ 'pos.sync.retry' | transloco: { count: kept() } }}</button>
      }
    </div>
    <erp-problem-note [problem]="problem()" />
    @if (outbox().length) {
      <h3>{{ 'pos.sync.outbox' | transloco }}</h3>
      <table class="erp-table">
        <tbody>
          @for (e of outbox(); track e.client_uuid) {
            <tr>
              <td>{{ e.local_no }}</td>
              <td class="num">{{ money(e.total) }}</td>
              <td>
                {{ 'pos.receiptStatus.' + e.status | transloco }}
                @if (e.error) {
                  <div class="err">{{ e.error.detail || e.error.code }}</div>
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
    }
    @if (results().length) {
      <h3>{{ 'pos.sync.lastResults' | transloco }}</h3>
      <table class="erp-table">
        <tbody>
          @for (r of results(); track r.client_uuid) {
            <tr>
              <td>{{ r.local_no }}</td>
              <td>{{ r.doc_no || '—' }}</td>
              <td class="num">{{ money(r.total) }}</td>
              <td>
                <span [class.err]="r.status === 'failed' || r.status === 'held'">{{ 'pos.syncStatus.' + r.status | transloco }}</span>
                @if (r.error) {
                  <div class="err">{{ r.error.detail || r.error.code }}</div>
                }
                @for (c of r.conflicts; track c.id) {
                  <div class="muted">{{ 'pos.conflict.' + c.code | transloco }}{{ c.line_no ? ' · #' + c.line_no : '' }}</div>
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--sp-3);
    }
    h3 {
      margin: 0;
      font-size: 14px;
    }
    p {
      margin: 0;
    }
    .err {
      color: var(--danger);
    }
  `,
})
export class PosSyncPanelComponent {
  readonly online = input.required<boolean>();
  readonly outbox = input.required<OutboxEntry[]>();
  readonly results = input.required<SyncRow[]>();
  readonly syncing = input(false);
  readonly problem = input<ProblemDetails | null>(null);
  readonly syncNow = output<boolean>();

  protected readonly kept = computed(() => this.outbox().filter((e) => e.status !== 'waiting').length);
  protected readonly money = money;
}
