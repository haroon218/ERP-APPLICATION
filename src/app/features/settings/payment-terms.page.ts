import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { submitState } from '../../shared/util/submit';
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
  imports: [DataGridComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent],
  template: `
    <erp-page-header title="Payment terms" subtitle="Named credit periods you choose on a customer">
      @if (canEdit) {
        <button erp-button variant="primary" type="button" (click)="add()">Add term</button>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns"
        [rows]="terms()"
        [loading]="loading()"
        [error]="error()"
        emptyTitle="No payment terms yet"
        emptyMessage="Add terms like Cash, Net 15 or Net 30 and choose one on each customer."
        (retry)="load()"
        (rowClick)="canEdit && edit($event)"
      />
    </erp-card>
    <erp-dialog title="Payment term" [side]="true" [(visible)]="open" width="460px">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Code" [required]="true" [error]="submit.errors()['code']" [hint]="editing() ? '' : 'Short, like NET30.'"><erp-input [(value)]="code" [disabled]="editing()" ariaLabel="Term code" /></erp-form-field>
        <erp-form-field label="Name" hint="Empty uses the code."><erp-input [(value)]="name" ariaLabel="Term name" /></erp-form-field>
        <erp-form-field label="Days to pay" hint="0 means pay at once."><erp-decimal-input [(value)]="days" [precision]="0" ariaLabel="Days to pay" /></erp-form-field>
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-term [loading]="submit.saving()" (click)="save()">Save term</button>
      </ng-container>
    </erp-dialog>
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
  protected readonly loading = signal(true);
  protected readonly open = signal(false);
  protected readonly editing = signal(false);
  protected readonly submit = submitState();
  protected readonly columns: GridColumn<PaymentTerm>[] = [
    { field: 'code', header: 'Code', width: '160px' },
    { field: 'name', header: 'Name' },
    { field: 'due_days', header: 'Days to pay', width: '140px', format: (t) => (t.due_days ? String(t.due_days) : 'At once') },
  ];

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.error.set(null);
    this.loading.set(true);
    this.api.paymentTerms().subscribe({
      next: (t) => {
        this.terms.set(t);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected add(): void {
    this.fill('', '', '', false);
  }

  protected edit(t: PaymentTerm): void {
    this.fill(t.code, t.name, String(t.due_days), true);
  }

  private fill(code: string, name: string, days: string, editing: boolean): void {
    this.submit.reset();
    this.code.set(code);
    this.name.set(name);
    this.days.set(days);
    this.editing.set(editing);
    this.open.set(true);
  }

  protected save(): void {
    const p = termProblem(this.code(), this.days());
    if (!this.submit.check(p ? { code: p } : {})) return;
    this.submit.run(
      () => this.api.savePaymentTerm({ code: this.code().trim(), name: this.name().trim() || this.code().trim(), due_days: Number(this.days() || '0') }),
      (t) => {
        this.open.set(false);
        this.toast.success(`${t.name} saved`);
        this.load();
      },
    );
  }
}
