import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { PrintDoc, PrintService } from '../../shared/data/print.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { sum, toFixed } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { PayrollApi, Payslip, PayslipLine, payslipSections } from './payroll.api';

/** Printed with the company's payslip layout. */
const PAYSLIP = 'payroll.payslip' as unknown as PrintDoc;

/** One payslip: earnings, deductions and employer costs, with the formula behind each line. */
@Component({
  selector: 'erp-payslip-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, ButtonComponent, CardComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    @if (state.error(); as err) {
      <erp-page-header title="Payslip" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-page-header title="Payslip" />
      <erp-card><erp-skeleton [lines]="8" height="22px" /></erp-card>
    } @else {
      @let p = state.data()!;
      <erp-page-header [title]="'Payslip of ' + p.name" [subtitle]="p.employee_no + ', ' + day(p.period_start) + ' to ' + day(p.period_end)" [back]="'/payroll/runs/' + p.run_id" backLabel="The run">
        <button erp-button variant="primary" type="button" [disabled]="!!p.error" [loading]="printer.busy()" (click)="print()">Print payslip</button>
      </erp-page-header>
      <div class="doc-stack">
        @if (p.error) {
          <div class="note note-danger">{{ p.error }}</div>
        }
        <div class="kpis">
          <div><b>{{ p.gross | money }}</b><span>Gross pay</span></div>
          <div><b>{{ p.deductions | money }}</b><span>Deductions, with {{ p.tax | money }} tax</span></div>
          <div class="good"><b>{{ p.net | money }}</b><span>Net pay</span></div>
          <div><b>{{ p.employer_contributions | money }}</b><span>Paid by the company on top</span></div>
        </div>
        @for (s of sections(); track s.kind) {
          <erp-card [title]="section(s.kind)" [flush]="true">
            <div class="scroll"><table class="erp-table">
              <thead>
                <tr><th>Line</th><th>Code</th><th>How it is worked out</th><th class="num">Amount</th></tr>
              </thead>
              <tbody>
                @for (l of s.lines; track l.code) {
                  <tr>
                    <td>{{ l.name }}</td>
                    <td class="muted">{{ l.code }}</td>
                    <td class="muted"><span [title]="used(l)">{{ l.formula || 'Fixed or entered amount' }}</span></td>
                    <td class="num">{{ l.amount | money }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr><td colspan="3">Total</td><td class="num">{{ total(s.lines) | money }}</td></tr>
              </tfoot>
            </table></div>
          </erp-card>
        }
      </div>
    }
  `,
  styles: `
    .kpis {
      margin: 0;
    }
    .scroll {
      overflow-x: auto;
    }
  `,
})
export class PayslipPage {
  private readonly api = inject(PayrollApi);

  readonly id = input.required<string>();

  protected readonly state = loadState<Payslip>();
  protected readonly day = dateOnly;
  protected readonly printer = inject(PrintService);
  protected readonly sections = computed(() => payslipSections(this.state.data()?.lines));
  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.state.run(this.api.payslip(this.id()));
  }

  protected total(lines: { amount: string }[]): string {
    return toFixed(sum(lines.map((l) => l.amount)), 2);
  }

  protected section(kind: string): string {
    return kind === 'earning' ? 'Earnings' : kind === 'deduction' ? 'Deductions' : kind === 'employer_contribution' ? 'Paid by the company' : statusLabel(kind);
  }

  /** Values the formula was worked out with, as a tooltip. */
  protected used(l: PayslipLine): string {
    return Object.entries(l.inputs ?? {}).map(([k, v]) => `${k} = ${v}`).join(', ');
  }

  protected print(): void {
    this.printer.print(PAYSLIP, this.id());
  }
}
