import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { Employee, HrApi, employeeName, employeeNumber } from '../hr/hr.api';
import { PaySetupApi } from './setup.api';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatMoney, sum } from '../../shared/util/decimal';
import { addDays, dateOnly, monthRange } from '../../shared/util/dates';
import { listState, loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { PayGroup, PayPeriod, PayrollApi, Run, runBody } from './payroll.api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL = '00000000-0000-0000-0000-000000000000';

/**
 * Pay group choices: the pay group list, or (without payroll.structure.view) the pay groups of
 * earlier runs.
 */
export function payGroupOptions(groups: Pick<PayGroup, 'id' | 'code' | 'name' | 'frequency'>[], runs: Pick<Run, 'pay_group_id' | 'doc_no'>[]): { value: string; label: string }[] {
  if (groups.length) return groups.map((g) => ({ value: g.id, label: `${g.name} (${g.code}) · ${statusLabel(g.frequency)}` }));
  const seen = new Map<string, string>();
  for (const r of runs) if (r.pay_group_id && r.pay_group_id !== NIL && !seen.has(r.pay_group_id)) seen.set(r.pay_group_id, r.doc_no);
  return [...seen].map(([value, doc]) => ({ value, label: `Pay group of ${doc}` }));
}

/** Pay period choices: "1 Dec 2026 – 31 Dec 2026", and which run already covers it. */
export function periodOptions(periods: PayPeriod[]): { value: string; label: string }[] {
  return periods.map((p) => ({ value: dateOnly(p.start), label: `${dateOnly(p.start)} to ${dateOnly(p.end)}${p.run_no ? ` · ${p.run_no}` : ''}` }));
}

/** The period to pay next: the one after the last run, or without any run the one that covers today. */
export function nextPeriod(periods: PayPeriod[], day: string): PayPeriod | undefined {
  let last = -1;
  periods.forEach((p, i) => p.run_no && (last = i));
  return last >= 0 ? periods[last + 1] : periods.find((p) => dateOnly(p.start) <= day && day <= dateOnly(p.end));
}

const OTHER = 'other';

/** Payroll runs: one per pay group and period. A run and a final settlement are opened in a drawer. */
@Component({
  selector: 'erp-run-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Payroll runs" subtitle="Work out, approve, post and pay salaries">
      @if (canCreate) {
        <button erp-button type="button" (click)="openSettle()">Final settlement</button>
        <button erp-button variant="primary" type="button" (click)="openNew()">New run</button>
      }
    </erp-page-header>
    <div class="kpis">
      <div [class.warn]="stats().open"><b>{{ stats().open }}</b><span>Not posted yet</span></div>
      <div [class.warn]="stats().unpaid !== '0.00'"><b>{{ stats().unpaid }}</b><span>Posted, still to pay</span></div>
      <div><b>{{ stats().last }}</b><span>Net pay of the latest run</span></div>
    </div>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No payroll runs yet"
        emptyMessage="Open a run for a pay group and a period, then work out pay."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      >
        @if (canCreate) {
          <button grid-empty-action erp-button variant="primary" type="button" (click)="openNew()">New run</button>
        }
      </erp-data-grid>
    </erp-card>

    <erp-dialog title="New payroll run" [side]="true" [(visible)]="newOpen" width="460px">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Pay group" [required]="true" [error]="submit.errors()['pay_group_id']" [hint]="groupHint()">
          @if (groupOptions().length) {
            <erp-select [options]="groupOptions()" [value]="groupPick()" (valueChange)="pickGroup($event)" placeholder="Choose the pay group" ariaLabel="Pay group" />
          }
        </erp-form-field>
        @if (periodChoices().length > 1) {
          <erp-form-field label="Period" [required]="true" [hint]="periodHint()" [error]="submit.errors()['period']">
            <erp-select [options]="periodChoices()" [value]="period()" (valueChange)="pickPeriod($event)" ariaLabel="Period" />
          </erp-form-field>
        }
        @if (periodChoices().length <= 1 || period() === other) {
          <div class="doc-head">
            <erp-form-field label="First day" [required]="true" [error]="submit.errors()['period_start']">
              <erp-input type="date" [(value)]="start" ariaLabel="Period start" />
            </erp-form-field>
            <erp-form-field label="Last day" [required]="true" [error]="submit.errors()['period_end']">
              <erp-input type="date" [(value)]="end" ariaLabel="Period end" />
            </erp-form-field>
          </div>
        }
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="newOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="create()">Open run</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog title="Final settlement" [side]="true" [(visible)]="settleOpen" width="460px">
      <div class="doc-stack">
        <p class="muted">For someone leaving: salary to the last day, unused leave paid out and loans recovered. Record the exit on the employee first.</p>
        <erp-problem-note [problem]="settling.problem()" />
        <erp-form-field label="Employee" [required]="true" [error]="settling.errors()['employee_id']">
          <erp-autocomplete [search]="hr.searchEmployees" [display]="employeeName" [detail]="employeeNumber" [selected]="leaver()" (selectedChange)="pickLeaver($event)" placeholder="Type a name" ariaLabel="Leaving employee" />
        </erp-form-field>
        <erp-form-field label="Last working day" [required]="true" [error]="settling.errors()['last_day']">
          <erp-input type="date" [(value)]="lastDay" ariaLabel="Last working day" />
        </erp-form-field>
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="settleOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="settling.saving()" (click)="settle()">Open final settlement</button>
      </ng-container>
    </erp-dialog>
  `,
})
export class RunListPage {
  private readonly api = inject(PayrollApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  protected readonly canCreate = inject(AuthStore).can('payroll.run.create');
  protected readonly hr = inject(HrApi);
  private readonly setup = inject(PaySetupApi);
  protected readonly employeeName = employeeName;
  protected readonly employeeNumber = employeeNumber;
  protected readonly other = OTHER;

  protected readonly list = listState<Run>((cursor) => this.api.runs(cursor));
  protected readonly stats = computed(() => {
    const rows = this.list.rows();
    return {
      open: rows.filter((r) => ['draft', 'computed', 'approved'].includes(r.status)).length,
      unpaid: formatMoney(sum(rows.filter((r) => r.status === 'posted').map((r) => r.net))),
      last: formatMoney(rows.find((r) => r.kind === 'regular' && r.status !== 'draft' && r.status !== 'reversed')?.net ?? '0'),
    };
  });
  protected readonly columns: GridColumn<Run>[] = [
    { field: 'doc_no', header: 'Run', width: '130px' },
    { field: 'period_start', header: 'Period', format: (r) => `${dateOnly(r.period_start)} to ${dateOnly(r.period_end)}` },
    { field: 'kind', header: 'Kind', width: '140px', format: (r) => statusLabel(r.kind) },
    { field: 'employee_count', header: 'Staff', type: 'qty', width: '70px', format: (r) => String(r.employee_count) },
    { field: 'gross', header: 'Gross', type: 'money' },
    { field: 'deductions', header: 'Deductions', type: 'money' },
    { field: 'net', header: 'Net pay', type: 'money' },
    { field: 'status', header: 'Status', type: 'badge', width: '150px', format: (r) => statusLabel(r.status) + (r.error_count ? ` · ${r.error_count} errors` : ''), tone: (r) => (r.error_count ? 'danger' : statusTone(r.status)) },
  ];

  protected readonly newOpen = signal(false);
  protected readonly groups = loadState<PayGroup[]>();
  protected readonly groupOptions = computed(() => payGroupOptions(this.groups.data() ?? [], this.list.rows()));
  protected readonly groupHint = computed(() => {
    if (this.groups.loading()) return 'Loading pay groups…';
    if (this.groupOptions().length) return '';
    return this.groups.error() ? 'You may not see the pay groups, and there is no earlier run to take one from.' : 'No pay groups yet. Add one in Payroll setup, then put employees in it.';
  });
  protected readonly groupId = signal('');
  protected readonly groupPick = computed(() => (this.groupOptions().some((o) => o.value === this.groupId()) ? this.groupId() : null));
  private readonly periods = signal<PayPeriod[]>([]);
  protected readonly periodChoices = computed(() => [...periodOptions(this.periods()), { value: OTHER, label: 'Other dates' }]);
  protected readonly period = signal<string>(OTHER);
  private readonly chosen = computed(() => this.periods().find((p) => dateOnly(p.start) === this.period()) ?? null);
  protected readonly periodHint = computed(() => {
    const p = this.chosen();
    return p ? `${p.days} days, paid on ${dateOnly(p.pay_date)}${p.cutoff !== p.end ? `; attendance closes on ${dateOnly(p.cutoff)}` : ''}.` : '';
  });
  protected readonly start = signal(monthRange(today()).from);
  protected readonly end = signal(monthRange(today()).to);
  protected readonly submit = submitState();

  protected readonly settleOpen = signal(false);
  protected readonly leaver = signal<Employee | null>(null);
  protected readonly lastDay = signal(today());
  protected readonly settling = submitState();

  constructor() {
    effect(() => {
      this.ctx.companyId();
      this.list.reload();
      if (this.canCreate)
        this.groups.run(this.api.payGroups().pipe(map((g) => g.filter((x) => x.is_active))), (list) => {
          if (list.length === 1 && !this.groupId()) this.pickGroup(list[0].id);
        });
    });
  }

  protected openNew(): void {
    this.submit.reset();
    if (this.groupId()) this.loadPeriods(this.groupId());
    this.newOpen.set(true);
  }

  protected openSettle(): void {
    this.settling.reset();
    this.leaver.set(null);
    this.lastDay.set(today());
    this.settleOpen.set(true);
  }

  protected pickGroup(id: string | null): void {
    this.groupId.set(id ?? '');
    this.periods.set([]);
    this.period.set(OTHER);
    if (id) this.loadPeriods(id);
  }

  /** The group's own calendar; the next period to pay is offered. Without the right to read it, dates are typed. */
  private loadPeriods(id: string): void {
    this.api.periods(id, addDays(today(), -62), 6).subscribe({
      next: (list) => {
        if (this.groupId() !== id) return;
        this.periods.set(list);
        const next = nextPeriod(list, today());
        if (next) this.pickPeriod(dateOnly(next.start));
      },
      error: () => undefined,
    });
  }

  protected pickPeriod(value: string | null): void {
    this.period.set(value ?? OTHER);
    const p = this.chosen();
    if (!p) return;
    this.start.set(dateOnly(p.start));
    this.end.set(dateOnly(p.end));
  }

  protected create(): void {
    const errors: Record<string, string> = {};
    if (!UUID.test(this.groupId().trim())) errors['pay_group_id'] = 'Choose the pay group.';
    if (this.chosen()?.run_no) errors['period'] = `${this.chosen()!.run_no} already covers this period.`;
    if (!this.start()) errors['period_start'] = 'Enter the first day.';
    if (!this.end() || this.end() < this.start()) errors['period_end'] = 'The last day is before the first.';
    if (!this.submit.check(errors)) return;
    this.submit.run(
      (key) => this.api.createRun(runBody(this.groupId(), this.start(), this.end()), key),
      (run) => {
        this.newOpen.set(false);
        this.toast.success(`Run ${run.doc_no} opened`);
        this.open(run);
      },
    );
  }

  protected pickLeaver(e: Employee | null): void {
    this.leaver.set(e);
    if (e?.exit_date) this.lastDay.set(dateOnly(e.exit_date));
  }

  protected settle(): void {
    const e = this.leaver();
    const errors: Record<string, string> = {};
    if (!e) errors['employee_id'] = 'Choose who is leaving.';
    if (!this.lastDay()) errors['last_day'] = 'Enter the last working day.';
    if (!this.settling.check(errors) || !e) return;
    this.settling.run(
      () => this.setup.finalSettlement(e.id, this.lastDay()),
      (r) => {
        this.settleOpen.set(false);
        this.toast.success(`Final settlement ${r.doc_no} opened`, `Work out pay to see what ${e.name} is owed.`);
        this.open(r);
      },
    );
  }

  protected open(r: Run): void {
    void this.router.navigate(['/payroll/runs', r.id]);
  }
}
