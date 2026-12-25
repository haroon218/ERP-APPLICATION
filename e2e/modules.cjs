/**
 * Super admin to company, end to end: an operator signs in with two factors, opens a company
 * account, assigns modules and a plan; the company's menu, routes and API follow each change.
 *   node e2e/modules.cjs
 */
const { WEB, SHOTS, chromium, totp, platform, open, signIn, rail, check, same, done } = require('./lib.cjs');

const run = Date.now().toString(36);
const PASS = 'E2e-pass-' + run;
const slug = 'e2e-' + run;
const owner = 'owner@e2e.example';

(async () => {
  const browser = await chromium.launch();
  try {
    const email = `ops-${run}@e2e.example`;
    await platform('POST', '/platform/admins', { email, full_name: 'E2E Operator', password: PASS });

    // ---- operator sign-in with a new authenticator ----
    const ops = await open(browser);
    await ops.goto(WEB + '/platform');
    await ops.waitForURL('**/platform/sign-in');
    await ops.locator('input[type=email]').fill(email);
    await ops.locator('input[type=password]').fill(PASS);
    await ops.locator('button[type=submit]').click();
    const secret = await ops.locator('[data-secret]').innerText();
    await ops.screenshot({ path: SHOTS + '/platform-enrol.png' });
    await ops.locator('input').last().fill(totp(secret));
    await ops.locator('button[type=submit]').click();
    await ops.waitForURL(WEB + '/platform');
    await ops.locator('erp-data-grid .row').first().waitFor();
    check('operator signs in with two factors and sees the accounts', true);
    await ops.screenshot({ path: SHOTS + '/platform-accounts.png' });

    // ---- new account with the pharmacy template ----
    await ops.locator('nav a', { hasText: 'New account' }).click();
    const field = (label) => ops.locator(`input[aria-label="${label}"]`);
    await field('Company name').fill('E2E Pharmacy');
    await field('Company account short name').fill(slug);
    await field('Owner name').fill('Test Owner');
    await field('Owner email').fill(owner);
    await field('Owner password').fill(PASS);
    await ops.locator('erp-select').nth(1).click();
    await ops.locator('.p-select-option', { hasText: /pharmacy/i }).first().click();
    const ticked = () => ops.locator('input[data-module]:checked').evaluateAll((l) => l.map((i) => i.dataset.module));
    same('the pharmacy template ticks its modules', await ticked(), ['pos', 'credit', 'purchase_advanced']);
    await ops.screenshot({ path: SHOTS + '/platform-new-account.png', fullPage: true });
    await ops.locator('button[type=submit]').click();
    await ops.locator('a', { hasText: 'Open the account' }).click();
    await ops.locator('input[data-module]').first().waitFor();
    same('the account shows the same modules', await ticked(), ['pos', 'credit', 'purchase_advanced']);
    await ops.screenshot({ path: SHOTS + '/platform-account.png', fullPage: true });

    // ---- the owner sees exactly those ----
    const co = await open(browser);
    await signIn(co, slug, owner, PASS);
    await co.waitForURL('**/home');
    await co.locator('.rail .mod').first().waitFor();
    const base = ['Home', 'Sell', 'Pricing', 'Buy', 'Stock', 'Accounts', 'Reports', 'Settings'];
    same('the company menu has only its modules', await rail(co), base);
    await co.screenshot({ path: SHOTS + '/company-home.png' });

    const path = () => new URL(co.url()).pathname;
    const visit = async (url) => {
      await co.goto(WEB + url);
      await co.waitForLoadState('networkidle');
      return path();
    };
    same('a screen of a module that is off sends home', await visit('/people/employees'), '/home');
    const api = (url) =>
      co.evaluate(async (u) => {
        const refresh = JSON.parse(JSON.stringify(sessionStorage.getItem('erp.refresh')));
        const s = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: refresh }) }).then((r) => r.json());
        sessionStorage.setItem('erp.refresh', s.refresh_token);
        const r = await fetch('/api/v1' + u, { headers: { Authorization: 'Bearer ' + s.access_token, 'X-Company-Id': localStorage.getItem('erp.company') } });
        return r.status;
      }, url);
    same('the API refuses the module too', await api('/hr/employees'), 403);

    // ---- switch HR on: the open company window follows ----
    const flip = async (key) => {
      await ops.bringToFront();
      await ops.locator(`label:has(input[data-module="${key}"])`).click();
    };
    const saved = () => ops.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/modules') && r.ok());
    let wait = saved();
    await flip('hr');
    await wait;
    const refocus = async () => {
      await co.waitForTimeout(100);
      await co.evaluate(() => {
        const now = Date.now;
        Date.now = () => now() + 60_000;
        window.dispatchEvent(new Event('focus'));
        Date.now = now;
      });
      await co.waitForLoadState('networkidle');
      await co.waitForTimeout(300);
    };
    await refocus();
    same('switching HR on adds People without a new sign-in', await rail(co), ['Home', 'Sell', 'Pricing', 'Buy', 'Stock', 'Accounts', 'People', 'Reports', 'Settings']);
    same('its screens open', await visit('/people/employees'), '/people/employees');
    same('and the API answers', await api('/hr/employees'), 200);

    // ---- switch POS off: asks first, then everything of it goes ----
    await flip('pos');
    await ops.locator('.p-dialog').waitFor();
    await ops.screenshot({ path: SHOTS + '/platform-module-off.png' });
    await ops.locator('.p-dialog button', { hasText: 'Cancel' }).click();
    await ops.waitForTimeout(400);
    check('cancel leaves the module on', (await ticked()).includes('pos'));
    wait = saved();
    await flip('pos');
    await ops.locator('.p-dialog button', { hasText: 'Switch off' }).click();
    await wait;
    await visit('/home');
    await co.goto(WEB + '/menu/sell');
    await co.locator('.menu').waitFor();
    const screens = await co.locator('.menu a').allInnerTexts();
    check('Point of Sale is gone from the menu, Quick Sale stays', !screens.includes('Point of Sale') && screens.includes('Quick Sale'), screens.join(', '));
    same('/pos sends home', await visit('/pos'), '/home');

    // ---- a plan limits what can be switched on ----
    await ops.bringToFront();
    const choosePlan = async (name) => {
      await ops.locator('.cols erp-select').first().click();
      await ops.locator('.p-select-option', { hasText: name }).first().click();
      await ops.locator('button', { hasText: 'Save plan' }).click();
      await ops.waitForTimeout(700);
    };
    await choosePlan('Starter');
    check('a plan without HR is refused while HR is on, with the reason', /Switch those modules off/.test(await ops.locator('[role=alert]').first().innerText()));
    await choosePlan('Business');
    check('on the Business plan Manufacturing cannot be switched on', await ops.locator('input[data-module="manufacturing"]').isDisabled());
    await ops.screenshot({ path: SHOTS + '/platform-plan.png' });
    await choosePlan('No plan');
    check('without a plan it can', await ops.locator('input[data-module="manufacturing"]').isEnabled());

    // ---- a second company of another trade has its own menu ----
    await ops.locator('button', { hasText: 'Add company' }).click();
    const side = ops.locator('.p-dialog');
    await side.locator('input[aria-label="Company name"]').fill('E2E Builders');
    await side.locator('input[aria-label="Company code"]').fill('BLD');
    await side.locator('erp-select').nth(1).click();
    await ops.locator('.p-select-option', { hasText: /construction/i }).first().click();
    await ops.screenshot({ path: SHOTS + '/platform-add-company.png' });
    await side.locator('button', { hasText: 'Add company' }).click();
    await ops.locator('erp-card', { hasText: 'BLD · E2E Builders' }).waitFor();
    await visit('/home');
    await co.locator('#erp-company').selectOption({ label: 'E2E Builders' });
    await co.locator('.rail .mod', { hasText: 'Projects' }).waitFor();
    same('the second company shows the construction modules', await rail(co), ['Home', 'Sell', 'Pricing', 'Buy', 'Stock', 'Projects', 'Accounts', 'People', 'Payroll', 'Reports', 'Settings']);

    // ---- suspended accounts cannot sign in ----
    await ops.locator('input[aria-label="Reason to suspend"]').fill('Test');
    await ops.locator('button', { hasText: 'Suspend account' }).click();
    await ops.locator('button', { hasText: 'Reactivate account' }).waitFor();
    const shut = await open(browser);
    await signIn(shut, slug, owner, PASS);
    await shut.locator('[role=alert]').first().waitFor();
    check('a suspended account cannot sign in', new URL(shut.url()).pathname === '/login');
    await ops.locator('button', { hasText: 'Reactivate account' }).click();
    await ops.locator('button', { hasText: 'Suspend account' }).waitFor();

    // ---- the super admin works inside the account ----
    await ops.locator('button', { hasText: 'Manage account' }).click();
    await ops.waitForURL('**/home');
    await ops.locator('.operator').waitFor();
    check('Manage account opens the company with the super admin strip', true);
    await ops.screenshot({ path: SHOTS + '/operator-inside.png' });
    await ops.locator('.operator button').click();
    await ops.waitForURL('**/platform/accounts/**');
    check('and leads back to the console', true);

    const bad = [...ops.problems, ...co.problems].filter((p) => !/^403 .*\/hr\/employees|^401 |^4\d\d PUT .*\/plan$|^4\d\d POST .*\/auth\/login/.test(p));
    check('no console errors or failed requests', bad.length === 0, [...new Set(bad)].join('\n     '));
  } catch (e) {
    check('the run finished', false, e.stack);
  } finally {
    await browser.close();
  }
  done();
})();
