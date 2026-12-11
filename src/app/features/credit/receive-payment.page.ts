import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PAYMENT_METHODS, PartyRef, PaymentMethod, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { opt } from '../../shared/util/body';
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
  allocationProblem,
  previewRows,
} from '../../shared/util/allocation';
import { dec, formatMoney, sum, toFixed, toMoneyString } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { CreditApi, ReceiptRequest } from './credit.api';

export { previewRows } from '../../shared/util/allocation';
export type { PreviewRow } from '../../shared/util/allocation';

/** Receive Payment: money from a customer clears the oldest bills first (Scenario 6). */
@Component({
  selector: 'erp-receive-payment-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [provideTranslocoScope('credit')],
  imports: [
    TranslocoPipe,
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
    <erp-page-header [title]="'credit.receive.title' | transloco" [subtitle]="'credit.receive.subtitle' | transloco">
      <button erp-button type="button" (click)="reset()">{{ 'credit.receive.new' | transloco }} <kbd>Alt N</kbd></button>
      <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">{{ 'credit.receive.save' | transloco }} <kbd>Ctrl S</kbd></button>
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
            <erp-form-field [label]="'credit.receive.customer' | transloco" [required]="true" [error]="errors()['customer_id']">
              <erp-autocomplete
                #customerBox
                [search]="lookups.searchCustomers"
                [display]="partyLabel"
                [detail]="partyDetail"
                [(selected)]="customer"
                [invalid]="!!errors()['customer_id']"
                [placeholder]="'credit.receive.customerPlaceholder' | transloco"
                [ariaLabel]="'credit.receive.customer' | transloco"
              />
            </erp-form-field>
            <erp-form-field [label]="'credit.receive.amount' | transloco" [required]="true" [error]="errors()['amount']">
              <erp-decimal-input #amountBox [(value)]="amount" [precision]="2" [invalid]="!!errors()['amount']" [ariaLabel]="'credit.receive.amount' | transloco" (enter)="save()" />
            </erp-form-field>
            <erp-form-field [label]="'credit.receive.method' | transloco" [required]="true" [error]="errors()['method']">
              <erp-select [options]="methods()" [(value)]="method" [invalid]="!!errors()['method']" [ariaLabel]="'credit.receive.method' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'credit.receive.date' | transloco" [required]="true">
              <erp-input type="date" [(value)]="docDate" [ariaLabel]="'credit.receive.date' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'credit.receive.reference' | transloco" [hint]="'credit.receive.referenceHint' | transloco">
              <erp-input [(value)]="reference" [ariaLabel]="'credit.receive.reference' | transloco" />
            </erp-form-field>
          </div>
        </erp-card>

        <erp-card [title]="'credit.receive.openBills' | transloco" [flush]="true">
          <div card-actions>
            @if (items().length) {
              <label class="chk"><input type="checkbox" [checked]="manual()" (change)="setManual($any($event.target).checked)" /> {{ 'credit.receive.chooseBills' | transloco }}</label>
            }
          </div>
          @if (!customer()) {
            <erp-empty-state icon="👤" [title]="'credit.receive.chooseCustomer' | transloco" [message]="'credit.receive.chooseCustomerText' | transloco" />
          } @else if (open.error(); as err) {
            <erp-error-state [problem]="err" (retry)="loadOpen()" />
          } @else if (open.loading()) {
            <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
          } @else if (!items().length) {
            <erp-empty-state icon="✅" [title]="'credit.receive.nothingOwed' | transloco" [message]="'credit.receive.nothingOwedText' | transloco" />
          } @else {
            <table class="erp-table">
              <thead>
                <tr>
                  <th>{{ 'credit.receive.col.bill' | transloco }}</th>
                  <th>{{ 'credit.receive.col.date' | transloco }}</th>
                  <th>{{ 'credit.receive.col.due' | transloco }}</th>
                  <th class="num">{{ 'credit.receive.col.open' | transloco }}</th>
                  <th class="num">{{ 'credit.receive.col.pays' | transloco }}</th>
                  <th class="num">{{ 'credit.receive.col.left' | transloco }}</th>
                </tr>
              </thead>
              <tbody>
                @for (r of rows(); track r.item.id) {
                  <tr [class.paid]="r.left === '0.00'">
                    <td>{{ r.item.doc_no }}</td>
                    <td>{{ r.item.doc_date }}</td>
                    <td>
                      {{ r.item.due_date }}
                      @if (r.overdueDays > 0) {
                        <erp-badge tone="danger">{{ 'credit.receive.daysLate' | transloco: { days: r.overdueDays } }}</erp-badge>
                      }
                    </td>
                    <td class="num">{{ r.item.open_amount | money }}</td>
                    <td class="num">
                      @if (manual()) {
                        <erp-decimal-input [compact]="true" [value]="manualAmount(r.item.id)" (valueChange)="setManualAmount(r.item.id, $event)" [precision]="2" [ariaLabel]="'credit.receive.payTowards' | transloco: { no: r.item.doc_no }" />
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

      <erp-card [title]="'credit.receive.result' | transloco">
        <div class="doc-stack">
          <dl class="totals">
            <dt>{{ 'credit.receive.owesNow' | transloco }}</dt>
            <dd>{{ owed() | money }}</dd>
            <dt>{{ 'credit.receive.thisPayment' | transloco }}</dt>
            <dd>{{ amount() || '0' | money }}</dd>
            <dt>{{ 'credit.receive.clears' | transloco }}</dt>
            <dd>{{ allocated() | money }}</dd>
            @if (hasAdvance()) {
              <dt>{{ 'credit.receive.advance' | transloco }}</dt>
              <dd>{{ unallocated() | money }}</dd>
            }
            <dt class="grand">{{ 'credit.receive.stillOwed' | transloco }}</dt>
            <dd class="grand">{{ remaining() | money }}</dd>
          </dl>
          @if (customer(); as c) {
            <a [routerLink]="['/credit/customers', c.id]">{{ 'credit.receive.openKhata' | transloco }}</a>
          }
          <button erp-button variant="primary" size="lg" type="button" [loading]="saving()" (click)="save()">{{ 'credit.receive.savePayment' | transloco }}</button>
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
  private readonly t = translator('credit');

  /** Optional `?party_id=` to start with a customer chosen (from the khata screen). */
  readonly party_id = input<string>('');

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;

  protected readonly methods = computed(() => {
    const t = this.t();
    return PAYMENT_METHODS.map((m) => ({ value: m.value, label: t(`common.method.${m.value}`) }));
  });
  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly amount = signal('');
  protected readonly method = signal<PaymentMethod | null>('cash');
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
    const t = this.t();
    const errors: Record<string, string> = {};
    if (!this.customer()) errors['customer_id'] = t('credit.receive.err.customer');
    if (this.amount() === '' || dec(this.amount()).lte(0)) errors['amount'] = t('credit.receive.err.amount');
    if (!this.method()) errors['method'] = t('credit.receive.err.method');
    if (this.manual()) {
      const p = allocationProblem(this.items(), this.allocations(), this.amount());
      if (p) errors['allocations'] = t(`credit.allocation.${p.code}`, { no: p.doc_no ?? '' });
    }
    return errors;
  }

  protected save(): void {
    if (this.saving()) return;
    const errors = this.validate();
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning(this.t()('credit.receive.cannotSave'), Object.values(errors)[0]);
      return;
    }
    const body: ReceiptRequest = {
      customer_id: this.customer()!.id,
      date: this.docDate(),
      method: this.method()!,
      amount: toMoneyString(this.amount()),
      reference: opt(this.reference()),
      // Without allocations the server clears the oldest bills first, as the preview shows.
      allocations: this.manual() ? this.allocations() : undefined,
    };
    this.saving.set(true);
    this.api.receive(body, this.idempotencyKey).subscribe({
      next: (res) => {
        const t = this.t();
        this.toast.success(t('credit.receive.saved', { no: res.doc_no }), t('credit.receive.nowOwes', { name: this.customer()!.name, amount: formatMoney(res.party_balance) }));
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
