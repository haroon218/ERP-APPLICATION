import { ChangeDetectionStrategy, Component, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { TREATMENTS, TaxApi, TaxCode, TaxRate, taxCodeProblem } from './tax.api';

/** Drawer of one tax: what it is, how it is charged and its rates over time. */
@Component({
  selector: 'erp-tax-code-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-dialog [title]="tax() ? 'Tax ' + tax()!.code : 'New tax'" [(visible)]="visible" [side]="true" width="460px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        <div class="pair">
          <erp-form-field label="Code" [required]="true" hint="Printed on invoices"><erp-input [(value)]="code" [disabled]="!!tax()" ariaLabel="Tax code" /></erp-form-field>
          <erp-form-field label="Name" [required]="true"><erp-input [(value)]="name" ariaLabel="Tax name" /></erp-form-field>
        </div>
        <erp-form-field label="Kind"><erp-select [options]="kinds" [value]="kind()" (valueChange)="kind.set($event ?? 'tax')" [disabled]="!!tax()" ariaLabel="Tax kind" /></erp-form-field>
        @if (kind() === 'tax') {
          <erp-form-field label="Supplies"><erp-select [options]="treatments" [value]="treatment()" (valueChange)="treatment.set($event ?? 'standard')" ariaLabel="Treatment" /></erp-form-field>
        } @else {
          <erp-form-field label="Worked out on"><erp-select [options]="bases" [value]="base()" (valueChange)="base.set($event ?? 'gross')" ariaLabel="Withholding base" /></erp-form-field>
        }
        @if (!tax()) {
          <div class="pair">
            <erp-form-field label="Rate %" [required]="treatment() === 'standard'"><erp-decimal-input [(value)]="rate" [precision]="4" ariaLabel="Rate" /></erp-form-field>
            <erp-form-field label="From"><erp-input type="date" [(value)]="from" ariaLabel="Rate from" /></erp-form-field>
          </div>
        }
        @if (kind() === 'tax') {
          <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="recover()" aria-label="Claimable" (click)="recover.set(!recover())"><i></i></button> Tax paid on purchases can be claimed back</label>
          <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="compound()" aria-label="Compound" (click)="compound.set(!compound())"><i></i></button> Charged on top of the taxes before it in a group</label>
        }
        @if (tax(); as t) {
          <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="active()" aria-label="In use" (click)="active.set(!active())"><i></i></button> In use</label>
          <section>
            <h3>Rates</h3>
            <p class="muted">A change is a new rate from a date. Documents before it keep the old one.</p>
            <table class="erp-table" aria-label="Rates">
              <tbody>
                @for (r of t.rates ?? []; track r.id) {
                  <tr>
                    <td>From {{ r.effective_from.slice(0, 10) }}</td>
                    <td class="num"><strong>{{ r.rate }}%</strong></td>
                    <td class="num">
                      @if (canDelete && (t.rates?.length ?? 0) > 1) {
                        <button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Remove the rate from ' + r.effective_from.slice(0, 10)" (click)="drop(t, r)">Remove</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
            @if (canEdit) {
              <div class="add">
                <erp-form-field label="New rate %"><erp-decimal-input [(value)]="newRate" [precision]="4" ariaLabel="New rate" /></erp-form-field>
                <erp-form-field label="From"><erp-input type="date" [(value)]="newFrom" ariaLabel="New rate from" /></erp-form-field>
                <button erp-button type="button" [disabled]="!newRate() || !newFrom()" [loading]="submit.saving()" (click)="addRate(t)">Add rate</button>
              </div>
            }
          </section>
        }
        @if (problem(); as msg) {
          <div class="note note-danger" role="alert">{{ msg }}</div>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="visible.set(false)">Close</button>
        @if (id() ? canEdit : canCreate) {
          <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save tax</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    .pair {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-3);
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
    }
    h3 {
      margin: var(--sp-2) 0 0;
      font-size: 14px;
      font-weight: 600;
    }
    section p {
      margin: 2px 0 8px;
      font-size: 13px;
    }
    .add {
      display: grid;
      grid-template-columns: 1fr 1fr auto;
      gap: var(--sp-2);
      align-items: end;
      margin-block-start: var(--sp-3);
    }
  `,
})
export class TaxCodeFormComponent {
  private readonly api = inject(TaxApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('acct.tax.create');
  protected readonly canEdit = this.auth.can('acct.tax.edit');
  protected readonly canDelete = this.auth.can('acct.tax.delete');

  /** The tax to change; null adds one. */
  readonly id = input<string | null>(null);
  readonly visible = model(false);
  readonly saved = output<void>();

  protected readonly treatments = TREATMENTS;
  protected readonly kinds = [
    { value: 'tax', label: 'Sales tax (charged on the invoice)' },
    { value: 'withholding', label: 'Withholding (deducted from the payment)' },
  ];
  protected readonly bases = [
    { value: 'gross', label: 'The invoice total with sales tax' },
    { value: 'net', label: 'The value before sales tax' },
  ];
  protected readonly tax = signal<TaxCode | null>(null);
  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly kind = signal('tax');
  protected readonly treatment = signal('standard');
  protected readonly base = signal('gross');
  protected readonly rate = signal('');
  protected readonly from = signal(today());
  protected readonly recover = signal(true);
  protected readonly compound = signal(false);
  protected readonly active = signal(true);
  protected readonly newRate = signal('');
  protected readonly newFrom = signal(today());
  protected readonly problem = signal<string | null>(null);
  protected readonly submit = submitState();

  constructor() {
    effect(() => {
      if (!this.visible()) return;
      const id = this.id();
      untracked(() => {
        this.fill(null);
        if (id) this.api.code(id).subscribe({ next: (t) => this.fill(t), error: (e: unknown) => this.toast.problem(toProblem(e)) });
      });
    });
  }

  private fill(t: TaxCode | null): void {
    this.tax.set(t);
    this.code.set(t?.code ?? '');
    this.name.set(t?.name ?? '');
    this.kind.set(t?.kind ?? 'tax');
    this.treatment.set(t?.treatment ?? 'standard');
    this.base.set(t?.withholding_base || 'gross');
    this.recover.set(t?.recoverable ?? true);
    this.compound.set(t?.compound ?? false);
    this.active.set(t?.active ?? true);
    this.rate.set('');
    this.from.set(today());
    this.newRate.set('');
    this.newFrom.set(today());
    this.problem.set(null);
    this.submit.reset();
  }

  protected save(): void {
    const t = this.tax();
    const isTax = this.kind() === 'tax';
    const treatment = isTax ? this.treatment() : 'standard';
    const msg = taxCodeProblem({ code: this.code(), name: this.name(), rate: this.rate(), isNew: !t, treatment });
    this.problem.set(msg);
    if (msg) return;
    const body = { code: this.code().trim(), name: this.name().trim(), kind: this.kind(), treatment, recoverable: this.recover(), compound: isTax && this.compound(), withholding_base: this.base() };
    this.submit.run(
      () => (t ? this.api.updateCode(t, { ...body, active: this.active() }) : this.api.createCode({ ...body, rate: this.rate() || '0', effective_from: this.from() })),
      (r) => {
        this.toast.success(`Tax ${r.code} saved`);
        this.visible.set(false);
        this.saved.emit();
      },
    );
  }

  protected addRate(t: TaxCode): void {
    this.submit.run(
      () => this.api.addRate(t.id, this.newFrom(), this.newRate()),
      (full) => {
        this.toast.success(`New rate ${this.newRate()}% from ${this.newFrom()}`);
        this.tax.set(full);
        this.newRate.set('');
        this.saved.emit();
      },
    );
  }

  protected drop(t: TaxCode, r: TaxRate): void {
    this.api.removeRate(t.id, r.id).subscribe({
      next: () => {
        this.toast.success('Rate removed');
        this.tax.set({ ...t, rates: (t.rates ?? []).filter((x) => x.id !== r.id) });
        this.saved.emit();
      },
      error: (e: unknown) => this.toast.problem(toProblem(e)),
    });
  }
}
