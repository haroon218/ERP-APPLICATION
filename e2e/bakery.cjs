/**
 * A bakery's day in a fresh account: a new vendor, a points programme, bake to plan, sell a gift card and
 * pay with it, earn points.   ERP_PLATFORM_TOKEN=… node e2e/bakery.cjs
 */
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { WEB, API, chromium, open, signIn, check, same, done } = require('./lib.cjs');

const T = 'bake-' + Date.now().toString(36), EMAIL = 'owner@example.com', PASSWORD = 'DemoPassw0rd1';
const num = (s) => Number(String(s ?? 0).replace(/,/g, ''));

async function api() {
  const j = (r) => r.json();
  const s = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant: T, email: EMAIL, password: PASSWORD }) }).then(j);
  const h = { Authorization: 'Bearer ' + s.access_token };
  h['X-Company-Id'] = (await fetch(API + '/auth/me', { headers: h }).then(j)).companies[0].id;
  return (p) => fetch(API + p, { headers: h }).then(j);
}

(async () => {
  execFileSync('node', [path.join(__dirname, '../scripts/seed-demo.mjs'), T + '=bakery'], { stdio: 'inherit' });
  const get = await api();
  const browser = await chromium.launch();
  const p = await open(browser, { width: 1440 });
  p.setDefaultTimeout(8000);
  try {
    await signIn(p, T, EMAIL, PASSWORD);
    await p.waitForURL('**/home');

    await p.goto(WEB + '/parties/vendors/new');
    await p.getByLabel('Name', { exact: true }).fill('Crescent Flour Mills');
    await p.getByLabel('Phone', { exact: true }).fill('0300 1234567');
    await p.getByRole('button', { name: /Add vendor/ }).click();
    await p.waitForTimeout(900);
    const vendor = (await get('/core/parties?q=Crescent')).items.find((v) => v.name === 'Crescent Flour Mills');
    check('the vendor is saved as a vendor', !!vendor?.is_vendor, JSON.stringify(vendor));

    await p.goto(WEB + '/settings/loyalty');
    await p.getByLabel('Points per 1 of sales').waitFor();
    same('a new form shows no warning', await p.locator('main .note-warning').count(), 0);
    await p.getByLabel('Points per 1 of sales').fill('0.01');
    await p.getByLabel('Worth of one point').fill('1');
    await p.locator('[data-save-loyalty]').click();
    await p.waitForTimeout(700);
    same('the points programme is saved', num((await get('/pos/loyalty/program')).points_per_unit), 0.01);

    const item = async (code) => (await get('/inventory/items?q=' + code)).items.find((i) => i.code === code);
    const stock = async (id) => (await get('/inventory/stock?item_id=' + id)).items.filter((r) => r.item_id === id).reduce((n, r) => n + num(r.on_hand ?? r.qty), 0);
    const [cookie, flour] = [await item('COOKIE'), await item('FLOUR')];
    const before = [await stock(cookie.id), await stock(flour.id)];
    await p.goto(WEB + '/make/bake');
    await p.getByLabel('Bake COOKIE').fill('10');
    await p.locator('[data-recalc]').click();
    await p.waitForTimeout(600);
    check('the plan lists the flour', (await p.locator('table[aria-label=Ingredients]').innerText()).includes('2.5'));
    await p.locator('[data-bake]').click();
    await p.waitForTimeout(1200);
    const after = [await stock(cookie.id), await stock(flour.id)];
    same('10 cookies in, 2.5 kg flour out', [after[0] - before[0], +(before[1] - after[1]).toFixed(3)], [10, 2.5]);

    const modal = p.locator('pos-modal');
    await p.goto(WEB + '/pos');
    await p.locator('pos-terminal-pick .tile').first().click();
    await p.locator('pos-menu-grid .tile').first().waitFor();
    await p.keyboard.press('Alt+u');
    await p.locator('[data-gc-amount]').fill('1000');
    await p.locator('[data-gc-code]').fill('GIFT-TEST-1');
    await modal.getByRole('button', { name: 'Sell card' }).click();
    await p.waitForTimeout(900);
    same('the gift card holds its amount', num((await get('/pos/gift-cards/GIFT-TEST-1')).balance), 1000);
    if (await modal.count()) await p.keyboard.press('Escape');
    await p.waitForTimeout(300);
    await p.locator('pos-menu-grid .tile', { hasText: 'Butter Cookies' }).first().click();
    await p.waitForTimeout(400);
    await p.keyboard.press('F10');
    await p.waitForTimeout(300);
    const row = modal.locator('.tender', { hasText: 'Gift card' });
    await row.locator('input').fill('GIFT-TEST-1');
    same('letters do not go in the amount', await row.locator('input').inputValue(), '');
    await row.locator('button').click();
    await modal.getByLabel(/card number/i).fill('GIFT-TEST-1');
    await p.screenshot({ path: path.join(__dirname, 'shots/pos-giftcard.png') });
    await modal.locator('.big').click();
    await p.locator('.done').waitFor();
    same('the card paid for the cookies', num((await get('/pos/gift-cards/GIFT-TEST-1')).balance), 250);

    await p.goto(WEB + '/settings/loyalty');
    await p.getByLabel('Card number').fill('GIFT-TEST-1');
    await p.getByRole('button', { name: 'Find' }).click();
    await p.locator('[data-card]').waitFor();
    check('the office finds the card', (await p.locator('[data-card]').innerText()).includes('250.00'));
    same('no console errors or failed requests', p.problems, []);
  } catch (e) {
    await p.screenshot({ path: path.join(__dirname, 'shots/bakery-fail.png') });
    check('run to the end', false, e.stack);
  }
  await browser.close();
  done();
})();
