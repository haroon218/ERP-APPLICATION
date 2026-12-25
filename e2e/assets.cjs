/**
 * Fixed assets by clicking, figures read back from the API: add a machine, depreciate a month, undo and post it
 * again, sell it at a loss, scrap another, change a category, the register agrees with the ledger.
 *   ERP_PLATFORM_TOKEN=… node e2e/assets.cjs [--shots]
 */
const path = require('node:path');
const { WEB, SHOTS, apiAs, chromium, open, platform, signIn, check, same, done } = require('./lib.cjs');
const T = 'assets-' + Date.now().toString(36), EMAIL = 'owner@example.com', PASSWORD = 'DemoPassw0rd1';
const shots = process.argv.includes('--shots');

(async () => {
  await platform('POST', '/platform/tenants', {
    tenant_name: 'Assets Test Builders', slug: T, company_name: 'Assets Test Builders', company_code: 'MAIN', base_currency: 'PKR', country: 'PK', timezone: 'Asia/Karachi',
    owner_name: 'Demo Owner', owner_email: EMAIL, owner_password: PASSWORD, industry_template: 'construction',
  });
  const call = await apiAs(T, EMAIL, PASSWORD);
  const browser = await chromium.launch();
  const p = await open(browser);
  p.setDefaultTimeout(10000);
  const assets = async () => (await call('/acct/fixed-assets')).items;
  const box = (name) => p.getByLabel(name, { exact: true });
  const pick = async (label, option) => {
    await p.locator('.p-dialog').getByRole('combobox', { name: label, exact: true }).click();
    await p.getByRole('option', { name: option }).first().click();
  };
  // A drawer takes the focus once it has slid in: type only after that, as a person would.
  const opened = async () => {
    await p.locator('.p-dialog').waitFor();
    await p.waitForTimeout(400);
  };
  const go = (u) => p.evaluate((x) => { history.pushState(null, '', x); dispatchEvent(new PopStateEvent('popstate')); }, u);
  const shot = (n) => (shots ? p.screenshot({ path: path.join(SHOTS, `assets-${n}.png`) }) : null);
  // The first day of last month: that month is over, so its depreciation can be posted.
  const now = new Date();
  const first = (back) => new Date(Date.UTC(now.getFullYear(), now.getMonth() - back, 1)).toISOString().slice(0, 10);
  const last = (back) => new Date(Date.UTC(now.getFullYear(), now.getMonth() - back + 1, 0)).toISOString().slice(0, 10);
  const add = async (name, category, cost, life) => {
    await p.getByRole('button', { name: /^Add asset/ }).first().click();
    await opened();
    await box('Asset name').fill(name);
    await pick('Category', category);
    await box('Purchase date').fill(first(1));
    await box('Cost').fill(cost);
    await pick('Depreciation method', 'Straight line');
    await box('Useful life in months').fill(life);
    await shot('form');
    await p.locator('.p-dialog').getByRole('button', { name: 'Add asset', exact: true }).click();
    await p.waitForURL(/\/accounts\/assets\/[0-9a-f-]{36}/);
    await p.getByRole('heading', { name }).waitFor();
  };
  try {
    await signIn(p, T, EMAIL, PASSWORD);
    await p.waitForURL('**/home');

    // ---- the menu, the starter categories ----
    await p.locator('.rail .mod', { hasText: 'Accounts' }).click();
    await p.locator('.menu a', { hasText: 'Asset Categories' }).click();
    await p.getByText('Straight line over').first().waitFor();
    same('six starter categories', (await call('/acct/fixed-assets/categories')).items.length, 6);
    await p.getByRole('button', { name: 'Add category' }).click();
    await opened();
    await box('Category name').fill('Signs');
    await box('Useful life in months').fill('24');
    await p.getByRole('button', { name: 'Save category' }).click();
    await p.getByText('Straight line over 2 years').waitFor();
    check('a category added on screen is saved', (await call('/acct/fixed-assets/categories')).items.some((c) => c.name === 'Signs' && c.life_months === 24));
    await shot('categories');

    // ---- add: 36,000 over 36 months ----
    await p.locator('.menu a', { hasText: 'Asset Register' }).click();
    await p.waitForURL('**/accounts/assets');
    await add('Excavator', 'Plant and machinery', '36000', '36');
    const [ex] = await assets();
    same('added: cost and book value', [ex.status, +ex.cost, +ex.book_value, ex.life_months], ['active', 36000, 36000, 36]);
    await go('/accounts/assets');
    await p.getByRole('cell', { name: 'Excavator' }).waitFor();
    await add('Old desk', 'Furniture', '2400', '24');

    // ---- depreciate last month, undo, post again ----
    await p.locator('.menu a', { hasText: 'Depreciation' }).click();
    await box('Month').fill(first(1).slice(0, 7));
    const post = p.getByRole('button', { name: /^Post 1,100/ });
    await post.waitFor();
    await shot('preview');
    await post.click();
    await p.getByText(/^DEP/).first().waitFor();
    const run = async () => (await call('/acct/fixed-assets/depreciation/runs')).items[0];
    let r = await run();
    same('a month: 36,000 / 36 + 2,400 / 24', [+r.amount, r.asset_count, r.posted_on, r.status], [1100, 2, last(1), 'posted']);
    await p.getByRole('cell', { name: r.doc_no }).click();
    await p.getByRole('button', { name: 'Undo this run' }).click();
    await box('Reason').fill('Checking');
    await shot('run');
    await p.getByRole('button', { name: /^Undo [A-Z]/ }).click();
    await p.getByRole('cell', { name: 'Undone' }).waitFor();
    same('undone: nothing taken off', (await assets()).map((a) => +a.accumulated), [0, 0]);
    await box('Month').fill(first(1).slice(0, 7));
    await post.click();
    await p.getByRole('cell', { name: 'Posted', exact: true }).waitFor();
    same('posted again', (await assets()).map((a) => +a.accumulated).sort((a, b) => a - b), [100, 1000]);

    // ---- sell on the last day of that month for 30,000: book value 35,000, loss 5,000 ----
    await go('/accounts/assets/' + ex.id);
    await p.getByRole('heading', { name: 'Excavator' }).waitFor();
    await p.getByRole('button', { name: 'Sell or scrap' }).click();
    await opened();
    await box('Disposal date').fill(last(1));
    await box('Sold for').fill('30000');
    await p.locator('dd.grand', { hasText: /^5,000\.00$/ }).waitFor();
    await shot('disposal');
    await p.getByRole('button', { name: 'Sell asset' }).click();
    await p.getByText('Loss of 5,000.00').first().waitFor();
    const sold = await call('/acct/fixed-assets/' + ex.id);
    same('sold: loss, book value, history', [sold.status, +sold.gain, +sold.book_value, sold.history.map((h) => h.kind).join(' ')], ['disposed', -5000, 0, 'acquired depreciation disposed']);
    await shot('detail');
    const j = await call('/acct/journals/' + sold.disposal_journal_id);
    const [dr, cr] = ['debit', 'credit'].map((k) => (j.lines || []).reduce((n, l) => n + +l[k], 0));
    same('its journal balances: 30,000 money + 1,000 taken off + 5,000 loss', [dr, cr], [36000, 36000]);
    await p.locator('erp-asset-detail-page td a').first().click();
    await p.waitForURL('**/accounts/journals/**');
    await p.getByText('Asset bought').first().waitFor();

    // ---- scrap the desk today ----
    const desk = (await assets()).find((a) => a.name === 'Old desk');
    await go('/accounts/assets/' + desk.id);
    await p.getByRole('heading', { name: 'Old desk' }).waitFor();
    await p.getByRole('button', { name: 'Sell or scrap' }).click();
    await p.getByRole('button', { name: 'Scrapped' }).click();
    await p.locator('.totals', { hasText: 'Loss' }).waitFor();
    await p.getByRole('button', { name: 'Scrap asset' }).click();
    await p.getByText(/Scrapped on/).waitFor();
    check('scrapped at a loss', +(await call('/acct/fixed-assets/' + desk.id)).gain < 0);

    // ---- the register as at the end of last month: the desk only, and it agrees ----
    await go('/accounts/assets/report');
    await box('As at').fill(last(1));
    await p.getByText('Agrees with the ledger').waitFor();
    await p.locator('.total', { hasText: '2,300.00' }).waitFor();
    await shot('register');
    const reg = await call('/acct/fixed-assets/register?as_of=' + last(1));
    same('register', [+reg.cost, +reg.accumulated, +reg.book_value, reg.agrees], [2400, 100, 2300, true]);

    // ---- a draft is changed, posted and cancelled ----
    await go('/accounts/assets');
    await p.getByRole('button', { name: /^Add asset/ }).first().click();
    await opened();
    await box('Asset name').fill('Generator');
    await pick('Category', 'Plant and machinery');
    await box('Cost').fill('5000');
    await p.getByRole('button', { name: 'Save as draft' }).click();
    await p.getByText('A draft: nothing is in the books').waitFor();
    await p.getByRole('button', { name: 'Edit' }).click();
    await opened();
    await box('Cost').fill('6000');
    await p.getByRole('button', { name: 'Save changes' }).click();
    await p.locator('.kpis', { hasText: '6,000.00' }).waitFor();
    await p.getByRole('button', { name: 'Post asset' }).click();
    await p.getByRole('button', { name: 'Edit' }).click();
    await opened();
    await box('Used by').fill('Bilal');
    await p.getByRole('button', { name: 'Save changes' }).click();
    await p.locator('erp-facts', { hasText: 'Bilal' }).waitFor();
    await p.getByRole('button', { name: 'Cancel asset' }).click();
    await box('Reason').fill('Added by mistake');
    await p.locator('.p-dialog').getByRole('button', { name: 'Cancel asset' }).click();
    await p.getByText('Cancelled: Added by mistake').waitFor();
    const gen = (await assets()).find((a) => a.name === 'Generator');
    same('draft changed, posted, moved, cancelled', [+gen.cost, gen.custodian, gen.status], [6000, 'Bilal', 'cancelled']);

    // ---- the super admin takes the module away: the screens go ----
    const me = await call('/company/modules');
    const tenant = (await platform('GET', '/platform/tenants')).items.find((t) => t.slug === T);
    const company = (await call('/auth/me')).companies[0];
    await platform('PUT', `/platform/tenants/${tenant.id}/companies/${company.id}/modules`, { modules: me.modules.filter((m) => m !== 'fixed_assets') });
    same('no console errors or failed requests', p.problems, []);
    await p.reload();
    await p.locator('.rail .mod', { hasText: 'Accounts' }).click();
    await p.locator('.menu a', { hasText: 'Chart of Accounts' }).waitFor();
    same('module off: not in the menu', await p.locator('.menu a', { hasText: /Asset|Depreciation/ }).count(), 0);
  } catch (e) {
    await p.screenshot({ path: path.join(SHOTS, 'assets-fail.png') });
    check('run to the end', false, e.stack + '\n' + JSON.stringify(p.problems));
  }
  await browser.close();
  done();
})();
