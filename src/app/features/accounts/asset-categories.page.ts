import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { Account, AccountsApi } from './accounts.api';
import { AssetCategory, AssetMethod, AssetsApi, METHODS, lifeText, methodProblem, methodText } from './assets.api';

type Option = { value: string; label: string };
const options = (list: Account[]): Option[] => list.filter((a) => !a.is_group && !a.is_control).map((a) => ({ value: a.id, label: `${a.name} (${a.code})` }));

/** Accounts → Asset categories: how each kind of asset loses value and which accounts it is posted to. */
@Component({
  selector: 'erp-asset-categories-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Asset categories" subtitle="How each kind of asset loses value, and where it is posted">
      @if (canAdd) {
        <button erp-button variant="primary" type="button" (click)="open(null)">Add category</button>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns"
        [rows]="state.data() ?? []"
        [loading]="state.loading()"
        [error]="state.error()"
        emptyTitle="No categories yet"
        emptyMessage="Add one for each kind of asset, such as vehicles or furniture."
        (retry)="load()"
        (rowClick)="open($event)"
      />
    </erp-card>

    <erp-dialog [title]="editing() ? 'Change ' + editing()!.name : 'New asset category'" [(visible)]="visible" [side]="true" width="460px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        @if (editing()?.assets) {
          <div class="note note-info">A change is for assets added from now on. Those already in the register keep what they have.</div>
        }
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="name" [disabled]="!canSave()" ariaLabel="Category name" /></erp-form-field>
        <erp-form-field label="Method" [required]="true"><erp-select [options]="methods" [value]="method()" (valueChange)="method.set($event)" [disabled]="!canSave()" ariaLabel="Depreciation method" /></erp-form-field>
        @if (method() === 'straight_line') {
          <erp-form-field label="Useful life in months" [required]="true" [hint]="life() ? 'That is ' + lifeText(+life()) + '.' : 'e.g. 60 for five years'"><erp-decimal-input [(value)]="life" [precision]="0" [disabled]="!canSave()" ariaLabel="Useful life in months" /></erp-form-field>
        } @else if (method() === 'reducing_balance') {
          <erp-form-field label="Rate a year" [required]="true"><erp-decimal-input [(value)]="rate" [precision]="4" suffix="%" [disabled]="!canSave()" ariaLabel="Yearly rate" /></erp-form-field>
        }
        @if (assetAccounts().length) {
          <h3>Accounts</h3>
          <erp-form-field label="Cost of the assets"><erp-select [options]="assetAccounts()" [value]="assetAccount()" (valueChange)="assetAccount.set($event)" [clearable]="true" [disabled]="!canSave()" placeholder="The company's posting account" ariaLabel="Asset account" /></erp-form-field>
          <erp-form-field label="Depreciation so far"><erp-select [options]="assetAccounts()" [value]="accumulatedAccount()" (valueChange)="accumulatedAccount.set($event)" [clearable]="true" [disabled]="!canSave()" placeholder="The company's posting account" ariaLabel="Depreciation so far account" /></erp-form-field>
          <erp-form-field label="Depreciation of the month"><erp-select [options]="expenseAccounts()" [value]="expenseAccount()" (valueChange)="expenseAccount.set($event)" [clearable]="true" [disabled]="!canSave()" placeholder="The company's posting account" ariaLabel="Depreciation expense account" /></erp-form-field>
        }
        @if (editing() && canEdit) {
          <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="active()" aria-label="Offered for new assets" (click)="active.set(!active())"><i></i></button> Offered for new assets</label>
        }
        @if (problem(); as msg) {
          <div class="note note-danger" role="alert">{{ msg }}</div>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="visible.set(false)">Close</button>
        @if (canSave()) {
          <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save category</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    h3 {
      margin: var(--sp-2) 0 0;
      font-size: 13px;
      font-weight: 600;
    }
    .chk {
      display: flex;
      align-items: center;
      gap: 10px;
    }
  `,
})
export class AssetCategoriesPage {
  private readonly api = inject(AssetsApi);
  private readonly accounts = inject(AccountsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  protected readonly canAdd = this.auth.can('acct.fixed_asset.create');
  protected readonly canEdit = this.auth.can('acct.fixed_asset.edit');
  protected readonly methods = METHODS;
  protected readonly lifeText = lifeText;
  protected readonly state = loadState<AssetCategory[]>();
  protected readonly submit = submitState();
  protected readonly problem = signal<string | null>(null);
  protected readonly visible = signal(false);
  protected readonly editing = signal<AssetCategory | null>(null);

  protected readonly name = signal('');
  protected readonly method = signal<AssetMethod | null>('straight_line');
  protected readonly life = signal('');
  protected readonly rate = signal('');
  protected readonly active = signal(true);
  protected readonly assetAccount = signal<string | null>(null);
  protected readonly accumulatedAccount = signal<string | null>(null);
  protected readonly expenseAccount = signal<string | null>(null);
  protected readonly assetAccounts = signal<Option[]>([]);
  protected readonly expenseAccounts = signal<Option[]>([]);

  protected readonly columns: GridColumn<AssetCategory>[] = [
    { field: 'name', header: 'Category' },
    { field: 'method', header: 'Depreciation', format: (c) => methodText(c) },
    { field: 'assets', header: 'Assets', type: 'qty', width: '110px' },
    { field: 'is_active', header: 'Status', type: 'badge', width: '130px', format: (c) => (c.is_active ? 'In use' : 'Not offered'), tone: (c) => (c.is_active ? 'success' : 'neutral') },
  ];

  constructor() {
    effect(() => {
      this.ctx.companyId();
      this.load();
    });
    if (this.auth.can('acct.account.view')) {
      this.accounts.accounts('asset').subscribe({ next: (a) => this.assetAccounts.set(options(a)), error: () => undefined });
      this.accounts.accounts('expense').subscribe({ next: (a) => this.expenseAccounts.set(options(a)), error: () => undefined });
    }
  }

  protected canSave(): boolean {
    return this.editing() ? this.canEdit : this.canAdd;
  }
  protected load(): void {
    this.state.run(this.api.categories());
  }

  protected open(c: AssetCategory | null): void {
    this.editing.set(c);
    this.name.set(c?.name ?? '');
    this.method.set(c?.method ?? 'straight_line');
    this.life.set(c?.life_months ? String(c.life_months) : '');
    this.rate.set(c && +c.yearly_rate ? c.yearly_rate : '');
    this.active.set(c?.is_active ?? true);
    this.assetAccount.set(c?.asset_account_id ?? null);
    this.accumulatedAccount.set(c?.accumulated_account_id ?? null);
    this.expenseAccount.set(c?.expense_account_id ?? null);
    this.problem.set(null);
    this.submit.reset();
    this.visible.set(true);
  }

  protected save(): void {
    const msg = this.name().trim() ? methodProblem(this.method(), this.life(), this.rate()) : 'Give the category a name.';
    this.problem.set(msg);
    if (msg) return;
    const c = this.editing();
    const method = this.method()!;
    this.submit.run(
      () =>
        this.api.saveCategory(c?.id ?? null, {
          name: this.name().trim(),
          method,
          ...(method === 'straight_line' ? { life_months: +this.life() } : {}),
          ...(method === 'reducing_balance' ? { yearly_rate: this.rate() } : {}),
          asset_account_id: this.assetAccount(),
          accumulated_account_id: this.accumulatedAccount(),
          expense_account_id: this.expenseAccount(),
          is_active: this.active(),
          ...(c ? { version: c.version } : {}),
        }),
      (r) => {
        this.visible.set(false);
        this.toast.success(c ? `${r.name} saved` : `${r.name} added`);
        this.load();
      },
    );
  }
}
