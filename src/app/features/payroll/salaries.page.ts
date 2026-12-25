import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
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
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { dateOnly, monthRange } from '../../shared/util/dates';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { submitState } from '../../shared/util/submit';
import { dec, formatMoney } from '../../shared/util/decimal';
import { listState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { Employee, HrApi, employeeName, employeeNumber } from '../hr/hr.api';
import { PaySetupApi, PayComponent, SalaryRecord, SalaryRevision, Structure, salaryFields } from './setup.api';

/** Amounts of a salary as "BASIC 80,000 · EOBI 400". */
export function valuesText(v: Record<string, string> | null | undefined, money: (x: string) => string): string {
  return Object.entries(v ?? {}).map(([k, x]) => `${k} ${money(x)}`).join(' · ');
}

/** Old and new amounts side by side; `diff` is "+5,000.00", "-500.00" or empty. */
export function compareValues(before: Record<string, string> | null | undefined, after: Record<string, string> | null | undefined): { code: string; before: string; after: string; diff: string }[] {
  const codes = [...new Set([...Object.keys(after ?? {}), ...Object.keys(before ?? {})])];
  return codes.map((code) => {
    const b = before?.[code] ?? '0';
    const a = after?.[code] ?? '0';
    const d = dec(a).minus(dec(b));
    return { code, before: b, after: a, diff: d.eq(0) ? '' : `${d.gt(0) ? '+' : ''}${formatMoney(d.toString())}` };
  });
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
    MoneyPipe,
    DataGridComponent,
    ProblemNoteComponent,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Salaries" subtitle="A first salary applies at once; a later change waits for someone else to approve it">
      @if (canCreate) {
        <button erp-button variant="primary" type="button" (click)="open()">Set a salary</button>
      }
    </erp-page-header>

    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-autocomplete class="search" [search]="hr.searchEmployees" [display]="employeeName" [detail]="employeeNumber" [(selected)]="who" placeholder="All employees" ariaLabel="Changes of" />
        <erp-select class="filter" [options]="statuses" [value]="status()" (valueChange)="status.set($event ?? '')" ariaLabel="Status" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        [emptyTitle]="status() === 'pending' ? 'Nothing waiting for approval' : 'No salary changes'"
        emptyMessage="Changes to a salary appear here. A first salary is set with Set a salary."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="show($event)"
      />
    </erp-card>

    <erp-dialog title="Salary change" [side]="true" [visible]="!!selected()" (visibleChange)="$event || selected.set(null)" width="520px">
      @if (selected(); as r) {
        <div class="doc-stack">
          <erp-problem-note [problem]="decision.problem()" />
          <div class="who"><strong>{{ r.employee_name }}</strong><erp-badge [tone]="tone(r.status)">{{ statusText(r.status) }}</erp-badge></div>
          <dl class="facts">
            <div><dt>Starts on</dt><dd>{{ day(r.effective_from) }}</dd></div>
            <div><dt>Structure</dt><dd>{{ structureName(r.structure_id) }}</dd></div>
            <div><dt>Asked on</dt><dd>{{ day(r.proposed_at) }}</dd></div>
            @if (r.arrears_pay_date) {<div><dt>Arrears paid with run of</dt><dd>{{ day(r.arrears_pay_date) }}</dd></div>}
            @if (r.arrears && +r.arrears) {<div><dt>Arrears</dt><dd>{{ r.arrears | money }}</dd></div>}
            @if (r.decided_at) {<div><dt>Decided on</dt><dd>{{ day(r.decided_at) }}</dd></div>}
          </dl>
          <table class="erp-table" aria-label="Amounts">
            <thead><tr><th>Amount</th><th class="num">{{ r.status === 'pending' ? 'Now' : 'Before' }}</th><th class="num">New</th><th class="num">Change</th></tr></thead>
            <tbody>
              @for (x of compare(); track x.code) {
                <tr><td>{{ x.code }}</td><td class="num">{{ x.before | money }}</td><td class="num"><strong>{{ x.after | money }}</strong></td><td class="num">{{ x.diff }}</td></tr>
              }
            </tbody>
          </table>
          @if (r.reason) {<div><span class="muted">Reason</span><br />{{ r.reason }}</div>}
          @if (r.decision_comment) {<div><span class="muted">Comment</span><br />{{ r.decision_comment }}</div>}
          @if (r.status === 'pending' && canApprove) {
            <erp-form-field label="Comment" [error]="decision.errors()['comment']" hint="Needed when you reject."><erp-input [(value)]="comment" ariaLabel="Decision comment" /></erp-form-field>
          }
        </div>
      }
      <ng-container dialog-footer>
        @if (selected()?.status === 'pending' && canApprove) {
          <button erp-button type="button" [disabled]="decision.saving()" (click)="decide(false)">Reject</button>
          <button erp-button variant="primary" type="button" [loading]="decision.saving()" (click)="decide(true)">Approve</button>
        } @else {
          <button erp-button type="button" (click)="selected.set(null)">Close</button>
        }
      </ng-container>
    </erp-dialog>

    <erp-dialog title="Set a salary" [side]="true" [(visible)]="openDlg" width="560px">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Employee" [required]="true"><erp-autocomplete [search]="hr.searchEmployees" [display]="employeeName" [detail]="employeeNumber" [(selected)]="emp" placeholder="Type a name" ariaLabel="Employee" /></erp-form-field>
        @if (emp()) {
          <div class="note" [class.note-info]="!history().length" [class.note-warning]="history().length">
            {{ history().length ? 'This changes an existing salary, so someone else has to approve it.' : 'No salary yet: this one applies at once.' }}
          </div>
          <div class="doc-head">
            <erp-form-field label="Structure" [required]="true" [error]="submit.errors()['structure_id']" [hint]="structures().length ? '' : 'Add a structure in Payroll setup first.'"><erp-select [options]="structureOptions()" [value]="structureId()" (valueChange)="pickStructure($event)" ariaLabel="Structure" /></erp-form-field>
            <erp-form-field label="Starts on" [required]="true" [error]="submit.errors()['effective_from']"><erp-input type="date" [(value)]="from" ariaLabel="Effective from" /></erp-form-field>
            @for (f of fields(); track f.code) {
              <erp-form-field [label]="f.name"><erp-decimal-input [value]="f.value" (valueChange)="setField(f.code, $event)" [ariaLabel]="f.code" /></erp-form-field>
            }
            <erp-form-field label="Daily or hourly rate" hint="Only for daily, hourly and piece-rate staff."><erp-decimal-input [(value)]="rate" ariaLabel="Rate" /></erp-form-field>
            @if (past()) {
              <erp-form-field label="Pay arrears with the run of" hint="For periods already paid at the old salary." [error]="submit.errors()['arrears_pay_date']"><erp-input type="date" [(value)]="arrearsOn" ariaLabel="Arrears pay date" /></erp-form-field>
            }
          </div>
          @if (history().length) {
            <erp-form-field label="Reason"><erp-input [(value)]="reason" placeholder="Yearly increase" ariaLabel="Reason" /></erp-form-field>
            <div>
              <strong>Earlier salaries</strong>
              <ul class="rows hist">
                @for (h of history(); track h.id) {
                  <li><span>{{ day(h.effective_from) }}</span><span class="muted">{{ h.structure_code }}</span><span class="amt">{{ amounts(h.values) }}{{ +h.rate ? ' · rate ' + h.rate : '' }}</span></li>
                }
              </ul>
            </div>
          }
        }
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="openDlg.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [disabled]="!emp()" [loading]="submit.saving()" (click)="save()">{{ history().length ? 'Send for approval' : 'Save salary' }}</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .who {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 16px;
    }
    .hist > li {
      padding-inline: 0;
      font-size: 13px;
    }
    .amt {
      margin-inline-start: auto;
      text-align: end;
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
  protected readonly tone = statusTone;
  protected readonly employeeName = employeeName;
  protected readonly employeeNumber = employeeNumber;
  protected readonly day = dateOnly;

  protected readonly statuses = [
    { value: '', label: 'Any status' },
    { value: 'pending', label: 'Waiting' },
    { value: 'approved', label: 'Approved' },
    { value: 'rejected', label: 'Rejected' },
  ];
  protected readonly status = signal('pending');
  protected readonly who = signal<Employee | null>(null);
  protected readonly list = listState<SalaryRevision>((c) => this.api.revisions(this.status(), c, this.who()?.id ?? null));
  protected readonly columns: GridColumn<SalaryRevision>[] = [
    { field: 'employee_name', header: 'Employee' },
    { field: 'employee_no', header: 'Number', width: '130px' },
    { field: 'effective_from', header: 'Starts on', type: 'date', width: '110px' },
    { field: 'values', header: 'New amounts', format: (r) => this.amounts(r.values) + (Number(r.rate) ? ` · rate ${r.rate}` : '') },
    { field: 'reason', header: 'Reason' },
    { field: 'status', header: 'Status', type: 'badge', width: '110px', format: (r) => this.statusText(r.status), tone: (r) => statusTone(r.status) },
  ];

  protected readonly selected = signal<SalaryRevision | null>(null);
  private readonly before = signal<SalaryRecord | null>(null);
  protected readonly compare = computed(() => compareValues(this.before()?.values, this.selected()?.values));
  protected readonly comment = signal('');
  protected readonly decision = submitState();

  protected readonly openDlg = signal(false);
  protected readonly emp = signal<Employee | null>(null);
  protected readonly history = signal<SalaryRecord[]>([]);
  private readonly components = signal<PayComponent[]>([]);
  protected readonly structures = signal<Structure[]>([]);
  protected readonly structureOptions = computed(() => this.structures().map((s) => ({ value: s.id, label: `${s.name} (${s.code})` })));
  protected readonly structureId = signal<string | null>(null);
  protected readonly fields = signal<{ code: string; name: string; value: string }[]>([]);
  protected readonly from = signal(today());
  protected readonly rate = signal('');
  protected readonly reason = signal('');
  /** The change starts in an earlier month: periods already paid need a date for the arrears. */
  protected readonly past = computed(() => this.history().length > 0 && this.from() < monthRange(today()).from);
  protected readonly arrearsOn = signal(today());
  protected readonly submit = submitState();

  constructor() {
    this.api.structures().subscribe({ next: (s) => this.structures.set(s), error: () => undefined });
    this.api.components().subscribe({ next: (c) => this.components.set(c), error: () => undefined });
    effect(() => {
      this.status();
      this.who();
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

  protected statusText(s: string): string {
    return s === 'pending' ? 'Waiting' : statusLabel(s);
  }

  protected structureName(id: string): string {
    return this.structures().find((s) => s.id === id)?.name ?? '';
  }

  protected show(r: SalaryRevision): void {
    this.decision.reset();
    this.comment.set('');
    this.before.set(null);
    this.selected.set(r);
    this.api.salaries(r.employee_id).subscribe({
      // The salary this change replaces: the latest one that starts before it.
      next: (list) => this.selected()?.id === r.id && this.before.set(list.find((h) => dateOnly(h.effective_from) < dateOnly(r.effective_from)) ?? null),
      error: () => undefined,
    });
  }

  protected open(): void {
    this.submit.reset();
    this.emp.set(null);
    this.from.set(today());
    this.arrearsOn.set(today());
    this.rate.set('');
    this.reason.set('');
    this.openDlg.set(true);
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
    if (!e) return;
    const errors: Record<string, string> = {};
    if (!this.structureId()) errors['structure_id'] = 'Choose the structure.';
    if (!this.from()) errors['effective_from'] = 'Enter the day the salary starts.';
    if (!this.submit.check(errors)) return;
    const values: Record<string, string> = {};
    for (const f of this.fields()) if (f.value !== '') values[f.code] = f.value;
    const body = {
      employee_id: e.id,
      structure_id: this.structureId()!,
      effective_from: this.from(),
      values,
      rate: this.rate() || undefined,
      reason: this.reason().trim() || undefined,
      arrears_pay_date: this.past() ? this.arrearsOn() || undefined : undefined,
    };
    const revise = this.history().length > 0;
    this.submit.run<unknown>(
      () => (revise ? this.api.proposeRevision(body) : this.api.setSalary(body)),
      () => {
        this.openDlg.set(false);
        this.toast.success(revise ? 'Salary change sent for approval' : `Salary set for ${e.name}`);
        this.list.reload();
      },
    );
  }

  protected decide(approve: boolean): void {
    const r = this.selected();
    if (!r || !this.decision.check(approve || this.comment().trim() ? {} : { comment: 'Say why it is rejected.' })) return;
    this.decision.run(
      () => this.api.decideRevision(r.id, approve, this.comment().trim()),
      () => {
        this.selected.set(null);
        this.toast.success(approve ? `Salary change for ${r.employee_name} approved` : 'Salary change rejected');
        this.list.reload();
      },
    );
  }
}
