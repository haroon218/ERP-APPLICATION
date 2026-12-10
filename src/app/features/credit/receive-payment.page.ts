import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, MoneyAccount, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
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
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import {
  Allocation,
  OpenItem,
  allocateOldestFirst,
  daysOverdue,
  sortOldestFirst,
  validateManualAllocation,
} from '../../shared/util/allocation';
import { dec, formatMoney, sum, toFixed, toMoneyString } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { CreditApi, ReceiptRequest } from './credit.api';

export interface PreviewRow {
  item: OpenItem;
  overdueDays: number;
  pays: string;
  left: string;
}

/** Rows of the allocation preview: each open bill with what this payment pays and what is left. */
export function previewRows(items: OpenItem[], allocations: Allocation[], onDate: string): PreviewRow[] {
  const byId = new Map(allocations.map((a) => [a.open_item_id, a.amount]));
  return sortOldestFirst(items).map((item) => {
    const pays = dec(byId.get(item.id));
    return {
      item,
      overdueDays: daysOverdue(item.due_date, onDate),
      pays: toFixed(pays, 2),
      left: toFixed(dec(item.open_amount).minus(pays), 2),
    };
  });
}

/** Receive Payment: money from a customer clears the oldest bills first (Scenario 6). */
@Component({
  selector: 'erp-receive-payment-page',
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
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Receive Payment" subtitle="Money from a customer clears the oldest bills first">
      <button erp-button type="button" (click)="reset()">New <kbd>Alt N</kbd></button>
      <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Save <kbd>Ctrl S</kbd></button>
    </erp-page-header>

    <div class="doc-split">
      <div class="doc-stack">
        @if (saveError(); as p) {
          <div class="note note-danger" role="alert">
            <strong>{{ p.title }}</strong>
            @if (p.detail) {
              <span>{{ p.detail }}</span>
            }
            @if (p.fix) {
              <span>{{ p.fix }}</span>
            }
          </div>
        }
        <erp-card>
          <div class="doc-head">
            <erp-form-field label="Customer" [required]="true" [error]="errors()['party_id']">
              <erp-autocomplete #customerBox [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" [invalid]="!!errors()['party_id']" placeholder="Type a customer name" ariaLabel="Customer" />
            </erp-form-field>
            <erp-form-field label="Amount received" [required]="true" [error]="errors()['amount']">
              <erp-decimal-input #amountBox [(value)]="amount" [precision]="2" [invalid]="!!errors()['amount']" ariaLabel="Amount received" (enter)="save()" />
            </erp-form-field>
            <erp-form-field label="Received in" [required]="true" [error]="errors()['account_id']">
              <erp-select [options]="accountOptions()" [(value)]="accountId" [invalid]="!!errors()['account_id']" ariaLabel="Received in" />
            </erp-form-field>
            <erp-form-field label="Date" [required]="true">
              <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
            </erp-form-field>
            <erp-form-field label="Reference" hint="Cheque or transfer number, if any.">
              <erp-input [(value)]="reference" ariaLabel="Reference" />
            </erp-form-field>
          </div>
        </erp-card>

        <erp-card title="Open bills" [flush]="true">
          <div card-actions>
            @if (items().length) {
              <label class="chk"><input type="checkbox" [checked]="manual()" (change)="setManual($any($event.target).checked)" /> Choose bills myself</label>
            }
          </div>
          @if (!customer()) {
            <erp-empty-state icon="👤" title="Choose a customer" message="Their unpaid bills appear here, oldest first." />
          } @else if (open.error(); as err) {
            <erp-error-state [problem]="err" (retry)="loadOpen()" />
          } @else if (open.loading()) {
            <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
          } @else if (!items().length) {
            <erp-empty-state icon="✅" title="Nothing is owed" message="A payment saved now is kept as an advance for this customer." />
          } @else {
            <table class="erp-table">
              <thead>
                <tr><th>Bill</th><th>Date</th><th>Due</th><th class="num">Open</th><th class="num">This payment pays</th><th class="num">Left</th></tr>
              </thead>
              <tbody>
                @for (r of rows(); track r.item.id) {
                  <tr [class.paid]="r.left === '0.00'">
                    <td>{{ r.item.doc_no }}</td>
                    <td>{{ r.item.doc_date }}</td>
                    <td>
                      {{ r.item.due_date }}
                      @if (r.overdueDays > 0) {
                        <erp-badge tone="danger">{{ r.overdueDays }} days late</erp-badge>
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
            </table>
            @if (errors()['allocations']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }
          }
        </erp-card>
      </div>

      <erp-card title="Result">
        <div class="doc-stack">
          <dl class="totals">
            <dt>Owes now</dt>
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
          @if (customer(); as c) {
            <a [routerLink]="['/credit/customers', c.id]">Open khata</a>
          }
          <button erp-button variant="primary" size="lg" type="button" [loading]="saving()" (click)="save()">Save payment</button>
        </div>
      </erp-card>
    </div>
  `,
  styles: `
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
export class ReceivePaymentPage {
  private readonly api = inject(CreditApi);
  protected readonly lookups = inject(LookupApi);
  private readonly toast = inject(ToastService);

  /** Optional `?party_id=` to start with a customer chosen (from the khata screen). */
  readonly party_id = input<string>('');

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;

  private readonly accounts = signal<MoneyAccount[]>([]);
  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly amount = signal('');
  protected readonly accountId = signal<string | null>(null);
  protected readonly docDate = signal(today());
  protected readonly reference = signal('');
  protected readonly manual = signal(false);
  protected readonly manualAmounts = signal<Record<string, string>>({});

  protected readonly open = loadState<OpenItem[]>();
  protected readonly items = computed(() => this.open.data() ?? []);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  private idempotencyKey = newIdempotencyKey();

  private readonly customerBox = viewChild<AutocompleteComponent<PartyRef>>('customerBox');
  private readonly amountBox = viewChild<DecimalInputComponent>('amountBox');

  protected readonly accountOptions = computed(() => this.accounts().map((a) => ({ value: a.id, label: a.name })));

  /** Allocations that will be sent: typed by the user, or the oldest-first preview. */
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
    this.lookups.moneyAccounts().subscribe({
      next: (a) => {
        this.accounts.set(a);
        if (!this.accountId()) this.accountId.set((a.find((x) => x.kind === 'cash') ?? a[0])?.id ?? null);
      },
      error: () => undefined,
    });
    effect(() => {
      const id = this.party_id();
      if (id && !this.customer()) this.api.party(id).subscribe({ next: (p) => this.customer.set(p), error: () => undefined });
    });
    effect(() => {
      this.customer();
      this.manual.set(false);
      this.manualAmounts.set({});
      this.loadOpen();
    });
    setTimeout(() => this.customerBox()?.focus());
  }

  protected loadOpen(): void {
    const c = this.customer();
    if (!c) {
      this.open.set(null);
      return;
    }
    this.open.run(this.api.openItems(c.id), () => setTimeout(() => this.amountBox()?.focus()));
  }

  /** Switching to manual starts from the oldest-first suggestion. */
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

  private validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    if (!this.customer()) errors['party_id'] = 'Choose the customer.';
    if (this.amount() === '' || dec(this.amount()).lte(0)) errors['amount'] = 'Enter the amount received.';
    if (!this.accountId()) errors['account_id'] = 'Choose where the money went.';
    if (this.manual()) {
      const msg = validateManualAllocation(this.items(), this.allocations(), this.amount());
      if (msg) errors['allocations'] = msg;
    }
    return errors;
  }

  protected save(): void {
    if (this.saving()) return;
    const errors = this.validate();
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning('Cannot save yet', Object.values(errors)[0]);
      return;
    }
    const account = this.accounts().find((a) => a.id === this.accountId())!;
    const body: ReceiptRequest = {
      party_id: this.customer()!.id,
      doc_date: this.docDate(),
      method: account.kind === 'cash' ? 'cash' : 'bank',
      account_id: account.id,
      amount: toMoneyString(this.amount()),
      reference: this.reference().trim() || undefined,
      ...(this.manual() ? { allocations: this.allocations() } : { auto_allocate: 'oldest_first' as const }),
    };
    this.saving.set(true);
    this.api.receive(body, this.idempotencyKey).subscribe({
      next: (res) => {
        this.toast.success(`Payment ${res.doc_no} saved`, `${this.customer()!.name} now owes ${formatMoney(res.balance_after)}.`);
        for (const w of res.warnings ?? []) this.toast.warning(w.message);
        this.reset();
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
    this.amount.set('');
    this.reference.set('');
    this.errors.set({});
    this.saveError.set(null);
    this.saving.set(false);
    setTimeout(() => this.customerBox()?.focus());
  }
}
