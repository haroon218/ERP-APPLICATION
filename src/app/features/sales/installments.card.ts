import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, SelectComponent } from '../../shared/ui';
import { dec, toMoneyString } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { PLAN_FREQUENCIES, Plan, SalesDocsApi, splitEven } from './orders.api';

/**
 * Installment plan of a credit sale (spec: pay in parts). The amount still owed is split into equal
 * parts, each its own due date in the due list; a late part can be charged a fixed late fee once.
 */
@Component({
  selector: 'erp-installments-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, SelectComponent],
  template: `
    @if (plan(); as p) {
      <erp-card title="Installments" [flush]="true">
        <table class="erp-table" aria-label="Installments">
          <thead><tr><th>Part</th><th>Due</th><th class="num">Amount</th><th class="num">Still owed</th><th>Status</th></tr></thead>
          <tbody>
            @for (i of p.installments ?? []; track i.id) {
              <tr>
                <td>{{ i.installment_no }}</td>
                <td>{{ i.due_date | date: 'mediumDate' }}</td>
                <td class="num">{{ i.amount | money }}</td>
                <td class="num">{{ i.open_amount | money }}</td>
                <td><erp-badge [tone]="tone(i.status)">{{ label(i.status) }}</erp-badge>@if (i.late_fee_charged) {<span class="muted"> · late fee charged</span>}</td>
              </tr>
            }
          </tbody>
        </table>
        @if (!isZero(p.late_fee)) {<p class="muted pad">Late fee {{ p.late_fee | money }} per late part.</p>}
      </erp-card>
    } @else if (canCreate && hasOpen()) {
      <erp-card title="Installments">
        <p class="muted">The customer still owes {{ open() | money }}. Split it into parts with their own due dates.</p>
        <button erp-button type="button" (click)="start()">Pay in installments</button>
      </erp-card>
    }

    <erp-dialog title="Pay in installments" [(visible)]="dialog">
      <div class="doc-head">
        <erp-form-field label="Parts" [required]="true"><erp-decimal-input [(value)]="count" [precision]="0" ariaLabel="Number of parts" /></erp-form-field>
        <erp-form-field label="Every"><erp-select [options]="frequencies" [(value)]="frequency" ariaLabel="Frequency" /></erp-form-field>
        <erp-form-field label="First due" [required]="true"><erp-input type="date" [(value)]="firstDue" ariaLabel="First due" /></erp-form-field>
        <erp-form-field label="Late fee" hint="Per late part; blank = none."><erp-decimal-input [(value)]="lateFee" [precision]="2" ariaLabel="Late fee" /></erp-form-field>
      </div>
      @if (preview().length) {
        <p class="muted">{{ preview().length }} parts of {{ preview()[0] | money }}@if (preview().length > 1 && preview()[0] !== preview()[preview().length - 1]) {, the last {{ preview()[preview().length - 1] | money }}}.</p>
      }
      @if (error()) {<p class="err" role="alert">{{ error() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="dialog.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="save()">Make plan</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .pad { padding: 0 var(--sp-3) var(--sp-2); margin: 0; }
    .err { color: var(--danger); }
  `,
})
export class InstallmentsCard {
  private readonly api = inject(SalesDocsApi);
  private readonly toast = inject(ToastService);
  protected readonly canCreate = inject(AuthStore).can('sales.installment_plan.create');

  readonly invoiceId = input.required<string>();
  /** What the customer still owes on the invoice. */
  readonly open = input<string>('0');

  protected readonly plan = signal<Plan | null>(null);
  protected readonly hasOpen = computed(() => dec(this.open() || 0).gt(0));
  protected readonly frequencies = PLAN_FREQUENCIES;
  protected readonly dialog = signal(false);
  protected readonly count = signal('3');
  protected readonly frequency = signal('monthly');
  protected readonly firstDue = signal(today());
  protected readonly lateFee = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly preview = computed(() => splitEven(this.open(), parseInt(this.count(), 10)));
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;

  constructor() {
    effect(() => {
      const id = this.invoiceId();
      untracked(() => this.load(id));
    });
  }

  private load(id: string): void {
    this.api.plan(id).subscribe({ next: (p) => this.plan.set(p), error: () => this.plan.set(null) });
  }

  protected isZero(v: string): boolean {
    return dec(v || 0).eq(0);
  }

  protected start(): void {
    this.error.set('');
    this.dialog.set(true);
  }

  protected save(): void {
    const n = parseInt(this.count(), 10);
    if (!(n >= 2 && n <= 360)) return this.error.set('Between 2 and 360 parts.');
    if (!this.firstDue()) return this.error.set('Enter the first due date.');
    this.busy.set(true);
    this.api
      .createPlan(this.invoiceId(), { frequency: this.frequency(), count: n, first_due: this.firstDue(), late_fee: this.lateFee() ? toMoneyString(this.lateFee()) : undefined })
      .subscribe({
        next: (p) => {
          this.busy.set(false);
          this.dialog.set(false);
          this.plan.set(p);
          this.toast.success('Installment plan made', `${p.installments?.length ?? n} parts are now in the due list.`);
        },
        error: (e: unknown) => {
          this.busy.set(false);
          const pr = toProblem(e);
          this.error.set(pr.detail || pr.title);
        },
      });
  }
}
