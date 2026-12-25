import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { roleLabel } from './roles';
import { ACCOUNT_TYPES, AccountRow, LedgerApi, SUBTYPES, accountProblem } from './ledger.api';
import { LINKS } from '../reports/link-style';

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
  imports: [RouterLink, ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Chart of accounts" subtitle="Every account the books keep, by code">
      @if (canRoles) {
        <a erp-button routerLink="/accounts/posting-accounts">Posting accounts</a>
      }
      @if (canCreate) {
        <button erp-button variant="primary" type="button" (click)="edit(null)">Add account</button>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <div class="seg" role="group" aria-label="Kind of account">
          <button type="button" [attr.aria-pressed]="!type()" (click)="type.set(null)">All</button>
          @for (t of types; track t.value) {
            <button type="button" [attr.aria-pressed]="type() === t.value" (click)="type.set(t.value)">{{ t.label }}</button>
          }
        </div>
        <erp-input class="search end" type="search" [(value)]="q" placeholder="Code or name" ariaLabel="Search accounts" />
        <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="inactive()" aria-label="Show accounts no longer used" (click)="inactive.set(!inactive())"><i></i></button> No longer used</label>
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

    <erp-dialog [title]="editing() ? 'Account ' + editing()!.code : 'New account'" [(visible)]="open" [side]="true" width="440px">
      <div class="form">
        @if (editing(); as a) {
          @if (a.is_control) {
            <div class="note note-info">A control account: its balance is kept per customer or vendor, and documents post to it.</div>
          }
          @if (a.roles.length) {
            <div class="note note-info">The system posts here by itself: {{ roleText(a) }}.</div>
          }
        }
        <erp-form-field label="Code" [required]="true" hint="Numbers group the chart: 1 assets, 2 liabilities, 3 equity, 4 income, 5 and 6 expenses.">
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
          <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="group()" aria-label="Heading only" (click)="group.set(!group())"><i></i></button> Heading only: groups other accounts, takes no entries</label>
        } @else {
          <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="active()" aria-label="In use" (click)="active.set(!active())"><i></i></button> In use</label>
          @if (canLedger && !editing()!.is_group) {
            <a [routerLink]="['/accounts/statements']" [queryParams]="{ tab: 'gl', account: editing()!.id }">See its ledger</a>
          }
        }
        @if (problem(); as msg) {
          <div class="note note-danger" role="alert">{{ msg }}</div>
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
  styles: [
    LINKS,
    `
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
  `,
  ],
})
export class ChartPage {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('acct.account.create');
  protected readonly canEdit = this.auth.can('acct.account.edit');
  protected readonly canRoles = this.auth.can('acct.account.view');
  protected readonly canLedger = this.auth.can('reports.acct.view');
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
    { field: 'roles', header: 'Posted to by', format: (a) => (a.roles ?? []).map(roleLabel).join(', ') },
    { field: 'is_active', header: 'Status', type: 'badge', width: '110px', format: (a) => (a.is_active ? 'In use' : 'Not used'), tone: (a) => (a.is_active ? 'success' : 'neutral') },
  ];

  constructor() {
    this.load();
  }

  protected roleText(a: AccountRow): string {
    return a.roles.map(roleLabel).join(', ').toLowerCase();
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
