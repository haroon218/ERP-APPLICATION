import { fileSize } from '../../shared/attachments/attachments-card';
import { dayStats, rangeProblem } from './attendance.page';
import { validateEmployee } from './employee-form.page';
import { AttendanceDay, Employee, EmployeeForm, NIL_UUID, employeeBody } from './hr.api';
import { OFF, rotationPattern } from './roster';

const form = (over: Partial<EmployeeForm> = {}): EmployeeForm => ({
  employeeNo: 'EMP-1', name: 'Sana', phone: '', email: 'sana@example.com', nationalId: '123', branchId: null, joinDate: '2026-12-01',
  contractType: 'permanent', payType: 'monthly', weeklyOff: [0], deviceUserId: '', ...over,
});

describe('Employee record', () => {
  const before = { manager_id: 'm1', user_id: 'u1', bank: { bank_name: 'Old', account_no: '1', swift: 'X' }, version: 3 } as unknown as Employee;

  it('keeps email, national ID, manager, login and unknown bank keys on update', () => {
    const b = employeeBody(form(), before);
    expect(b.email).toBe('sana@example.com');
    expect(b.national_id).toBe('123');
    expect(b.manager_id).toBe('m1');
    expect(b.user_id).toBe('u1');
    expect(b.bank).toEqual({ bank_name: 'Old', account_no: '1', swift: 'X' });
    expect(b.version).toBe(3);
  });

  it('changes and clears manager, login and bank details', () => {
    const b = employeeBody(form({ managerId: 'm2', userId: null, bankName: 'New Bank', accountNo: '', iban: 'pk36 scbl 0000 0011 2345 6702' }), before);
    expect(b.manager_id).toBe('m2');
    expect(b.user_id).toBeUndefined();
    expect(b.bank).toEqual({ bank_name: 'New Bank', iban: 'PK36SCBL0000001123456702', swift: 'X' });
  });

  it('checks the IBAN and email', () => {
    expect(validateEmployee(form())).toEqual({});
    expect(validateEmployee(form({ iban: '12345' }))['iban']).toContain('IBAN');
    expect(validateEmployee(form({ email: 'nope' }))['email']).toBeTruthy();
  });
});

describe('Attendance', () => {
  it('adds up the days shown', () => {
    const d = (status: string, late = 0, ot = 0): AttendanceDay => ({ status, late_minutes: late, ot_minutes: ot }) as AttendanceDay;
    expect(dayStats([d('present', 5, 30), d('half_day'), d('absent'), d('leave'), d('unpaid_leave'), d('weekly_off', 0, 60)])).toEqual({ present: 2, absent: 1, leave: 2, late: 1, overtime: 90 });
  });

  it('allows at most 63 days', () => {
    expect(rangeProblem('2026-12-01', '2026-12-31')).toBeNull();
    expect(rangeProblem('2026-10-01', '2026-12-02')).toBeNull();
    expect(rangeProblem('2026-10-01', '2026-12-03')).toContain('63');
    expect(rangeProblem('2026-12-02', '2026-12-01')).toContain('before');
    expect(rangeProblem('', '2026-12-01')).toContain('Choose');
  });
});

describe('Rotation and files', () => {
  it('spells out each day of the pattern', () => {
    expect(rotationPattern([{ shift: 's1', days: 2 }, { shift: OFF, days: 1 }, { shift: 's2', days: NaN }])).toEqual(['s1', 's1', NIL_UUID]);
  });
  it('writes file sizes', () => {
    expect([fileSize(12), fileSize(1536), fileSize(20480), fileSize(3 * 1024 * 1024)]).toEqual(['12 B', '1.5 KB', '20 KB', '3.0 MB']);
  });
});
