import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, PartyRef, itemDetail, itemLabel, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  FormFieldComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  LineRow,
  PageHeaderComponent,
  SelectComponent,
  newRowId,
} from '../../shared/ui';
import { dec, formatMoney, toFixed } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { BakeryApi, Preorder, pickupText, preorderProblem, preorderTotal } from './bakery.api';

interface OrderRow extends LineRow {
  item: ItemRef | null;
  qty: string;
  price: string;
  note: string;
}

const blankRow = (): OrderRow => ({ _id: newRowId(), item: null, qty: '1', price: '', note: '' });

const METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
  { value: 'bank', label: 'Bank transfer' },
  { value: 'wallet', label: 'Wallet' },
];

/**
 * Sell → Pre-orders (bakery, X4, ADR-0053): custom cakes and large orders taken for a pickup time with a deposit.
 * At pickup the order is sold to the customer; the deposit is used first and the rest is paid. A cancelled order's
 * deposit stays on the customer's account.
 */
@Component({
  selector: 'erp-preorders-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    FormFieldComponent,
    InputComponent,
    LineGridComponent,
    PageHeaderComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Pre-orders" subtitle="Custom cakes and orders for a pickup time, with a deposit taken now.">
      <a erp-button routerLink="/make/bake">Bake plan</a>
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-preorder (click)="start()">New pre-order</button>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-select [options]="statuses" [value]="status()" (valueChange)="status.set($event ?? 'open')" ariaLabel="Status" />
        <erp-input type="date" [value]="day()" (valueChange)="day.set($event)" ariaLabel="Pickup day" />
        @if (day()) {<button erp-button size="sm" type="button" (click)="day.set('')">Any day</button>}
      </div>
      @if (error(); as p) {<p class="err" role="alert">{{ p.detail || p.title }}</p>}
      <table class="erp-table" aria-label="Pre-orders">
        <thead><tr><th>No.</th><th>Pickup</th><th>Customer</th><th>Order</th><th>Message</th><th class="num">Total</th><th class="num">Deposit</th><th class="num">To pay</th><th>Status</th><th></th></tr></thead>
        <tbody>
          @for (p of rows(); track p.id) {
            <tr>
              <td>{{ p.doc_no }}</td>
              <td>{{ when(p.pickup_at) }}</td>
              <td>{{ p.customer_name }}@if (p.customer_phone) {<span class="muted"> · {{ p.customer_phone }}</span>}</td>
              <td>{{ summary(p) }}</td>
              <td>{{ p.message }}</td>
              <td class="num">{{ money(p.total) }}</td>
              <td class="num">{{ money(p.deposit) }}</td>
              <td class="num">{{ p.status === 'open' ? money(p.balance) : '' }}</td>
              <td>
                <erp-badge [tone]="p.status === 'open' ? 'warning' : p.status === 'collected' ? 'success' : 'neutral'">{{ statusText(p) }}</erp-badge>
              </td>
              <td class="acts">
                @if (p.status === 'open' && canEdit) {
                  <button erp-button size="sm" type="button" [attr.data-collect]="p.doc_no" (click)="openCollect(p)">Hand over</button>
                  <button erp-button size="sm" type="button" (click)="openCancel(p)">Cancel</button>
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="10" class="muted">No pre-orders here. Take one when a customer orders a cake for later.</td></tr>
          }
        </tbody>
      </table>
    </erp-card>

    <erp-dialog title="New pre-order" [(visible)]="formOpen" width="820px">
      <div class="doc-head">
        <erp-form-field label="Customer" [required]="true">
          <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" ariaLabel="Customer" />
        </erp-form-field>
        <erp-form-field label="Pickup date" [required]="true"><erp-input type="date" [(value)]="fDate" ariaLabel="Pickup date" /></erp-form-field>
        <erp-form-field label="Pickup time" [required]="true"><erp-input type="time" [(value)]="fTime" ariaLabel="Pickup time" /></erp-form-field>
        <erp-form-field label="Message on the cake"><erp-input [(value)]="fMessage" ariaLabel="Message on the cake" placeholder="Happy Birthday Sara" /></erp-form-field>
      </div>
      <erp-line-grid [columns]="columns" [rows]="lines()" (rowsChange)="lines.set($event)" [newRow]="newRow" (lookupPicked)="picked($event)" />
      <div class="doc-head">
        <erp-form-field label="Total"><span class="total" data-preorder-total>{{ money(total()) }}</span></erp-form-field>
        <erp-form-field label="Deposit now"><erp-decimal-input [(value)]="fDeposit" [precision]="2" ariaLabel="Deposit" /></erp-form-field>
        <erp-form-field label="Paid by"><erp-select [options]="methods" [(value)]="fMethod" ariaLabel="Deposit paid by" /></erp-form-field>
        <erp-form-field label="Notes"><erp-input [(value)]="fNotes" ariaLabel="Notes" placeholder="Flavour, size, decoration" /></erp-form-field>
      </div>
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="formOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-save-preorder [loading]="busy()" (click)="save()">Take the order</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Hand over ' + (shown()?.doc_no ?? '')" [(visible)]="collectOpen">
      @if (shown(); as p) {
        <p>{{ p.customer_name }} · {{ summary(p) }}@if (p.message) { · “{{ p.message }}”}</p>
        <p>Total {{ money(p.total) }}, deposit {{ money(p.deposit) }}: <strong>{{ money(p.balance) }} to pay</strong>.</p>
        @if (hasBalance(p)) {
          <div class="doc-head">
            <erp-form-field label="Amount"><erp-decimal-input [(value)]="cAmount" [precision]="2" ariaLabel="Amount paid" /></erp-form-field>
            <erp-form-field label="Paid by"><erp-select [options]="methods" [(value)]="cMethod" ariaLabel="Paid by" /></erp-form-field>
          </div>
        }
      }
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="collectOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-confirm-collect [loading]="busy()" (click)="collect()">Hand over and bill</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Cancel ' + (shown()?.doc_no ?? '')" [(visible)]="cancelOpen">
      <p class="muted">The deposit stays on the customer's account, to use on a later purchase or to pay back.</p>
      <erp-form-field label="Why" [required]="true"><erp-input [(value)]="cReason" ariaLabel="Why cancelled" /></erp-form-field>
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="cancelOpen.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" [loading]="busy()" (click)="cancel()">Cancel the order</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .bar { display: flex; gap: var(--sp-2); align-items: center; padding: var(--sp-3); max-width: 560px; }
    .err { color: var(--danger); margin: var(--sp-2) var(--sp-3); }
    .total { font-weight: 600; font-size: 18px; }
    .acts { white-space: nowrap; }
  `,
})
export class PreordersPage {
  private readonly api = inject(BakeryApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('sales.preorder.create');
  protected readonly canEdit = this.auth.can('sales.preorder.edit');
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly methods = METHODS;
  protected readonly newRow = blankRow;
  protected readonly statuses = [
    { value: 'open', label: 'Waiting for pickup' },
    { value: 'collected', label: 'Handed over' },
    { value: 'cancelled', label: 'Cancelled' },
    { value: 'all', label: 'All' },
  ];

  protected readonly status = signal('open');
  protected readonly day = signal('');
  protected readonly rows = signal<Preorder[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly busy = signal(false);
  protected readonly fError = signal('');

  protected readonly formOpen = signal(false);
  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly fDate = signal(today());
  protected readonly fTime = signal('16:00');
  protected readonly fMessage = signal('');
  protected readonly fNotes = signal('');
  protected readonly fDeposit = signal('');
  protected readonly fMethod = signal<string | null>('cash');
  protected readonly lines = signal<OrderRow[]>([blankRow()]);
  protected readonly total = computed(() => preorderTotal(this.lines().filter((l) => l.item)));
  private key = newIdempotencyKey();

  protected readonly shown = signal<Preorder | null>(null);
  protected readonly collectOpen = signal(false);
  protected readonly cAmount = signal('');
  protected readonly cMethod = signal<string | null>('cash');
  protected readonly cancelOpen = signal(false);
  protected readonly cReason = signal('');

  protected readonly columns: LineColumn<OrderRow>[] = [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Cake, bread…' },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '100px', precision: 3 },
    { key: 'price', header: 'Price', type: 'decimal', width: '120px', precision: 2 },
    { key: 'note', header: 'Note', type: 'text', width: '220px', placeholder: 'Chocolate, 1 kg' },
  ];

  constructor() {
    effect(() => {
      this.status();
      this.day();
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.error.set(null);
    const st = this.status() === 'all' ? '' : this.status();
    this.api.preorders(st, this.day()).subscribe({ next: (r) => this.rows.set(r), error: (e: unknown) => this.error.set(toProblem(e)) });
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected when(p: string): string {
    return pickupText(p, today());
  }

  protected summary(p: Preorder): string {
    return (p.lines ?? []).map((l) => `${trimZeros(l.qty)} × ${l.name}${l.note ? ' (' + l.note + ')' : ''}`).join(', ');
  }

  protected statusText(p: Preorder): string {
    if (p.status === 'collected') return p.invoice_no ? `Handed over · ${p.invoice_no}` : 'Handed over';
    if (p.status === 'cancelled') return 'Cancelled';
    return 'Waiting';
  }

  protected hasBalance(p: Preorder): boolean {
    return dec(p.balance || '0').gt(0);
  }

  /** A picked item starts at its sale price. */
  protected picked(e: { index: number }): void {
    this.lines.update((rows) => rows.map((r, i) => (i === e.index && r.item ? { ...r, price: trimZeros(toFixed(r.item.sale_price ?? '0', 2)) } : r)));
  }

  protected start(): void {
    this.customer.set(null);
    this.fDate.set(today());
    this.fTime.set('16:00');
    this.fMessage.set('');
    this.fNotes.set('');
    this.fDeposit.set('');
    this.fMethod.set('cash');
    this.lines.set([blankRow()]);
    this.fError.set('');
    this.key = newIdempotencyKey();
    this.formOpen.set(true);
  }

  protected save(): void {
    const items = this.lines().filter((l) => l.item && l.qty);
    const problem = preorderProblem(!!this.customer(), this.fDate(), this.fTime(), items.length, this.total(), this.fDeposit());
    if (problem) return this.fError.set(problem);
    this.busy.set(true);
    this.api
      .createPreorder(
        {
          customer_id: this.customer()!.id,
          pickup_at: `${this.fDate()}T${this.fTime()}`,
          message: this.fMessage().trim() || undefined,
          notes: this.fNotes().trim() || undefined,
          lines: items.map((l) => ({ item_id: l.item!.id, qty: l.qty, unit_price: l.price || undefined, note: l.note.trim() || undefined })),
          deposit: this.fDeposit() || '0',
          deposit_method: this.fMethod() ?? 'cash',
        },
        this.key,
      )
      .subscribe({
        next: (p) => {
          this.busy.set(false);
          this.formOpen.set(false);
          this.toast.success(`${p.doc_no} taken`, dec(p.deposit).gt(0) ? `Deposit ${formatMoney(p.deposit)} received; ${formatMoney(p.balance)} at pickup.` : undefined);
          this.load();
        },
        error: (e: unknown) => this.failed(e),
      });
  }

  protected openCollect(p: Preorder): void {
    this.shown.set(p);
    this.cAmount.set(trimZeros(toFixed(p.balance, 2)));
    this.cMethod.set('cash');
    this.fError.set('');
    this.collectOpen.set(true);
  }

  protected collect(): void {
    const p = this.shown();
    if (!p) return;
    const payments = this.hasBalance(p) && this.cAmount() && dec(this.cAmount()).gt(0) ? [{ method: this.cMethod() ?? 'cash', amount: this.cAmount() }] : [];
    this.busy.set(true);
    this.api.collect(p.id, payments).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.collectOpen.set(false);
        this.toast.success(`${r.doc_no} handed over`, r.invoice_no ? `Billed on ${r.invoice_no}.` : undefined);
        this.load();
      },
      error: (e: unknown) => this.failed(e),
    });
  }

  protected openCancel(p: Preorder): void {
    this.shown.set(p);
    this.cReason.set('');
    this.fError.set('');
    this.cancelOpen.set(true);
  }

  protected cancel(): void {
    const p = this.shown();
    if (!p) return;
    if (!this.cReason().trim()) return this.fError.set('Say why the order is cancelled.');
    this.busy.set(true);
    this.api.cancel(p.id, this.cReason().trim()).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.cancelOpen.set(false);
        this.toast.success(`${r.doc_no} cancelled`, dec(r.deposit).gt(0) ? `${formatMoney(r.deposit)} stays on ${r.customer_name}'s account.` : undefined);
        this.load();
      },
      error: (e: unknown) => this.failed(e),
    });
  }

  private failed(e: unknown): void {
    this.busy.set(false);
    const p = toProblem(e);
    if (p.status >= 400 && p.status < 500) this.key = newIdempotencyKey();
    this.fError.set(p.detail || p.title);
  }
}
