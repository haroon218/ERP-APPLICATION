import {
  Branch,
  Company,
  blankBranch,
  blankCompany,
  blankWarehouse,
  branchBody,
  branchToForm,
  companyBody,
  companyToForm,
  validateBranch,
  validateCompany,
  validateWarehouse,
  warehouseBody,
} from './settings.api';

const COMPANY: Company = {
  id: 'c1',
  code: 'MAIN',
  name: 'Main Traders',
  base_currency: 'PKR',
  timezone: 'Asia/Karachi',
  industry_template: 'retail',
  fiscal_year_start_month: 7,
  settings: { pos: { round_to: '5' } },
  version: 3,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const BRANCH: Branch = {
  id: 'b1',
  company_id: 'c1',
  code: 'HQ',
  name: 'Head Office',
  address: { text: 'Mall Road, Lahore', geo: { lat: 31.5 } },
  settings: { receipt_footer: 'Thank you' },
  is_active: true,
  version: 2,
};

describe('settings bodies (core/http.go contract)', () => {
  it('creates a company with code, currency and template, empty optionals left out', () => {
    const body = companyBody({ ...blankCompany(), code: ' main ', name: ' Main ', base_currency: 'pkr', industry_template: 'retail' }, null);
    expect(body).toEqual(
      jasmine.objectContaining({ code: 'MAIN', name: 'Main', base_currency: 'PKR', industry_template: 'retail', timezone: 'Asia/Karachi', fiscal_year_start_month: 7 }),
    );
    expect(body.legal_name).toBeUndefined();
    expect(body.version).toBeUndefined();
  });

  it('updates a company without code or currency, sending its settings and version back', () => {
    const body = companyBody({ ...companyToForm(COMPANY), name: 'Main Traders Ltd' }, COMPANY);
    expect(body.code).toBeUndefined();
    expect(body.base_currency).toBeUndefined();
    expect(body.industry_template).toBeUndefined();
    expect(body.settings).toEqual({ pos: { round_to: '5' } });
    expect(body.version).toBe(3);
    expect(body.name).toBe('Main Traders Ltd');
  });

  it('sends a new stock valuation inside the settings, keeping the rest (ADR-0034)', () => {
    const form = companyToForm(COMPANY);
    expect(form.valuation).toBe('wavg');
    expect(companyBody(form, COMPANY).settings).toBe(COMPANY.settings);
    expect(companyBody({ ...form, valuation: 'fifo' }, COMPANY).settings).toEqual({ pos: { round_to: '5' }, valuation_method: 'fifo' });
    const fefo = { ...COMPANY, settings: { valuation_method: 'fefo' } };
    expect(companyToForm(fefo).valuation).toBe('fefo');
    expect(companyBody(companyToForm(fefo), fefo).settings).toBe(fefo.settings);
  });

  it('checks company fields like the server', () => {
    expect(validateCompany({ ...blankCompany(), code: '', name: '' }, true)).toEqual(jasmine.objectContaining({ code: 'required', name: 'required' }));
    expect(validateCompany({ ...blankCompany(), code: '-X', name: 'A' }, true)['code']).toBe('code');
    expect(validateCompany({ ...blankCompany(), code: 'A', name: 'A', base_currency: 'RUPEE' }, true)['base_currency']).toBe('currency');
    expect(validateCompany({ ...blankCompany(), code: 'A', name: 'A', country: 'PAK' }, true)['country']).toBe('country');
    expect(validateCompany({ ...blankCompany(), code: 'A', name: 'A', brand_color: 'blue' }, true)['brand_color']).toBe('color');
    // Code and currency are not checked on update: they are not sent.
    expect(validateCompany({ ...companyToForm(COMPANY), code: '' }, false)).toEqual({});
  });

  it('reads a free-text branch address into line 1 and replaces it with lines on save', () => {
    const form = branchToForm(BRANCH);
    expect(form.line1).toBe('Mall Road, Lahore');
    const body = branchBody({ ...form, city: 'Lahore' }, BRANCH);
    expect(body.address).toEqual({ geo: { lat: 31.5 }, line1: 'Mall Road, Lahore', city: 'Lahore' });
    expect(body.settings).toEqual({ receipt_footer: 'Thank you' });
    expect(body.version).toBe(2);
    expect(body.is_active).toBeTrue();
  });

  it('creates a branch without version or settings', () => {
    const body = branchBody({ ...blankBranch(), code: 'lhr-1', name: 'Lahore' }, null);
    expect(body).toEqual({ code: 'LHR-1', name: 'Lahore', address: {}, phone: undefined });
    expect(validateBranch(blankBranch())).toEqual({ code: 'required', name: 'required' });
  });

  it('checks warehouses: branch, code, name and bin depth 0–5', () => {
    expect(validateWarehouse(blankWarehouse(null))).toEqual({ branch_id: 'required', code: 'required', name: 'required' });
    expect(validateWarehouse({ ...blankWarehouse('b1'), code: 'W', name: 'W', bin_depth: 6 })).toEqual({ bin_depth: 'depth' });
    expect(warehouseBody({ ...blankWarehouse('b1'), code: 'w2', name: ' Back store ' }, null)).toEqual({
      branch_id: 'b1',
      code: 'W2',
      name: 'Back store',
      kind: 'normal',
      bin_depth: 0,
    });
  });
});
