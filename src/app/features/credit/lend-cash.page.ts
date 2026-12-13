import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';
import { dateOnly } from '../../shared/util/dates';
import { today } from '../../shared/util/load';
import { LoanFrequency, LoanResult, LoanSummary, LoansApi, defaultFirstDue, loanBody, loanSchedule } from './loans.api';

/**
 * Lend Cash (Scenario 7): money given to a customer as a loan. It is kept apart from what they owe for
 * goods, is paid back through Receive Payment ("Loan repayment") and never shows as income.
 */
@Component({
  selector: 'erp-lend-cash-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Lend Cash" subtitle="Money lent to a customer is not a sale. It is kept apart from their bills and never counts as income.">
      <button erp-button type="button" (click)="reset()">New <kbd>Alt N</kbd></button>
      <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Lend <kbd>Ctrl S</kbd></button>
    </erp-page-header>

    <div class="doc-split">
      <div class="doc-stack">
        @if (saveError(); as p) {
          <div class="note note-danger" role="alert">
            <strong>{{ p.title }}</strong>
            @if (p.detail) {
              <span>{{ p.detail }}</span>
            }
          </div>
        }
        <erp-card>
          <div class="doc-head">
            <erp-form-field label="Customer" [required]="true" [error]="errors()['party_id']">
              <erp-autocomplete #customerBox [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" [invalid]="!!errors()['party_id']" placeholder="Type the customer's name or phone" ariaLabel="Customer" />
            </erp-form-field>
            <erp-form-field label="Amount" [required]="true" [error]="errors()['principal']">
              <erp-decimal-input [(value)]="amount" [precision]="2" [invalid]="!!errors()['principal']" ariaLabel="Amount" />
            </erp-form-field>
            <erp-form-field label="Paid from" [required]="true">
              <erp-select [options]="sources" [(value)]="method" ariaLabel="Paid from" />
            </erp-form-field>
            <erp-form-field label="Date" [required]="true">
              <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
            </erp-form-field>
            <erp-form-field label="Paid back in" hint="Number of equal installments." [error]="errors()['installments']">
              <erp-decimal-input [(value)]="installments" [precision]="0" [invalid]="!!errors()['installments']" ariaLabel="Installments" />
            </erp-form-field>
            <erp-form-field label="One installment every">
              <erp-select [options]="frequencies" [(value)]="frequency" ariaLabel="Installment every" />
            </erp-form-field>
            <erp-form-field label="First installment due" [error]="errors()['first_due']">
              <erp-input type="date" [(value)]="firstDue" ariaLabel="First installment due" />
            </erp-form-field>
            <erp-form-field label="Note">
              <erp-input [(value)]="notes" ariaLabel="Note" />
            </erp-form-field>
          </div>
        </erp-card>

        <erp-card [title]="saved() ? 'Repayment plan of ' + saved()!.doc_no : 'Repayment plan'" [flush]="true">
          @if (plan().length) {
            <table class="erp-table">
              <thead>
                <tr>
                  <th>Installment</th>
                  <th>Due</th>
                  <th class="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                @for (p of plan(); track p.no) {
                  <tr>
                    <td>{{ p.no }} of {{ plan().length }}</td>
                    <td>{{ p.due }}</td>
                    <td class="num">{{ p.amount | money }}</td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <p class="muted pad">Enter the amount to see when each installment is due.</p>
          }
        </erp-card>

        @if (canSeeSummary()) {
          <erp-card title="Money lent and recovered" [flush]="true">
            @if (summaryLoading() && !summary()) {
              <div class="pad"><erp-skeleton [lines]="3" height="28px" /></div>
            } @else if (summaryError(); as p) {
              <div class="pad">
                <div class="note note-danger" role="alert">
                  <strong>{{ p.title }}</strong>
                  <button erp-button size="sm" type="button" (click)="loadSummary()">Try again</button>
                </div>
              </div>
            } @else if (!summary()?.rows?.length) {
              <p class="muted pad">No money has been lent yet.</p>
            } @else {
              <table class="erp-table">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th class="num">Lent</th>
                    <th class="num">Recovered</th>
                    <th class="num">Outstanding</th>
                    <th class="num">Overdue</th>
                  </tr>
                </thead>
                <tbody>
                  @for (r of summary()!.rows; track r.party_id) {
                    <tr>
                      <td><a [routerLink]="['/credit/customers', r.party_id]">{{ r.party_name }}</a></td>
                      <td class="num">{{ r.lent | money }}</td>
                      <td class="num">{{ r.recovered | money }}</td>
                      <td class="num">{{ r.outstanding | money }}</td>
                      <td class="num" [class.bad]="isOverdue(r.overdue)">{{ r.overdue | money }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td class="num">{{ summary()!.lent | money }}</td>
                    <td class="num">{{ summary()!.recovered | money }}</td>
                    <td class="num">{{ summary()!.outstanding | money }}</td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            }
          </erp-card>
        }
      </div>

      <erp-card title="Summary">
        <div class="doc-stack">
          <dl class="totals">
            <dt>Lent</dt>
            <dd>{{ amount() || '0' | money }}</dd>
            <dt>Paid from</dt>
            <dd>{{ method() === 'bank' ? 'Bank' : 'Cash' }}</dd>
            <dt>Installments</dt>
            <dd>{{ plan().length || '–' }}</dd>
            @if (plan().length) {
              <dt>Last due</dt>
              <dd>{{ plan()[plan().length - 1].due }}</dd>
            }
          </dl>
          <p class="muted small">The customer pays it back from Receive Payment, choosing "Loan repayment".</p>
          <button erp-button variant="primary" size="lg" type="button" [loading]="saving()" (click)="save()">Lend</button>
        </div>
      </erp-card>
    </div>
  `,
  styles: `
    .pad {
      padding: var(--sp-3);
    }
    .small {
      margin: 0;
      font-size: 12px;
    }
    .bad {
      color: var(--danger);
    }
    tfoot td {
      font-weight: 600;
    }
  `,
})
export class LendCashPage {
  private readonly api = inject(LoansApi);
  protected readonly lookups = inject(LookupApi);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly sources = [
    { value: 'cash' as const, label: 'Cash' },
    { value: 'bank' as const, label: 'Bank' },
  ];
  protected readonly frequencies = [
    { value: 'monthly' as LoanFrequency, label: 'Month' },
    { value: 'weekly' as LoanFrequency, label: 'Week' },
  ];
  protected readonly canSeeSummary = computed(() => this.auth.can('reports.credit.view'));

  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly amount = signal('');
  protected readonly method = signal<'cash' | 'bank' | null>('cash');
  protected readonly docDate = signal(today());
  protected readonly installments = signal('1');
  protected readonly frequency = signal<LoanFrequency | null>('monthly');
  protected readonly firstDue = signal(defaultFirstDue(today(), 'monthly'));
  protected readonly notes = signal('');

  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly done = signal<LoanResult | null>(null);
  private idempotencyKey = newIdempotencyKey();
  private readonly customerBox = viewChild<AutocompleteComponent<PartyRef>>('customerBox');

  protected readonly summary = signal<LoanSummary | null>(null);
  protected readonly summaryLoading = signal(false);
  protected readonly summaryError = signal<ProblemDetails | null>(null);

  /** The loan just saved, until a new amount is typed. */
  protected readonly saved = computed(() => (this.amount() === '' ? this.done() : null));

  /** The plan as saved, or the preview of what will be saved. */
  protected readonly plan = computed(() => {
    const d = this.saved();
    if (d) return d.schedule.map((s) => ({ no: s.installment_no, due: dateOnly(s.due_date), amount: s.amount }));
    return loanSchedule(this.amount(), parseInt(this.installments(), 10), this.frequency() ?? 'monthly', this.firstDue());
  });

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Lend the money', handler: () => this.save() },
      { combo: 'alt+n', description: 'New loan', handler: () => this.reset() },
    ]);
    // A new date or frequency moves the first due date to one period after the loan.
    effect(() => {
      const date = this.docDate();
      const freq = this.frequency() ?? 'monthly';
      untracked(() => this.firstDue.set(defaultFirstDue(date, freq)));
    });
    this.loadSummary();
    setTimeout(() => this.customerBox()?.focus());
  }

  protected loadSummary(): void {
    if (!this.canSeeSummary()) return;
    this.summaryLoading.set(true);
    this.summaryError.set(null);
    this.api.summary().subscribe({
      next: (s) => {
        this.summary.set(s);
        this.summaryLoading.set(false);
      },
      error: (e: unknown) => {
        this.summaryError.set(toProblem(e));
        this.summaryLoading.set(false);
      },
    });
  }

  protected isOverdue(v: string): boolean {
    return dec(v || '0').gt(0);
  }

  private validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    if (!this.customer()) errors['party_id'] = 'Choose who receives the money.';
    if (this.amount() === '' || dec(this.amount()).lte(0)) errors['principal'] = 'Enter the amount lent.';
    const n = parseInt(this.installments(), 10);
    if (!(n >= 1 && n <= 360)) errors['installments'] = 'Between 1 and 360 installments.';
    if (this.firstDue() && this.firstDue() < this.docDate()) errors['first_due'] = 'The first installment cannot be due before the loan.';
    return errors;
  }

  protected save(): void {
    if (this.saving()) return;
    const errors = this.validate();
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning('Cannot lend yet', Object.values(errors)[0]);
      return;
    }
    const who = this.customer()!.name;
    const body = loanBody({
      customerId: this.customer()!.id,
      date: this.docDate(),
      amount: this.amount(),
      method: this.method() ?? 'cash',
      installments: this.installments(),
      frequency: this.frequency() ?? 'monthly',
      firstDue: this.firstDue(),
      notes: this.notes(),
    });
    this.saving.set(true);
    this.api.lend(body, this.idempotencyKey).subscribe({
      next: (loan) => {
        this.toast.success(`${loan.doc_no}: ${formatMoney(loan.principal)} lent to ${who}`, `${loan.schedule.length} installment${loan.schedule.length === 1 ? '' : 's'}, the first due ${dateOnly(loan.schedule[0]?.due_date)}.`);
        this.done.set(loan);
        this.clearForm();
        this.loadSummary();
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

  /** Empties the form but keeps the saved plan on screen. */
  private clearForm(): void {
    this.idempotencyKey = newIdempotencyKey();
    this.customer.set(null);
    this.amount.set('');
    this.installments.set('1');
    this.notes.set('');
    this.errors.set({});
    this.saveError.set(null);
    this.saving.set(false);
    setTimeout(() => this.customerBox()?.focus());
  }

  protected reset(): void {
    this.done.set(null);
    this.docDate.set(today());
    this.clearForm();
  }
}
