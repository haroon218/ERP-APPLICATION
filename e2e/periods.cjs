/**
 * Locking the books in a fresh account: a locked month takes no entries, an open one does, and it can be reopened.
 *   ERP_PLATFORM_TOKEN=… node e2e/periods.cjs
 */
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { WEB, apiAs, chromium, open, signIn, check, same, done } = require('./lib.cjs');
const T = 'lock-' + Date.now().toString(36), EMAIL = 'owner@example.com', PASSWORD = 'DemoPassw0rd1';

(async () => {
  execFileSync('node', [path.join(__dirname, '../scripts/seed-demo.mjs'), T + '=services'], { stdio: 'inherit' });
  const call = await apiAs(T, EMAIL, PASSWORD);
  const browser = await chromium.launch();
  const p = await open(browser, { width: 1440 });
  p.setDefaultTimeout(8000);
  try {
    const head = (await call('/acct/accounts?limit=100&type=expense')).items.find((a) => a.type === 'expense' && !a.is_group && !a.is_control);
    await signIn(p, T, EMAIL, PASSWORD);
    await p.waitForURL('**/home');
    await p.goto(WEB + '/accounts/periods');
    const lock = p.getByRole('button', { name: /^Lock / }).first();
    await lock.waitFor();
    const month = (await lock.getAttribute('aria-label')).replace('Lock ', '');
    const d = new Date('15 ' + month + ' UTC'), date = d.toISOString().replace('.000', '');
    const spend = () => call('/acct/expenses', 'POST', { doc_date: date, method: 'cash', notes: 'Test', lines: [{ account_id: head.id, amount: '10', memo: 'Test' }] });
    const reopen = p.getByRole('button', { name: 'Reopen ' + month });
    check(`an expense in ${month} posts while it is open`, !!(await spend()).id);
    await lock.click();
    await reopen.waitFor();
    const no = await spend();
    check('a locked month takes no entries', !no.id && /period|lock|closed/i.test(JSON.stringify(no)), JSON.stringify(no));
    await reopen.click();
    await p.getByRole('button', { name: 'Lock ' + month }).waitFor();
    check('it takes them again once reopened', !!(await spend()).id);
    same('no console errors or failed requests', p.problems, []);
  } catch (e) {
    await p.screenshot({ path: path.join(__dirname, 'shots/periods-fail.png') });
    check('run to the end', false, e.stack);
  }
  await browser.close();
  done();
})();
