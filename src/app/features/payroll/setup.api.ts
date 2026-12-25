import { Injectable, inject } from '@angular/core';
import { Observable, concat, map, of, toArray } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { dec, toFixed } from '../../shared/util/decimal';
import { PayCalendar, Run } from './payroll.api';

/**
 * Payroll setup, salaries, loans and one-off inputs (backend/internal/modules/payroll/http.go).
 * Component formulas use the engine's variables (BASIC, GROSS, PAID_DAYS, OT_PAY_HOURS, LOAN_DUE…)
 * and slab(x) for the income tax slabs of the pay group's country and tax year.
 */

export const COMPONENT_KINDS = [
  { value: 'earning', label: 'Earning' },
  { value: 'deduction', label: 'Deduction' },
  { value: 'employer_contribution', label: 'Employer contribution' },
];

export const CALCS = [
  { value: 'fixed', label: 'Fixed amount per employee' },
  { value: 'formula', label: 'Formula' },
  { value: 'input', label: 'Entered each month' },
];

export const ACCOUNT_ROLES = [
  { value: 'salary_expense', label: 'Salaries expense' },
  { value: 'payroll_tax_payable', label: 'Income tax withheld' },
  { value: 'social_security_payable', label: 'EOBI / social security payable' },
  { value: 'provident_fund_payable', label: 'Provident fund payable' },
  { value: 'staff_advances', label: 'Staff loans and advances' },
  { value: 'employer_contribution_expense', label: 'Employer contributions expense' },
];

export const FREQUENCIES = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'semi_monthly', label: 'Twice a month' },
  { value: 'biweekly', label: 'Every two weeks' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'daily', label: 'Daily' },
];

export interface PayComponent {
  id: string;
  code: string;
  name: string;
  kind: string;
  calc: string;
  formula: string;
  taxable: boolean;
  account_role: string;
  sort_order: number;
  is_active: boolean;
  version: number;
}

export interface FormulaCheck {
  valid: boolean;
  error: string;
  variables: string[] | null;
}

export interface ComponentBody {
  code: string;
  name: string;
  kind: string;
  calc: string;
  formula?: string;
  taxable: boolean;
  account_role?: string;
  sort_order: number;
}

/** PUT /payroll/components/{id} body: code, kind and how it is worked out stay as they were made. */
export interface ComponentChange {
  name: string;
  formula?: string;
  taxable: boolean;
  account_role?: string;
  sort_order: number;
  is_active: boolean;
  version: number;
}

export interface StructureLine {
  component_id: string;
  code: string;
  name: string;
  kind: string;
  default_value: string | null;
  formula_override: string;
  sort_order: number;
}

export interface Structure {
  id: string;
  code: string;
  name: string;
  version: number;
  lines: StructureLine[] | null;
}

export interface StructureBody {
  code: string;
  name: string;
  lines: { component: string; default_value?: string; formula_override?: string }[];
}

/** POST /payroll/structures/preview: a salary worked out without saving anything. */
export interface PreviewBody {
  structure_id: string;
  /** Takes the employee's attendance, salary, loans and tax so far, as a run would. */
  employee_id?: string;
  period_start?: string;
  values?: Record<string, string>;
  vars?: Record<string, string>;
  inputs?: Record<string, string>;
}
export interface PreviewLine {
  code: string;
  name: string;
  kind: string;
  amount: string;
  formula?: string;
}
export interface PreviewResult {
  valid: boolean;
  errors: { component?: string; code?: string; message: string; formula?: string }[] | null;
  period_start?: string | null;
  period_end?: string | null;
  vars: Record<string, string> | null;
  slip?: { lines: PreviewLine[] | null; gross: string; deductions: string; employer_contributions: string; net: string; taxable_gross: string; tax: string } | null;
}
/** When a pay group's periods start, close and are paid (payroll.Calendar). */
export interface PayGroupBody {
  code: string;
  name: string;
  frequency: string;
  country: string;
  tax_year_start_month: number;
  net_rounding: string;
  /** No attendance kept: only days marked absent or unpaid leave cut pay. */
  pay_without_attendance: boolean;
  calendar?: PayCalendar;
}

/** A tax slab: tax = fixed + rate × (income − from). rate is a fraction (0.11 = 11%). */
export interface SlabRow {
  from_amount: string;
  to_amount: string | null;
  fixed: string;
  rate: string;
}

export interface SalaryRevision {
  id: string;
  employee_id: string;
  employee_no: string;
  employee_name: string;
  structure_id: string;
  effective_from: string;
  values: Record<string, string> | null;
  rate: string;
  reason: string;
  status: string;
  proposed_at: string;
  decided_at: string | null;
  decision_comment: string;
  arrears_pay_date?: string | null;
  arrears?: string | null;
}

export interface SalaryRecord {
  id: string;
  effective_from: string;
  structure_id: string;
  structure_code: string;
  values: Record<string, string> | null;
  rate: string;
  created_at: string;
}

export interface SalaryBody {
  employee_id: string;
  structure_id: string;
  effective_from: string;
  values: Record<string, string>;
  rate?: string;
  reason?: string;
  /** Needed when the change starts in a period already paid: the difference goes in the run of this date. */
  arrears_pay_date?: string;
}

export interface LoanRow {
  id: string;
  doc_no: string;
  employee_id: string;
  employee_no: string;
  employee_name: string;
  kind: string;
  principal: string;
  outstanding: string;
  status: string;
  installments: number;
  disbursed_on: string;
  installment_amount: string;
  start_period: string;
}

export interface LoanBody {
  employee_id: string;
  kind: 'loan' | 'advance';
  principal: string;
  disbursed_on: string;
  method: 'cash' | 'bank';
  installment_amount: string;
  start_period: string;
}

export interface ComponentTotal {
  code: string;
  name: string;
  kind: string;
  employees: number;
  amount: string;
}

export interface RunSummary {
  headcount: number;
  error_count: number;
  totals: { gross: string; deductions: string; employer_contributions: string; net: string };
  departments: { department_id: string | null; code: string; name: string; headcount: number; gross: string; deductions: string; net: string }[] | null;
  components: ComponentTotal[] | null;
}

/** The tax year a date falls in, named by the year it ends (July 2026 to June 2027 is 2027). */
export function taxYearOf(date: string, startMonth = 7): number {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return startMonth === 1 ? y : m >= startMonth ? y + 1 : y;
}

/** Annual tax on an income under the slabs (the engine's slab()), to two decimals. */
export function slabTax(slabs: SlabRow[], income: string): string {
  const x = dec(income || 0);
  const s = [...slabs].sort((a, b) => dec(a.from_amount).cmp(dec(b.from_amount))).filter((r) => x.gte(dec(r.from_amount)) && (!r.to_amount || x.lt(dec(r.to_amount))));
  const r = s[s.length - 1];
  return r ? toFixed(dec(r.fixed || 0).plus(dec(r.rate || 0).times(x.minus(dec(r.from_amount)))), 2) : '0.00';
}

/** Problems with slabs, in order: each starts where the one before ends; only the last is open. */
export function slabsProblem(slabs: SlabRow[]): string | null {
  if (!slabs.length) return 'Add at least one slab.';
  for (let i = 0; i < slabs.length; i++) {
    const r = slabs[i];
    if (r.from_amount === '' || dec(r.from_amount || 0).lt(0)) return `Slab ${i + 1}: enter where it starts.`;
    if (r.to_amount && !dec(r.to_amount).gt(dec(r.from_amount || 0))) return `Slab ${i + 1}: it must end above where it starts.`;
    if (!r.to_amount && i < slabs.length - 1) return `Slab ${i + 1}: only the last slab can be open-ended.`;
    if (i > 0 && !dec(slabs[i - 1].to_amount || 0).eq(dec(r.from_amount || 0))) return `Slab ${i + 1} must start where slab ${i} ends.`;
  }
  return null;
}

/** The structure lines an employee's salary gives a value to: fixed or entered amounts, with defaults. */
export function salaryFields(s: Structure | null, components: PayComponent[]): { code: string; name: string; value: string }[] {
  const calc = new Map(components.map((c) => [c.code, c.calc]));
  return (s?.lines ?? []).filter((l) => calc.get(l.code) === 'fixed' && !l.formula_override).map((l) => ({ code: l.code, name: l.name, value: l.default_value ?? '' }));
}

const c = (code: string, name: string, kind: string, calc: string, formula: string, taxable: boolean, role: string, sort: number): ComponentBody => ({
  code, name, kind, calc, formula: formula || undefined, taxable, account_role: role, sort_order: sort,
});

/**
 * Pakistan starter (ADR-0036): basic, house rent 45% and medical 10% of basic (medical up to 10% is
 * not taxed), overtime from the shift's rates on basic/208 hours, unpaid days, EOBI (1% / 5% of the
 * minimum wage, Rs 40,000), income tax spread over the months left in the tax year, loan installments.
 */
export const PK_PAYROLL = {
  components: [
    c('BASIC', 'Basic salary', 'earning', 'fixed', '', true, 'salary_expense', 10),
    c('HRA', 'House rent allowance', 'earning', 'formula', 'round(BASIC * 0.45, 0)', true, 'salary_expense', 20),
    c('MEDICAL', 'Medical allowance', 'earning', 'formula', 'round(BASIC * 0.10, 0)', false, 'salary_expense', 30),
    c('OT', 'Overtime', 'earning', 'formula', 'round(OT_PAY_HOURS * BASIC / 208, 0)', true, 'salary_expense', 40),
    c('BONUS', 'Bonus', 'earning', 'input', '', true, 'salary_expense', 45),
    c('LOP', 'Unpaid days', 'deduction', 'formula', 'round((BASIC + HRA + MEDICAL) / PERIOD_DAYS * LOP_DAYS, 0)', true, 'salary_expense', 50),
    c('EOBI', 'EOBI (employee 1%)', 'deduction', 'fixed', '', false, 'social_security_payable', 70),
    c('TAX', 'Income tax', 'deduction', 'formula', 'max(round((slab(YTD_TAXABLE + TAXABLE_GROSS * (MONTHS_LEFT + 1) + OTHER_ANNUAL_INCOME) - YTD_TAX) / (MONTHS_LEFT + 1), 0), 0)', false, 'payroll_tax_payable', 80),
    c('LOAN', 'Loan installment', 'deduction', 'formula', 'LOAN_DUE', false, 'staff_advances', 90),
    c('EOBI_ER', 'EOBI (employer 5%)', 'employer_contribution', 'fixed', '', false, 'social_security_payable', 110),
  ],
  structure: {
    code: 'STAFF',
    name: 'Monthly staff',
    lines: [
      { component: 'BASIC' },
      { component: 'HRA' },
      { component: 'MEDICAL' },
      { component: 'OT' },
      { component: 'BONUS' },
      { component: 'LOP' },
      { component: 'EOBI', default_value: '400' },
      { component: 'TAX' },
      { component: 'LOAN' },
      { component: 'EOBI_ER', default_value: '2000' },
    ],
  } as StructureBody,
  group: { code: 'MONTHLY', name: 'Monthly staff', frequency: 'monthly', country: 'PK', tax_year_start_month: 7, net_rounding: '1', pay_without_attendance: true } as PayGroupBody,
  /** Salaried slabs for tax year 2027 (July 2026 to June 2027), Finance Act 2026. */
  slabs: [
    { from_amount: '0', to_amount: '600000', fixed: '0', rate: '0' },
    { from_amount: '600000', to_amount: '1200000', fixed: '0', rate: '0.01' },
    { from_amount: '1200000', to_amount: '2200000', fixed: '6000', rate: '0.11' },
    { from_amount: '2200000', to_amount: '3200000', fixed: '116000', rate: '0.20' },
    { from_amount: '3200000', to_amount: '4100000', fixed: '316000', rate: '0.25' },
    { from_amount: '4100000', to_amount: '5600000', fixed: '541000', rate: '0.29' },
    { from_amount: '5600000', to_amount: '7000000', fixed: '976000', rate: '0.32' },
    { from_amount: '7000000', to_amount: null, fixed: '1424000', rate: '0.35' },
  ] as SlabRow[],
  slabYear: 2027,
};

/** What of the starter is not there yet (matched by code). */
export function missingPayroll(components: PayComponent[], structures: Structure[], groups: { code: string }[], slabsSaved: boolean) {
  const has = (list: { code: string }[], code: string) => list.some((x) => x.code === code);
  return {
    components: PK_PAYROLL.components.filter((x) => !has(components, x.code)),
    structure: !has(structures, PK_PAYROLL.structure.code),
    group: !has(groups, PK_PAYROLL.group.code),
    slabs: !slabsSaved,
  };
}

const salaryBody = (b: SalaryBody) =>
  clean({ ...b, effective_from: rfc3339(b.effective_from), arrears_pay_date: b.arrears_pay_date ? rfc3339(b.arrears_pay_date) : undefined });

@Injectable({ providedIn: 'root' })
export class PaySetupApi {
  private readonly api = inject(ApiClient);

  components(): Observable<PayComponent[]> {
    return this.api.list<PayComponent>('/payroll/components', { limit: 500 }, { silent: true }).pipe(map((p) => p.data));
  }

  addComponent(body: ComponentBody): Observable<{ id: string }> {
    return this.api.post<{ id: string }>('/payroll/components', clean(body), { silent: true });
  }

  changeComponent(id: string, body: ComponentChange): Observable<PayComponent> {
    return this.api.put<PayComponent>(`/payroll/components/${id}`, clean(body), { silent: true });
  }

  checkFormula(formula: string): Observable<FormulaCheck> {
    return this.api.post<FormulaCheck>('/payroll/formulas/check', { formula }, { silent: true });
  }

  structures(): Observable<Structure[]> {
    return this.api.list<Structure>('/payroll/structures', { limit: 500 }, { silent: true }).pipe(map((p) => p.data));
  }

  addStructure(body: StructureBody): Observable<{ id: string }> {
    return this.api.post<{ id: string }>('/payroll/structures', clean(body), { silent: true });
  }

  preview(body: PreviewBody): Observable<PreviewResult> {
    return this.api.post<PreviewResult>('/payroll/structures/preview', clean({ ...body, period_start: body.period_start ? rfc3339(body.period_start) : undefined }), { silent: true });
  }
  addPayGroup(body: PayGroupBody): Observable<{ id: string }> {
    return this.api.post<{ id: string }>('/payroll/pay-groups', body, { silent: true });
  }

  changePayGroup(id: string, body: PayGroupBody & { is_active: boolean; version: number }): Observable<unknown> {
    return this.api.put(`/payroll/pay-groups/${id}`, body, { silent: true });
  }

  taxSlabs(country: string, taxYear: number): Observable<SlabRow[]> {
    return this.api.list<SlabRow>('/payroll/tax-slabs', { country, tax_year: taxYear }, { silent: true }).pipe(map((p) => p.data));
  }

  setTaxSlabs(country: string, taxYear: number, slabs: SlabRow[]): Observable<void> {
    return this.api.put<void>('/payroll/tax-slabs', { country, tax_year: taxYear, slabs: slabs.map((s) => ({ ...s, to_amount: s.to_amount || null, fixed: s.fixed || '0', rate: s.rate || '0' })) }, { silent: true });
  }

  /** Adds what is missing of the Pakistan starter, in order; answers how many things were added. */
  addStarter(todo: ReturnType<typeof missingPayroll>): Observable<number> {
    const steps: Observable<unknown>[] = [
      ...todo.components.map((x) => this.addComponent(x)),
      ...(todo.structure ? [this.addStructure(PK_PAYROLL.structure)] : []),
      ...(todo.group ? [this.addPayGroup(PK_PAYROLL.group)] : []),
      ...(todo.slabs ? [this.setTaxSlabs('PK', PK_PAYROLL.slabYear, PK_PAYROLL.slabs)] : []),
    ];
    return steps.length ? concat(...steps).pipe(toArray(), map((r) => r.length)) : of(0);
  }

  revisions(status: string | null, cursor: string | null, employeeId: string | null = null): Observable<Page<SalaryRevision>> {
    return this.api.list<SalaryRevision>('/payroll/salary-revisions', { status: status || null, employee_id: employeeId, cursor, limit: 50 }, { silent: true });
  }

  proposeRevision(body: SalaryBody): Observable<SalaryRevision> {
    return this.api.post<SalaryRevision>('/payroll/salary-revisions', salaryBody(body), { silent: true });
  }

  decideRevision(id: string, approve: boolean, comment: string): Observable<SalaryRevision> {
    return this.api.post<SalaryRevision>(`/payroll/salary-revisions/${id}/${approve ? 'approve' : 'reject'}`, { comment }, { silent: true });
  }

  salaries(employeeId: string): Observable<SalaryRecord[]> {
    return this.api.list<SalaryRecord>(`/payroll/employees/${employeeId}/salaries`, { limit: 50 }, { silent: true }).pipe(map((p) => p.data));
  }

  setSalary(body: SalaryBody): Observable<{ arrears: string }> {
    return this.api.post<{ arrears: string }>('/payroll/salaries', salaryBody(body), { silent: true });
  }

  loans(status: string | null, cursor: string | null): Observable<Page<LoanRow>> {
    return this.api.list<LoanRow>('/payroll/loans', { status: status || null, cursor, limit: 50 }, { silent: true });
  }

  addLoan(body: LoanBody): Observable<LoanRow> {
    return this.api.post<LoanRow>('/payroll/loans', { ...body, disbursed_on: rfc3339(body.disbursed_on), start_period: rfc3339(body.start_period) }, { silent: true });
  }

  addInput(employeeId: string, code: string, amount: string, date: string, note: string): Observable<void> {
    return this.api.post<void>('/payroll/inputs', clean({ employee_id: employeeId, code, amount, effective_date: rfc3339(date), note: note || undefined }), { silent: true });
  }

  addPieceWork(body: { employee_id: string; work_date: string; item_id?: string; qty: string; rate: string; note?: string }): Observable<{ id: string }> {
    return this.api.post<{ id: string }>('/payroll/piece-work', clean({ ...body, work_date: rfc3339(body.work_date) }), { silent: true });
  }

  encashLeave(body: { employee_id: string; leave_type_id: string; year: number; days: string; pay_date: string }): Observable<void> {
    return this.api.post<void>('/payroll/leave-encashments', { ...body, pay_date: rfc3339(body.pay_date) }, { silent: true });
  }

  finalSettlement(employeeId: string, lastDay: string): Observable<Run> {
    return this.api.post<Run>('/payroll/final-settlements', { employee_id: employeeId, last_day: rfc3339(lastDay) }, { silent: true });
  }

  summary(runId: string): Observable<RunSummary> {
    return this.api.get<RunSummary>(`/payroll/runs/${runId}/summary`, undefined, { silent: true });
  }
}

