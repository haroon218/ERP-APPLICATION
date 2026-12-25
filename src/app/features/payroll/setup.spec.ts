import { dec } from '../../shared/util/decimal';
import { shiftProblem } from '../hr/hr-setup.page';
import { EmployeeForm, employeeBody, parsePunchCsv } from '../hr/hr.api';
import { installmentCount, loanProblem } from './loans.page';
import { nextPeriod, periodOptions } from './run-list.page';
import { compareValues, valuesText } from './salaries.page';
import { previewBody } from './setup.page';
import { PK_PAYROLL, PayComponent, SlabRow, Structure, missingPayroll, salaryFields, slabTax, slabsProblem, taxYearOf } from './setup.api';

describe('People → HR setup and punches', () => {
  it('reads a fingerprint machine file: header skipped, 0/1 as in/out, bad lines reported', () => {
    const { rows, bad } = parsePunchCsv('User ID,Time,State\n101,2026-12-10 09:02,0\n101;2026-12-10 17:31;out\n\n102\t2026-12-10T08:55\nxx,not a date\n');
    expect(rows.length).toBe(3);
    expect(rows[0].device_user_id).toBe('101');
    expect(rows[0].direction).toBe('in');
    expect(rows[1].direction).toBe('out');
    expect(rows[2].direction).toBeUndefined();
    expect(rows[0].punched_at).toMatch(/^2026-12-\d{2}T\d{2}:\d{2}:00Z$/);
    expect(bad).toEqual([6]);
  });

  it('checks a shift', () => {
    expect(shiftProblem({ code: 'DAY', name: 'Day', start: '09:00', end: '17:00' })).toBeNull();
    expect(shiftProblem({ code: 'N', name: 'Night', start: '22:00', end: '06:00' })).toBeNull();
    expect(shiftProblem({ code: '', name: 'Day', start: '09:00', end: '17:00' })).toContain('code');
    expect(shiftProblem({ code: 'X', name: 'X', start: '09:00', end: '09:00' })).toContain('same time');
  });

  it('sends the department, pay group and shift chosen on the form, and keeps the rest', () => {
    const form: EmployeeForm = {
      employeeNo: '', name: 'Sana', phone: '', email: '', nationalId: '', branchId: null, joinDate: '2026-12-01',
      contractType: 'permanent', payType: 'monthly', weeklyOff: [0], deviceUserId: '', departmentId: 'd2', payGroupId: 'pg', shiftId: null,
    };
    const body = employeeBody(form, { department_id: 'd1', grade_id: 'g1', default_shift_id: 's1', manager_id: 'm1' } as never);
    expect(body.department_id).toBe('d2');
    expect(body.pay_group_id).toBe('pg');
    expect(body.default_shift_id).toBeUndefined();
    expect(body.grade_id).toBe('g1');
    expect(body.manager_id).toBe('m1');
  });
});

describe('Payroll → Setup', () => {
  it('names the tax year by the year it ends', () => {
    expect(taxYearOf('2026-12-13')).toBe(2027);
    expect(taxYearOf('2026-06-30')).toBe(2026);
    expect(taxYearOf('2026-07-01')).toBe(2027);
    expect(taxYearOf('2026-03-01', 1)).toBe(2026);
  });

  it('works out yearly tax on the 2026-27 salaried slabs', () => {
    const s = PK_PAYROLL.slabs;
    expect(slabTax(s, '500000')).toBe('0.00');
    expect(slabTax(s, '1000000')).toBe('4000.00');
    expect(slabTax(s, '1800000')).toBe('72000.00');
    expect(slabTax(s, '3600000')).toBe('416000.00');
    expect(slabTax(s, '7500000')).toBe('1599000.00');
  });

  it('starter slabs are continuous: each fixed amount is the tax at its start', () => {
    const s = PK_PAYROLL.slabs;
    expect(slabsProblem(s)).toBeNull();
    for (let i = 1; i < s.length; i++) {
      const prev = s[i - 1];
      const atStart = dec(prev.fixed).plus(dec(prev.rate).times(dec(s[i].from_amount).minus(dec(prev.from_amount))));
      expect(atStart.eq(dec(s[i].fixed))).toBe(true);
    }
  });

  it('refuses gaps, an open slab in the middle, and an end below the start', () => {
    const r = (f: string, t: string | null): SlabRow => ({ from_amount: f, to_amount: t, fixed: '0', rate: '0' });
    expect(slabsProblem([])).toContain('at least one');
    expect(slabsProblem([r('0', '100'), r('200', null)])).toContain('start where');
    expect(slabsProblem([r('0', null), r('100', null)])).toContain('last slab');
    expect(slabsProblem([r('100', '50')])).toContain('above');
  });

  it('asks a salary only for fixed amounts, with the structure defaults', () => {
    const comp = (code: string, calc: string) => ({ code, calc }) as PayComponent;
    const s = { lines: [
      { code: 'BASIC', name: 'Basic', default_value: null, formula_override: '' },
      { code: 'HRA', name: 'House rent', default_value: null, formula_override: '' },
      { code: 'EOBI', name: 'EOBI', default_value: '400', formula_override: '' },
      { code: 'BONUS', name: 'Bonus', default_value: null, formula_override: '' },
    ] } as Structure;
    expect(salaryFields(s, [comp('BASIC', 'fixed'), comp('HRA', 'formula'), comp('EOBI', 'fixed'), comp('BONUS', 'input')])).toEqual([
      { code: 'BASIC', name: 'Basic', value: '' },
      { code: 'EOBI', name: 'EOBI', value: '400' },
    ]);
    expect(valuesText({ BASIC: '80000', EOBI: '400' }, (x) => x)).toBe('BASIC 80000 · EOBI 400');
  });

  it('knows what of the Pakistan starter is missing', () => {
    const all = missingPayroll([], [], [], false);
    expect(all.components.map((c) => c.code)).toContain('TAX');
    expect(all.structure && all.group && all.slabs).toBe(true);
    const some = missingPayroll([{ code: 'BASIC' } as PayComponent], [{ code: 'STAFF' } as Structure], [{ code: 'MONTHLY' }], true);
    expect(some.components.some((c) => c.code === 'BASIC')).toBe(false);
    expect(some.structure || some.group || some.slabs).toBe(false);
    // Every structure line names a starter component.
    const codes = new Set(PK_PAYROLL.components.map((c) => c.code));
    expect(PK_PAYROLL.structure.lines.every((l) => codes.has(l.component))).toBe(true);
  });
});

describe('Payroll → Loans', () => {
  it('needs an amount, a monthly installment on a loan, and no installment above the amount', () => {
    expect(loanProblem({ kind: 'loan', principal: '60000', installment: '5000' })).toBeNull();
    expect(loanProblem({ kind: 'advance', principal: '10000', installment: '' })).toBeNull();
    expect(loanProblem({ kind: 'loan', principal: '', installment: '' })).toContain('amount');
    expect(loanProblem({ kind: 'loan', principal: '1000', installment: '' })).toContain('installment');
    expect(loanProblem({ kind: 'loan', principal: '1000', installment: '2000' })).toContain('more than');
    expect(installmentCount('60000', '5000')).toBe(12);
    expect(installmentCount('61000', '5000')).toBe(13);
    expect(installmentCount('10000', '')).toBe(1);
  });
});

describe('Payroll → Periods, trials and salary changes', () => {
  it('names each period and the run that covers it', () => {
    const p = { cutoff: '', pay_date: '', days: 31 };
    expect(periodOptions([{ ...p, start: '2026-11-01T00:00:00Z', end: '2026-11-30T00:00:00Z', run_no: 'PR-1' }, { ...p, start: '2026-12-01T00:00:00Z', end: '2026-12-31T00:00:00Z' }])).toEqual([
      { value: '2026-11-01', label: '2026-11-01 to 2026-11-30 · PR-1' },
      { value: '2026-12-01', label: '2026-12-01 to 2026-12-31' },
    ]);
  });

  it('offers the period after the last run, or the current one', () => {
    const p = (m: string, run?: string) => ({ cutoff: '', pay_date: '', days: 30, start: `2026-${m}-01T00:00:00Z`, end: `2026-${m}-28T00:00:00Z`, run_no: run });
    expect(nextPeriod([p('10'), p('11', 'PR-1'), p('12')], '2026-12-25')?.start).toContain('-12-');
    expect(nextPeriod([p('10'), p('11'), p('12')], '2026-11-05')?.start).toContain('-11-');
    expect(nextPeriod([p('10', 'PR-1')], '2026-11-05')).toBeUndefined();
  });

  it('sends fixed amounts as values and monthly ones as inputs', () => {
    const comps = [{ code: 'BASIC', calc: 'fixed' }, { code: 'BONUS', calc: 'input' }] as PayComponent[];
    const b = previewBody('s1', comps, [{ code: 'BASIC', value: '50000' }, { code: 'BONUS', value: '2000' }, { code: 'EOBI', value: '' }], undefined, '2026-12-25');
    expect(b.values).toEqual({ BASIC: '50000' });
    expect(b.inputs).toEqual({ BONUS: '2000' });
    expect(b.employee_id).toBeUndefined();
  });

  it('compares the old and new salary', () => {
    expect(compareValues({ BASIC: '50000', FUEL: '1000' }, { BASIC: '55000', EOBI: '400' })).toEqual([
      { code: 'BASIC', before: '50000', after: '55000', diff: '+5,000.00' },
      { code: 'EOBI', before: '0', after: '400', diff: '+400.00' },
      { code: 'FUEL', before: '1000', after: '0', diff: '-1,000.00' },
    ]);
    expect(compareValues(null, { BASIC: '1' })[0].before).toBe('0');
  });
});
