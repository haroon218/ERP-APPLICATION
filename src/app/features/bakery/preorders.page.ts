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
  FactsComponent,
  IconComponent,
  FormFieldComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  LineRow,
  PageHeaderComponent,
  SelectComponent,
  newRowId,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, formatMoney, toFixed } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { ltr } from '../../shared/util/bidi';
import { BakeryApi, Preorder, pickupText, preorderProblem, preorderTotal, preorderTotals } from './bakery.api';

interface OrderRow extends LineRow {
  item: ItemRef | null;
  qty: string;
  price: string;
  note: string;
}

/** The local time as the server writes pickup times, YYYY-MM-DDTHH:MM. */
function nowLocal(): string {
  return `${today()}T${new Date().toTimeString().slice(0, 5)}`;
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
    FactsComponent,
    IconComponent,
    DataGridComponent,
    FormFieldComponent,
    InputComponent,
    LineGridComponent,
    PageHeaderComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Pre-orders" subtitle="Custom cakes and orders for a pickup time, with a deposit taken now">
      @if (canPlan) {<a erp-button routerLink="/make/bake">Bake plan</a>}
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-preorder (click)="start()"><erp-icon name="plus" [size]="16" />New pre-order</button>}
    </erp-page-header>
    <div class="kpis">
      <div><b>{{ totals().open }}</b><span>Waiting for pickup</span></div>
      <div><b>{{ totals().today }}</b><span>Pickup today</span></div>
      <div [class.bad]="totals().late > 0"><b>{{ totals().late }}</b><span>Past their pickup time</span></div>
      <div><b>{{ money(totals().toCollect) }}</b><span>To pay at pickup</span></div>
    </div>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="find" placeholder="Customer, phone or number" ariaLabel="Search pre-orders" />
        <erp-select class="filter" [options]="statuses" [value]="status()" (valueChange)="status.set($event ?? 'open')" ariaLabel="Status" />
        <erp-input class="filter" type="date" [value]="day()" (valueChange)="day.set($event)" ariaLabel="Pickup day" />
        @if (day()) {<button erp-button size="sm" variant="ghost" type="button" (click)="day.set('')">Any day</button>}
      </div>
      <erp-data-grid
        [columns]="gridColumns"
        [rows]="shownRows()"
        [loading]="loading()"
        [error]="error()"
        scrollHeight="calc(100vh - 380px)"
        emptyTitle="No pre-orders here"
        emptyMessage="Take one when a customer orders a cake for later."
        (retry)="load()"
        (rowClick)="show($event)"
      >
        @if (canCreate) {<button grid-empty-action erp-button variant="primary" type="button" (click)="start()">New pre-order</button>}
      </erp-data-grid>
    </erp-card>

    <erp-dialog [title]="'Pre-order ' + (shown()?.doc_no ?? '')" [side]="true" width="480px" [(visible)]="detailOpen">
      @if (shown(); as p) {
        <erp-badge [tone]="tone(p)">{{ statusText(p) }}</erp-badge>
        @if (p.message) {<p class="cake">“{{ p.message }}”</p>}
        <erp-facts [facts]="facts()" />
        <h3>Ordered</h3>
        <ul class="rows">
          @for (l of p.lines; track $index) {
            <li><span class="grow"><strong>{{ l.name }}</strong><br /><span class="muted">{{ trim(l.qty) }} × {{ money(l.unit_price) }}{{ l.note ? ', ' + l.note : '' }}</span></span><b>{{ money(l.line_total) }}</b></li>
          }
        </ul>
        <div class="totals">
          <span>Total</span><b>{{ money(p.total) }}</b>
          <span>Deposit{{ p.deposit_no ? ' ' + p.deposit_no : '' }}</span><b>{{ money(p.deposit) }}</b>
          @if (p.status === 'open') {<span class="grand">To pay at pickup</span><b class="grand">{{ money(p.balance) }}</b>}
        </div>
        @if (p.invoice_id && canSeeInvoice) {<p><a [routerLink]="['/sales/invoices', p.invoice_id]">Open invoice {{ p.invoice_no }}</a></p>}
      }
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="detailOpen.set(false)">Close</button>
        @if (shown()?.status === 'open' && canEdit) {
          <button erp-button variant="ghost" type="button" (click)="openCancel(shown()!)">Cancel order</button>
          @if (canCollect) {<button erp-button variant="primary" type="button" [attr.data-collect]="shown()!.doc_no" (click)="openCollect(shown()!)">Hand over</button>}
        }
      </div>
    </erp-dialog>

    <erp-dialog title="New pre-order" [side]="true" width="820px" [(visible)]="formOpen">
      <div class="doc-head">
        <erp-form-field label="Customer" [required]="true">
          <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" ariaLabel="Customer" />
        </erp-form-field>
        <erp-form-field label="Pickup date" [required]="true"><erp-input type="date" [(value)]="fDate" ariaLabel="Pickup date" /></erp-form-field>
        <erp-form-field label="Pickup time" [required]="true"><erp-input type="time" [(value)]="fTime" ariaLabel="Pickup time" /></erp-form-field>
        <erp-form-field label="Message on the cake"><erp-input [(value)]="fMessage" ariaLabel="Message on the cake" placeholder="Happy Birthday Sara" /></erp-form-field>
      </div>
      <erp-line-grid class="lines" [columns]="columns" [rows]="lines()" (rowsChange)="lines.set($event)" [newRow]="newRow" (lookupPicked)="picked($event)" />
      <div class="doc-head gap">
        <erp-form-field label="Total"><span class="total" data-preorder-total>{{ money(total()) }}</span></erp-form-field>
        <erp-form-field label="Deposit now"><erp-decimal-input [(value)]="fDeposit" [precision]="2" ariaLabel="Deposit" /></erp-form-field>
        <erp-form-field label="Paid by"><erp-select [options]="methods" [(value)]="fMethod" ariaLabel="Deposit paid by" /></erp-form-field>
        <erp-form-field label="Notes"><erp-input [(value)]="fNotes" ariaLabel="Notes" placeholder="Flavour, size, decoration" /></erp-form-field>
      </div>
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer class="foot">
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
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="collectOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-confirm-collect [loading]="busy()" (click)="collect()">Hand over and bill</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Cancel ' + (shown()?.doc_no ?? '')" [(visible)]="cancelOpen">
      <p class="muted">The deposit stays on the customer's account, to use on a later purchase or to pay back.</p>
      <erp-form-field label="Why" [required]="true"><erp-input [(value)]="cReason" ariaLabel="Why cancelled" /></erp-form-field>
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="cancelOpen.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" [loading]="busy()" (click)="cancel()">Cancel the order</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .err { color: var(--danger); margin: var(--sp-2) var(--sp-3); }
    .total { font-weight: 600; font-size: 18px; }
    .foot { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--sp-2); }
    .cake { font-size: 16px; font-weight: 600; }
    .grow { flex: 1; }
    .lines { display: block; margin-block: var(--sp-4); }
    .gap { margin-top: var(--sp-4); }
    h3 { margin: var(--sp-4) 0 var(--sp-2); font-size: 14px; font-weight: 600; }
    .rows { margin: 0; padding: 0; list-style: none; border-block-start: 1px solid var(--border); }
    .rows > li { padding-inline: 0; }
    .totals { display: grid; grid-template-columns: 1fr auto; gap: 6px var(--sp-4); margin-top: var(--sp-3); }
    .totals > b { text-align: end; }
    a:not([erp-button]) { color: var(--brand-500); }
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
  /** Handing over makes the sale, so it needs the right to sell too. */
  protected readonly canCollect = this.canEdit && this.auth.can('sales.quick_sale.post');
  protected readonly canPlan = this.auth.can('mfg.assembly.view');
  protected readonly canSeeInvoice = this.auth.can('sales.invoice.view');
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
  protected readonly loading = signal(false);
  protected readonly find = signal('');
  protected readonly shownRows = computed(() => {
    const q = this.find().trim().toLowerCase();
    return this.rows().filter((p) => !q || `${p.doc_no} ${p.customer_name} ${p.customer_phone}`.toLowerCase().includes(q));
  });
  protected readonly totals = computed(() => preorderTotals(this.rows(), nowLocal()));
  protected readonly detailOpen = signal(false);
  protected readonly facts = computed<[string, string][]>(() => {
    const p = this.shown();
    if (!p) return [];
    const f: [string, string][] = [
      ['Customer', p.customer_name],
      ['Phone', ltr(p.customer_phone) || '—'],
      ['Pickup', this.when(p.pickup_at)],
      ['Notes', p.notes || '—'],
    ];
    if (p.cancel_reason) f.push(['Why cancelled', p.cancel_reason]);
    return f;
  });
  protected readonly gridColumns: GridColumn<Preorder>[] = [
    { field: 'doc_no', header: 'No.', width: '120px' },
    { field: 'pickup_at', header: 'Pickup', width: '140px', format: (p) => this.when(p.pickup_at) },
    { field: 'customer_name', header: 'Customer' },
    { field: 'lines', header: 'Order', format: (p) => this.summary(p) },
    { field: 'total', header: 'Total', width: '110px', type: 'money' },
    { field: 'balance', header: 'To pay', width: '110px', type: 'money', format: (p) => (p.status === 'open' ? formatMoney(p.balance) : '') },
    { field: 'status', header: 'Status', width: '200px', type: 'badge', format: (p) => this.statusText(p), tone: (p) => this.tone(p) },
  ];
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
    this.loading.set(true);
    this.api.preorders(st, this.day()).subscribe({
      next: (r) => {
        this.rows.set(r);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  /** Opens from the list row at once, then reads the order again: it may have been handed over at another counter. */
  protected show(p: Preorder): void {
    this.shown.set(p);
    this.detailOpen.set(true);
    this.api.preorder(p.id).subscribe({ next: (x) => this.shown.set(x), error: (e: unknown) => this.toast.problem(toProblem(e)) });
  }

  protected tone(p: Preorder): 'warning' | 'danger' | 'success' | 'neutral' {
    if (p.status === 'open') return p.pickup_at < nowLocal() ? 'danger' : 'warning';
    return p.status === 'collected' ? 'success' : 'neutral';
  }

  protected trim(v: string): string {
    return trimZeros(v);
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
    if (p.status === 'collected') return p.invoice_no ? `Handed over, ${p.invoice_no}` : 'Handed over';
    if (p.status === 'cancelled') return 'Cancelled';
    return p.pickup_at < nowLocal() ? 'Not picked up' : 'Waiting';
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
        this.detailOpen.set(false);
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
        this.detailOpen.set(false);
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
