import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, ErrorStateComponent, FactsComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { PayrollApi, Payslip, payslipSections } from './payroll.api';

/** One payslip: earnings, deductions and employer costs, with the formula behind each line. */
@Component({
  selector: 'erp-payslip-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, ButtonComponent, CardComponent, ErrorStateComponent, FactsComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    @if (state.error(); as err) {
      <erp-page-header title="Payslip" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-page-header title="Payslip" />
      <erp-card><erp-skeleton [lines]="8" height="22px" /></erp-card>
    } @else {
      @let p = state.data()!;
      <erp-page-header [title]="'Payslip · ' + p.name" [subtitle]="p.employee_no + ' · ' + day(p.period_start) + ' – ' + day(p.period_end)">
        <a erp-button [routerLink]="['/payroll/runs', p.run_id]">The run</a>
        <button erp-button type="button" (click)="print()">Print</button>
      </erp-page-header>
      <div class="doc-stack">
        @if (p.error) {
          <div class="note note-danger">{{ p.error }}</div>
        }
        <erp-card>
          <erp-facts [facts]="facts()" />
        </erp-card>
        @for (s of sections(); track s.kind) {
          <erp-card [title]="label(s.kind)" [flush]="true">
            <table class="erp-table">
              <thead>
                <tr><th>Code</th><th>Line</th><th>How it is worked out</th><th class="num">Amount</th></tr>
              </thead>
              <tbody>
                @for (l of s.lines; track l.code) {
                  <tr>
                    <td>{{ l.code }}</td>
                    <td>{{ l.name }}</td>
                    <td class="muted">{{ l.formula }}</td>
                    <td class="num">{{ l.amount | money }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr><th colspan="3">Total</th><th class="num">{{ total(s.lines) | money }}</th></tr>
              </tfoot>
            </table>
          </erp-card>
        }
      </div>
    }
  `,
})
export class PayslipPage {
  private readonly api = inject(PayrollApi);

  readonly id = input.required<string>();

  protected readonly state = loadState<Payslip>();
  protected readonly day = dateOnly;
  protected readonly label = statusLabel;
  protected readonly sections = computed(() => payslipSections(this.state.data()?.lines));
  protected readonly facts = computed<[string, string][]>(() => {
    const p = this.state.data();
    if (!p) return [];
    return [
      ['Gross pay', formatMoney(p.gross)],
      ['Deductions', formatMoney(p.deductions)],
      ['Taxable', formatMoney(p.taxable_gross)],
      ['Tax', formatMoney(p.tax)],
      ['Net pay', formatMoney(p.net)],
      ['Employer contributions', formatMoney(p.employer_contributions)],
    ];
  });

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

  protected print(): void {
    window.print();
  }
}
