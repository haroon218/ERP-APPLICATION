import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { BankAccount, LedgerApi, bankProblem } from './ledger.api';

export const MONEY_KINDS = [
  { value: 'cash', label: 'Cash box' },
  { value: 'bank', label: 'Bank account' },
  { value: 'wallet', label: 'Mobile wallet (JazzCash, Easypaisa)' },
];

/** Accounts → Bank and cash: every cash box, bank account and wallet with its balance. A row opens its register. */
@Component({
  selector: 'erp-bank-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Bank and cash" subtitle="Cash boxes, bank accounts and wallets, with their balance in the books">
      @if (canCreate) {
        <button erp-button variant="primary" type="button" (click)="add()">Add account</button>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns"
        [rows]="list.data() ?? []"
        [loading]="list.loading()"
        [error]="list.error()"
        emptyTitle="No cash or bank accounts"
        emptyMessage="Add the cash box and each bank account money moves through."
        (retry)="load()"
        (rowClick)="open($event)"
      />
    </erp-card>

    <erp-dialog title="New bank or cash account" [(visible)]="dialog" width="600px">
      <div class="form">
        <erp-form-field label="Kind" [required]="true">
          <erp-select [options]="kinds" [value]="kind()" (valueChange)="kind.set($event)" ariaLabel="Kind" />
        </erp-form-field>
        <erp-form-field label="Short code" [required]="true" hint="e.g. MCB-1">
          <erp-input [(value)]="code" ariaLabel="Code" />
        </erp-form-field>
        <erp-form-field label="Name" [required]="true" hint="As staff will see it, e.g. MCB current account">
          <erp-input [(value)]="name" ariaLabel="Name" />
        </erp-form-field>
        @if (kind() === 'bank') {
          <erp-form-field label="Bank"><erp-input [(value)]="bankName" ariaLabel="Bank name" /></erp-form-field>
          <erp-form-field label="Account title"><erp-input [(value)]="title" ariaLabel="Account title" /></erp-form-field>
          <erp-form-field label="Account number"><erp-input [(value)]="number" ariaLabel="Account number" /></erp-form-field>
          <erp-form-field label="IBAN"><erp-input [(value)]="iban" ariaLabel="IBAN" /></erp-form-field>
        }
        @if (problem(); as msg) {
          <p class="err" role="alert">{{ msg }}</p>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="dialog.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Save</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .form {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-3) var(--sp-4);
    }
    .err {
      grid-column: 1 / -1;
      color: var(--danger);
      font-size: 13px;
      margin: 0;
    }
  `,
})
export class BankPage {
  private readonly api = inject(LedgerApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly canCreate = inject(AuthStore).can('acct.bank_account.create');
  protected readonly kinds = MONEY_KINDS;

  protected readonly list = loadState<BankAccount[]>();
  protected readonly dialog = signal(false);
  protected readonly kind = signal<string | null>('bank');
  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly bankName = signal('');
  protected readonly title = signal('');
  protected readonly number = signal('');
  protected readonly iban = signal('');
  protected readonly saving = signal(false);
  protected readonly problem = signal<string | null>(null);

  protected readonly columns: GridColumn<BankAccount>[] = [
    { field: 'code', header: 'Code', width: '110px' },
    { field: 'name', header: 'Account' },
    { field: 'kind', header: 'Kind', width: '150px', format: (a) => MONEY_KINDS.find((k) => k.value === a.kind)?.label.split(' (')[0] ?? a.kind },
    { field: 'bank_name', header: 'Bank', width: '160px' },
    { field: 'account_number', header: 'Number', width: '180px' },
    { field: 'balance', header: 'Balance', type: 'money', width: '150px' },
  ];

  constructor() {
    this.load();
  }

  protected load(): void {
    this.list.run(this.api.banks());
  }

  protected add(): void {
    for (const s of [this.code, this.name, this.bankName, this.title, this.number, this.iban]) s.set('');
    this.kind.set('bank');
    this.problem.set(null);
    this.dialog.set(true);
  }

  protected open(a: BankAccount): void {
    void this.router.navigate(['/accounts/bank', a.id]);
  }

  protected save(): void {
    const msg = bankProblem({ code: this.code(), name: this.name(), kind: this.kind() });
    this.problem.set(msg);
    if (msg || this.saving()) return;
    this.saving.set(true);
    const bank = this.kind() === 'bank';
    this.api
      .saveBank(null, {
        code: this.code().trim(),
        name: this.name().trim(),
        kind: this.kind()!,
        ...(bank ? { bank_name: this.bankName().trim(), account_title: this.title().trim(), account_number: this.number().trim(), iban: this.iban().trim() } : {}),
      })
      .subscribe({
        next: (a) => {
          this.saving.set(false);
          this.dialog.set(false);
          this.toast.success(`${a.name} added`);
          this.load();
        },
        error: (e: unknown) => {
          this.saving.set(false);
          const p = toProblem(e);
          this.problem.set(p.detail ?? p.title);
        },
      });
  }
}
