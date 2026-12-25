/**
 * People, payroll, settings and sign-in, end to end in a company account made for this run:
 * hire, attendance, leave, salary, payroll to payment; roles and users; two-factor sign-in and PIN.
 * Each step is done by clicking and typing, then checked through the API.
 *   node e2e/people.cjs
 */
const { WEB, API, SHOTS, chromium, totp, platform, open, signIn, check, same, done } = require('./lib.cjs');
const fs = require('node:fs');

const run = Date.now().toString(36);
const PASS = 'E2e-pass-' + run;
const slug = 'e2e-hr-' + run;
const owner = 'owner@e2e.example';
const iso = (d) => d.toISOString().slice(0, 10);
const now = new Date();
/** Last month: all of it is over, so its payroll can be run. */
const from = iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
const to = iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)));

/** What a person does on a screen. Fields are found by the label a screen reader says. */
function hands(page) {
  // Requests under way: a screen is ready when nothing has been asked for a moment.
  let busy = 0;
  page.on('request', () => busy++);
  page.on('requestfinished', () => busy--);
  page.on('requestfailed', () => busy--);
  const settle = async () => {
    for (let quiet = 0, i = 0; quiet < 3 && i < 100; i++) {
      await page.waitForTimeout(100);
      quiet = busy > 0 ? 0 : quiet + 1;
    }
  };
  const byLabel = (l) => page.locator(`[aria-label="${l}"]:visible`).last();
  page.setDefaultTimeout(9_000);
  const h = {
    settle,
    go: async (url) => {
      await page.evaluate((u) => { history.pushState(null, '', u); dispatchEvent(new PopStateEvent('popstate')); }, url);
      await page.waitForURL('**' + url);
      await settle();
    },
    press: (text) => page.locator('button:visible, a:visible').filter({ hasText: new RegExp('^\\s*' + text + '\\s*(Ctrl.*)?$') }).last().click(),
    fill: async (l, v) => {
      await byLabel(l).fill(v);
      await byLabel(l).blur();
    },
    choose: async (l, text) => {
      await byLabel(l).click();
      await page.locator('.p-select-option', { hasText: text }).first().click();
    },
    pick: async (l, text) => {
      await byLabel(l).pressSequentially(text, { delay: 15 });
      await page.locator('[role=option]:visible', { hasText: text }).first().click();
    },
    toggle: (id) => page.locator(`button[role=switch][aria-labelledby="${id}"]`).click(),
    /** Does something and waits for the answer of the request it causes. */
    sent: async (method, part, act) => {
      const [r] = await Promise.all([page.waitForResponse((x) => x.request().method() === method && x.url().includes(part), { timeout: 15_000 }), act()]);
      if (!r.ok()) throw new Error(`${method} ${part}: ${r.status()} ${await r.text()}`);
      await settle();
      return r.json().catch(() => null);
    },
    shot: (n) => page.screenshot({ path: `${SHOTS}/people-${n}.png` }),
  };
  return h;
}

/** The API as the owner, with a session of its own. */
async function client(tenant, email, password) {
  const t = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant, email, password }) }).then((r) => r.json());
  const call = async (method, url, company, body) => {
    const r = await fetch(API + url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t.access_token, ...(company ? { 'X-Company-Id': company } : {}), 'Idempotency-Key': crypto.randomUUID() },
      body: body && JSON.stringify(body),
    });
    return r.json().catch(() => null);
  };
  const me = await call('GET', '/auth/me');
  const co = me.companies[0].id;
  return { get: (u) => call('GET', u, co), company: co };
}
const rows = (r) => r?.data ?? r?.items ?? [];

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const pages = [];
  const visit = async (name) => {
    const p = await open(browser);
    pages.push([name, p]);
    return p;
  };
  let part = '';
  try {
    const opsMail = `ops-${run}@e2e.example`;
    await platform('POST', '/platform/admins', { email: opsMail, full_name: 'E2E Operator', password: PASS });
    await platform('POST', '/platform/tenants', {
      tenant_name: 'E2E People', slug, company_name: 'E2E People', company_code: 'E2P', base_currency: 'PKR', country: 'PK', timezone: 'Asia/Karachi',
      industry_template: 'retail', owner_name: 'Test Owner', owner_email: owner, owner_password: PASS, modules: ['pos', 'hr', 'payroll'],
    });
    const page = await visit('owner');
    const h = hands(page);
    await signIn(page, slug, owner, PASS);
    await page.waitForURL('**/home');
    const api = await client(slug, owner, PASS);

    part = 'HR setup';
    await h.go('/people/setup');
    const tab = (t) => page.locator('[role=tab]:visible', { hasText: t }).first().click();
    await tab('Shifts');
    await h.press('Add shift');
    await h.fill('Shift code', 'TDAY');
    await h.fill('Shift name', 'Test shift');
    await h.fill('Shift start', '09:00');
    await h.fill('Shift end', '17:00');
    await h.sent('POST', '/hr/shifts', () => h.press('Save shift'));
    await tab('Leave');
    await h.press('Add leave type');
    await h.fill('Leave code', 'TCAS');
    await h.fill('Leave name', 'Test leave');
    await h.choose('Accrual', /month/i);
    await h.fill('Days a year', '24');
    await h.sent('POST', '/hr/leave/types', () => h.press('Save leave type'));
    same('shift and leave type are saved', [rows(await api.get('/hr/shifts')).map((s) => s.code).includes('TDAY'), rows(await api.get('/hr/leave/types')).map((s) => s.code).includes('TCAS')], [true, true]);

    part = 'payroll setup';
    await h.go('/payroll/setup');
    await h.sent('POST', '/payroll/', () => h.press('Add Pakistan payroll set'));
    // A new company starts with the plain STANDARD structure; the Pakistan set is the one under test.
    const structures = rows(await api.get('/payroll/structures')).filter((s) => s.code !== 'STANDARD');
    const groups = rows(await api.get('/payroll/pay-groups'));
    check('the Pakistan set makes a structure and a pay group', structures.length > 0 && groups.length > 0, JSON.stringify([structures.length, groups.length]));

    part = 'hire';
    const hire = async (name, cnic) => {
      await h.go('/people/employees/new');
      await h.fill('Name', name);
      await h.fill('Email', name.toLowerCase().replace(' ', '.') + '@e2e.example');
      await h.fill('National ID', cnic);
      await h.fill('Joined on', '2025-01-01');
      await h.choose('Shift', 'Test shift');
      await h.choose('Pay group', groups[0].name);
      return h.sent('POST', '/hr/employees', () => h.press('Save employee'));
    };
    const ali = await hire('Ali Test', '35202-1234567-1');
    const sara = await hire('Sara Test', '35202-1234567-2');
    await h.go('/people/employees');
    await page.locator('erp-data-grid .row', { hasText: 'Sara Test' }).waitFor();
    await h.shot('employees');
    // Changing the phone must leave the email and the national ID as they were.
    await h.go('/people/employees/' + ali.id);
    await page.locator('[aria-label="Name"]').waitFor();
    await h.fill('Phone', '+923001234567');
    await h.sent('PUT', '/hr/employees/' + ali.id, () => h.press('Save employee'));
    const after = await api.get('/hr/employees/' + ali.id);
    same('an edited employee keeps the other details', [after.phone, after.email], ['+923001234567', 'ali.test@e2e.example']);

    part = 'attendance';
    await h.go('/people/attendance');
    const punch = async (dir, time) => {
      await h.press('Add punch');
      await h.pick('Employee for punch', 'Ali Test');
      await h.fill('Punch time', `${from.slice(0, 8)}05T${time}`);
      await page.locator('[role=radio]:visible', { hasText: new RegExp(`^\\s*${dir}\\s*$`) }).click();
      await h.fill('Reason', 'Machine was off');
      await h.sent('POST', '/hr/attendance/punches', () => h.press('Save punch'));
    };
    await punch('In', '09:00');
    await punch('Out', '17:00');

    part = 'leave';
    await h.go('/people/setup');
    await tab('Leave');
    await h.fill('Accrual month', from.slice(0, 7));
    await h.sent('POST', '/hr/leave/accrue', () => h.press("Add the month's leave"));
    await h.go('/people/leave');
    await h.press('New leave request');
    await h.pick('Leave for', 'Ali Test');
    await h.choose('Leave type', 'Test leave');
    const day = from.slice(0, 8) + '10';
    await h.fill('First day', day);
    await h.fill('Last day', day);
    await h.fill('Reason', 'Family');
    const leave = await h.sent('POST', '/hr/leave/requests', () => h.press('Send request'));
    await page.locator('erp-data-grid .row', { hasText: 'Ali Test' }).first().click();
    await h.sent('POST', '/approve', () => h.press('Approve'));
    same('the leave request is approved', rows(await api.get('/hr/leave/requests')).find((r) => r.id === leave.id)?.status, 'approved');

    part = 'salary';
    const salary = async (name, basic) => {
      await h.go('/payroll/salaries');
      await h.press('Set a salary');
      await h.pick('Employee', name);
      await h.settle();
      await h.choose('Structure', structures[0].name);
      await h.fill('Effective from', '2025-01-01');
      await page.locator('.p-dialog:visible erp-decimal-input input').first().fill(basic);
      await h.shot('salary');
      return h.sent('POST', '/payroll/salaries', () => h.press('Save salary'));
    };
    await salary('Ali Test', '60000');
    await salary('Sara Test', '45000');

    part = 'payroll run';
    await h.go('/people/attendance');
    await h.fill('From', from);
    await h.fill('To', to);
    await h.sent('POST', '/hr/attendance/compute', () => h.press('Work out days'));
    await h.go('/payroll/runs');
    await h.press('New run');
    await h.choose('Pay group', groups[0].name);
    await h.choose('Period', from);
    const opened = await h.sent('POST', '/payroll/runs', () => h.press('Open run'));
    await page.waitForURL('**/payroll/runs/' + opened.id);
    const step = async (label) => {
      await h.press(label);
      const box = page.locator('.p-dialog:visible');
      await box.waitFor();
      await box.locator('button', { hasText: new RegExp(`^\\s*${label}\\s*$`) }).click();
      await box.waitFor({ state: 'hidden' });
      await h.settle();
    };
    await h.shot('run-open');
    for (const label of ['Work out pay', 'Approve', 'Post to books', 'Pay salaries']) await step(label);
    const paid = await api.get('/payroll/runs/' + opened.id);
    same('last month is worked out, approved, posted and paid', [paid.status, paid.period_start.slice(0, 10)], ['paid', from]);
    const slips = rows(await api.get(`/payroll/runs/${opened.id}/payslips`));
    check('both have a payslip with net pay', slips.length === 2 && slips.every((x) => Number(x.net ?? x.net_pay) > 0), JSON.stringify(slips).slice(0, 400));
    await h.shot('run-paid');

    part = 'settings';
    await h.go('/settings/payment-terms');
    await h.press('Add term');
    await h.fill('Term code', 'NET30');
    await h.fill('Days to pay', '30');
    await h.sent('PUT', '/core/payment-terms', () => h.press('Save term'));
    await h.go('/settings/api-keys');
    await h.press('Make a key');
    await h.fill('Key name', 'Web shop');
    await h.sent('POST', '/api-keys', () => h.press('Make key'));
    check('a new key is shown once', (await page.locator('[data-new-key]').innerText()).length > 20);
    await h.press('I have copied it');
    await h.go('/settings/notification-rules');
    await h.press('Add rule');
    await h.fill('Rule name', 'Low stock');
    await h.choose('Rule event', /low stock/i);
    await page.locator('.p-dialog label', { hasText: /^\s*Owner\s*$/ }).click();
    await h.sent('POST', '/notification-rules', () => h.press('Save rule'));
    await page.locator('erp-data-grid .row', { hasText: 'Low stock' }).waitFor();
    await h.go('/settings/print-layouts');
    await h.sent('GET', '/print-templates/builtin', () => h.press('New layout'));
    await h.fill('Layout name', 'Shop receipt');
    const layout = await h.sent('POST', '/print-templates', () => h.press('Save layout'));
    await h.fill('Layout name', 'Shop receipt 2');
    await h.sent('PATCH', '/print-templates/' + layout.id, () => h.press('Save changes'));
    await h.press('Earlier versions');
    await h.sent('POST', '/restore', () => h.press('Bring back'));
    same('an earlier print layout comes back', (await api.get('/print-templates/' + layout.id)).name, 'Shop receipt');
    await h.go('/settings/audit-log');
    await page.locator('erp-data-grid .row').first().click();
    await page.locator('.p-dialog').waitFor();
    check('the audit log opens a change', true);
    await h.press('Close');

    part = 'supervisor PIN';
    await page.locator('.face').click();
    await page.locator('.dropdown.user a', { hasText: 'My account' }).click();
    await page.waitForURL('**/account');
    await h.press('Set a PIN');
    await h.fill('Your password', PASS);
    await h.fill('New PIN', '2580');
    await h.fill('New PIN again', '2580');
    await h.sent('POST', '/auth/pin', () => h.press('Save'));
    await page.locator('[data-pin-state]', { hasText: /^\s*Set\s*$/ }).waitFor();
    same('the PIN is set', (await api.get('/auth/security')).pin.set, true);

    part = 'two-factor on';
    await h.sent('POST', '/auth/mfa/enroll', () => h.press('Turn on'));
    const secret = await page.locator('[data-secret]').innerText();
    const codes = await page.locator('[data-recovery] code').allInnerTexts();
    await h.shot('mfa-setup');
    await h.fill('Code', totp(secret));
    await h.sent('POST', '/auth/mfa/confirm', () => page.locator('[data-account-ok]').click());
    await page.locator('[data-mfa-state]', { hasText: /^\s*On\s*$/ }).waitFor();
    check('two-factor sign-in is on, with recovery codes', codes.length >= 8, String(codes.length));

    part = 'sign-in with a code';
    const second = await visit('second factor');
    const code = async (p, c) => {
      await p.locator('input[aria-label="Code"]').fill(c);
      await p.locator('button[type=submit]').click();
    };
    await signIn(second, slug, owner, PASS);
    await second.locator('input[aria-label="Code"]').waitFor();
    await second.screenshot({ path: SHOTS + '/people-code.png' });
    await code(second, '000000');
    await second.locator('[role=alert]', { hasText: 'not correct' }).waitFor();
    second.problems.length = 0;
    await code(second, codes[0]);
    await second.waitForURL('**/home');
    check('a wrong code is refused and a recovery code signs in', true);

    part = 'super admin';
    const ops = await visit('operator');
    const o = hands(ops);
    await ops.goto(WEB + '/platform/sign-in');
    await ops.locator('input[type=email]').fill(opsMail);
    await ops.locator('input[type=password]').fill(PASS);
    await ops.locator('button[type=submit]').click();
    const opsSecret = await ops.locator('[data-secret]').innerText();
    await ops.locator('input').last().fill(totp(opsSecret));
    await ops.locator('button[type=submit]').click();
    await ops.waitForURL(WEB + '/platform');
    const tenant = rows(await platform('GET', '/platform/tenants?limit=200')).find((t) => t.slug === slug);
    await o.go('/platform/accounts/' + tenant.id);
    await o.press('Manage account');
    await ops.waitForURL('**/home');
    await ops.locator('.operator').waitFor();
    await o.go('/settings/roles/new');
    await o.fill('Name', 'Pay clerk');
    await o.fill('Code', 'pay_clerk');
    const mods = await ops.locator('.opener').allInnerTexts();
    check('the role form lists only modules the company has', mods.some((m) => /payroll/i.test(m)) && !mods.some((m) => /manufactur|warehouse|project/i.test(m)), mods.join(' | '));
    const pay = ops.locator('section.mod', { has: ops.locator('.opener', { hasText: /payroll/i }) });
    await pay.locator('[role=radio]', { hasText: 'Everything' }).click();
    await o.shot('role-form');
    const role = await o.sent('POST', '/roles', () => o.press('Save'));
    await o.go('/settings/users/new');
    await o.fill('Email', 'clerk@e2e.example');
    await o.fill('Full name', 'Pay Clerk');
    await o.fill('Password', PASS);
    await o.choose('Role', 'Pay clerk');
    await o.press('Add role');
    await o.sent('POST', '/users', () => o.press('Save'));

    part = 'company-wide two-factor';
    await o.go('/settings/sign-in-security');
    await ops.locator('label', { hasText: 'Pay clerk' }).click();
    await o.sent('PUT', '/security/mfa-policy', () => o.press('Save'));

    const clerk = await visit('clerk');
    await signIn(clerk, slug, 'clerk@e2e.example', PASS);
    const clerkSecret = await clerk.locator('[data-secret]').innerText();
    await clerk.screenshot({ path: SHOTS + '/people-enrol.png' });
    await code(clerk, totp(clerkSecret));
    await clerk.waitForURL('**/home');
    await clerk.locator('.rail .mod', { hasText: 'Payroll' }).waitFor();
    const menu = await clerk.locator('.rail .mod').allInnerTexts();
    check('a new user must set up two-factor, then sees only the role’s modules', !menu.some((m) => /Accounts|Buy|People/.test(m)), menu.join(', '));
    check('role saved', !!role?.id);

    part = 'two-factor off';
    await page.bringToFront();
    await h.press('Turn off');
    await h.fill('Code', codes[1]);
    await page.locator('[data-account-ok]').click();
    await page.locator('[data-mfa-state]', { hasText: /^\s*Off\s*$/ }).waitFor();
    same('two-factor sign-in is off again', (await api.get('/auth/security')).mfa.enabled, false);
  } catch (e) {
    for (const [n, p] of pages) await p.screenshot({ path: `${SHOTS}/people-failed-${n.replace(/ /g, '-')}.png` }).catch(() => undefined);
    check(`${part}: finished`, false, e.stack);
  }
  // The print preview runs in a sandboxed frame, where this test's own start-up script cannot reach the storage.
  const bad = pages.flatMap(([n, p]) => p.problems.filter((x) => !/The document is sandboxed/.test(x)).map((x) => `${n}: ${x}`));
  check('no console errors or failed requests', bad.length === 0, [...new Set(bad)].join('\n     '));
  await browser.close();
  done();
})();
