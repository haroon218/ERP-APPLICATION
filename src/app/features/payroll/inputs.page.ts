import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { Employee, HrApi, LeaveType } from '../hr/hr.api';
import { PaySetupApi, PayComponent } from './setup.api';

/**
 * Payroll → Monthly inputs: what changes month to month and is not in attendance — a bonus or a
 * one-off deduction (components worked out as "entered each month"), pieces made by piece-rate
 * workers, and unused leave paid out. Each lands in the run whose period covers its date.
 */
@Component({
  selector: 'erp-payroll-inputs-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Monthly inputs" subtitle="Bonuses and one-off deductions, piece work, and leave paid out" />

    <erp-card title="Employee">
      <erp-form-field label="Employee" [required]="true"><erp-autocomplete [search]="hr.searchEmployees" [display]="empLabel" [(selected)]="emp" ariaLabel="Employee" /></erp-form-field>
    </erp-card>

    <div class="cols">
      <erp-card title="Bonus or deduction">
        <erp-form-field label="Component"><erp-select [options]="inputCodes()" [value]="code()" (valueChange)="code.set($event)" placeholder="Choose" ariaLabel="Input component" /></erp-form-field>
        @if (!inputCodes().length) {<p class="muted small">Add a component worked out as "Entered each month" under Payroll setup first.</p>}
        <erp-form-field label="Amount"><erp-decimal-input [(value)]="amount" ariaLabel="Input amount" /></erp-form-field>
        <erp-form-field label="For the month of"><erp-input type="date" [(value)]="date" ariaLabel="Input date" /></erp-form-field>
        <erp-form-field label="Note"><erp-input [(value)]="note" ariaLabel="Input note" /></erp-form-field>
        <button erp-button variant="primary" type="button" [disabled]="!canEdit || !emp() || !code() || !amount()" [loading]="busy() === 'input'" (click)="addInput()">Add</button>
      </erp-card>

      <erp-card title="Piece work">
        <erp-form-field label="Item made"><erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [(selected)]="item" ariaLabel="Item made" /></erp-form-field>
        <erp-form-field label="Pieces"><erp-decimal-input [(value)]="qty" [precision]="0" ariaLabel="Pieces" /></erp-form-field>
        <erp-form-field label="Rate per piece"><erp-decimal-input [(value)]="pieceRate" ariaLabel="Rate per piece" /></erp-form-field>
        <erp-form-field label="Date"><erp-input type="date" [(value)]="pieceDate" ariaLabel="Piece date" /></erp-form-field>
        @if (pieceAmount(); as a) {<p class="muted small">Pays {{ a }}.</p>}
        <button erp-button variant="primary" type="button" [disabled]="!canEdit || !emp() || !qty() || !pieceRate()" [loading]="busy() === 'piece'" (click)="addPiece()">Record pieces</button>
      </erp-card>

      <erp-card title="Pay out unused leave">
        <erp-form-field label="Leave type"><erp-select [options]="leaveOptions()" [value]="leaveType()" (valueChange)="leaveType.set($event)" placeholder="Choose" ariaLabel="Leave type" /></erp-form-field>
        <erp-form-field label="Leave year"><erp-input [(value)]="year" ariaLabel="Leave year" /></erp-form-field>
        <erp-form-field label="Days"><erp-decimal-input [(value)]="days" [precision]="1" ariaLabel="Days to pay out" /></erp-form-field>
        <erp-form-field label="Pay with the run of"><erp-input type="date" [(value)]="payDate" ariaLabel="Pay date" /></erp-form-field>
        <button erp-button variant="primary" type="button" [disabled]="!canEdit || !emp() || !leaveType() || !days()" [loading]="busy() === 'encash'" (click)="encash()">Pay out</button>
      </erp-card>
    </div>
  `,
  styles: `
    .cols {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: var(--sp-4);
      margin-top: var(--sp-4);
    }
    .cols erp-card button {
      margin-top: var(--sp-3);
    }
    .small {
      font-size: 12px;
    }
  `,
})
export class PayrollInputsPage {
  private readonly api = inject(PaySetupApi);
  protected readonly hr = inject(HrApi);
  protected readonly lookups = inject(LookupApi);
  private readonly toast = inject(ToastService);
  protected readonly canEdit = inject(AuthStore).can('payroll.run.edit');
  protected readonly itemLabel = itemLabel;
  protected readonly empLabel = (e: Employee) => `${e.name} (${e.employee_no})`;

  private readonly components = signal<PayComponent[]>([]);
  private readonly leaveTypes = signal<LeaveType[]>([]);
  protected readonly inputCodes = computed(() => this.components().filter((c) => c.calc === 'input').map((c) => ({ value: c.code, label: `${c.name} (${c.kind === 'deduction' ? 'deduction' : 'earning'})` })));
  protected readonly leaveOptions = computed(() => this.leaveTypes().filter((t) => t.policy?.encashable).map((t) => ({ value: t.id, label: t.name })));
  protected readonly busy = signal<string | null>(null);

  protected readonly emp = signal<Employee | null>(null);
  protected readonly code = signal<string | null>(null);
  protected readonly amount = signal('');
  protected readonly date = signal(today());
  protected readonly note = signal('');

  protected readonly item = signal<ItemRef | null>(null);
  protected readonly qty = signal('');
  protected readonly pieceRate = signal('');
  protected readonly pieceDate = signal(today());
  protected readonly pieceAmount = computed(() => (this.qty() && this.pieceRate() ? formatMoney(dec(this.qty()).times(dec(this.pieceRate()))) : ''));

  protected readonly leaveType = signal<string | null>(null);
  protected readonly year = signal(String(new Date().getFullYear()));
  protected readonly days = signal('');
  protected readonly payDate = signal(today());

  constructor() {
    this.api.components().subscribe({ next: (c) => this.components.set(c), error: () => undefined });
    this.hr.leaveTypes().subscribe({ next: (t) => this.leaveTypes.set(t), error: () => undefined });
  }

  protected addInput(): void {
    const e = this.emp();
    const code = this.code();
    if (!e || !code) return;
    this.run('input', this.api.addInput(e.id, code, this.amount(), this.date(), this.note().trim()), `${code} ${formatMoney(this.amount())} added for ${e.name}`, () => {
      this.amount.set('');
      this.note.set('');
    });
  }

  protected addPiece(): void {
    const e = this.emp();
    if (!e) return;
    this.run('piece', this.api.addPieceWork({ employee_id: e.id, work_date: this.pieceDate(), item_id: this.item()?.id, qty: this.qty(), rate: this.pieceRate() }), `${this.qty()} pieces recorded for ${e.name}`, () => this.qty.set(''));
  }

  protected encash(): void {
    const e = this.emp();
    const t = this.leaveType();
    if (!e || !t) return;
    this.run('encash', this.api.encashLeave({ employee_id: e.id, leave_type_id: t, year: Number(this.year()), days: this.days(), pay_date: this.payDate() }), `${this.days()} days to be paid to ${e.name}`, () => this.days.set(''));
  }

  private run(key: string, src: Observable<unknown>, msg: string, after: () => void): void {
    this.busy.set(key);
    src.subscribe({
      next: () => {
        this.busy.set(null);
        after();
        this.toast.success(msg, 'It is paid in the run that covers its date.');
      },
      error: (err: unknown) => {
        this.busy.set(null);
        this.toast.problem(toProblem(err));
      },
    });
  }
}
