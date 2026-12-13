import { RegisterRow, blankRegister, registerBody, registerToForm, validateRegister } from './registers.api';

const TILL: RegisterRow = {
  id: 't1',
  company_id: 'c1',
  branch_id: 'b1',
  warehouse_id: 'w1',
  code: 'TILL-1',
  name: 'Front counter',
  printer: { paper: 'thermal58', agent_url: 'http://localhost:9100', copies: 2 },
  max_line_discount_pct: '10.0000',
  variance_threshold: '500.0000',
  is_active: true,
  open_shift_id: null,
  version: 3,
};

describe('POS register bodies (pos/pos.go TerminalInput contract)', () => {
  it('creates without version or active flag; no limit is null; the branch is left out when not chosen', () => {
    const body = registerBody({ ...blankRegister('', 'w1'), code: ' till-2 ', name: ' Back counter ' }, null);
    expect(body).toEqual({
      code: 'TILL-2',
      name: 'Back counter',
      branch_id: undefined,
      warehouse_id: 'w1',
      printer: {},
      max_line_discount_pct: null,
      variance_threshold: '0',
      service_charge_pct: '0',
    });
  });

  it('updates with the version and keeps the printer settings it does not edit', () => {
    const form = registerToForm(TILL);
    expect(form.paper).toBe('thermal58');
    expect(form.max_line_discount_pct).toBe('10.0000');

    const body = registerBody({ ...form, paper: 'thermal80', is_active: false }, TILL);
    expect(body.printer).toEqual({ paper: 'thermal80', agent_url: 'http://localhost:9100', copies: 2 });
    expect(body.version).toBe(3);
    expect(body.is_active).toBeFalse();
    expect(body.branch_id).toBe('b1');

    // "Each PC chooses" takes the paper out of the stored settings.
    expect(registerBody({ ...form, paper: '' }, TILL).printer).toEqual({ agent_url: 'http://localhost:9100', copies: 2 });
  });

  it('checks code, name, warehouse, a 0–100 discount and the cash difference', () => {
    expect(validateRegister(blankRegister('b1', ''))).toEqual({ code: 'required', name: 'required', warehouse_id: 'required' });
    const ok = { ...blankRegister('b1', 'w1'), code: 'T1', name: 'Till' };
    expect(validateRegister(ok)).toEqual({});
    expect(validateRegister({ ...ok, code: 'till 1' })).toEqual({ code: 'code' });
    expect(validateRegister({ ...ok, max_line_discount_pct: '100.5' })).toEqual({ max_line_discount_pct: 'percent' });
    expect(validateRegister({ ...ok, max_line_discount_pct: '100' })).toEqual({});
    expect(validateRegister({ ...ok, variance_threshold: 'abc' })).toEqual({ variance_threshold: 'amount' });
    // Restaurant: the service charge on a table's bill is a 0–100 percent.
    expect(validateRegister({ ...ok, service_charge_pct: '101' })).toEqual({ service_charge_pct: 'percent' });
    expect(registerBody({ ...ok, service_charge_pct: '10' }, null).service_charge_pct).toBe('10');
  });
});
