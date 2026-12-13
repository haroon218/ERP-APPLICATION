import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal, viewChild } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import {
  LookupApi,
  PAYMENT_METHODS,
  PartyRef,
  PaymentMethod,
  Warehouse,
  itemDetail,
  itemLabel,
  partyDetail,
  partyLabel,
  warehouseOptionsFor,
} from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { ItemLine, blankItemLine, defaultsFor, linePrecision, priceIn, reconcileLines, uomOf, uomOptions } from '../../shared/util/doc-lines';
import { addDays, dateOnly } from '../../shared/util/dates';
import { today } from '../../shared/util/load';
import { ApprovalApi, OutNote, SettleRow, approvalBody, keptValue, outNotes, overdue, settleBody, settleProblem, settleRows, stillOut } from './approval.api';
import { CREDIT_BLOCK_CODES } from './sales.api';

/** The note being settled. */
interface Settling {
  note: OutNote;
  rows: SettleRow[];
}

/**
 * On Approval (Scenario 6): a customer takes goods home to decide. The goods stay the company's stock
 * ("on approval") and nothing is owed. Settling sells what was kept on credit and puts the rest back.
 */
@Component({
  selector: 'erp-approval-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MoneyPipe,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    LineGridComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="On Approval" subtitle="A customer takes goods home to decide. Nothing is owed until they keep something.">
      @if (canPost()) {
        <button erp-button type="button" (click)="reset()">New <kbd>Alt N</kbd></button>
        <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Give on approval <kbd>Ctrl S</kbd></button>
      }
    </erp-page-header>

    @if (mastersError(); as err) {
      <erp-error-state [problem]="err" (retry)="loadMasters()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {
      <div class="doc-stack">
        @if (canPost()) {
          @if (saveError(); as p) {
            <div class="note note-danger" role="alert">
              <strong>{{ p.title }}</strong>
              @if (p.detail) {
                <span>{{ p.detail }}</span>
              }
            </div>
          }
          <erp-card title="Give goods on approval">
            <div class="doc-head">
              <erp-form-field label="Customer" [required]="true" [error]="errors()['customer_id']">
                <erp-autocomplete #customerBox [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" [invalid]="!!errors()['customer_id']" placeholder="Type the customer's name or phone" ariaLabel="Customer" />
              </erp-form-field>
              <erp-form-field label="Warehouse" [required]="true" [error]="errors()['warehouse_id']">
                <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
              </erp-form-field>
              <erp-form-field label="Date" [required]="true">
                <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
              </erp-form-field>
              <erp-form-field label="Return by" hint="The list shows it as late after this date.">
                <erp-input type="date" [(value)]="returnBy" ariaLabel="Return by" />
              </erp-form-field>
              <erp-form-field label="Note">
                <erp-input [(value)]="notes" ariaLabel="Note" />
              </erp-form-field>
            </div>
          </erp-card>

          <erp-card title="Items" [flush]="true">
            <erp-line-grid [columns]="columns" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="newRow" (lookupPicked)="onItemPicked($event)" />
            @if (errors()['lines']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }
            <div class="foot">
              <span class="muted">The price is what the customer pays for anything they keep.</span>
              <span>Value at sale price <strong>{{ giveValue() | money }}</strong></span>
            </div>
          </erp-card>
        }

        @if (settling(); as s) {
          <erp-card id="settle-card" [title]="'Settle ' + s.note.docNo + ' · ' + s.note.customer" [flush]="true">
            <table class="erp-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th class="num">With customer</th>
                  <th class="num w">Kept</th>
                  <th class="num w">Returned</th>
                  <th class="num">Still out</th>
                  <th class="num">Price</th>
                  <th class="num">Kept value</th>
                </tr>
              </thead>
              <tbody>
                @for (r of s.rows; track r.lineId; let i = $index) {
                  <tr>
                    <td>{{ r.name }}</td>
                    <td class="num">{{ r.out }}</td>
                    <td class="num"><erp-decimal-input [value]="r.kept" (valueChange)="setSettle(i, { kept: $event })" [precision]="6" [compact]="true" [ariaLabel]="'Kept ' + r.name" /></td>
                    <td class="num"><erp-decimal-input [value]="r.returned" (valueChange)="setSettle(i, { returned: $event })" [precision]="6" [compact]="true" [ariaLabel]="'Returned ' + r.name" /></td>
                    <td class="num" [class.bad]="isOver(r)">{{ still(r) }}</td>
                    <td class="num">{{ r.price | money }}</td>
                    <td class="num">{{ rowKept(r) | money }}</td>
                  </tr>
                }
              </tbody>
            </table>
            <div class="settle">
              <div class="quick">
                <button erp-button size="sm" type="button" (click)="fillAll('returned')">All came back</button>
                <button erp-button size="sm" type="button" (click)="fillAll('kept')">Kept everything</button>
              </div>
              <erp-form-field label="Date">
                <erp-input type="date" [(value)]="settleDate" ariaLabel="Settle date" />
              </erp-form-field>
              <erp-form-field label="Paid now">
                <erp-decimal-input [(value)]="paid" [precision]="2" [disabled]="!keptAny()" ariaLabel="Paid now" />
              </erp-form-field>
              <erp-form-field label="Paid by">
                <erp-select [options]="methods" [(value)]="method" [disabled]="!keptAny()" ariaLabel="Paid by" />
              </erp-form-field>
              <dl class="totals">
                <dt>Kept</dt>
                <dd>{{ kept() | money }}</dd>
                <dt class="grand">On {{ s.note.customer }}'s account</dt>
                <dd class="grand">{{ onAccount() | money }}</dd>
              </dl>
            </div>
            @if (settleError(); as p) {
              <div class="pad">
                <div class="note note-danger" role="alert">
                  <strong>{{ p.title }}</strong>
                  @if (p.detail) {
                    <span>{{ p.detail }}</span>
                  }
                  @if (canOverride() && creditBlocked()) {
                    <button erp-button size="sm" type="button" (click)="settle(true)">Settle anyway</button>
                  }
                </div>
              </div>
            } @else if (settleMsg()) {
              <p class="line-error" role="alert">{{ settleMsg() }}</p>
            }
            <div class="actions">
              <button erp-button type="button" (click)="settling.set(null)">Close</button>
              <button erp-button variant="primary" type="button" [loading]="settleSaving()" (click)="settle()">Settle</button>
            </div>
          </erp-card>
        }

        <erp-card title="Out on approval" [flush]="true">
          @if (outError(); as p) {
            <div class="pad">
              <div class="note note-danger" role="alert">
                <strong>{{ p.title }}</strong>
                <button erp-button size="sm" type="button" (click)="loadOut()">Try again</button>
              </div>
            </div>
          } @else if (outLoading() && !out().length) {
            <div class="pad"><erp-skeleton [lines]="3" height="32px" /></div>
          } @else if (!out().length) {
            <p class="muted pad">Nothing is out on approval. Goods you give show here until the customer keeps or returns them.</p>
          } @else {
            <table class="erp-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>No.</th>
                  <th>Given</th>
                  <th>Return by</th>
                  <th>Items</th>
                  <th class="num">Value</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (n of out(); track n.noteId) {
                  <tr [class.on]="settling()?.note?.noteId === n.noteId">
                    <td>{{ n.customer }}</td>
                    <td>{{ n.docNo }}</td>
                    <td>{{ day(n.docDate) }}</td>
                    <td>
                      @if (n.returnBy) {
                        {{ day(n.returnBy) }}
                        @if (late(n)) {
                          <erp-badge tone="danger">Late</erp-badge>
                        }
                      } @else {
                        <span class="muted">–</span>
                      }
                    </td>
                    <td>
                      @for (it of n.items; track it.itemId; let last = $last) {
                        <span>{{ it.qty }} × {{ it.name }}@if (!last) {, }</span>
                      }
                    </td>
                    <td class="num">{{ n.value | money }}</td>
                    <td class="num">
                      @if (canPost()) {
                        <button erp-button size="sm" type="button" [loading]="opening() === n.noteId" (click)="open(n)">Settle</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr>
                  <td colspan="5">Total out</td>
                  <td class="num">{{ outTotal() | money }}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          }
        </erp-card>
      </div>
    }
  `,
  styles: `
    .pad {
      padding: var(--sp-3);
    }
    .foot {
      display: flex;
      justify-content: space-between;
      gap: var(--sp-3);
      padding: var(--sp-3);
      border-top: 1px solid var(--border);
      font-size: 13px;
    }
    .line-error {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
    .w {
      width: 130px;
    }
    .bad {
      color: var(--danger);
    }
    tr.on td {
      background: var(--surface-2);
    }
    tfoot td {
      font-weight: 600;
    }
    .settle {
      display: grid;
      grid-template-columns: auto 160px 160px 160px minmax(0, 1fr);
      gap: var(--sp-3);
      align-items: end;
      padding: var(--sp-3);
      border-top: 1px solid var(--border);
    }
    .quick {
      display: flex;
      gap: var(--sp-2);
      align-self: center;
    }
    .totals {
      max-width: 320px;
      margin: 0 0 0 auto;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--sp-2);
      padding: 0 var(--sp-3) var(--sp-3);
    }
    @media (max-width: 1000px) {
      .settle {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
})
export class ApprovalPage {
  private readonly api = inject(ApprovalApi);
  protected readonly lookups = inject(LookupApi);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly newRow = blankItemLine;
  protected readonly methods = PAYMENT_METHODS;
  protected readonly canPost = computed(() => this.auth.can('sales.approval_note.post'));
  protected readonly canOverride = computed(() => this.auth.can('sales.credit.override_limit'));

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly ready = signal(false);
  protected readonly mastersError = signal<ProblemDetails | null>(null);

  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly docDate = signal(today());
  protected readonly returnBy = signal(addDays(today(), 7));
  protected readonly notes = signal('');
  protected readonly rows = signal<ItemLine[]>([blankItemLine()]);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  private idempotencyKey = newIdempotencyKey();
  private readonly customerBox = viewChild<AutocompleteComponent<PartyRef>>('customerBox');

  protected readonly out = signal<OutNote[]>([]);
  protected readonly outLoading = signal(false);
  protected readonly outError = signal<ProblemDetails | null>(null);

  protected readonly settling = signal<Settling | null>(null);
  protected readonly opening = signal<string | null>(null);
  protected readonly settleDate = signal(today());
  protected readonly paid = signal('');
  protected readonly method = signal<PaymentMethod | null>('cash');
  protected readonly settleSaving = signal(false);
  protected readonly settleError = signal<ProblemDetails | null>(null);
  protected readonly settleMsg = signal('');
  private settleKey = newIdempotencyKey();

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly giveValue = computed(() =>
    toFixed(sum(this.rows().filter((l) => l.item && l.qty && l.price).map((l) => dec(l.qty).times(l.price).toFixed(2))), 2),
  );
  protected readonly outTotal = computed(() => toFixed(sum(this.out().map((n) => n.value)), 2));
  protected readonly kept = computed(() => keptValue(this.settling()?.rows ?? []));
  protected readonly keptAny = computed(() => dec(this.kept()).gt(0));
  protected readonly onAccount = computed(() => {
    const k = dec(this.kept());
    const p = this.paid() ? dec(this.paid()) : dec(0);
    return toFixed(p.gt(k) ? 0 : k.minus(p), 2);
  });
  protected readonly creditBlocked = computed(() => CREDIT_BLOCK_CODES.includes(this.settleError()?.code ?? ''));

  protected readonly columns: LineColumn<ItemLine>[] = [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name, code or scan', error: (_, i) => this.errors()[`lines[${i}].item_id`] },
    { key: 'uom_id', header: 'Unit', type: 'select', width: '110px', options: (r) => uomOptions(r.item) },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '120px', precision: linePrecision, error: (_, i) => this.errors()[`lines[${i}].qty`] },
    { key: 'price', header: 'Price', type: 'decimal', width: '130px', precision: 2 },
    { key: 'value', header: 'Value', type: 'readonly', width: '130px', numeric: true, format: (r) => (r.item && r.qty && r.price ? formatMoney(dec(r.qty).times(r.price)) : '') },
    { key: 'stock', header: 'In stock', type: 'readonly', width: '110px', numeric: true, format: (r) => (r.item?.on_hand != null ? `${r.item.on_hand} ${r.item.base_uom_code}` : '') },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Give the goods on approval', handler: () => this.save() },
      { combo: 'alt+n', description: 'New approval note', handler: () => this.reset() },
    ]);
    this.loadMasters();
  }

  protected loadMasters(): void {
    this.mastersError.set(null);
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.ready.set(true);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
        this.loadOut();
        setTimeout(() => this.customerBox()?.focus());
      },
      error: (e: unknown) => {
        this.lookups.reset();
        this.mastersError.set(toProblem(e));
      },
    });
  }

  protected loadOut(): void {
    this.outLoading.set(true);
    this.outError.set(null);
    this.api.outstanding().subscribe({
      next: (rows) => {
        this.out.set(outNotes(rows));
        this.outLoading.set(false);
      },
      error: (e: unknown) => {
        this.outError.set(toProblem(e));
        this.outLoading.set(false);
      },
    });
  }

  protected day(v: string): string {
    return dateOnly(v);
  }

  protected late(n: OutNote): boolean {
    return overdue(n.returnBy, today());
  }

  protected setRows(next: ItemLine[]): void {
    const prev = this.rows();
    const repriced = next.map((l) => {
      const p = prev.find((x) => x._id === l._id);
      const uom = uomOf(l.item, l.uom_id);
      return p && l.item && uom && p.item === l.item && p.uom_id !== l.uom_id ? { ...l, price: priceIn(l.item, uom, 'sales') } : l;
    });
    this.rows.set(reconcileLines(prev, repriced, false));
  }

  protected onItemPicked(e: { index: number; key: string; option: unknown }): void {
    const row = this.rows()[e.index];
    if (!row?.item) return;
    const d = defaultsFor(row.item, 'sales');
    this.setRows(this.rows().map((l, i) => (i === e.index ? { ...l, uom_id: d.uom_id, price: d.price === '0' ? '' : d.price } : l)));
  }

  private validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    if (!this.customer()) errors['customer_id'] = 'Choose who takes the goods.';
    if (!this.warehouseId()) errors['warehouse_id'] = 'Choose the warehouse.';
    if (!this.rows().some((l) => l.item)) errors['lines'] = 'Add the items the customer takes.';
    this.rows().forEach((l, i) => {
      if (l.item && (l.qty === '' || dec(l.qty).lte(0))) errors[`lines[${i}].qty`] = 'Enter how many.';
    });
    return errors;
  }

  protected save(): void {
    if (this.saving() || !this.ready() || !this.canPost()) return;
    const errors = this.validate();
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning('Cannot give on approval yet', Object.values(errors)[0]);
      return;
    }
    const who = this.customer()!.name;
    const body = approvalBody({ customerId: this.customer()!.id, warehouseId: this.warehouseId()!, date: this.docDate(), returnBy: this.returnBy(), notes: this.notes(), lines: this.rows() });
    this.saving.set(true);
    this.api.issue(body, this.idempotencyKey).subscribe({
      next: (note) => {
        this.toast.success(`${note.doc_no}: goods out on approval`, `${who} has them until ${this.returnBy() ? dateOnly(this.returnBy()) : 'they decide'}. Nothing is owed yet.`);
        this.reset();
        this.loadOut();
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.idempotencyKey = newIdempotencyKey();
        this.saveError.set(p);
        this.errors.set(fieldErrors(p));
        this.saving.set(false);
      },
    });
  }

  protected reset(): void {
    this.idempotencyKey = newIdempotencyKey();
    this.customer.set(null);
    this.notes.set('');
    this.docDate.set(today());
    this.returnBy.set(addDays(today(), 7));
    this.rows.set([blankItemLine()]);
    this.errors.set({});
    this.saveError.set(null);
    this.saving.set(false);
    setTimeout(() => this.customerBox()?.focus());
  }

  /** Loads the note's lines (ids and per-lot quantities) for the settle card. */
  protected open(n: OutNote): void {
    this.opening.set(n.noteId);
    this.api.get(n.noteId).subscribe({
      next: (note) => {
        this.opening.set(null);
        const names = Object.fromEntries(n.items.map((i) => [i.itemId, i.name]));
        this.settling.set({ note: n, rows: settleRows(note, names) });
        this.settleKey = newIdempotencyKey();
        this.settleDate.set(today());
        this.paid.set('');
        this.settleError.set(null);
        this.settleMsg.set('');
        setTimeout(() => document.getElementById('settle-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      },
      error: (e: unknown) => {
        this.opening.set(null);
        this.toast.error('Could not open the note', toProblem(e).title);
      },
    });
  }

  protected setSettle(i: number, patch: Partial<SettleRow>): void {
    this.settling.update((s) => (s ? { ...s, rows: s.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) } : s));
    this.settleMsg.set('');
  }

  /** Everything still out was kept, or everything came back. */
  protected fillAll(side: 'kept' | 'returned'): void {
    this.settling.update((s) => (s ? { ...s, rows: s.rows.map((r) => ({ ...r, kept: side === 'kept' ? r.out : '', returned: side === 'returned' ? r.out : '' })) } : s));
  }

  protected still(r: SettleRow): string {
    return stillOut(r);
  }

  protected isOver(r: SettleRow): boolean {
    return dec(stillOut(r)).lt(0);
  }

  protected rowKept(r: SettleRow): string {
    return r.kept ? dec(r.kept).times(r.price).toFixed(2) : '0';
  }

  protected settle(override = false): void {
    const s = this.settling();
    if (!s || this.settleSaving()) return;
    const problem = settleProblem(s.rows);
    this.settleMsg.set(problem);
    this.settleError.set(null);
    if (problem) return;
    const body = settleBody(this.settleDate(), s.rows, this.paid(), this.method(), override);
    this.settleSaving.set(true);
    this.api.settle(s.note.noteId, body, this.settleKey).subscribe({
      next: (note) => {
        this.settleSaving.set(false);
        const inv = note.invoice;
        const left = note.status === 'closed' ? 'Note closed.' : 'The rest is still out.';
        if (inv) {
          const owed = dec(inv.total).minus(inv.paid_amount);
          this.toast.success(`${s.note.docNo} settled`, `Invoice ${inv.doc_no} for ${formatMoney(inv.total)}${owed.gt(0) ? `, ${formatMoney(owed)} on ${s.note.customer}'s account` : ', paid'}. ${left}`);
        } else {
          this.toast.success(`${s.note.docNo} settled`, `Everything returned is back in stock. ${left}`);
        }
        this.settling.set(null);
        this.loadOut();
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.settleKey = newIdempotencyKey();
        this.settleSaving.set(false);
        this.settleError.set(p);
      },
    });
  }
}
