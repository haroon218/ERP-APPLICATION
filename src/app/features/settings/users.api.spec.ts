import { Translate } from '../../core/i18n/translator';
import {
  UserRow,
  blankUser,
  grantOf,
  roleNames,
  scopeKey,
  scopeLabel,
  scopeOptions,
  userBody,
  userToForm,
  validEmail,
  validateUser,
} from './users.api';

/** Translation stub: returns the key, so the tests read which text was chosen. */
const t: Translate = (key) => key;

const USER: UserRow = {
  id: 'u1',
  email: 'sana@shop.pk',
  full_name: 'Sana Khan',
  phone: '0300-1',
  locale: 'ur',
  is_active: true,
  version: 4,
  created_at: '2026-01-01T00:00:00Z',
  roles: [
    { id: 'a1', role_id: 'r1', role_code: 'cashier', role_name: 'Cashier', company_id: 'c1', branch_id: null, warehouse_id: null },
    { id: 'a2', role_id: 'r1', role_code: 'cashier', role_name: 'Cashier', company_id: 'c2', branch_id: null, warehouse_id: null },
    { id: 'a3', role_id: 'r2', role_code: 'manager', role_name: 'Manager', company_id: null, branch_id: null, warehouse_id: null },
  ],
};

describe('users bodies (core/users.go contract)', () => {
  it('checks email like the server', () => {
    expect(validEmail('a@b.pk')).toBeTrue();
    expect(validEmail('ab.pk')).toBeFalse();
    expect(validEmail('@b.pk')).toBeFalse();
    expect(validEmail('a@b')).toBeFalse();
    expect(validEmail('a b@c.pk')).toBeFalse();
  });

  it('a new user needs email, name, a 10-character password and a role', () => {
    expect(validateUser(blankUser(), true, 0)).toEqual({ full_name: 'required', email: 'required', password: 'password', roles: 'roles' });
    expect(validateUser({ ...blankUser(), email: 'x', full_name: 'X', password: '123456789' }, true, 1)).toEqual({ email: 'email', password: 'password' });
    expect(validateUser({ ...blankUser(), email: 'x@y.pk', full_name: 'X', password: '1234567890' }, true, 1)).toEqual({});
    // On update only the name is checked: email and password are not sent.
    expect(validateUser({ ...userToForm(USER), full_name: ' ' }, false, 0)).toEqual({ full_name: 'required' });
  });

  it('creates with email lower-cased, password and roles; no empty phone', () => {
    const body = userBody({ ...blankUser(), email: ' Sana@Shop.PK ', full_name: ' Sana ', password: 'secret-pass-1' }, null, [grantOf('r1', 'c:c1')]);
    expect(body).toEqual({
      email: 'sana@shop.pk',
      full_name: 'Sana',
      phone: undefined,
      password: 'secret-pass-1',
      roles: [{ role_id: 'r1', company_id: 'c1', branch_id: null }],
    });
  });

  it('updates with the stored locale and version, never the password', () => {
    const body = userBody({ ...userToForm(USER), full_name: 'Sana K.', phone: '', is_active: false, password: 'ignored-pass' }, USER);
    expect(body).toEqual({ email: 'sana@shop.pk', full_name: 'Sana K.', phone: '', locale: 'ur', is_active: false, version: 4 });
  });

  it('encodes role scope for the select and back', () => {
    expect(scopeKey(null, null)).toBe('');
    expect(scopeKey('c1', null)).toBe('c:c1');
    expect(scopeKey('c1', 'b1')).toBe('b:c1:b1');
    expect(grantOf('r1', '')).toEqual({ role_id: 'r1', company_id: null, branch_id: null });
    expect(grantOf('r1', 'c:c1')).toEqual({ role_id: 'r1', company_id: 'c1', branch_id: null });
    expect(grantOf('r1', 'b:c1:b1')).toEqual({ role_id: 'r1', company_id: 'c1', branch_id: 'b1' });
  });

  it('offers every company, each company and the branches of the one in use', () => {
    const companies = [
      { id: 'c1', name: 'Main' },
      { id: 'c2', name: 'Side' },
    ];
    const options = scopeOptions(companies, 'c1', [{ id: 'b1', name: 'Gulberg' }], t);
    expect(options).toEqual([
      { value: '', label: 'settings.users.scopeAll' },
      { value: 'c:c1', label: 'Main' },
      { value: 'c:c2', label: 'Side' },
      { value: 'b:c1:b1', label: 'Main · Gulberg' },
    ]);
  });

  it('names a scope, generically when the admin cannot see it', () => {
    const companies = [{ id: 'c1', name: 'Main' }];
    const branches = [{ id: 'b1', name: 'Gulberg' }];
    expect(scopeLabel({ company_id: null, branch_id: null }, companies, branches, t)).toBe('settings.users.scopeAll');
    expect(scopeLabel({ company_id: 'c1', branch_id: 'b1' }, companies, branches, t)).toBe('Main · Gulberg');
    expect(scopeLabel({ company_id: 'c9', branch_id: 'b9', warehouse_id: 'w1' }, companies, branches, t)).toBe(
      'settings.users.otherCompany · settings.users.aBranch · settings.users.oneWarehouse',
    );
  });

  it('lists each role name once', () => {
    expect(roleNames(USER)).toBe('Cashier, Manager');
    expect(roleNames({ ...USER, roles: undefined })).toBe('');
  });
});
