import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DecimalInputComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { PartiesApi, PaymentTerm } from '../parties/parties.api';

/** Problem with a payment term, or null. */
export function termProblem(code: string, days: string): string | null {
  if (!code.trim()) return 'Give the term a code, like NET30.';
  if (days !== '' && !/^\d+$/.test(days)) return 'Days must be a whole number.';
  return null;
}

/** Settings → Payment Terms: named credit periods (Cash, Net 15, Net 30) chosen on the customer screen. */
@Component({
  selector: 'erp-payment-terms-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, DecimalInputComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent],
  template: `
    <erp-page-header title="Payment Terms" subtitle="Named credit periods you choose on a customer" />
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <div class="doc-stack">
        @if (canEdit) {
          <erp-card title="Add or change a term">
            <div class="row">
              <erp-form-field label="Code" hint="Saving an existing code changes that term."><erp-input [(value)]="code" ariaLabel="Term code" /></erp-form-field>
              <erp-form-field label="Name"><erp-input [(value)]="name" ariaLabel="Term name" /></erp-form-field>
              <erp-form-field label="Days to pay" hint="0 = pay at once."><erp-decimal-input [(value)]="days" [precision]="0" ariaLabel="Days to pay" /></erp-form-field>
              <button erp-button variant="primary" type="button" data-save-term [loading]="busy()" (click)="save()">Save term</button>
            </div>
            @if (formError()) {<p class="err" role="alert">{{ formError() }}</p>}
          </erp-card>
        }
        <erp-card [flush]="true">
          <table class="erp-table" aria-label="Payment terms">
            <thead><tr><th>Code</th><th>Name</th><th class="num">Days to pay</th><th></th></tr></thead>
            <tbody>
              @for (t of terms(); track t.id) {
                <tr>
                  <td>{{ t.code }}</td>
                  <td>{{ t.name }}</td>
                  <td class="num">{{ t.due_days }}</td>
                  <td class="acts">@if (canEdit) {<button erp-button size="sm" type="button" (click)="edit(t)">Change</button>}</td>
                </tr>
              } @empty {
                <tr><td colspan="4" class="muted">No payment terms yet.</td></tr>
              }
            </tbody>
          </table>
        </erp-card>
      </div>
    }
  `,
  styles: `
    .row { display: flex; gap: var(--sp-3); align-items: flex-end; flex-wrap: wrap; }
    .acts { text-align: right; }
    .err { color: var(--danger); }
  `,
})
export class PaymentTermsPage {
  private readonly api = inject(PartiesApi);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  protected readonly canEdit = inject(AuthStore).can('core.party.edit');
  protected readonly terms = signal<PaymentTerm[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly days = signal('');
  protected readonly formError = signal('');
  protected readonly busy = signal(false);

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.error.set(null);
    this.api.paymentTerms().subscribe({ next: (t) => this.terms.set(t), error: (e: unknown) => this.error.set(toProblem(e)) });
  }

  protected edit(t: PaymentTerm): void {
    this.code.set(t.code);
    this.name.set(t.name);
    this.days.set('' + t.due_days);
    this.formError.set('');
  }

  protected save(): void {
    const p = termProblem(this.code(), this.days());
    if (p) return this.formError.set(p);
    this.busy.set(true);
    this.api.savePaymentTerm({ code: this.code().trim(), name: this.name().trim(), due_days: Number(this.days() || '0') }).subscribe({
      next: (t) => {
        this.busy.set(false);
        this.code.set('');
        this.name.set('');
        this.days.set('');
        this.formError.set('');
        this.toast.success(`${t.name} saved`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.formError.set(pr.detail || pr.title);
      },
    });
  }
}
