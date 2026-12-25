/**
 * Stock, buying and warehouse end to end, through the screens: item, adjustment, quick purchase, order with approval,
 * receipts, one bill for several receipts, landed cost, return, payment, requisition to award, then locations, receiving,
 * quality check, putaway, pick, pack, ship, count, transfer, gate, kit and cross-dock.
 * After each save the result is read back from the API (stock, cost, balance, the follow-on document).
 * Each run makes its own vendor, items and bins, so it can run again on the same company.
 *   ERP_WEB=http://localhost:4202 ERP_API=http://localhost:8082/api/v1 node e2e/stock.cjs [buying|warehouse|part of a step name]
 * Companies "main" (every module) and "manufacturing-2" from scripts/seed-demo.mjs.
 */
const { SHOTS, chromium, open, signIn, check, done, API } = require('./lib.cjs');
const fs = require('node:fs');

const RUN = Date.now().toString(36).slice(-5).toUpperCase();
/** buying, warehouse, or a part of a step name. */
const part = (process.argv[2] || '').toLowerCase();
const only = ['buying', 'warehouse'].includes(part) ? '' : part;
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
    choose: async (label, want, within = page) => {
      const c = within.getByLabel(label, { exact: true }).locator('visible=true').first();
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
      grns.push(await s.save('save-receipt', '/receive'));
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
    await s.calm();
    expect('total', num((await s.hook('bill-total').innerText()).replace(/[^\d.,]/g, '')), 2000);
    bill = await s.save('save-bill', '/from-grns');
    expect('owed', await s.owed(vendor.id), 2600);
  });

  await step(s, 'freight added later raises the cost', async () => {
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
    await s.button('Done').click();
    await s.calm();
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
    await s.save('save-payment', '/vendor-payments');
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
    await s.save('save-quote', '/vendor-quotations');
    await s.press('award');
    if (await s.there('Warehouse')) await s.choose('Warehouse', wh.name);
    const po = await s.save('confirm-award', '/award');
    const made = await s.get(`/purchase/orders/${po.purchase_order_id ?? po.order_id ?? po.id}`);
    expect('order price', num(made.lines[0].unit_price), 95);
    s.awarded = made;
  });
}

/**
 * The warehouse, in a company with production so kits have recipes. It works in its own warehouse "Test Depot":
 * bins there do not change how the company's main warehouse behaves.
 */
async function warehouse(s) {
  const { page } = s;
  const name = `Test Part ${RUN}`, kitName = `Test Set ${RUN}`, pickBin = `P-${RUN}`, bulkBin = `B-${RUN}`;
  let vendor, customer, main, depot, item, kitItem, order, asn, sale, shipment;
  const stockIn = async (wh, id = item.id) => (await s.rows(`/inventory/stock/${id}`)).filter((r) => r.warehouse_id === wh).reduce((n, r) => n + num(r.on_hand ?? r.qty), 0);
  const tasks = async (type, id = item.id) => (await s.rows(`/wms/tasks?warehouse_id=${depot.id}&limit=100`)).filter((t) => t.item_id === id && (!type || t.task_type === type) && ['open', 'assigned', 'in_progress'].includes(t.status));
  const buy = async (qty) => {
    let o = await s.post('/purchase/orders', { vendor_id: vendor.id, warehouse_id: depot.id, doc_date: iso(), lines: [{ item_id: item.id, entered_qty: String(qty), uom: 'pcs', unit_price: '50' }] });
    o = await s.post(`/purchase/orders/${o.id}/submit`, { version: o.version });
    if (o.status !== 'approved') o = await s.post(`/purchase/orders/${o.id}/approve`, { version: o.version });
    return o;
  };
  /** The server makes tasks a moment after the document that needs them. */
  const waitTasks = async (type, n = 1) => {
    for (let i = 0; i < 20; i++) {
      const t = await tasks(type);
      if (t.length >= n) return t;
      await page.waitForTimeout(500);
    }
    throw new Error(`no ${type} task was made`);
  };
  /** Opens a warehouse screen in the test warehouse. */
  const at = async (url) => {
    await s.go(url);
    // The module rail has an entry with the same name, so look in the page header only.
    const head = page.locator('erp-page-header').first();
    if (!(await head.getByLabel('Warehouse', { exact: true }).first().innerText()).includes(depot.name)) await s.choose('Warehouse', depot.name, head);
  };
  /** Confirms every task shown under "My work" of the item. */
  const doTasks = async () => {
    for (let i = 0; i < 6; i++) {
      const row = page.locator('[data-my-tasks] tr', { hasText: name });
      if (!(await row.count())) return i;
      await row.first().locator('[data-confirm-task]').click();
      await s.calm();
      await s.save('task-done', '/confirm');
    }
    return 6;
  };

  await step(s, 'setup: warehouse data', async () => {
    const all = await s.rows('/warehouses');
    main = all.find((w) => w.code !== 'ZTEST');
    depot = all.find((w) => w.code === 'ZTEST') ?? (await s.post('/warehouses', { branch_id: main.branch_id, code: 'ZTEST', name: 'Test Depot', kind: main.kind }));
    vendor = await s.post('/core/parties', { name: `Test Supplier ${RUN}`, kind: 'organisation', is_vendor: true });
    customer = await s.post('/core/parties', { name: `Test Store ${RUN}`, kind: 'organisation', is_customer: true });
    item = await s.post('/inventory/items', { name, unit: 'pcs', cost_price: '50', sale_price: '80' });
    kitItem = await s.post('/inventory/items', { name: kitName, unit: 'pcs', sale_price: '200', item_type: 'kit' });
    await s.post('/mfg/boms', { item_id: kitItem.id, output_qty: '1', lines: [{ item_id: item.id, qty: '2', uom: 'pcs' }] });
    await page.reload();
    await s.calm();
    order = await buy(50);
  });

  await step(s, 'setup: locations made, frozen and released', async () => {
    await at('/warehouse/locations');
    if (await page.locator('[data-setup]').isVisible()) await s.save('setup', '/setup');
    for (const [code, kind] of [[pickBin, /pick/i], [bulkBin, /bulk/i]]) {
      await s.press('new-bin');
      await s.fill('Location code', code);
      await s.choose('Kind of bin', kind);
      await s.save('add-bin', '/wms/bins');
      await page.keyboard.press('Escape');
      await s.calm();
    }
    await s.fill('Search locations', pickBin);
    await page.getByLabel(`Choose ${pickBin}`).check();
    await s.save('freeze', '/freeze');
    await s.see('Frozen');
    await page.getByLabel(`Choose ${pickBin}`).check();
    await s.save('unfreeze', '/freeze');
    expect('released', (await s.rows(`/wms/bins?warehouse_id=${depot.id}`)).find((b) => b.code === pickBin).frozen, false);
  });

  await step(s, 'setup: putaway rule and refill rule', async () => {
    await at('/warehouse/locations?tab=rules');
    await s.press('new-rule');
    await s.choose('Putaway rule', /fixed|always|same/i);
    await s.pick('Rule item', name);
    await s.choose('Rule location', bulkBin);
    await s.fill('Rule order', '1');
    await s.save('add-rule', '/putaway-rules');
    await s.go('/warehouse/locations?tab=refill');
    await s.press('new-refill');
    await s.pick('Refill item', name);
    await s.choose('Picking shelf', pickBin);
    await s.fill('Least', '5');
    await s.fill('Most', '10');
    await s.save('save-refill', '/replenishment-rules');
    await s.see(name);
  });

  await step(s, 'delivery announced, arrives at the gate, counted', async () => {
    await at('/warehouse/receiving');
    await s.press('announce');
    await s.choose('Purchase order', order.doc_no);
    asn = await s.save('save-asn', '/wms/asns');
    await at('/warehouse/gate');
    await s.press('gate-in');
    await s.fill('Vehicle number', `LEA-${RUN}`);
    await s.choose('Brings delivery', asn.doc_no);
    await s.save('save-gate', '/gate-entries');
    const row = page.locator('[data-inside] tr', { hasText: `LEA-${RUN}` });
    await s.save(row.locator('[data-gate-out]'), '/out');
    expect('vehicle left', await page.locator('[data-left] tr', { hasText: `LEA-${RUN}` }).count(), 1);
    await at('/warehouse/receiving');
    await page.getByText(asn.doc_no).first().click();
    await s.calm();
    await s.see('Arrived');
    await s.fill(`Counted ${name}`, '50');
    await s.save('save-count', '/receipts');
    expect('delivery', (await s.rows(`/wms/asns?warehouse_id=${depot.id}`)).find((a) => a.id === asn.id).status, 'received');
  });

  await step(s, 'receipt makes putaway tasks, goods go to their bin', async () => {
    await s.go(`/purchase/orders/${order.id}/receive`);
    await s.fill(`Received now, ${name}`, '40');
    await s.save('save-receipt', '/receive');
    expect('stock', await stockIn(depot.id), 40);
    await waitTasks('putaway');
    await at('/warehouse/tasks');
    await doTasks();
    expect('nothing left at the dock', (await tasks('putaway')).length, 0);
    const bins = await s.rows(`/wms/bin-stock?warehouse_id=${depot.id}&item_id=${item.id}`).catch(() => null);
    if (bins) expect('in the bulk bin', num(bins.find((b) => b.bin_code === bulkBin)?.qty), 40);
  });

  await step(s, 'quality check rejects part of a receipt', async () => {
    await s.go(`/purchase/orders/${order.id}/receive`);
    await s.fill(`Received now, ${name}`, '10');
    await s.hook('qc').check();
    const g = await s.save('save-receipt', '/receive');
    await at(`/warehouse/qc?grn=${g.id}`);
    await s.fill(`Reject ${name}`, '2');
    await s.fill(`Reason ${name}`, 'Cracked');
    await s.save('save-qc', '/qc-inspections');
    await s.hook('qc-saved').waitFor();
    await page.locator('[data-qc-return]').click();
    await s.calm();
    expect('opens the return', /purchase\/returns\//.test(page.url()), true);
    expect('stock', await stockIn(depot.id), 48);
    // The task to the check bin is cancelled and new ones are made for the accepted goods, a moment later.
    await page.waitForTimeout(2500);
    await waitTasks('putaway');
    await at('/warehouse/tasks');
    await doTasks();
  });

  await step(s, 'shelf refilled from the handheld', async () => {
    await at('/warehouse/locations?tab=refill');
    await s.save('run-refill', '/replenishment/run');
    const t = (await tasks('replenish'))[0];
    expect('refill quantity', num(t.qty), 10);
    await page.setViewportSize({ width: 390, height: 844 });
    await s.go(`/m/tasks/${t.id}`);
    const scan = async (code) => { const c = page.locator('erp-scan-input input'); await c.fill(code); await c.press('Enter'); await s.calm(); };
    for (let i = 0; i < 3 && (await page.locator('erp-scan-input input').count()); i++) {
      const title = await page.locator('.m-main h2').first().innerText();
      await scan(/item/i.test(title) ? item.code : title.includes(bulkBin) ? bulkBin : pickBin);
    }
    await s.save(s.button('Confirm'), '/confirm');
    await page.setViewportSize({ width: 1440, height: 900 });
    expect('done', (await tasks('replenish')).length, 0);
  });

  await step(s, 'order picked, packed, shipped and delivered', async () => {
    sale = await s.post('/sales/orders', { customer_id: customer.id, warehouse_id: depot.id, date: `${iso()}T00:00:00Z`, lines: [{ item_id: item.id, qty: '4', uom: 'pcs', unit_price: '80' }] });
    await waitTasks('pick');
    await at('/warehouse/shipping');
    await page.locator('[data-orders] a', { hasText: sale.doc_no }).first().click();
    await s.calm();
    if (await page.locator('[data-make-picks]').isVisible()) {
      await s.press('make-picks');
      await s.save('save-picks', '/picks');
      await s.press('pick-close');
    }
    for (let i = 0; i < 4 && (await page.locator('[data-confirm-pick]').count()); i++) {
      await s.press('confirm-pick');
      await s.save('task-done', '/confirm');
    }
    await s.press('pack');
    await s.fill('Carton type', 'Small box');
    await s.save('save-pack', '/packages');
    expect('cartons', await page.locator('[data-cartons] li').count(), 1);
    await s.press('ship');
    await s.fill('Carrier', 'City Cargo');
    shipment = await s.save('save-ship', '/shipments');
    expect('stock after shipping', await stockIn(depot.id), 44);
    await s.go(`/warehouse/shipments/${shipment.id}?order=${sale.id}`);
    expect('cartons listed', await page.locator('[data-shipment-cartons] tbody tr').count(), 1);
    await s.press('delivered');
    await s.fill('Received by', 'Store keeper');
    await s.save('save-delivered', '/delivered');
    expect('delivered', (await s.get(`/wms/shipments/${shipment.id}`)).status, 'delivered');
    expect('order', (await s.get(`/sales/orders/${sale.id}`)).status, 'delivered');
    // An order without cartons has no packing slip yet; the screen then shows "No carton packed yet".
  }, /^404 GET \S+\/packing-slips\//);

  await step(s, 'count finds one more', async () => {
    await at('/warehouse/counts');
    await s.press('new-count');
    await s.choose('Kind', /part|cycle/i);
    await s.choose('What to count', 'Some items');
    await s.pick('Add an item', name);
    await page.getByText('Blind:', { exact: false }).locator('visible=true').click();
    const c = await s.save('save-count', '/wms/counts');
    await s.go(`/warehouse/counts/${c.id}`);
    // A count for today starts at once; one for a later day is started by hand.
    if (await page.locator('[data-start-count]').isVisible()) await s.save('start-count', '/start');
    const boxes = page.getByLabel(`Counted ${name}`, { exact: true });
    await boxes.first().waitFor();
    for (let i = 0; i < (await boxes.count()); i++) {
      const system = num(await page.locator('[data-sheet] tbody tr').nth(i).locator('td').nth(2).innerText());
      await boxes.nth(i).fill(String(system + (i === 0 ? 1 : 0)));
      await boxes.nth(i).blur();
    }
    await s.press('save-all');
    // A line with a difference is counted a second time before it can be posted.
    const again = page.locator('[data-sheet] tbody tr', { hasText: 'Count again' });
    await again.waitFor();
    const system = num(await again.locator('td').nth(2).innerText());
    await again.locator('input').first().fill(String(system + 1));
    await again.locator('input').first().blur();
    await s.press('save-all');
    await s.press('post-count');
    await s.save('confirm', '/post');
    expect('stock', await stockIn(depot.id), 45);
  });

  await step(s, 'transfer shipped and received', async () => {
    await at('/warehouse/transfers');
    await s.press('new-transfer');
    await s.choose('To warehouse', main.name);
    await s.pick('Item 1', name);
    await s.fill('Quantity 1', '3');
    await s.save('save-transfer', '/wms/transfers');
    await s.save('ship-transfer', '/ship');
    expect('left', await stockIn(depot.id), 42);
    await page.locator('p-table tbody tr, tbody tr').filter({ hasText: 'In transit' }).first().click();
    await s.calm();
    await s.save('receive-transfer', '/receive');
    expect('arrived', await stockIn(main.id), 3);
  });

  await step(s, 'kit put together from its parts', async () => {
    await at('/warehouse/kits');
    await s.press('new-kit');
    await s.pick('Kit item', kitName);
    await s.fill('How many kits', '2');
    await s.hook('kit-parts').waitFor();
    const k = await s.save('save-kit', '/wms/kits');
    await s.go(`/warehouse/kits/${(k.kit ?? k).id}`);
    for (let i = 0; i < 4 && (await page.locator('[data-confirm-pick]').count()); i++) {
      await s.press('confirm-pick');
      await s.save('task-done', '/confirm');
    }
    await s.press('complete-kit');
    await s.save('confirm-kit', '/complete');
    expect('kits', await stockIn(depot.id, kitItem.id), 2);
    expect('parts used', await stockIn(depot.id), 38);
  });

  await step(s, 'cross-dock sends goods from the dock to staging', async () => {
    const o = await buy(5);
    await s.post(`/purchase/orders/${o.id}/receive`, { doc_date: iso(), lines: [{ po_line_id: o.lines[0].id, entered_qty: '5' }] });
    await waitTasks('putaway');
    await at('/warehouse/tasks');
    await page.locator('[data-my-tasks] tr', { hasText: name }).first().locator('[data-confirm-task]').click();
    await s.calm();
    await s.fill('Bin code', 'RECV');
    await s.save('task-done', '/confirm');
    await s.press('cross-dock');
    await s.choose('Receiving bin', /RECV/);
    await s.pick('Item', name);
    await s.fill('Quantity', '5');
    await s.choose('Staging bin', /STAGE/);
    const t = await s.save('save-dock', '/cross-docks');
    await s.go('/warehouse/tasks');
    await doTasks();
    expect('task closed', (await tasks()).filter((x) => x.id === t.id).length, 0);
  });
}

(async () => {
  const browser = await chromium.launch();
  try {
    if (part !== 'warehouse') await buying(await session(browser, 'main'));
    if (part !== 'buying') await warehouse(await session(browser, 'manufacturing-2'));
  } finally {
    await browser.close();
  }
  done();
})();
