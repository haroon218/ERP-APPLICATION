import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
  StatusStepperComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dateOnly } from '../../shared/util/dates';
import { listState, loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { saveText } from '../../shared/util/download';
import { Payslip, PayrollApi, RUN_STEPS, Run, RunAction, runActions } from './payroll.api';
import { PaySetupApi, RunSummary } from './setup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';

const ACTIONS: Record<RunAction, { label: string; perm: string; text: string }> = {
  compute: { label: 'Work out pay', perm: 'payroll.run.compute', text: 'Payslips are worked out from salaries, attendance, leave and loans. Attendance days of the period are locked.' },
  unlock: { label: 'Unlock', perm: 'payroll.run.compute', text: 'The payslips are cleared and attendance is unlocked so it can be corrected.' },
  approve: { label: 'Approve', perm: 'payroll.run.approve', text: 'The run is approved and can be posted to the books.' },
  post: { label: 'Post to books', perm: 'payroll.run.post', text: 'Salary expense and what is owed to staff are booked.' },
  pay: { label: 'Pay salaries', perm: 'payroll.run.pay', text: 'Net pay is paid from the bank or cash account.' },
  reverse: { label: 'Reverse', perm: 'payroll.run.cancel', text: 'The posting is reversed with counter-entries and loan deductions are given back.' },
};

/** One payroll run: totals, the next step, and its payslips. */
@Component({
  selector: 'erp-run-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MoneyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
      FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    StatusStepperComponent,
    DataGridComponent,
  ],
  template: `
    @if (state.error(); as err) {
      <erp-page-header title="Payroll run" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-page-header title="Payroll run" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let r = state.data()!;
      <erp-page-header [title]="r.kind === 'regular' ? 'Payroll run ' + r.doc_no : label(r.kind) + ' ' + r.doc_no" [subtitle]="day(r.period_start) + ' to ' + day(r.period_end)" back="/payroll/runs" backLabel="Payroll runs">
        <erp-badge header-badge [tone]="tone(r.status)">{{ label(r.status) }}</erp-badge>
        @if (canExport && (r.status === 'posted' || r.status === 'paid')) {
          <button erp-button type="button" [loading]="downloading()" (click)="bankFile()">Bank file</button>
        }
        @for (a of actions(); track a) {
          <button erp-button [variant]="a === primary() ? 'primary' : a === 'reverse' ? 'ghost' : 'secondary'" type="button" [loading]="busy() === a" (click)="ask(a)">{{ actionLabel(a) }}</button>
        }
      </erp-page-header>

      <div class="doc-stack">
        <erp-problem-note [problem]="actionError()" />
        @if (r.error_count) {
          <div class="note note-danger">{{ r.error_count }} payslip(s) could not be worked out. Open them to see why, fix the data and work out pay again.</div>
        }
        <erp-status-stepper [steps]="steps" [current]="r.status" />
        <div class="kpis">
          <div><b>{{ r.employee_count }}</b><span>Staff paid</span></div>
          <div><b>{{ r.gross | money }}</b><span>Gross pay</span></div>
          <div><b>{{ r.deductions | money }}</b><span>Deductions</span></div>
          <div class="good"><b>{{ r.net | money }}</b><span>Net pay</span></div>
          <div><b>{{ r.employer_contributions | money }}</b><span>Employer contributions</span></div>
        </div>
        @if (summary(); as sm) {
          @if (sm.components?.length) {
            <div class="sum">
              <erp-card title="By department" [flush]="true">
                <div class="scroll"><table class="erp-table" aria-label="Totals by department">
                  <thead><tr><th>Department</th><th class="num">Staff</th><th class="num">Gross</th><th class="num">Deductions</th><th class="num">Net</th></tr></thead>
                  <tbody>
                    @for (d of sm.departments ?? []; track $index) {
                      <tr><td>{{ d.name || 'No department' }}</td><td class="num">{{ d.headcount }}</td><td class="num">{{ d.gross | money }}</td><td class="num">{{ d.deductions | money }}</td><td class="num">{{ d.net | money }}</td></tr>
                    }
                  </tbody>
                </table></div>
              </erp-card>
              <erp-card title="By component" [flush]="true">
                <div class="scroll"><table class="erp-table" aria-label="Totals by component">
                  <thead><tr><th>Component</th><th class="num">Staff</th><th class="num">Amount</th></tr></thead>
                  <tbody>
                    @for (c of sm.components ?? []; track c.code) {
                      <tr><td>{{ c.name }} <span class="muted">{{ c.code }}</span></td><td class="num">{{ c.employees }}</td><td class="num">{{ c.amount | money }}</td></tr>
                    }
                  </tbody>
                </table></div>
              </erp-card>
            </div>
          }
        }
        <erp-card title="Payslips" [flush]="true">
          <erp-data-grid
            [columns]="columns"
            [rows]="slips.rows()"
            [loading]="slips.loading()"
            [error]="slips.error()"
            [hasMore]="slips.hasMore()"
            emptyTitle="No payslips yet"
            emptyMessage="Work out pay to make the payslips."
            (loadMore)="slips.more()"
            (retry)="slips.reload()"
            (rowClick)="openSlip($event)"
          />
        </erp-card>
      </div>
    }

    <erp-dialog [title]="confirm() ? actionLabel(confirm()!) : ''" [(visible)]="confirmOpen">
      <p>{{ confirm() ? actionText(confirm()!) : '' }}</p>
      @if (confirm() === 'pay') {
        <erp-form-field label="Paid from">
          <erp-select [options]="methods" [(value)]="method" ariaLabel="Paid from" />
        </erp-form-field>
      }
      @if (confirm() === 'pay' || confirm() === 'reverse') {
        <erp-form-field label="Date">
          <erp-input type="date" [(value)]="date" ariaLabel="Date" />
        </erp-form-field>
      }
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="confirmOpen.set(false)">Go back</button>
        <button erp-button [variant]="confirm() === 'reverse' ? 'danger' : 'primary'" type="button" (click)="run()">{{ confirm() ? actionLabel(confirm()!) : '' }}</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .kpis {
      margin: 0;
    }
    .scroll {
      overflow-x: auto;
    }
    .sum {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
      gap: var(--sp-4);
    }
  `,
})
export class RunDetailPage {
  private readonly api = inject(PayrollApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();

  protected readonly canExport = this.auth.can('payroll.run.export');
  private readonly canSlips = this.auth.can('payroll.payslip.view');
  protected readonly steps: string[] = RUN_STEPS;
  protected readonly day = dateOnly;
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;
  protected readonly methods: { value: 'bank' | 'cash'; label: string }[] = [
    { value: 'bank', label: 'Bank' },
    { value: 'cash', label: 'Cash' },
  ];

  private readonly setup = inject(PaySetupApi);
  protected readonly summary = signal<RunSummary | null>(null);
  protected readonly state = loadState<Run>();
  protected readonly slips = listState<Payslip>((cursor) => this.api.payslips(this.id(), cursor));
  protected readonly busy = signal<RunAction | null>(null);
  protected readonly downloading = signal(false);
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly confirm = signal<RunAction | null>(null);
  protected readonly confirmOpen = signal(false);
  protected readonly method = signal<'bank' | 'cash' | null>('bank');
  protected readonly date = signal(today());

  protected readonly actions = computed(() => {
    const r = this.state.data();
    return r ? runActions(r.status).filter((a) => this.auth.can(ACTIONS[a].perm)) : [];
  });
  /** The one step forward: compute first, then approve, post, pay. */
  protected readonly primary = computed(() => {
    const next: Record<string, RunAction> = { draft: 'compute', computed: 'approve', approved: 'post', posted: 'pay' };
    return next[this.state.data()?.status ?? ''] ?? null;
  });
  protected readonly columns: GridColumn<Payslip>[] = [
    { field: 'name', header: 'Employee' },
    { field: 'employee_no', header: 'Number', width: '130px' },
    { field: 'gross', header: 'Gross', type: 'money' },
    { field: 'deductions', header: 'Deductions', type: 'money' },
    { field: 'tax', header: 'Tax', type: 'money' },
    { field: 'net', header: 'Net pay', type: 'money' },
    { field: 'error', header: 'Problem', width: '100px', type: 'badge', format: (p) => (p.error ? 'Error' : ''), tone: () => 'danger' },
  ];

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.state.run(this.api.run(this.id()));
    this.summary.set(null);
    this.setup.summary(this.id()).subscribe({ next: (s) => this.summary.set(s), error: () => undefined });
    if (this.canSlips) this.slips.reload();
  }

  protected actionLabel(a: RunAction): string {
    return ACTIONS[a].label;
  }

  protected actionText(a: RunAction): string {
    return ACTIONS[a].text;
  }

  protected ask(a: RunAction): void {
    this.confirm.set(a);
    const end = dateOnly(this.state.data()?.period_end);
    this.date.set(a === 'pay' && end > today() ? end : today());
    this.confirmOpen.set(true);
  }

  protected run(): void {
    const r = this.state.data();
    const a = this.confirm();
    if (!r || !a) return;
    this.confirmOpen.set(false);
    this.busy.set(a);
    this.actionError.set(null);
    const call =
      a === 'pay' ? this.api.pay(r.id, this.method() ?? 'bank', this.date()) : a === 'reverse' ? this.api.reverse(r.id, this.date()) : this.api.runAction(r.id, a);
    call.subscribe({
      next: () => {
        this.busy.set(null);
        this.toast.success(`Run ${r.doc_no}: ${ACTIONS[a].label.toLowerCase()} done`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(null);
        this.actionError.set(toProblem(e));
        if (toProblem(e).status === 409) this.load();
      },
    });
  }

  protected bankFile(): void {
    const r = this.state.data();
    if (!r) return;
    this.downloading.set(true);
    this.api.bankFile(r.id).subscribe({
      next: (csv) => {
        this.downloading.set(false);
        saveText(`salary-transfer-${r.doc_no}.csv`, csv);
      },
      error: (e: unknown) => {
        this.downloading.set(false);
        this.actionError.set(toProblem(e));
      },
    });
  }

  protected openSlip(p: Payslip): void {
    void this.router.navigate(['/payroll/payslips', p.id]);
  }
}
