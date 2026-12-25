import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { clean } from '../../shared/util/body';
import { submitState } from '../../shared/util/submit';
import { BankAccount, LedgerApi, bankProblem } from './ledger.api';

export const MONEY_KINDS = [
  { value: 'cash', label: 'Cash box' },
  { value: 'bank', label: 'Bank account' },
  { value: 'wallet', label: 'Mobile wallet (JazzCash, Easypaisa)' },
];
export const moneyKind = (k: string): string => MONEY_KINDS.find((x) => x.value === k)?.label.split(' (')[0] ?? k;

/** Drawer to add or change a cash box, bank account or wallet, with where its reconciliation starts. */
@Component({
  selector: 'erp-bank-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-dialog [title]="account() ? 'Change ' + account()!.name : 'New bank or cash account'" [(visible)]="visible" [side]="true" width="460px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Kind" [required]="true">
          <erp-select [options]="kinds" [value]="kind()" (valueChange)="kind.set($event)" [disabled]="!!account()" ariaLabel="Kind" />
        </erp-form-field>
        <div class="pair">
          <erp-form-field label="Short code" [required]="true" hint="e.g. MCB-1"><erp-input [(value)]="code" [disabled]="!!account()" ariaLabel="Code" /></erp-form-field>
          <erp-form-field label="Name" [required]="true" hint="As staff will see it"><erp-input [(value)]="name" ariaLabel="Name" /></erp-form-field>
        </div>
        @if (kind() === 'bank') {
          <h3>At the bank</h3>
          <div class="pair">
            <erp-form-field label="Bank"><erp-input [(value)]="bankName" ariaLabel="Bank name" /></erp-form-field>
            <erp-form-field label="Branch"><erp-input [(value)]="branch" ariaLabel="Branch" /></erp-form-field>
          </div>
          <erp-form-field label="Account title"><erp-input [(value)]="title" ariaLabel="Account title" /></erp-form-field>
          <erp-form-field label="Account number"><erp-input [(value)]="number" ariaLabel="Account number" /></erp-form-field>
          <erp-form-field label="IBAN"><erp-input [(value)]="iban" ariaLabel="IBAN" /></erp-form-field>
        }
        @if (kind() !== 'cash') {
          <h3>Reconciliation starts</h3>
          <div class="pair">
            <erp-form-field label="From" hint="Empty: from the first posting."><erp-input type="date" [(value)]="since" ariaLabel="Reconcile from" /></erp-form-field>
            <erp-form-field label="Bank's balance that day"><erp-decimal-input [(value)]="opening" [precision]="2" [allowNegative]="true" ariaLabel="Statement opening balance" /></erp-form-field>
          </div>
        }
        <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Bank account note" /></erp-form-field>
        @if (problem(); as msg) {
          <div class="note note-danger" role="alert">{{ msg }}</div>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="visible.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save account</button>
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
    h3 {
      margin: var(--sp-2) 0 0;
      font-size: 13px;
      font-weight: 600;
    }
  `,
})
export class BankFormComponent {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  readonly account = input<BankAccount | null>(null);
  readonly visible = model(false);
  readonly saved = output<BankAccount>();
  protected readonly kinds = MONEY_KINDS;

  protected readonly kind = signal<string | null>('bank');
  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly bankName = signal('');
  protected readonly branch = signal('');
  protected readonly title = signal('');
  protected readonly number = signal('');
  protected readonly iban = signal('');
  protected readonly since = signal('');
  protected readonly opening = signal('');
  protected readonly notes = signal('');
  protected readonly problem = signal<string | null>(null);
  protected readonly submit = submitState();
  private readonly isBank = computed(() => this.kind() === 'bank');

  constructor() {
    effect(() => {
      if (this.visible()) untracked(() => this.fill(this.account()));
    });
  }

  private fill(a: BankAccount | null): void {
    this.kind.set(a?.kind ?? 'bank');
    this.code.set(a?.code ?? '');
    this.name.set(a?.name ?? '');
    this.bankName.set(a?.bank_name ?? '');
    this.branch.set(a?.branch_name ?? '');
    this.title.set(a?.account_title ?? '');
    this.number.set(a?.account_number ?? '');
    this.iban.set(a?.iban ?? '');
    this.since.set(a?.reconcile_from?.slice(0, 10) ?? '');
    this.opening.set(a?.statement_opening_balance ?? '');
    this.notes.set(a?.notes ?? '');
    this.problem.set(null);
    this.submit.reset();
  }

  protected save(): void {
    const msg = bankProblem({ code: this.code(), name: this.name(), kind: this.kind() }) ?? (this.opening() && !this.since() ? 'Say from which day that balance is.' : null);
    this.problem.set(msg);
    if (msg) return;
    const a = this.account();
    const bank = this.isBank();
    const t = (s: string): string => s.trim();
    const body = clean({
      code: t(this.code()),
      name: t(this.name()),
      kind: this.kind()!,
      ...(bank ? { bank_name: t(this.bankName()), branch_name: t(this.branch()), account_title: t(this.title()), account_number: t(this.number()), iban: t(this.iban()) } : {}),
      ...(this.kind() !== 'cash' ? { reconcile_from: this.since(), statement_opening_balance: this.opening() } : {}),
      notes: t(this.notes()),
      ...(a ? { version: a.version } : {}),
    });
    this.submit.run(
      () => this.api.saveBank(a?.id ?? null, body),
      (r) => {
        this.visible.set(false);
        this.toast.success(a ? `${r.name} saved` : `${r.name} added`);
        this.saved.emit(r);
      },
    );
  }
}
