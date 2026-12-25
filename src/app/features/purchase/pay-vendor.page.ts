import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PAYMENT_METHODS, PartyRef, PaymentMethod, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { PrintService } from '../../shared/data/print.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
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
import { Allocation, OpenItem, allocateOldestFirst, previewRows, validateManualAllocation } from '../../shared/util/allocation';
import { opt } from '../../shared/util/body';
import { dateOnly } from '../../shared/util/dates';
import { dec, formatMoney, sum, toFixed, toMoneyString } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { Payable, PayVendorRequest, PurchaseApi } from './purchase.api';

/** A payable as an open item for the shared allocation helpers. */
export function payableToOpenItem(p: Payable): OpenItem {
  return {
    id: p.open_item_id,
    doc_no: p.doc_no,
    doc_date: dateOnly(p.doc_date),
    due_date: dateOnly(p.due_date) || dateOnly(p.doc_date),
    amount: p.amount,
    open_amount: p.open_amount,
  };
}

export interface PayVendorForm {
  vendorId: string;
  docDate: string;
  method: PaymentMethod;
  amount: string;
  reference: string;
  notes: string;
  /** Only when the user chose the bills; left out the server pays the oldest bills first. */
  allocations?: Allocation[];
}

/** POST /purchase/vendor-payments body (PayVendorInput + doc_date). */
export function payVendorBody(f: PayVendorForm): PayVendorRequest {
  return {
    vendor_id: f.vendorId,
    doc_date: f.docDate,
    method: f.method,
    amount: toMoneyString(f.amount),
    reference: opt(f.reference),
    notes: opt(f.notes),
    allocations: f.allocations?.length ? f.allocations : undefined,
  };
}

/** Pay Vendor: money to a vendor clears their oldest bills first. */
@Component({
  selector: 'erp-pay-vendor-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    AutocompleteComponent,
    BadgeComponent,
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
    <erp-page-header title="Pay a vendor" subtitle="Money to a vendor clears their oldest bills first">
      <a erp-button routerLink="/purchase/payables">Payables</a>
      <button erp-button type="button" (click)="reset()">Clear <kbd>Alt N</kbd></button>
    </erp-page-header>

    <div class="doc-split">
      <div class="doc-stack">
        @if (paid(); as r) {
          <div class="note note-info saved" data-saved-payment role="status">
            <strong>{{ r.doc_no }} saved</strong>
            <span>{{ r.amount | money }} paid to {{ r.name }}. {{ r.left }}</span>
            <button erp-button size="sm" type="button" [loading]="printer.busy()" (click)="printer.print('acct.payment', r.id)">Print</button>
          </div>
        }
        <erp-problem-note [problem]="submit.problem()" />
        <erp-card>
          <div class="doc-head">
            <erp-form-field label="Vendor" [required]="true" [error]="submit.errors()['vendor_id']">
              <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" [invalid]="!!submit.errors()['vendor_id']" placeholder="Type a vendor name" ariaLabel="Vendor" />
            </erp-form-field>
            <erp-form-field label="Amount paid" [required]="true" [error]="submit.errors()['amount']">
              <erp-decimal-input [(value)]="amount" [precision]="2" [invalid]="!!submit.errors()['amount']" ariaLabel="Amount paid" (enter)="save()" />
              @if (owed() !== '0.00') {<button class="all" type="button" data-pay-all (click)="amount.set(owed())">Pay all, {{ owed() | money }}</button>}
            </erp-form-field>
            <erp-form-field label="Paid by" [required]="true" [error]="submit.errors()['method']">
              <erp-select [options]="methods" [(value)]="method" ariaLabel="Paid by" />
            </erp-form-field>
            <erp-form-field label="Date" [required]="true" [error]="submit.errors()['doc_date']">
              <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
            </erp-form-field>
            <erp-form-field label="Reference">
              <erp-input [(value)]="reference" placeholder="Cheque or transfer number" ariaLabel="Reference" />
            </erp-form-field>
            <erp-form-field label="Notes">
              <erp-input [(value)]="notes" ariaLabel="Notes" />
            </erp-form-field>
          </div>
        </erp-card>

        <erp-card title="Unpaid bills" [flush]="true">
          <div card-actions>
            @if (items().length && canAllocate) {
              <label class="chk"><input type="checkbox" [checked]="manual()" (change)="setManual($any($event.target).checked)" /> Choose bills myself</label>
            }
          </div>
          @if (!vendor()) {
            <erp-empty-state title="Choose a vendor" message="Their unpaid bills appear here, oldest first." />
          } @else if (open.error(); as err) {
            <erp-error-state [problem]="err" (retry)="loadOpen()" />
          } @else if (open.loading()) {
            <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
          } @else if (!items().length) {
            <erp-empty-state title="Nothing is owed" message="A payment saved now is kept as an advance to this vendor." />
          } @else {
            <div class="scroll"><table class="erp-table">
              <thead>
                <tr><th>Bill</th><th>Date</th><th>Due</th><th class="num">Open</th><th class="num">This payment pays</th><th class="num">Left</th></tr>
              </thead>
              <tbody>
                @for (r of rows(); track r.item.id) {
                  <tr [class.paid]="r.left === '0.00'">
                    <td><b>{{ r.item.doc_no }}</b></td>
                    <td>{{ r.item.doc_date }}</td>
                    <td>
                      {{ r.item.due_date }}
                      @if (r.overdueDays > 0) {
                        <erp-badge tone="danger">{{ r.overdueDays }} {{ r.overdueDays === 1 ? "day" : "days" }} late</erp-badge>
                      }
                    </td>
                    <td class="num">{{ r.item.open_amount | money }}</td>
                    <td class="num">
                      @if (manual()) {
                        <erp-decimal-input [compact]="true" [value]="manualAmount(r.item.id)" (valueChange)="setManualAmount(r.item.id, $event)" [precision]="2" [ariaLabel]="'Pay towards ' + r.item.doc_no" />
                      } @else {
                        {{ r.pays | money }}
                      }
                    </td>
                    <td class="num">{{ r.left | money }}</td>
                  </tr>
                }
              </tbody>
            </table></div>
            @if (submit.errors()['allocations']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }
          }
        </erp-card>
      </div>

      <erp-card title="After this payment">
        <div class="doc-stack">
          <dl class="totals">
            <dt>We owe now</dt>
            <dd>{{ owed() | money }}</dd>
            <dt>This payment</dt>
            <dd>{{ amount() || '0' | money }}</dd>
            <dt>Clears bills</dt>
            <dd>{{ allocated() | money }}</dd>
            @if (hasAdvance()) {
              <dt>Kept as advance</dt>
              <dd>{{ unallocated() | money }}</dd>
            }
            <dt class="grand">Still owed after</dt>
            <dd class="grand">{{ remaining() | money }}</dd>
          </dl>
          <button erp-button variant="primary" size="lg" type="button" [loading]="submit.saving()" data-save-payment (click)="save()">Save payment <kbd>Ctrl S</kbd></button>
        </div>
      </erp-card>
    </div>
  `,
  styles: `
    .saved {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-2) var(--sp-3);
      align-items: center;
    }
    .all {
      display: block;
      text-align: start;
      margin-block-start: 4px;
      padding: 0;
      border: 0;
      background: none;
      color: var(--brand-500);
      font: inherit;
      font-size: 13px;
      cursor: pointer;
    }
    .scroll {
      overflow-x: auto;
    }
    .pad {
      padding: var(--sp-4);
    }
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
    }
    tr.paid td {
      color: var(--text-muted);
    }
    .line-error {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class PayVendorPage {
  private readonly api = inject(PurchaseApi);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);

  /** Optional `?vendor_id=` (from a bill or the payables list). */
  readonly vendor_id = input<string>('');

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly methods = PAYMENT_METHODS;
  /** Choosing bills by hand needs acct.payment.allocate on top of acct.payment.create. */
  protected readonly canAllocate = inject(AuthStore).can('acct.payment.allocate');

  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly amount = signal('');
  protected readonly method = signal<PaymentMethod | null>('cash');
  protected readonly docDate = signal(today());
  protected readonly reference = signal('');
  protected readonly notes = signal('');
  protected readonly manual = signal(false);
  protected readonly manualAmounts = signal<Record<string, string>>({});
  protected readonly submit = submitState();
  protected readonly printer = inject(PrintService);
  /** The payment just saved, shown above the next one. */
  protected readonly paid = signal<{ id: string; doc_no: string; name: string; amount: string; left: string } | null>(null);

  protected readonly open = loadState<OpenItem[]>();
  protected readonly items = computed(() => this.open.data() ?? []);
  protected readonly allocations = computed<Allocation[]>(() => {
    if (!this.manual()) return allocateOldestFirst(this.items(), this.amount()).allocations;
    return Object.entries(this.manualAmounts())
      .filter(([, v]) => v !== '' && dec(v).gt(0))
      .map(([open_item_id, v]) => ({ open_item_id, amount: toMoneyString(v) }));
  });
  protected readonly rows = computed(() => previewRows(this.items(), this.allocations(), this.docDate()));
  protected readonly owed = computed(() => toFixed(sum(this.items().map((i) => i.open_amount)), 2));
  protected readonly allocated = computed(() => toFixed(sum(this.allocations().map((a) => a.amount)), 2));
  protected readonly unallocated = computed(() => {
    const rest = dec(this.amount()).minus(dec(this.allocated()));
    return toFixed(rest.gt(0) ? rest : 0, 2);
  });
  protected readonly hasAdvance = computed(() => dec(this.unallocated()).gt(0));
  protected readonly remaining = computed(() => toFixed(dec(this.owed()).minus(dec(this.allocated())), 2));

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Save the payment', handler: () => this.save() },
      { combo: 'alt+n', description: 'New payment', handler: () => this.reset() },
    ]);
    effect(() => {
      const id = this.vendor_id();
      if (id && !this.vendor()) this.lookups.party(id).subscribe({ next: (p) => this.vendor.set(p), error: () => undefined });
    });
    effect(() => {
      this.vendor();
      this.manual.set(false);
      this.manualAmounts.set({});
      this.loadOpen();
    });
  }

  protected loadOpen(): void {
    const v = this.vendor();
    if (!v) {
      this.open.set(null);
      return;
    }
    this.open.run(this.api.payables(v.id, '', false).pipe(map((list) => list.map(payableToOpenItem))));
  }

  protected setManual(on: boolean): void {
    if (on) {
      const start: Record<string, string> = {};
      for (const a of allocateOldestFirst(this.items(), this.amount()).allocations) start[a.open_item_id] = toFixed(a.amount, 2);
      this.manualAmounts.set(start);
    }
    this.manual.set(on);
  }

  protected manualAmount(id: string): string {
    return this.manualAmounts()[id] ?? '';
  }

  protected setManualAmount(id: string, value: string): void {
    this.manualAmounts.update((m) => ({ ...m, [id]: value }));
  }

  protected save(): void {
    const errors: Record<string, string> = {};
    if (!this.vendor()) errors['vendor_id'] = 'Choose the vendor.';
    if (this.amount() === '' || dec(this.amount()).lte(0)) errors['amount'] = 'Enter the amount paid.';
    if (!this.method()) errors['method'] = 'Choose how the money was paid.';
    if (!this.docDate()) errors['doc_date'] = 'Enter the date.';
    if (this.manual()) {
      const msg = validateManualAllocation(this.items(), this.allocations(), this.amount());
      if (msg) errors['allocations'] = msg;
    }
    if (!this.submit.check(errors)) {
      this.toast.warning('Cannot save yet', Object.values(errors)[0]);
      return;
    }
    const vendor = this.vendor()!;
    const body = payVendorBody({
      vendorId: vendor.id,
      docDate: this.docDate(),
      method: this.method()!,
      amount: this.amount(),
      reference: this.reference(),
      notes: this.notes(),
      allocations: this.manual() ? this.allocations() : undefined,
    });
    this.submit.run(
      (key) => this.api.payVendor(body, key),
      (res) => {
        this.toast.success(`Payment ${res.doc_no} saved`, `${vendor.name}: balance now ${formatMoney(res.party_balance)}.`);
        this.reset();
        this.paid.set({
          id: res.id,
          doc_no: res.doc_no,
          name: vendor.name,
          amount: body.amount,
          left: dec(res.party_balance).gt(0) ? `${formatMoney(res.party_balance)} is still owed.` : 'Nothing is owed now.',
        });
      },
    );
  }

  protected reset(): void {
    this.paid.set(null);
    this.submit.reset();
    this.vendor.set(null);
    this.amount.set('');
    this.reference.set('');
    this.notes.set('');
  }
}
