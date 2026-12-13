import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { toProblem } from '../../core/errors/problem';
import { AutocompleteComponent, ButtonComponent, CardComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { Employee, HrApi } from '../hr/hr.api';
import { PaySetupApi } from './setup.api';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dateOnly, monthRange } from '../../shared/util/dates';
import { listState, loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { PayGroup, PayrollApi, Run, runBody } from './payroll.api';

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

/** Payroll runs: one per pay group and period. */
@Component({
  selector: 'erp-run-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, CardComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Payroll runs" subtitle="Work out, approve, post and pay salaries" />
    <div class="doc-stack">
      @if (canCreate) {
        <erp-card title="New run">
          <erp-problem-note [problem]="submit.problem()" />
          <div class="doc-head">
            <erp-form-field label="Pay group" [required]="true" [error]="submit.errors()['pay_group_id']" [hint]="groupHint()">
              @if (groupOptions().length) {
                <erp-select [options]="groupOptions()" [value]="groupPick()" (valueChange)="pickGroup($event)" [clearable]="!(groups.data() ?? []).length" placeholder="Choose the pay group" ariaLabel="Pay group" />
              }
              @if (!(groups.data() ?? []).length && !groups.loading()) {
                <erp-input [(value)]="groupId" placeholder="Pay group id" ariaLabel="Pay group id" />
              }
            </erp-form-field>
            <erp-form-field label="From" [required]="true" [error]="submit.errors()['period_start']">
              <erp-input type="date" [(value)]="start" ariaLabel="Period start" />
            </erp-form-field>
            <erp-form-field label="To" [required]="true" [error]="submit.errors()['period_end']">
              <erp-input type="date" [(value)]="end" ariaLabel="Period end" />
            </erp-form-field>
          </div>
          <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="create()">Open run</button>
        </erp-card>
        <erp-card title="Final settlement">
          <p class="muted">For someone leaving: salary to the last day, unused leave paid out, loans recovered. Record the exit on the employee first.</p>
          <div class="doc-head">
            <erp-form-field label="Employee"><erp-autocomplete [search]="hr.searchEmployees" [display]="empLabel" [(selected)]="leaver" ariaLabel="Leaving employee" /></erp-form-field>
            <erp-form-field label="Last working day"><erp-input type="date" [(value)]="lastDay" ariaLabel="Last working day" /></erp-form-field>
          </div>
          <button erp-button type="button" [disabled]="!leaver() || !lastDay()" [loading]="settling()" (click)="settle()">Open final settlement</button>
        </erp-card>
      }
      <erp-card [flush]="true">
        <erp-data-grid
          [columns]="columns"
          [rows]="list.rows()"
          [loading]="list.loading()"
          [error]="list.error()"
          [hasMore]="list.hasMore()"
          emptyTitle="No payroll runs"
          emptyMessage="Open a run for a pay group and a period."
          (loadMore)="list.more()"
          (retry)="list.reload()"
          (rowClick)="open($event)"
        />
      </erp-card>
    </div>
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
  protected readonly empLabel = (e: Employee) => `${e.name} (${e.employee_no})`;
  protected readonly leaver = signal<Employee | null>(null);
  protected readonly lastDay = signal(today());
  protected readonly settling = signal(false);

  protected settle(): void {
    const e = this.leaver();
    if (!e) return;
    this.settling.set(true);
    this.setup.finalSettlement(e.id, this.lastDay()).subscribe({
      next: (r) => {
        this.settling.set(false);
        this.toast.success(`Final settlement ${r.doc_no} opened`, `Compute it to see what ${e.name} is owed.`);
        void this.router.navigate(['/payroll/runs', r.id]);
      },
      error: (err: unknown) => {
        this.settling.set(false);
        this.toast.problem(toProblem(err));
      },
    });
  }

  protected readonly list = listState<Run>((cursor) => this.api.runs(cursor));
  protected readonly groups = loadState<PayGroup[]>();
  protected readonly groupOptions = computed(() => payGroupOptions(this.groups.data() ?? [], this.list.rows()));
  protected readonly groupHint = computed(() => {
    if (this.groups.loading()) return 'Loading pay groups…';
    if ((this.groups.data() ?? []).length) return '';
    return this.groups.error() ? 'The pay group list is not open to you: pick one from an earlier run or paste its id.' : 'No pay groups yet: they are set up under payroll structures.';
  });
  protected readonly groupId = signal('');
  protected readonly groupPick = computed(() => (this.groupOptions().some((o) => o.value === this.groupId()) ? this.groupId() : null));
  protected readonly start = signal(monthRange(today()).from);
  protected readonly end = signal(monthRange(today()).to);
  protected readonly submit = submitState();

  protected readonly columns: GridColumn<Run>[] = [
    { field: 'doc_no', header: 'Run', width: '140px' },
    { field: 'period_start', header: 'Period', format: (r) => `${dateOnly(r.period_start)} – ${dateOnly(r.period_end)}` },
    { field: 'kind', header: 'Kind', format: (r) => statusLabel(r.kind) },
    { field: 'employee_count', header: 'Staff', width: '80px' },
    { field: 'gross', header: 'Gross', type: 'money' },
    { field: 'deductions', header: 'Deductions', type: 'money' },
    { field: 'net', header: 'Net pay', type: 'money' },
    { field: 'status', header: 'Status', type: 'badge', format: (r) => statusLabel(r.status) + (r.error_count ? ` · ${r.error_count} errors` : ''), tone: (r) => (r.error_count ? 'danger' : statusTone(r.status)) },
  ];

  constructor() {
    effect(() => {
      this.ctx.companyId();
      this.list.reload();
      if (this.canCreate) this.groups.run(this.api.payGroups(), (list) => {
        if (list.length === 1 && !this.groupId()) this.groupId.set(list[0].id);
      });
    });
  }

  protected pickGroup(id: string | null): void {
    this.groupId.set(id ?? '');
  }

  protected create(): void {
    const errors: Record<string, string> = {};
    if (!UUID.test(this.groupId().trim())) errors['pay_group_id'] = 'Choose or paste the pay group.';
    if (!this.start()) errors['period_start'] = 'Enter the first day.';
    if (!this.end() || this.end() < this.start()) errors['period_end'] = 'The last day is before the first.';
    if (!this.submit.check(errors)) return;
    this.submit.run(
      (key) => this.api.createRun(runBody(this.groupId(), this.start(), this.end()), key),
      (run) => {
        this.toast.success(`Run ${run.doc_no} opened`);
        void this.router.navigate(['/payroll/runs', run.id]);
      },
    );
  }

  protected open(r: Run): void {
    void this.router.navigate(['/payroll/runs', r.id]);
  }
}
