import { ChangeDetectionStrategy, Component, effect, inject, input, model, output, signal } from '@angular/core';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PAYMENT_METHODS, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { dec, formatMoney, sum, toMoneyString } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { ChargeInput, LandedCost, PurchaseApi } from './purchase.api';

export const CHARGE_TYPES = [
  { value: 'freight', label: 'Freight' },
  { value: 'duty', label: 'Customs duty' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'loading', label: 'Loading and unloading' },
  { value: 'other', label: 'Other' },
];
export const SHARE_BY = [
  { value: 'value', label: 'Value of the goods' },
  { value: 'qty', label: 'Quantity' },
  { value: 'weight', label: 'Weight' },
  { value: 'volume', label: 'Volume' },
];

/** One charge: owed to the vendor chosen, or paid now by the method. */
export function chargeOf(f: { type: string; amount: string; share: string; vendor: string | null; method: string }): ChargeInput {
  return {
    charge_type: f.type as ChargeInput['charge_type'],
    amount: toMoneyString(f.amount),
    alloc_method: f.share as ChargeInput['alloc_method'],
    ...(f.vendor ? { vendor_id: f.vendor } : { pay_method: f.method as ChargeInput['pay_method'] }),
  };
}

/** Side form on a posted bill: freight, duty and the like that came later become part of what the goods cost. */
@Component({
  selector: 'erp-landed-cost',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, AutocompleteComponent, ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-dialog title="Add freight or duty" [(visible)]="open" [side]="true" width="460px">
      @if (done(); as list) {
        <div class="note note-info" data-landed-done>
          @for (c of list; track c.id) {
            <p>
              {{ c.doc_no }}: {{ c.total | money }} added to the cost of these goods.
              @if (sold(c)) {<br />{{ c.cogs_amount | money }} of it belongs to goods already sold and went to cost of sales.}
            </p>
          }
        </div>
      } @else {
        <div class="stack">
          <erp-problem-note [problem]="submit.problem()" />
          <erp-form-field label="What for" [required]="true"><erp-select [options]="types" [(value)]="type" ariaLabel="Charge type" /></erp-form-field>
          <erp-form-field label="Amount" [required]="true" [error]="submit.errors()['amount']"><erp-decimal-input [(value)]="amount" [precision]="2" ariaLabel="Charge amount" /></erp-form-field>
          <erp-form-field label="Share over the items by" [required]="true"><erp-select [options]="shares" [(value)]="share" ariaLabel="Share by" /></erp-form-field>
          <erp-form-field label="Owed to" hint="Leave empty when it was paid on the spot"><erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="Transporter or agent" ariaLabel="Charge vendor" /></erp-form-field>
          @if (!vendor()) {<erp-form-field label="Paid by"><erp-select [options]="methods" [(value)]="method" ariaLabel="Charge paid by" /></erp-form-field>}
          <erp-form-field label="Date"><erp-input type="date" [(value)]="date" ariaLabel="Charge date" /></erp-form-field>
        </div>
      }
      <div dialog-footer>
        @if (done()) {
          <button erp-button type="button" (click)="reset()">Add another</button>
          <button erp-button variant="primary" type="button" (click)="open.set(false)">Done</button>
        } @else {
          <button erp-button type="button" (click)="open.set(false)">Go back</button>
          <button erp-button variant="primary" type="button" data-save-landed [loading]="submit.saving()" (click)="save()">Add to cost</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .stack {
      display: grid;
      gap: var(--sp-4);
    }
    p {
      margin: 0;
    }
  `,
})
export class LandedCostComponent {
  private readonly api = inject(PurchaseApi);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  readonly bill = input.required<string>();
  readonly open = model(false);
  readonly saved = output<LandedCost[]>();

  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly types = CHARGE_TYPES;
  protected readonly shares = SHARE_BY;
  protected readonly methods = PAYMENT_METHODS;
  protected readonly submit = submitState();
  protected readonly done = signal<LandedCost[] | null>(null);
  protected readonly type = signal<string | null>('freight');
  protected readonly amount = signal('');
  protected readonly share = signal<string | null>('value');
  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly method = signal<string | null>('cash');
  protected readonly date = signal(today());

  constructor() {
    effect(() => {
      if (this.open()) this.reset();
    });
  }

  protected reset(): void {
    this.submit.reset();
    this.done.set(null);
    this.amount.set('');
    this.vendor.set(null);
  }

  protected sold(c: LandedCost): boolean {
    return dec(c.cogs_amount).gt(0);
  }

  protected save(): void {
    if (!this.submit.check(dec(this.amount() || '0').gt(0) ? {} : { amount: 'Enter the amount.' })) return;
    const charge = chargeOf({ type: this.type() ?? 'freight', amount: this.amount(), share: this.share() ?? 'value', vendor: this.vendor()?.id ?? null, method: this.method() ?? 'cash' });
    this.submit.run(
      (key) => this.api.addLandedCost(this.bill(), { doc_date: this.date(), charges: [charge] }, key),
      (list) => {
        this.done.set(list);
        this.toast.success('Cost added', `${formatMoney(sum(list.map((c) => c.total)))} is now part of what the goods cost.`);
        this.saved.emit(list);
      },
    );
  }
}
