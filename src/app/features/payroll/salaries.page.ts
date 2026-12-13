import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Observable } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
} from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { formatMoney } from '../../shared/util/decimal';
import { listState, today } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { Employee, HrApi } from '../hr/hr.api';
import { PaySetupApi, PayComponent, SalaryRecord, SalaryRevision, Structure, salaryFields } from './setup.api';

/** Amounts of a salary as "BASIC 80,000 · EOBI 400". */
export function valuesText(v: Record<string, string> | null | undefined, money: (x: string) => string): string {
  return Object.entries(v ?? {}).map(([k, x]) => `${k} ${money(x)}`).join(' · ');
}

/**
 * Payroll → Salaries: an employee's first salary applies at once; a later change is proposed and applied
 * only when someone else approves it (never the proposer, never on their own salary). Approved changes
 * dated in the past pay arrears for periods already paid.
 */
@Component({
  selector: 'erp-salaries-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Salaries" subtitle="Give an employee a salary, and approve salary changes">
      @if (canCreate) {<button erp-button variant="primary" type="button" (click)="open()">Set a salary</button>}
    </erp-page-header>

    <erp-card [flush]="true">
      <div class="head">
        <span class="muted">Salary changes</span>
        <erp-select [options]="statuses" [value]="status()" (valueChange)="status.set($event ?? '')" ariaLabel="Status" />
      </div>
      @if (list.error(); as err) {
        <erp-error-state [problem]="err" (retry)="list.reload()" />
      } @else {
        <table class="erp-table" aria-label="Salary changes">
          <thead><tr><th>Employee</th><th>From</th><th>New amounts</th><th>Reason</th><th>Status</th><th></th></tr></thead>
          <tbody>
            @for (r of list.rows(); track r.id) {
              <tr>
                <td><strong>{{ r.employee_name }}</strong> <span class="muted">{{ r.employee_no }}</span></td>
                <td>{{ r.effective_from | date: 'd MMM y' }}</td>
                <td>{{ amounts(r.values) }}{{ r.rate && r.rate !== '0' ? ' · rate ' + r.rate : '' }}</td>
                <td>{{ r.reason }}@if (r.decision_comment) {<br /><span class="muted">{{ r.decision_comment }}</span>}</td>
                <td><erp-badge [tone]="r.status === 'approved' ? 'success' : r.status === 'rejected' ? 'danger' : 'warning'">{{ r.status === 'pending' ? 'Waiting for approval' : label(r.status) }}</erp-badge></td>
                <td class="act">
                  @if (r.status === 'pending' && canApprove) {
                    <button erp-button size="sm" variant="primary" type="button" [loading]="busy() === r.id" (click)="decide(r, true)">Approve</button>
                    <button erp-button size="sm" variant="ghost" type="button" [disabled]="busy() === r.id" (click)="decide(r, false)">Reject</button>
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="muted">{{ list.loading() ? 'Loading...' : 'No salary changes.' }}</td></tr>
            }
          </tbody>
        </table>
        @if (list.hasMore()) {<div class="more"><button erp-button size="sm" type="button" (click)="list.more()">Show more</button></div>}
      }
    </erp-card>

    <erp-dialog title="Set a salary" [(visible)]="openDlg" width="640px">
      <erp-form-field label="Employee" [required]="true"><erp-autocomplete [search]="hr.searchEmployees" [display]="empLabel" [(selected)]="emp" ariaLabel="Employee" /></erp-form-field>
      @if (emp()) {
        @if (history().length) {
          <p class="muted small">Current: {{ amounts(history()[0].values) }} ({{ history()[0].structure_code }}, from {{ day(history()[0].effective_from) }}). A change waits for someone else to approve it.</p>
        } @else {
          <p class="muted small">No salary yet: this one applies at once.</p>
        }
        <div class="grid">
          <erp-form-field label="Structure" [required]="true"><erp-select [options]="structureOptions()" [value]="structureId()" (valueChange)="pickStructure($event)" ariaLabel="Structure" /></erp-form-field>
          <erp-form-field label="From" [required]="true"><erp-input type="date" [(value)]="from" ariaLabel="Effective from" /></erp-form-field>
          @for (f of fields(); track f.code) {
            <erp-form-field [label]="f.name + ' (' + f.code + ')'"><erp-decimal-input [value]="f.value" (valueChange)="setField(f.code, $event)" [ariaLabel]="f.code" /></erp-form-field>
          }
          <erp-form-field label="Daily or hourly rate" hint="For daily, hourly and piece-rate staff."><erp-decimal-input [(value)]="rate" ariaLabel="Rate" /></erp-form-field>
          @if (history().length) {<erp-form-field label="Reason"><erp-input [(value)]="reason" ariaLabel="Reason" /></erp-form-field>}
        </div>
      }
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="openDlg.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [disabled]="!emp() || !structureId()" [loading]="saving()" (click)="save()">{{ history().length ? 'Send for approval' : 'Save salary' }}</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .head {
      display: flex;
      justify-content: space-between;
      gap: var(--sp-3);
      align-items: center;
      padding: var(--sp-3);
    }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-3) var(--sp-4);
      align-items: end;
    }
    .act {
      white-space: nowrap;
      text-align: right;
      width: 1%;
    }
    .more {
      padding: var(--sp-3);
    }
    .small {
      font-size: 12px;
    }
    .err {
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class SalariesPage {
  private readonly api = inject(PaySetupApi);
  protected readonly hr = inject(HrApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('payroll.salary.create');
  protected readonly canApprove = this.auth.can('payroll.salary.approve');
  protected readonly label = statusLabel;
  protected readonly day = dateOnly;
  protected readonly empLabel = (e: Employee) => `${e.name} (${e.employee_no})`;

  protected readonly statuses = [
    { value: '', label: 'Any status' },
    { value: 'pending', label: 'Waiting for approval' },
    { value: 'approved', label: 'Approved' },
    { value: 'rejected', label: 'Rejected' },
  ];
  protected readonly status = signal('pending');
  protected readonly list = listState<SalaryRevision>((c) => this.api.revisions(this.status(), c));
  protected readonly busy = signal<string | null>(null);

  protected readonly openDlg = signal(false);
  protected readonly emp = signal<Employee | null>(null);
  protected readonly history = signal<SalaryRecord[]>([]);
  private readonly components = signal<PayComponent[]>([]);
  private readonly structures = signal<Structure[]>([]);
  protected readonly structureOptions = computed(() => this.structures().map((s) => ({ value: s.id, label: `${s.name} (${s.code})` })));
  protected readonly structureId = signal<string | null>(null);
  protected readonly fields = signal<{ code: string; name: string; value: string }[]>([]);
  protected readonly from = signal(today());
  protected readonly rate = signal('');
  protected readonly reason = signal('');
  protected readonly saving = signal(false);
  protected readonly problem = signal<string | null>(null);

  constructor() {
    effect(() => {
      this.status();
      untracked(() => this.list.reload());
    });
    effect(() => {
      const e = this.emp();
      untracked(() => {
        this.history.set([]);
        if (e) this.api.salaries(e.id).subscribe({ next: (h) => this.prefill(h), error: (err: unknown) => this.toast.problem(toProblem(err)) });
      });
    });
  }

  protected amounts(v: Record<string, string> | null): string {
    return valuesText(v, (x) => formatMoney(x, 0));
  }

  protected open(): void {
    this.problem.set(null);
    this.emp.set(null);
    this.from.set(today());
    this.rate.set('');
    this.reason.set('');
    this.openDlg.set(true);
    if (!this.structures().length) {
      this.api.structures().subscribe({ next: (s) => this.structures.set(s), error: (e: unknown) => this.toast.problem(toProblem(e)) });
      this.api.components().subscribe({ next: (c) => this.components.set(c), error: () => undefined });
    }
  }

  private prefill(h: SalaryRecord[]): void {
    this.history.set(h);
    const last = h[0];
    this.rate.set(last?.rate && last.rate !== '0' ? last.rate : '');
    this.pickStructure(last?.structure_id ?? (this.structures().length === 1 ? this.structures()[0].id : null), last?.values ?? null);
  }

  protected pickStructure(id: string | null, values: Record<string, string> | null = null): void {
    this.structureId.set(id);
    const s = this.structures().find((x) => x.id === id) ?? null;
    this.fields.set(salaryFields(s, this.components()).map((f) => ({ ...f, value: values?.[f.code] ?? f.value })));
  }

  protected setField(code: string, v: string): void {
    this.fields.update((fs) => fs.map((f) => (f.code === code ? { ...f, value: v } : f)));
  }

  protected save(): void {
    const e = this.emp();
    const sid = this.structureId();
    if (!e || !sid) return;
    if (!this.from()) return this.problem.set('Enter the date the salary starts.');
    const values: Record<string, string> = {};
    for (const f of this.fields()) if (f.value !== '') values[f.code] = f.value;
    const body = { employee_id: e.id, structure_id: sid, effective_from: this.from(), values, rate: this.rate() || undefined, reason: this.reason().trim() || undefined };
    const revise = this.history().length > 0;
    this.saving.set(true);
    const src: Observable<unknown> = revise ? this.api.proposeRevision(body) : this.api.setSalary(body);
    src.subscribe({
      next: () => {
        this.saving.set(false);
        this.openDlg.set(false);
        this.toast.success(revise ? 'Salary change sent for approval' : `Salary set for ${e.name}`);
        this.list.reload();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        const p = toProblem(err);
        this.problem.set(p.detail ?? p.title);
      },
    });
  }

  protected decide(r: SalaryRevision, approve: boolean): void {
    this.busy.set(r.id);
    this.api.decideRevision(r.id, approve, '').subscribe({
      next: () => {
        this.busy.set(null);
        this.toast.success(approve ? `Salary change for ${r.employee_name} approved` : 'Salary change rejected');
        this.list.reload();
      },
      error: (e: unknown) => {
        this.busy.set(null);
        this.toast.problem(toProblem(e));
      },
    });
  }
}
