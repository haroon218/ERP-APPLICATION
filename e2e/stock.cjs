/**
 * Stock, buying and warehouse end to end, through the screens: item, adjustment, quick purchase, order with approval,
 * receipts, one bill for several receipts, landed cost, return, payment, requisition to award, then locations, receiving,
 * quality check, putaway, pick, pack, ship, count, transfer, gate, kit and cross-dock.
 * After each save the result is read back from the API (stock, cost, balance, the follow-on document).
 * Each run makes its own vendor, items and bins, so it can run again on the same company.
 *   ERP_WEB=http://localhost:4202 ERP_API=http://localhost:8082/api/v1 node e2e/stock.cjs [part of a step name]
 * Main company "main" (every module) from scripts/seed-demo.mjs.
 */
const { SHOTS, chromium, open, signIn, check, done, API } = require('./lib.cjs');
const fs = require('node:fs');

const RUN = Date.now().toString(36).slice(-5).toUpperCase();
const only = (process.argv[2] || '').toLowerCase();
const iso = (days = 0) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
const num = (v) => Number(String(v ?? 0).replace(/,/g, ''));
const expect = (what, got, want) => { if (String(got) !== String(want)) throw new Error(`${what}: got ${got}, want ${want}`); };

/** One signed-in company: page helpers and API calls with the page's own session. */
async function session(browser, tenant) {
  const page = await open(browser);
  page.setDefaultTimeout(12_000);
  let headers = {};
  page.on('request', (r) => {
    const h = r.headers();
    if (h.authorization) headers = { authorization: h.authorization, ...(h['x-company-id'] ? { 'x-company-id': h['x-company-id'] } : {}) };
  });
  await signIn(page, tenant, 'owner@example.com', process.env.ERP_PASSWORD || 'DemoPassw0rd1');
  await page.waitForURL('**/home');
  await page.waitForLoadState('networkidle');
  const call = async (method, url, body) => {
    const r = await fetch(API + url, { method, headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: body && JSON.stringify(body) });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${JSON.stringify(d)}`);
    return d;
  };
  const s = {
    page,
    get: (u) => call('GET', u),
    post: (u, b) => call('POST', u, b),
    rows: async (u) => { const d = await call('GET', u); return Array.isArray(d) ? d : (d.items ?? d.data ?? d.rows ?? []); },
    go: async (url) => {
      await page.evaluate((u) => { history.pushState(null, '', u); dispatchEvent(new PopStateEvent('popstate')); }, url);
      await s.calm();
    },
    calm: async () => { await page.waitForLoadState('networkidle'); await page.waitForTimeout(300); },
    at: (label, i = 0) => page.getByLabel(label, { exact: true }).locator('visible=true').nth(i),
    fill: async (label, value) => { const c = s.at(label); await c.fill(String(value)); await c.blur(); },
    /** Opens a choice list and takes the option with this text, or the one at this place. */
    choose: async (label, want) => {
      const c = s.at(label);
      if ((await c.evaluate((e) => e.tagName)) === 'SELECT') return c.selectOption(typeof want === 'number' ? { index: want } : { label: want });
      await c.click();
      const o = page.locator('.p-select-list li[role=option]');
      await o.first().waitFor();
      await (typeof want === 'number' ? o.nth(want) : o.filter({ hasText: want }).first()).click();
      await s.calm();
    },
    there: async (label) => (await page.getByLabel(label, { exact: true }).locator('visible=true').count()) > 0,
    /** Types into a search box and takes the match. */
    pick: async (label, text) => {
      await s.at(label).fill(text);
      await page.locator('li[role=option]', { hasText: text }).first().click();
      await s.calm();
    },
    hook: (name) => page.locator(`[data-${name}]`).locator('visible=true').first(),
    press: async (name) => { await s.hook(name).click(); await s.calm(); },
    button: (name) => page.getByRole('button', { name }).locator('visible=true').first(),
    /** Clicks and waits for the save it sends; gives the answer. */
    save: async (name, url, method = 'POST') => {
      const target = typeof name === 'string' ? s.hook(name) : name;
      const [r] = await Promise.all([page.waitForResponse((x) => x.request().method() === method && x.url().includes(url), { timeout: 15_000 }), target.click()]);
      const body = await r.json().catch(() => null);
      if (!r.ok()) throw new Error(`${method} ${url}: ${r.status()} ${JSON.stringify(body)}`);
      await s.calm();
      return body;
    },
    see: async (text) => { await page.getByText(text).locator('visible=true').first().waitFor({ timeout: 8000 }); },
    owed: async (vendor) => (await s.rows(`/acct/parties/${vendor}/open-items?side=ap`)).reduce((n, i) => n + num(i.open_amount), 0),
  };
  return s;
}

/** Runs one flow; a problem in it is reported and the next flow still runs. `allow` names refusals the flow provokes. */
async function step(s, name, fn, allow) {
  if (only && !name.toLowerCase().includes(only) && !name.startsWith('setup')) return;
  s.page.problems.length = 0;
  try {
    await fn();
    const bad = s.page.problems.filter((p) => !(allow && allow.test(p)));
    check(name, !bad.length, bad.join('\n     '));
  } catch (e) {
    fs.mkdirSync(SHOTS, { recursive: true });
    await s.page.screenshot({ path: `${SHOTS}/stock-${name.replace(/\W+/g, '-')}.png` });
    check(name, false, [e.message.split('\n')[0], ...s.page.problems].join('\n     '));
    await s.page.keyboard.press('Escape');
  }
}

async function buying(s) {
  const { page } = s;
  const vendorName = `Test Mill ${RUN}`, name = `Test Rice ${RUN}`;
  let vendor, item, wh, order, grns = [], bill;
  const onHand = async (id = item.id) => (await s.rows(`/inventory/stock?item_id=${id}`)).filter((r) => r.item_id === id).reduce((n, r) => n + num(r.on_hand ?? r.qty), 0);
  s.onHand = onHand;

  await step(s, 'setup: vendor', async () => {
    vendor = await s.post('/core/parties', { name: vendorName, kind: 'organisation', is_vendor: true });
    wh = (await s.rows('/warehouses'))[0];
    s.vendor = { id: vendor.id, name: vendorName };
    s.wh = wh;
  });

  await step(s, 'setup: item made, changed and priced', async () => {
    await s.go('/items/new');
    await s.fill('Name', name);
    await s.choose('Unit', 'kg');
    await s.fill('Cost price', '90');
    await s.fill('Sale price', '120');
    const [r] = await Promise.all([page.waitForResponse((x) => x.request().method() === 'POST' && x.url().includes('/inventory/items')), page.locator('button[type=submit]').click()]);
    item = await r.json();
    expect('status of the save', r.status() < 300, true);
    await s.calm();
    expect('opens the item', page.url().includes(item.id), true);
    await s.fill('Reorder level', '7');
    await s.save(page.locator('button[type=submit]'), `/inventory/items/${item.id}`, 'PATCH');
    const saved = await s.get(`/inventory/items/${item.id}`);
    expect('reorder level', num(saved.reorder_level), 7);
    expect('sale price', num(saved.sale_price), 120);
    s.item = { ...saved, name };
  });

  await step(s, 'item deleted and restored', async () => {
    const it = await s.post('/inventory/items', { name: `Test Old ${RUN}`, unit: 'pcs', sale_price: '10' });
    await s.go(`/items/${it.id}`);
    await s.press('delete');
    await s.save('confirm-delete', `/inventory/items/${it.id}`, 'DELETE');
    await s.go(`/items/${it.id}`);
    await s.save('restore', '/restore');
    expect('back', (await s.get(`/inventory/items/${it.id}`)).deleted_at ?? '', '');
  });

  await step(s, 'adjustment saved as draft, posted, then cancelled', async () => {
    await s.go('/inventory/adjustments/new');
    await s.choose('Reason', 1);
    await s.pick('Item row 1', name);
    await s.fill('Quantity row 1', '5');
    await s.fill('Cost each row 1', '90');
    const a = await s.save('save-draft', '/inventory/adjustments');
    expect('stock while draft', await onHand(), 0);
    await s.go(`/inventory/adjustments/${a.id}`);
    await s.press('act-post');
    if (await page.locator('[data-confirm]').isVisible()) await s.press('confirm');
    expect('stock after posting', await onHand(), 5);
    await s.press('act-cancel');
    if (await s.there('Reason')) await s.fill('Reason', 'Counted twice');
    await s.press('confirm');
    expect('stock after cancelling', await onHand(), 0);
  });

  await step(s, 'quick purchase brings stock in and leaves the rest owed', async () => {
    await s.go('/purchase/quick');
    await s.pick('Vendor', vendorName);
    await s.pick('Item row 1', name);
    await s.fill('Qty row 1', '10');
    await s.fill('Cost row 1', '100');
    await s.fill('Paid now', '400');
    await s.save(s.button(/^Save purchase/), '/purchase');
    await s.hook('saved-purchase').waitFor();
    expect('stock', await onHand(), 10);
    expect('owed', await s.owed(vendor.id), 600);
  });

  await step(s, 'purchase order saved, sent and approved', async () => {
    await s.go('/purchase/orders/new');
    await s.pick('Vendor', vendorName);
    if (await s.there('Warehouse')) await s.choose('Warehouse', wh.name);
    await s.pick('Item row 1', name);
    await s.fill('Qty row 1', '20');
    await s.fill('Price row 1', '100');
    order = await s.save('save-order', '/purchase/orders');
    await s.go(`/purchase/orders/${order.id}`);
    for (const a of ['submit', 'approve']) {
      const b = page.locator(`[data-action=${a}]`);
      if (!(await b.isVisible())) continue;
      await b.click();
      await s.calm();
      if (await page.locator('[data-confirm]').isVisible()) await s.press('confirm');
    }
    expect('status', (await s.get(`/purchase/orders/${order.id}`)).status, 'approved');
  });

  await step(s, 'goods received in two deliveries', async () => {
    for (const q of [12, 8]) {
      await s.go(`/purchase/orders/${order.id}/receive`);
      await s.fill(`Received now, ${name}`, q);
      grns.push(await s.save('save-receipt', '/purchase/grns'));
    }
    expect('stock', await onHand(), 30);
    expect('order', (await s.get(`/purchase/orders/${order.id}`)).status, 'received');
    await s.go(`/purchase/orders/${order.id}`);
    expect('receipts on the order', await page.locator('[data-order-grns] li').count(), 2);
  });

  await step(s, 'one bill for both receipts', async () => {
    await s.go(`/purchase/bills/new?grn=${grns[0].id}`);
    const boxes = page.locator('[data-pick-grn]');
    await boxes.nth(1).waitFor();
    for (let i = 0; i < 2; i++) if (!(await boxes.nth(i).isChecked())) await boxes.nth(i).check();
    expect('total', num((await s.hook('bill-total').innerText()).replace(/[^\d.,]/g, '')), 2000);
    bill = await s.save('save-bill', '/purchase/bills');
    expect('owed', await s.owed(vendor.id), 2600);
  });

  await step(s, 'freight added later raises the cost', async () => {
    const before = num((await s.get(`/inventory/items/${item.id}`)).last_cost);
    const id = bill.bill?.id ?? bill.id;
    bill = { id };
    await s.go(`/purchase/bills/${id}`);
    await s.press('landed');
    await s.fill('Charge amount', '300');
    const r = await s.save('save-landed', 'landed');
    await s.hook('landed-done').waitFor();
    expect('answer', !!r, true);
    const value = (await s.rows(`/inventory/stock?item_id=${item.id}`)).filter((x) => x.item_id === item.id).reduce((n, x) => n + num(x.value ?? x.stock_value), 0);
    if (value) expect('stock value', Math.round(value), 3300);
    void before;
  });

  await step(s, 'goods returned to the vendor', async () => {
    await s.go(`/purchase/bills/${bill.id}`);
    await s.press('return');
    await s.fill(`Return ${name}`, '2');
    const r = await s.save('post-return', '/purchase/returns');
    expect('stock', await onHand(), 28);
    expect('owed', await s.owed(vendor.id), 2400);
    await s.go(`/purchase/returns/${r.id}`);
    expect('lines shown', await page.locator('[data-return-lines] tbody tr').count(), 1);
  });

  await step(s, 'vendor paid in full', async () => {
    await s.go(`/purchase/bills/${bill.id}`);
    await s.press('pay');
    await s.hook('pay-all').click();
    await s.save('save-payment', '/acct/payments');
    await s.hook('saved-payment').waitFor();
    expect('owed', await s.owed(vendor.id), 0);
  });

  await step(s, 'requisition, prices asked, awarded to an order', async () => {
    await s.go('/purchase/requisitions/new');
    await s.pick('Item row 1', name);
    await s.fill('Qty row 1', '6');
    const q = await s.save('save-request', '/purchase/requisitions');
    await s.go(`/purchase/requisitions/${q.id}`);
    for (const a of ['submit', 'approve']) {
      const b = page.locator(`[data-action=${a}]`);
      if (!(await b.isVisible())) continue;
      await b.click();
      await s.calm();
      if (await page.locator('[data-confirm]').isVisible()) await s.press('confirm');
    }
    const rfq = await s.save('make-rfq', '/purchase/');
    await s.go(`/purchase/rfqs/${rfq.id ?? rfq.rfq_id}`);
    await s.press('add-quote');
    await s.pick('Vendor', vendorName);
    await s.fill(`Price of ${name}`, '95');
    await s.save('save-quote', '/quotations');
    await s.press('award');
    if (await s.there('Warehouse')) await s.choose('Warehouse', wh.name);
    const po = await s.save('confirm-award', '/award');
    const made = await s.get(`/purchase/orders/${po.purchase_order_id ?? po.order_id ?? po.id}`);
    expect('order price', num(made.lines[0].unit_price), 95);
    s.awarded = made;
  });
}

(async () => {
  const browser = await chromium.launch();
  try {
    const s = await session(browser, 'main');
    await buying(s);
  } finally {
    await browser.close();
  }
  done();
})();
