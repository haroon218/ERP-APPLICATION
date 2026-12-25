import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { dec, formatMoney, formatQty } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { Employee, HrApi, LeaveBalance, LeaveType, employeeName, employeeNumber } from '../hr/hr.api';
import { PaySetupApi, PayComponent } from './setup.api';

/**
 * Payroll → Monthly inputs: what changes month to month and is not in attendance — a bonus or a
 * one-off deduction (components worked out as "entered each month"), pieces made by piece-rate
 * workers, and unused leave paid out. Each lands in the run whose period covers its date.
 */
@Component({
  selector: 'erp-payroll-inputs-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Monthly inputs" subtitle="What changes from month to month: bonuses, one-off deductions, piece work and leave paid out" />

    <div class="doc-split">
      <erp-card>
        <div class="doc-stack">
          <div class="seg" role="radiogroup" aria-label="What to add">
            @for (k of kinds; track k.id) {
              <button type="button" role="radio" [attr.aria-checked]="tab() === k.id" (click)="tab.set(k.id)">{{ k.label }}</button>
            }
          </div>
          <erp-form-field label="Employee" [required]="true"><erp-autocomplete [search]="hr.searchEmployees" [display]="employeeName" [detail]="employeeNumber" [(selected)]="emp" placeholder="Type a name" ariaLabel="Employee" /></erp-form-field>
          @switch (tab()) {
            @case ('input') {
              <div class="doc-head">
                <erp-form-field label="Bonus or deduction" [required]="true" [hint]="inputCodes().length ? '' : 'Add a component that is entered each month in Payroll setup first.'"><erp-select [options]="inputCodes()" [value]="code()" (valueChange)="code.set($event)" placeholder="Choose" ariaLabel="Input component" /></erp-form-field>
                <erp-form-field label="Amount" [required]="true"><erp-decimal-input [(value)]="amount" ariaLabel="Input amount" /></erp-form-field>
                <erp-form-field label="Date" hint="Paid in the run that covers it."><erp-input type="date" [(value)]="date" ariaLabel="Input date" /></erp-form-field>
                <erp-form-field label="Note"><erp-input [(value)]="note" ariaLabel="Input note" /></erp-form-field>
              </div>
              <div><button erp-button variant="primary" type="button" [disabled]="!canEdit || !emp() || !code() || !amount()" [loading]="busy() === 'input'" (click)="addInput()">Add to payroll</button></div>
            }
            @case ('piece') {
              <div class="doc-head">
                @if (canItems) {<erp-form-field label="Item made"><erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [(selected)]="item" ariaLabel="Item made" /></erp-form-field>}
                <erp-form-field label="Pieces" [required]="true"><erp-decimal-input [(value)]="qty" [precision]="0" ariaLabel="Pieces" /></erp-form-field>
                <erp-form-field label="Rate per piece" [required]="true"><erp-decimal-input [(value)]="pieceRate" ariaLabel="Rate per piece" /></erp-form-field>
                <erp-form-field label="Date"><erp-input type="date" [(value)]="pieceDate" ariaLabel="Piece date" /></erp-form-field>
              </div>
              @if (pieceAmount(); as a) {<div class="note note-info">Pays {{ a }}.</div>}
              <div><button erp-button variant="primary" type="button" [disabled]="!canEdit || !emp() || !qty() || !pieceRate()" [loading]="busy() === 'piece'" (click)="addPiece()">Record pieces</button></div>
            }
            @case ('encash') {
              <div class="doc-head">
                <erp-form-field label="Leave type" [required]="true" [hint]="leaveOptions().length ? leaveLeft() : 'No leave type can be paid out. Set this on the leave type in HR setup.'"><erp-select [options]="leaveOptions()" [value]="leaveType()" (valueChange)="leaveType.set($event)" placeholder="Choose" ariaLabel="Leave type" /></erp-form-field>
                <erp-form-field label="Leave year"><erp-select [options]="years" [(value)]="year" ariaLabel="Leave year" /></erp-form-field>
                <erp-form-field label="Days" [required]="true"><erp-decimal-input [(value)]="days" [precision]="1" ariaLabel="Days to pay out" /></erp-form-field>
                <erp-form-field label="Pay with the run of"><erp-input type="date" [(value)]="payDate" ariaLabel="Pay date" /></erp-form-field>
              </div>
              <div><button erp-button variant="primary" type="button" [disabled]="!canEdit || !emp() || !leaveType() || !days()" [loading]="busy() === 'encash'" (click)="encash()">Pay out leave</button></div>
            }
          }
        </div>
      </erp-card>
      <erp-card title="Added now" [flush]="true">
        <ul class="rows" aria-live="polite">
          @for (a of added(); track $index) {
            <li><erp-icon name="check" [size]="15" /> {{ a }}</li>
          } @empty {
            <li class="muted">What you add here is listed until you leave the page. The amounts show on each payslip after work out pay.</li>
          }
        </ul>
      </erp-card>
    </div>
  `,
})
export class PayrollInputsPage {
  private readonly api = inject(PaySetupApi);
  protected readonly hr = inject(HrApi);
  protected readonly lookups = inject(LookupApi);
  private readonly toast = inject(ToastService);
  protected readonly canEdit = inject(AuthStore).can('payroll.run.edit');
  protected readonly itemLabel = itemLabel;
  protected readonly employeeName = employeeName;
  protected readonly employeeNumber = employeeNumber;
  protected readonly canItems = inject(AuthStore).can('inventory.item.view');
  protected readonly kinds = [
    { id: 'input', label: 'Bonus or deduction' },
    { id: 'piece', label: 'Piece work' },
    { id: 'encash', label: 'Leave paid out' },
  ] as const;
  protected readonly tab = signal<'input' | 'piece' | 'encash'>('input');
  protected readonly added = signal<string[]>([]);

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
  private readonly thisYear = new Date().getFullYear();
  protected readonly years = [this.thisYear, this.thisYear - 1].map((y) => ({ value: y, label: String(y) }));
  protected readonly year = signal<number | null>(this.thisYear);
  private readonly balances = signal<LeaveBalance[]>([]);
  protected readonly leaveLeft = computed(() => {
    const b = this.balances().find((x) => x.leave_type_id === this.leaveType());
    return b ? `${formatQty(b.balance, 1)} days left` : '';
  });
  protected readonly days = signal('');
  protected readonly payDate = signal(today());

  constructor() {
    effect(() => {
      const e = this.emp();
      const year = this.year();
      this.balances.set([]);
      if (this.tab() === 'encash' && e && year) this.hr.balances(e.id, year).subscribe({ next: (b) => this.balances.set(b), error: () => undefined });
    });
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
        this.added.update((l) => [msg, ...l]);
        this.toast.success(msg, 'It is paid in the run that covers its date.');
      },
      error: (err: unknown) => {
        this.busy.set(null);
        this.toast.problem(toProblem(err));
      },
    });
  }
}
