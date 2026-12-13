import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { ACCOUNT_TYPES, AccountRow, LedgerApi, SUBTYPES, accountProblem } from './ledger.api';

/** Text of an account's kind: "Running cost", "Bank". */
export function subtypeLabel(type: string, subtype: string): string {
  return SUBTYPES[type]?.find((s) => s.value === subtype)?.label ?? statusLabel(subtype);
}

/** Accounts shown for a type filter and a search on code or name; inactive ones only when asked. */
export function chartFilter(rows: AccountRow[], type: string | null, q: string, inactive: boolean): AccountRow[] {
  const s = q.trim().toLowerCase();
  return rows
    .filter((a) => (!type || a.type === type) && (inactive || a.is_active) && (!s || a.code.toLowerCase().includes(s) || a.name.toLowerCase().includes(s)))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Accounts → Chart of accounts: every ledger account by code. Accounts the system posts to (sales, stock,
 * receivables, the cash box) are marked; customer and vendor balances live in control accounts kept per party.
 */
@Component({
  selector: 'erp-chart-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Chart of accounts" subtitle="Every account the books keep, by code">
      @if (canCreate) {
        <button erp-button variant="primary" type="button" (click)="edit(null)">Add account</button>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-select [options]="types" [value]="type()" (valueChange)="type.set($event)" [clearable]="true" placeholder="All kinds" ariaLabel="Kind of account" />
        <erp-input type="search" [(value)]="q" placeholder="Code or name" ariaLabel="Search accounts" />
        <label class="chk"><input type="checkbox" [checked]="inactive()" (change)="inactive.set($any($event.target).checked)" /> Show accounts no longer used</label>
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="rows()"
        [loading]="chart.loading()"
        [error]="chart.error()"
        emptyTitle="No accounts match"
        emptyMessage="Clear the search or choose another kind."
        (retry)="load()"
        (rowClick)="edit($event)"
      />
    </erp-card>

    <erp-dialog [title]="editing() ? 'Account ' + editing()!.code : 'New account'" [(visible)]="open" width="560px">
      <div class="form">
        <erp-form-field label="Code" [required]="true" hint="Numbers group the chart: 1 assets, 2 liabilities, 3 equity, 4 income, 5–6 expenses.">
          <erp-input [(value)]="code" [disabled]="!!editing()" ariaLabel="Account code" />
        </erp-form-field>
        <erp-form-field label="Name" [required]="true">
          <erp-input [(value)]="name" ariaLabel="Account name" />
        </erp-form-field>
        <erp-form-field label="Kind" [required]="true">
          <erp-select [options]="types" [value]="formType()" (valueChange)="setType($event)" [disabled]="!!editing()" ariaLabel="Account kind" />
        </erp-form-field>
        <erp-form-field label="Shown in the statements as">
          <erp-select [options]="subtypes()" [value]="subtype()" (valueChange)="subtype.set($event)" ariaLabel="Account subtype" />
        </erp-form-field>
        @if (!editing()) {
          <label class="chk"><input type="checkbox" [checked]="group()" (change)="group.set($any($event.target).checked)" /> Heading only (groups other accounts, takes no entries)</label>
        } @else {
          <label class="chk"><input type="checkbox" [checked]="active()" (change)="active.set($any($event.target).checked)" /> In use</label>
          @if (editing()!.is_control) {
            <p class="muted note">A control account: its balance is kept per customer or vendor, and documents post to it.</p>
          }
        }
        @if (problem(); as msg) {
          <p class="err" role="alert">{{ msg }}</p>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Close</button>
        @if (editing() ? canEdit : canCreate) {
          <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Save account</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .bar {
      display: grid;
      grid-template-columns: 200px minmax(0, 1fr) auto;
      gap: var(--sp-3);
      padding: var(--sp-3);
      align-items: center;
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
      cursor: pointer;
    }
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    .note {
      font-size: 13px;
      margin: 0;
    }
    .err {
      color: var(--danger);
      font-size: 13px;
      margin: 0;
    }
  `,
})
export class ChartPage {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('acct.account.create');
  protected readonly canEdit = this.auth.can('acct.account.edit');
  protected readonly types = ACCOUNT_TYPES;

  protected readonly chart = loadState<AccountRow[]>([]);
  protected readonly type = signal<string | null>(null);
  protected readonly q = signal('');
  protected readonly inactive = signal(false);
  protected readonly rows = computed(() => chartFilter(this.chart.data() ?? [], this.type(), this.q(), this.inactive()));

  protected readonly open = signal(false);
  protected readonly editing = signal<AccountRow | null>(null);
  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly formType = signal<string | null>(null);
  protected readonly subtype = signal<string | null>(null);
  protected readonly group = signal(false);
  protected readonly active = signal(true);
  protected readonly saving = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly subtypes = computed(() => SUBTYPES[this.formType() ?? ''] ?? []);

  protected readonly columns: GridColumn<AccountRow>[] = [
    { field: 'code', header: 'Code', width: '100px' },
    { field: 'name', header: 'Account', format: (a) => (a.is_group ? `${a.name} (heading)` : a.name) },
    { field: 'type', header: 'Kind', width: '120px', format: (a) => ACCOUNT_TYPES.find((t) => t.value === a.type)?.label ?? a.type },
    { field: 'subtype', header: 'In statements as', width: '170px', format: (a) => subtypeLabel(a.type, a.subtype) },
    { field: 'roles', header: 'Posted to by', format: (a) => (a.roles ?? []).map(statusLabel).join(', ') },
    { field: 'is_active', header: 'Status', type: 'badge', width: '110px', format: (a) => (a.is_active ? 'In use' : 'Not used'), tone: (a) => (a.is_active ? 'success' : 'neutral') },
  ];

  constructor() {
    this.load();
  }

  protected load(): void {
    this.chart.run(this.api.chart());
  }

  protected edit(a: AccountRow | null): void {
    this.editing.set(a);
    this.code.set(a?.code ?? '');
    this.name.set(a?.name ?? '');
    this.formType.set(a?.type ?? null);
    this.subtype.set(a?.subtype ?? null);
    this.group.set(false);
    this.active.set(a?.is_active ?? true);
    this.problem.set(null);
    this.open.set(true);
  }

  protected setType(t: string | null): void {
    this.formType.set(t);
    this.subtype.set(SUBTYPES[t ?? '']?.[0]?.value ?? null);
  }

  protected save(): void {
    const a = this.editing();
    const msg = accountProblem({ code: this.code(), name: this.name(), type: this.formType() });
    this.problem.set(msg);
    if (msg || this.saving()) return;
    this.saving.set(true);
    const body = a
      ? { code: a.code, name: this.name().trim(), type: a.type, subtype: this.subtype() ?? a.subtype, is_active: this.active(), version: a.version }
      : { code: this.code().trim(), name: this.name().trim(), type: this.formType()!, subtype: this.subtype() ?? '', is_group: this.group() };
    this.api.saveAccount(a?.id ?? null, body).subscribe({
      next: (r) => {
        this.saving.set(false);
        this.open.set(false);
        this.toast.success(`Account ${r.code} saved`);
        this.load();
      },
      error: (e: unknown) => {
        this.saving.set(false);
        this.problem.set(toProblem(e).detail ?? toProblem(e).title);
      },
    });
  }
}
