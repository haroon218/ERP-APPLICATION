import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PAYMENT_METHODS, PartyRef, PaymentMethod, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { DayPipe, MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { dec, div, formatMoney, mul, sum, toFixed, toMoneyString } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { unitCodes } from './doc-bits';
import { BillGrnRequest, Grn, GrnLine, Order, PurchaseApi } from './purchase.api';

export interface BillRow {
  grn_id: string;
  line: GrnLine;
  item_name: string;
  uom_id: string;
  /** Can be billed, in the unit the goods were received in. */
  open: string;
  qty: string;
  /** Order price, and the price typed from the vendor's bill. */
  order_price: string;
  price: string;
}

/** Bill rows of a receipt: each line with what can still be billed (not billed, checked and not rejected), at the order price. */
export function billRows(grn: Grn, order: Order | null): BillRow[] {
  const byLine = new Map((order?.lines ?? []).map((l) => [l.id, l]));
  return (grn.lines ?? [])
    .map((line) => {
      const ol = byLine.get(line.po_line_id);
      // entered_qty is in the receipt unit, the others in the base unit.
      const ratio = dec(line.qty).gt(0) ? div(line.entered_qty, line.qty) : dec(1);
      const left = dec(line.qty).minus(sum([line.qty_billed, line.qty_rejected || '0', line.qty_pending || '0']));
      const open = left.gt(0) ? trimZeros(toFixed(mul(left, ratio), 6)) : '0';
      const price = ol ? trimZeros(ol.unit_price) : '';
      return { grn_id: grn.id, line, item_name: line.item_name || ol?.item_name || '', uom_id: ol?.entered_uom_id ?? '', open, qty: open, order_price: price, price };
    })
    .filter((r) => dec(r.open).gt(0));
}

export interface BillForm {
  docDate: string;
  dueDate: string;
  vendorRef: string;
  rows: BillRow[];
  acceptVariance: boolean;
  paidNow: string;
  method: PaymentMethod;
}

/** POST /purchase/vendor-bills/from-grns body. Only a price that differs from the order's is sent. */
export function billBody(f: BillForm): BillGrnRequest {
  const rows = f.rows.filter((r) => dec(r.qty || '0').gt(0));
  return {
    doc_date: f.docDate,
    due_date: opt(f.dueDate),
    vendor_ref: opt(f.vendorRef),
    grn_ids: [...new Set(rows.map((r) => r.grn_id))],
    lines: rows.map((r) => ({
      grn_line_id: r.line.id,
      entered_qty: r.qty,
      unit_price: r.price === '' || dec(r.price).eq(dec(r.order_price || '0')) ? undefined : toMoneyString(r.price),
    })),
    prices_include_tax: false,
    accept_variance: f.acceptVariance || undefined,
    payment: dec(f.paidNow || '0').gt(0) ? { method: f.method, amount: toMoneyString(f.paidNow) } : undefined,
  };
}

interface OpenReceipt {
  grn: Grn;
  rows: BillRow[];
}

/** New vendor bill for goods already received: one bill may cover several receipts of the vendor. */
@Component({
  selector: 'erp-bill-new-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DayPipe,
    MoneyPipe,
    QtyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="New vendor bill" subtitle="For goods already received. One bill can cover several receipts." back="/purchase/bills" backLabel="Vendor bills">
      @if (canQuick) {<a erp-button routerLink="/purchase/quick">Quick purchase</a>}
    </erp-page-header>
    <div class="doc-split">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        @if (variance()) {
          <label class="note note-warning chk">
            <input type="checkbox" data-accept-variance [disabled]="!canOverride" [checked]="acceptVariance()" (change)="acceptVariance.set($any($event.target).checked)" />
            {{ canOverride ? 'The bill differs from the order price. Accept the difference and save it anyway.' : 'The bill differs from the order price. Someone allowed to accept differences must save it.' }}
          </label>
        }
        <erp-card>
          <div class="doc-head">
            <erp-form-field label="Vendor" [required]="true" [error]="errors()['vendor_id']">
              <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" [invalid]="!!errors()['vendor_id']" placeholder="Type a vendor name" ariaLabel="Vendor" />
            </erp-form-field>
            <erp-form-field label="Vendor bill number"><erp-input [(value)]="vendorRef" placeholder="From the vendor's paper" ariaLabel="Vendor bill number" /></erp-form-field>
            <erp-form-field label="Bill date" [required]="true" [error]="errors()['doc_date']"><erp-input type="date" [(value)]="docDate" ariaLabel="Bill date" /></erp-form-field>
            <erp-form-field label="Pay by" [error]="errors()['due_date']"><erp-input type="date" [(value)]="dueDate" ariaLabel="Due date" /></erp-form-field>
          </div>
        </erp-card>

        @if (open.error(); as err) {
          <erp-error-state [problem]="err" (retry)="loadOpen()" />
        } @else if (open.loading()) {
          <erp-card><erp-skeleton [lines]="5" height="28px" /></erp-card>
        } @else if (!vendor()) {
          <erp-card><erp-empty-state title="Choose the vendor" message="Their receipts that are not billed yet show here." /></erp-card>
        } @else if (!receipts().length) {
          <erp-card>
            <erp-empty-state title="Nothing to bill" message="Every receipt of this vendor is billed. For goods bought without an order use Quick purchase." />
          </erp-card>
        } @else {
          <erp-card title="Receipts on this bill" [flush]="true">
            <ul class="rows picks">
              @for (r of receipts(); track r.grn.id) {
                <li>
                  <label>
                    <input type="checkbox" [attr.data-pick-grn]="r.grn.doc_no" [checked]="picked().has(r.grn.id)" (change)="pick(r.grn.id, $any($event.target).checked)" />
                    <b>{{ r.grn.doc_no }}</b>
                    <span class="muted">{{ r.grn.doc_date | day }}, order {{ r.grn.purchase_order_no }}</span>
                  </label>
                  <span>{{ value(r.rows) | money }}</span>
                </li>
              }
            </ul>
          </erp-card>
          @if (rows().length) {
            <erp-card title="Items" subtitle="Change a quantity or price when the vendor's bill says something else" [flush]="true">
              <div class="scroll">
                <table class="erp-table">
                  <thead>
                    <tr><th>Item</th><th class="num">Not billed</th><th class="num">Bill quantity</th><th class="num">Bill price</th><th class="num">Amount</th></tr>
                  </thead>
                  <tbody>
                    @for (r of rows(); track r.line.id) {
                      <tr>
                        <td>{{ r.item_name }}</td>
                        <td class="num">{{ r.open | qty }} {{ codes()[r.uom_id] }}</td>
                        <td class="cell"><erp-decimal-input [compact]="true" [value]="r.qty" (valueChange)="set(r.line.id, 'qty', $event)" [precision]="6" [invalid]="tooMuch(r)" [ariaLabel]="'Bill quantity, ' + r.item_name" /></td>
                        <td class="cell"><erp-decimal-input [compact]="true" [value]="r.price" (valueChange)="set(r.line.id, 'price', $event)" [precision]="4" [ariaLabel]="'Bill price, ' + r.item_name" /></td>
                        <td class="num">{{ amount(r) | money }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </erp-card>
          }
        }
        @if (errors()['lines']; as msg) {<p class="err" role="alert">{{ msg }}</p>}
      </div>

      <erp-card title="Total">
        <div class="doc-stack">
          <dl class="totals">
            <dt>Receipts</dt><dd>{{ picked().size }}</dd>
            <dt class="grand">Before tax</dt><dd class="grand" data-bill-total>{{ total() | money: 2 : ctx.currency() }}</dd>
          </dl>
          <p class="muted small">Tax and charges set on the items are added when it is saved.</p>
          <erp-form-field label="Paid now" hint="Leave empty to pay later"><erp-decimal-input [(value)]="paidNow" [precision]="2" ariaLabel="Paid now" /></erp-form-field>
          @if (paying()) {
            <erp-form-field label="Paid by"><erp-select [options]="methods" [(value)]="method" ariaLabel="Paid by" /></erp-form-field>
          }
          <button erp-button variant="primary" size="lg" type="button" data-save-bill [loading]="submit.saving()" (click)="save()">Save bill <kbd>Ctrl S</kbd></button>
          <a erp-button routerLink="/purchase/bills">Cancel</a>
        </div>
      </erp-card>
    </div>
  `,
  styles: `
    .chk,
    .picks label {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-2);
      align-items: center;
    }
    .picks li {
      justify-content: space-between;
    }
    .picks label {
      min-height: 36px;
      cursor: pointer;
    }
    .cell {
      width: 150px;
      min-width: 120px;
    }
    .scroll {
      overflow-x: auto;
    }
    .small {
      margin: 0;
      font-size: 13px;
    }
    .err {
      margin: 0;
      color: var(--danger);
    }
  `,
})
export class BillNewPage {
  private readonly api = inject(PurchaseApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);

  /** ?grn= the receipt to start with. */
  readonly grn = input<string>('');

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly methods = PAYMENT_METHODS;
  protected readonly canQuick = this.auth.can('purchase.quick_purchase.create');
  protected readonly canOverride = this.auth.can('purchase.bill.override_match');
  protected readonly codes = unitCodes();
  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;

  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly vendorRef = signal('');
  protected readonly docDate = signal(today());
  protected readonly dueDate = signal('');
  protected readonly paidNow = signal('');
  protected readonly method = signal<PaymentMethod | null>('cash');
  protected readonly acceptVariance = signal(false);
  protected readonly variance = signal(false);

  protected readonly open = loadState<OpenReceipt[]>();
  protected readonly receipts = computed(() => this.open.data() ?? []);
  protected readonly picked = signal<ReadonlySet<string>>(new Set());
  private readonly edits = signal<Record<string, { qty?: string; price?: string }>>({});
  protected readonly rows = computed(() =>
    this.receipts()
      .filter((r) => this.picked().has(r.grn.id))
      .flatMap((r) => r.rows)
      .map((r) => ({ ...r, ...this.edits()[r.line.id] })),
  );
  protected readonly total = computed(() => this.value(this.rows()));
  protected readonly paying = computed(() => dec(this.paidNow() || '0').gt(0));

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save the bill', handler: () => this.save() }]);
    effect(() => {
      const id = this.grn();
      if (!id) return;
      this.api.grn(id).pipe(switchMap((g) => this.lookups.party(g.vendor_id))).subscribe({ next: (p) => this.vendor.set(p), error: () => undefined });
    });
    effect(() => {
      this.vendor();
      untracked(() => this.loadOpen());
    });
  }

  protected loadOpen(): void {
    const v = this.vendor();
    this.picked.set(new Set());
    this.edits.set({});
    this.variance.set(false);
    this.submit.reset();
    if (!v) return this.open.set(null);
    this.open.run(
      // The accepted part of a receipt can be billed while the rest still waits for its check.
      forkJoin(['posted', 'qc_pending'].map((status) => this.api.grns({ vendor_id: v.id, status }))).pipe(
        map((pages) => ({ data: pages.flatMap((p) => p.data.slice(0, 40)) })),
        // The list says nothing about billing, so each receipt is read. ponytail: the newest 40 (and the one asked for).
        map((p) => [...new Set([this.grn(), ...p.data.map((g) => g.id)].filter(Boolean))]),
        switchMap((ids) => (ids.length ? forkJoin(ids.map((id) => this.api.grn(id))) : of([]))),
        map((grns) => grns.filter((g) => g.vendor_id === v.id && billRows(g, null).length > 0)),
        switchMap((grns) => {
          const orders = [...new Set(grns.map((g) => g.purchase_order_id))];
          if (!orders.length) return of([]);
          return forkJoin(orders.map((id) => this.api.order(id).pipe(catchError(() => of(null))))).pipe(
            map((list) => grns.map((grn) => ({ grn, rows: billRows(grn, list.find((o) => o?.id === grn.purchase_order_id) ?? null) }))),
          );
        }),
      ),
      (list) => {
        const first = this.grn();
        this.picked.set(new Set(list.filter((r) => (first ? r.grn.id === first : list.length === 1)).map((r) => r.grn.id)));
      },
    );
  }

  protected pick(id: string, on: boolean): void {
    this.picked.update((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  protected set(line: string, key: 'qty' | 'price', value: string): void {
    this.edits.update((e) => ({ ...e, [line]: { ...e[line], [key]: value } }));
  }

  protected amount(r: BillRow): string {
    return toFixed(mul(r.qty || '0', r.price || '0'), 2);
  }

  protected value(rows: BillRow[]): string {
    return toFixed(sum(rows.map((r) => this.amount(r))), 2);
  }

  protected tooMuch(r: BillRow): boolean {
    return dec(r.qty || '0').gt(dec(r.open));
  }

  protected save(): void {
    const errors: Record<string, string> = {};
    if (!this.vendor()) errors['vendor_id'] = 'Choose the vendor.';
    if (!this.docDate()) errors['doc_date'] = 'Enter the bill date.';
    if (this.dueDate() && this.dueDate() < this.docDate()) errors['due_date'] = 'This is before the bill date.';
    if (!this.rows().some((r) => dec(r.qty || '0').gt(0))) errors['lines'] = 'Tick the receipts this bill is for.';
    const over = this.rows().find((r) => this.tooMuch(r));
    if (over) errors['lines'] = `${over.item_name}: only ${over.open} can be billed.`;
    if (!this.submit.check(errors)) {
      this.toast.warning('Cannot save yet', Object.values(errors)[0]);
      return;
    }
    const body = billBody({
      docDate: this.docDate(),
      dueDate: this.dueDate(),
      vendorRef: this.vendorRef(),
      rows: this.rows(),
      acceptVariance: this.acceptVariance(),
      paidNow: this.paidNow(),
      method: this.method() ?? 'cash',
    });
    this.submit.run(
      (key) => this.api.billGrns(body, key),
      (res) => {
        this.toast.success(`Bill ${res.doc_no} saved`, dec(res.open_amount).gt(0) ? `${formatMoney(res.open_amount)} to pay.` : 'Paid in full.');
        void this.router.navigate(['/purchase/bills', res.id]);
      },
      (p) => {
        if (p.code === 'match_out_of_tolerance') this.variance.set(true);
      },
    );
  }
}
