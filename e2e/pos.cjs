/**
 * The till, end to end, in fresh accounts: shift, sale with change, credit sale, discount, hold and recall,
 * split bill, void, return, table → kitchen → display → bill, delivery, close shift with the drawer right.
 *   ERP_PLATFORM_TOKEN=… node e2e/pos.cjs
 */
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { WEB, API, SHOTS, chromium, open, signIn, check, same, done } = require('./lib.cjs');

const RUN = Date.now().toString(36);
const EMAIL = 'owner@example.com', PASSWORD = 'DemoPassw0rd1';

/** Calls the API as the person signed in on the page, without spending the page's session. */
async function api(tenant) {
  const j = (r) => r.json();
  const s = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant, email: EMAIL, password: PASSWORD }) }).then(j);
  const h = { Authorization: 'Bearer ' + s.access_token };
  const me = await fetch(API + '/auth/me', { headers: h }).then(j);
  h['X-Company-Id'] = me.companies[0].id;
  return (p) => fetch(API + p, { headers: h }).then(j);
}

const tile = (p, name) => p.locator('pos-menu-grid .tile', { hasText: name }).first().click();
const lines = (p) => p.locator('[data-line]').count();
const total = (p) => p.locator('.grand strong').innerText();
const num = (s) => Number(String(s).replace(/,/g, ''));
const modal = (p) => p.locator('pos-modal');
const ready = (p) => p.waitForTimeout(450);

async function shop(browser, tenant) {
  const get = await api(tenant);
  const page = await open(browser, { width: 1440 });
  page.setDefaultTimeout(8000);
  await signIn(page, tenant, EMAIL, PASSWORD);
  await page.waitForURL('**/home');
  await page.goto(WEB + '/pos');
  await page.locator('pos-terminal-pick .tile').first().click();
  await page.locator('pos-menu-grid .tile').first().waitFor();
  return { get, page };
}

async function retail(browser, tenant) {
  const { get, page: p } = await shop(browser, tenant);
  const cola = (await get('/inventory/items?q=COLA')).items.find((i) => i.code === 'COLA-15');
  const stock = async () => num((await get(`/inventory/stock?item_id=${cola.id}`)).items.filter((r) => r.item_id === cola.id).reduce((n, r) => n + num(r.on_hand ?? r.qty), 0));
  const before = await stock();

  await tile(p, 'Cola'); await ready(p); await tile(p, 'Cola'); await ready(p);
  await p.locator('.scan').fill('CHIPS-L'); await p.keyboard.press('Enter'); await ready(p);
  same('two taps and one typed code make two lines', [await lines(p), await total(p)], [2, '480.00']);

  await p.locator('.scan').fill('soap'); await p.waitForTimeout(200);
  same('typing filters the items', await p.locator('pos-menu-grid .tile').count(), 1);
  await p.locator('.scan').fill('');

  // Pay on the touch keypad.
  await p.keyboard.press('F10');
  for (const d of ['5', '0', '0']) await modal(p).locator('.digits button', { hasText: new RegExp(`^${d}$`) }).click();
  await ready(p);
  same('the keypad works out the change', await modal(p).locator('.change strong').innerText(), '20.00');
  await modal(p).locator('.big').click();
  await p.locator('.done').waitFor();
  same('the sale shows the change', await p.locator('.done .change strong').innerText(), '20.00');
  same('two bottles left the shelf', before - (await stock()), 2);

  // On account needs a name.
  await tile(p, 'Black Tea'); await ready(p);
  await p.keyboard.press('F10');
  check('a walk-in cannot leave without paying', await modal(p).locator('.big').isDisabled());
  await p.keyboard.press('Escape'); await ready(p);
  await p.keyboard.press('F4'); await ready(p);
  await modal(p).locator('input').first().fill('Bilal'); await p.waitForTimeout(600);
  await p.keyboard.press('Enter'); await ready(p);
  check('the customer is on the bill', (await p.locator('.customer').first().innerText()).includes('Bilal'));
  await p.keyboard.press('F10'); await modal(p).locator('.big').click(); await p.locator('.done').waitFor();
  const inv = (await get('/sales/invoices?limit=1')).items[0];
  check('it is owed by the customer', num(inv.open_amount ?? inv.balance) === 900, JSON.stringify(inv).slice(0, 300));

  // Line discount, hold, recall.
  await tile(p, 'Cooking Oil'); await ready(p);
  await p.keyboard.press('F8'); await modal(p).locator('.pos-btn', { hasText: '%' }).click();
  await modal(p).locator('#pos-discount').fill('10'); await p.keyboard.press('Enter'); await ready(p);
  same('10% off the line', await total(p), '504.00');
  await p.keyboard.press('F6'); await modal(p).locator('input').fill('Lady in blue'); await p.keyboard.press('Enter'); await ready(p);
  same('holding empties the cart', await lines(p), 0);
  await p.keyboard.press('F7'); await modal(p).locator('.primary').first().click(); await ready(p);
  same('recall brings it back with the discount', [await lines(p), await total(p)], [1, '504.00']);
  await p.keyboard.press('F12'); await p.locator('.done').waitFor();

  // Split by item.
  await tile(p, 'Mango Juice'); await ready(p); await tile(p, 'Yogurt'); await ready(p);
  await p.keyboard.press('Alt+l'); await modal(p).locator('.split-line input').first().check();
  await modal(p).locator('.primary').last().click(); await ready(p);
  if (!(await modal(p).count())) await p.keyboard.press('F10');
  await modal(p).locator('.tender button').first().click(); await modal(p).locator('.big').click(); await p.waitForTimeout(900);
  check('one guest paid, the other dish is left', (await lines(p)) === 1 || (await p.locator('.done').count()) === 1);
  if ((await lines(p)) === 0) { await p.keyboard.press('F7'); await modal(p).locator('.primary').first().click(); await ready(p); }
  await p.keyboard.press('F12'); await p.locator('.done').waitFor();

  // Void the last receipt.
  await p.keyboard.press('Alt+v'); await ready(p);
  const last = await modal(p).locator('tbody tr strong').first().innerText();
  await modal(p).locator('tbody tr').first().locator('.danger').click();
  await modal(p).locator('.confirm input').fill('Wrong item'); await modal(p).locator('.confirm .danger').click(); await p.waitForTimeout(700);
  if (await p.locator('erp-supervisor-pin input').count()) check('the owner needs no supervisor', false);
  await p.keyboard.press('Escape'); await ready(p);
  const voided = (await get('/sales/invoices?limit=3')).items.find((i) => i.doc_no === last);
  check('the receipt is void in the books', /void|cancel/.test(voided?.status ?? ''), JSON.stringify(voided ?? last).slice(0, 200));

  // Return one cola from the first receipt.
  await p.keyboard.press('Alt+v'); await ready(p); const first = await modal(p).locator('tbody tr strong').last().innerText(); await p.keyboard.press('Escape'); await ready(p);
  await p.keyboard.press('Alt+r'); await ready(p); await modal(p).locator('.grow input').first().fill(first); await p.keyboard.press('Enter'); await ready(p);
  await modal(p).locator('input.qty').first().fill('1');
  await modal(p).locator('input.pos-input').last().fill('Flat'); await modal(p).locator('.primary').click(); await p.waitForTimeout(800);
  same('one bottle is back on the shelf', before - (await stock()), 1);
  await p.keyboard.press('Escape'); await ready(p);

  // Exchange: one tea comes back, two chips leave; the difference is worked out.
  await tile(p, 'Black Tea'); await ready(p); await p.keyboard.press('F12'); await p.locator('.done').waitFor();
  const tea = (await p.locator('.done').innerText()).match(/[A-Z]+[-/][\w/-]*\d+/)[0];
  await tile(p, 'Potato Chips'); await ready(p);
  await p.keyboard.press('Alt+r'); await ready(p); await modal(p).locator('.grow input').first().fill(tea); await p.keyboard.press('Enter'); await ready(p);
  await modal(p).locator('input.qty').first().fill('1');
  await modal(p).locator('label.grow input').last().fill('Changed mind');
  same('the exchange gives back the difference', await modal(p).locator('.swap .grand dd').innerText(), '800.00');
  await modal(p).locator('.primary').click(); await p.waitForTimeout(900);
  same('the exchange is posted and the cart is empty', [await lines(p), await modal(p).count()], [0, 0]);

  // Offline: the till keeps selling, and what broke a rule waits for review.
  await p.context().setOffline(true); await p.waitForTimeout(300);
  await tile(p, 'Mango Juice'); await ready(p); await p.keyboard.press('F9'); await modal(p).locator('input').first().fill('900'); await p.keyboard.press('Enter'); await ready(p);
  await p.keyboard.press('F12'); await p.locator('.done').waitFor();
  check('the offline sale is kept on the till', /saved on this register/.test(await p.locator('.done').innerText()), await p.locator('.done').innerText());
  await p.context().setOffline(false); await p.waitForTimeout(1500);
  let queue = [];
  for (let i = 0; i < 8 && !queue.length; i++) { await p.waitForTimeout(1500); queue = (await get('/pos/sync/conflicts')).items; }
  same('selling more than the stock waits for review', queue[0]?.code, 'NEGATIVE_STOCK');
  const r = await p.context().newPage();
  await signIn(r, tenant, EMAIL, PASSWORD); await r.waitForURL('**/home'); await r.goto(WEB + '/settings/offline-receipts');
  await r.locator('tbody tr').first().click(); await r.waitForTimeout(500); await r.screenshot({ path: SHOTS + '/pos-review.png' });
  await r.getByRole('button', { name: 'Post it now' }).click(); await r.waitForTimeout(600);
  same('posting is refused while the stock is not there', (await get('/pos/sync/conflicts')).items.length, 1);
  await r.locator('.p-dialog input').fill('Counted wrong, sold 9'); await r.getByRole('button', { name: 'Do not post' }).click(); await r.waitForTimeout(700);
  same('the review is closed', (await get('/pos/sync/conflicts')).items.length, queue.length - 1);
  await r.close();

  // Shift: X report, then close with exactly the expected cash.
  await p.keyboard.press('Alt+x'); await p.waitForTimeout(800);
  const cash = num(await modal(p).locator('dd.grand').last().innerText());
  await p.keyboard.press('Escape'); await ready(p);
  await p.locator('.end-shift').click(); await ready(p);
  await modal(p).locator('.danger').click(); await ready(p);
  check('closing without a count asks again', (await modal(p).innerText()).includes('Nothing is counted'));
  let left = cash;
  const rows = modal(p).locator('table.count tbody tr');
  for (let i = 0; i < (await rows.count()); i++) {
    const v = num(await rows.nth(i).locator('td').first().innerText()), n = Math.floor(left / v);
    if (n) { await rows.nth(i).locator('input').fill(String(n)); left -= n * v; }
  }
  await modal(p).locator('.danger').click(); await p.waitForTimeout(900);
  const z = await modal(p).innerText();
  check('the drawer agrees with the till', left === 0 && /Variance|difference|Over/i.test(z) && z.trimEnd().endsWith('0.00'), `cash ${cash}, uncounted ${left}\n${z}`);
  same('no console errors or failed requests (retail)', p.problems.filter((x) => !/ERR_INTERNET_DISCONNECTED/.test(x)), []);
  await p.context().close();
}

async function restaurant(browser, tenant) {
  const { page: p } = await shop(browser, tenant);
  // Table, choices, kitchen.
  await p.keyboard.press('Alt+t'); await modal(p).locator('.table-tile', { hasText: 'T1' }).first().click(); await ready(p);
  await tile(p, 'Zinger'); await modal(p).locator('.choice', { hasText: 'Extra cheese' }).click(); await modal(p).locator('.primary').last().click(); await ready(p);
  await tile(p, 'Seekh'); await ready(p);
  same('the choice adds to the price', await total(p), '1,390.00');
  await p.keyboard.press('Alt+k'); await p.waitForTimeout(900);
  const k = await p.context().newPage();
  k.on('pageerror', (e) => p.problems.push(e.message));
  // sessionStorage is per tab, so the display signs in for itself.
  await signIn(k, tenant, EMAIL, PASSWORD); await k.waitForURL('**/home'); await k.goto(WEB + '/kds');
  const card = k.locator('.card', { hasText: 'Seekh' }).filter({ hasText: 'Zinger' }).last();
  await card.waitFor({ timeout: 8000 });
  check('the kitchen sees the dish and its choice', (await card.innerText()).includes('Extra cheese'));
  await card.locator('.bump').click(); await k.waitForTimeout(500); await card.locator('.bump').click(); await k.waitForTimeout(500);
  check('dishes go to ready', (await card.locator('.dish.ready').count()) === 2);
  await k.screenshot({ path: SHOTS + '/kds.png' });
  // The table is paid.
  if ((await lines(p)) === 0) { await p.keyboard.press('Alt+t'); await modal(p).locator('.table-tile.busy', { hasText: 'T1' }).first().click(); await ready(p); }
  await p.keyboard.press('F10'); await modal(p).locator('.tender button').nth(1).click(); await modal(p).locator('.big').click(); await p.locator('.done').waitFor();
  await p.keyboard.press('Alt+t'); await ready(p);
  check('the table is free again', !(await modal(p).locator('.table-tile.busy', { hasText: 'T1' }).filter({ hasNotText: 'T10' }).count()));
  await p.keyboard.press('Escape'); await ready(p);
  // Delivery: cash on delivery, out with the rider, settled.
  await tile(p, 'Biryani'); await ready(p);
  await p.locator('.order-types button').nth(2).click();
  const f = modal(p);
  await f.locator('input[type=tel]').fill('0300 5559911'); await f.locator('input[type=text]').first().fill('Omar'); await f.locator('textarea').fill('House 5, Block 7');
  await f.locator('select').first().selectOption({ index: 1 }); await f.locator('select').nth(1).selectOption({ index: 1 }); await f.locator('.primary').click(); await p.waitForTimeout(700);
  check('the delivery charge is on the bill', num(await total(p)) > 420, await total(p));
  await p.keyboard.press('F10'); await p.keyboard.press('F5'); await modal(p).locator('.big').click(); await p.locator('.done').waitFor();
  await p.keyboard.press('Alt+d'); await p.waitForTimeout(700);
  check('the delivery board has the order', (await modal(p).innerText()).includes('Omar'));
  await p.screenshot({ path: SHOTS + '/pos-deliveries.png' });
  await p.keyboard.press('Escape'); await ready(p);
  same('no console errors or failed requests (restaurant)', p.problems, []);
  await p.context().close();
}

(async () => {
  const shops = [`till-r-${RUN}`, `till-f-${RUN}`];
  execFileSync('node', [path.join(__dirname, '../scripts/seed-demo.mjs'), `${shops[0]}=retail,${shops[1]}=restaurant`], { stdio: 'inherit' });
  const browser = await chromium.launch();
  for (const r of await Promise.allSettled(shops.map((t, i) => (i ? restaurant : retail)(browser, t)))) if (r.status === 'rejected') check('run to the end', false, r.reason.stack);
  await browser.close();
  done();
})();
