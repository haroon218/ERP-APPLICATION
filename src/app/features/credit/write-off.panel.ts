import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent } from '../../shared/ui';
import { OpenItem, sortOldestFirst } from '../../shared/util/allocation';
import { dec, formatMoney, sum, toFixed, toMoneyString } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { PartiesApi } from '../parties/parties.api';

/** What can be written off on the ticked bills (all of them when none is ticked). */
export function writeOffMax(items: OpenItem[], picked: ReadonlySet<string>): string {
  const from = picked.size ? items.filter((i) => picked.has(i.id)) : items;
  return toFixed(sum(from.map((i) => i.open_amount).filter((v) => dec(v).gt(0))), 2);
}

/** Side panel: write off money a customer will not pay. It becomes a bad debt expense and cannot be undone here. */
@Component({
  selector: 'erp-write-off-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent],
  template: `
    <erp-dialog title="Write off bad debt" [side]="true" width="460px" [(visible)]="visible">
      <form class="doc-stack" id="write-off" (submit)="$event.preventDefault(); save()" novalidate>
        <div class="note note-warning">
          <strong>{{ name() }} will no longer owe this money.</strong>
          <span>It is booked as a bad debt expense. If they pay later, receive it as a new payment.</span>
        </div>
        <erp-problem-note [problem]="state.problem()" />
        <fieldset>
          <legend>Bills to write off</legend>
          <ul class="rows box">
            @for (i of bills(); track i.id) {
              <li>
                <label>
                  <input type="checkbox" [checked]="picked().has(i.id)" (change)="toggle(i.id)" />
                  <span class="grow">{{ i.doc_no }}@if (i.installment_no) { · part {{ i.installment_no }}} <span class="muted">due {{ i.due_date }}</span></span>
                  <span class="num">{{ i.open_amount | money }}</span>
                </label>
              </li>
            }
          </ul>
          <p class="muted">With no bill ticked the oldest are written off first.</p>
        </fieldset>
        <erp-form-field label="Amount" [required]="true" [hint]="'At most ' + (max() | money) + '.'" [error]="state.errors()['amount']">
          <erp-decimal-input [(value)]="amount" ariaLabel="Write-off amount" />
        </erp-form-field>
        <erp-form-field label="Reason" [required]="true" [error]="state.errors()['reason']">
          <erp-input [(value)]="reason" placeholder="For example shop closed, cannot be found" ariaLabel="Reason" />
        </erp-form-field>
        <erp-form-field label="Date"><erp-input type="date" [(value)]="date" ariaLabel="Write-off date" /></erp-form-field>
      </form>
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="visible.set(false)">Cancel</button>
        <button erp-button variant="danger" type="submit" form="write-off" [loading]="state.saving()">Write off {{ (amount() || '0') | money }}</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    fieldset {
      margin: 0;
      padding: 0;
      border: 0;
    }
    legend {
      margin-bottom: 5px;
      padding: 0;
      font-weight: 550;
    }
    .box {
      max-height: 260px;
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: var(--r-md);
    }
    .box label {
      display: flex;
      align-items: center;
      gap: var(--sp-2);
      width: 100%;
    }
    .grow {
      flex: 1;
    }
    p {
      margin: var(--sp-1) 0 0;
      font-size: 12.5px;
    }
    .foot {
      display: flex;
      justify-content: flex-end;
      gap: var(--sp-2);
    }
  `,
})
export class WriteOffPanelComponent {
  private readonly api = inject(PartiesApi);
  private readonly toast = inject(ToastService);

  readonly visible = model(false);
  readonly customerId = input.required<string>();
  readonly name = input('');
  readonly items = input<OpenItem[]>([]);
  readonly saved = output<void>();

  protected readonly bills = computed(() => sortOldestFirst(this.items()).filter((i) => dec(i.open_amount).gt(0)));
  protected readonly picked = signal<ReadonlySet<string>>(new Set());
  protected readonly max = computed(() => writeOffMax(this.bills(), this.picked()));
  protected readonly amount = signal('');
  protected readonly reason = signal('');
  protected readonly date = signal(today());
  protected readonly state = submitState();

  constructor() {
    effect(() => {
      if (!this.visible()) return;
      untracked(() => {
        this.state.reset();
        this.picked.set(new Set());
        this.reason.set('');
        this.date.set(today());
        this.amount.set('');
      });
    });
  }

  /** Ticking bills proposes their whole open amount. */
  protected toggle(id: string): void {
    this.picked.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
    this.amount.set(this.picked().size ? this.max() : '');
  }

  protected save(): void {
    const errors: Record<string, string> = {};
    if (dec(this.amount()).lte(0)) errors['amount'] = 'Enter the amount to write off.';
    else if (dec(this.amount()).gt(dec(this.max()))) errors['amount'] = `Only ${formatMoney(this.max())} is open.`;
    if (!this.reason().trim()) errors['reason'] = 'Say why it will not be paid.';
    if (!this.state.check(errors)) return;
    this.state.run(
      (key) =>
        this.api.writeOff(
          { customer_id: this.customerId(), date: this.date(), amount: toMoneyString(this.amount()), open_item_ids: this.picked().size ? [...this.picked()] : undefined, reason: this.reason().trim() },
          key,
        ),
      (r) => {
        this.visible.set(false);
        this.toast.success(`${formatMoney(r.amount)} written off`, `${r.doc_no}. ${this.name()} now owes ${formatMoney(r.party_balance)}.`);
        this.saved.emit();
      },
    );
  }
}
