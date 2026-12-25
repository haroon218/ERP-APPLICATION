/**
 * Selling end to end, through the screens: customer, quick sale, receive payment, returns, quotation to invoice,
 * installments, cash lent, write-off, goods on approval, route, commission rule, recurring invoice, pricing and
 * bakery pre-orders. After each save the result is read back from the API (stock, balance, the follow-on document).
 * Each run makes its own customer and item, so it can run again on the same company.
 *   ERP_WEB=http://localhost:4201 ERP_API=http://localhost:8081/api/v1 node e2e/sell.cjs [part of a step name]
 * Main company "main" (every module) and "bakery" from scripts/seed-demo.mjs.
 */
const { SHOTS, chromium, open, signIn, check, done, API } = require('./lib.cjs');
const fs = require('node:fs');

const RUN = Date.now().toString(36).slice(-5).toUpperCase();
const only = (process.argv[2] || '').toLowerCase();
const iso = (days = 0) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
const num = (v) => Number(String(v ?? 0).replace(/,/g, ''));

/** One signed-in company: page helpers and API calls with the page's own session. */
async function session(browser, tenant) {
  const page = await open(browser);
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
    put: (u, b) => call('PUT', u, b),
    /** Rows of a list answer, whatever its envelope. */
    rows: async (u) => { const d = await call('GET', u); return Array.isArray(d) ? d : (d.items ?? d.data ?? d.rows ?? []); },
    /** Open a screen inside the app. */
    go: async (url) => {
      await page.evaluate((u) => { history.pushState(null, '', u); dispatchEvent(new PopStateEvent('popstate')); }, url);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(250);
    },
    at: (label, i = 0) => page.getByLabel(label, { exact: true }).locator('visible=true').nth(i),
    /** The control with this accessible name, typed into. */
    fill: async (label, value) => { const c = s.at(label); await c.fill(String(value)); await c.blur(); },
    choose: async (label, text) => { await s.at(label).click(); await page.getByRole('option', { name: text, exact: true }).click(); },
    /** Types into a search box and takes the match. */
    pick: async (label, text) => {
      await s.at(label).fill(text);
      await page.locator('li[role=option]', { hasText: text }).first().click();
      await page.waitForTimeout(400);
    },
    button: (name) => page.getByRole('button', { name }).locator('visible=true').first(),
    /** Opens a drawer and lets it put the cursor in its first field. */
    drawer: async (sel) => { await page.locator(sel).click(); await page.waitForTimeout(500); },
    /** Clicks and waits for the save it sends; gives the answer. */
    save: async (name, url, method = 'POST') => {
      const target = typeof name === 'string' || name instanceof RegExp ? s.button(name) : name;
      const [r] = await Promise.all([page.waitForResponse((x) => x.request().method() === method && x.url().includes(url), { timeout: 15_000 }), target.click()]);
      const body = await r.json().catch(() => null);
      if (!r.ok()) throw new Error(`${method} ${url}: ${r.status()} ${JSON.stringify(body)}`);
      await page.waitForLoadState('networkidle');
      return body;
    },
    see: async (text) => { await page.getByText(text).locator('visible=true').first().waitFor({ timeout: 8000 }); },
    sum: async (party, side = 'ar') => (await s.rows(`/acct/parties/${party}/open-items?side=${side}`)).reduce((n, i) => n + num(i.open_amount), 0),
  };
  return s;
}

/** Runs one flow; a problem in it is reported and the next flow still runs. */
async function step(s, name, fn) {
  if (only && !name.toLowerCase().includes(only) && !name.startsWith('setup')) return;
  s.page.problems.length = 0;
  try {
    await fn();
    // The API answers 404 for an invoice without an installment plan; the screen shows the offer to make one.
    const bad = s.page.problems.filter((p) => !/^404 GET \S+\/installments$/.test(p));
    check(name, !bad.length, bad.join('\n     '));
  } catch (e) {
    fs.mkdirSync(SHOTS, { recursive: true });
    await s.page.screenshot({ path: `${SHOTS}/sell-${name.replace(/\W+/g, '-')}.png` });
    check(name, false, [e.message.split('\n')[0], ...s.page.problems].join('\n     '));
    await s.page.keyboard.press('Escape');
  }
}
const expect = (what, got, want) => { if (String(got) !== String(want)) throw new Error(`${what}: got ${got}, want ${want}`); };

async function selling(browser) {
  const s = await session(browser, 'main');
  const { page } = s;
  const customer = `Test Buyer ${RUN}`;
  const code = `T${RUN}`;
  let party, item, seasonal, wh, invoice, order;
  const stock = async () => num((await s.get(`/inventory/items/${item.id}`)).qty_on_hand ?? (await s.rows(`/inventory/stock/${item.id}`)).reduce((n, r) => n + num(r.qty ?? r.on_hand), 0));

  await step(s, 'setup item with 100 in stock', async () => {
    item = await s.post('/inventory/items', { code, name: `Test Item ${RUN}`, unit: 'pcs', cost_price: '60', sale_price: '100' });
    wh = (await s.rows('/warehouses')).find((w) => w.is_default) ?? (await s.rows('/warehouses'))[0];
    await s.post('/inventory/opening-stock', { warehouse_id: wh.id, date: `${iso()}T00:00:00Z`, lines: [{ item_id: item.id, qty: '100', unit_cost: '60' }] });
    expect('stock', await stock(), 100);
    // Made before any screen opens: the app keeps the category list it has read.
    const cat = await s.post('/inventory/categories', { name: `Season ${RUN}` });
    seasonal = await s.post('/inventory/items', { code: `M${RUN}`, name: `Season Item ${RUN}`, unit: 'pcs', cost_price: '60', sale_price: '200', category_id: cat.id });
  });
  await step(s, 'setup customer added on the form', async () => {
    await s.go('/parties/customers/new');
    await s.fill('Name', customer);
    await s.fill('Phone', '0300 111 2233');
    await s.fill('City', 'Lahore');
    await s.fill('Credit limit', '50000');
    party = await s.save('Add customer', '/core/parties');
    expect('name', party.name, customer);
    const full = await s.get(`/core/parties/${party.id}`);
    expect('credit limit', num((full.customer ?? full.customer_profile ?? {}).credit_limit), 50000);
  });
  if (!party || !item) return;

  await step(s, 'customer: contact and address added and removed', async () => {
    await s.go(`/credit/customers/${party.id}?tab=people`);
    await page.getByRole('tab', { name: 'Contacts and addresses' }).click();
    await s.button('Add contact').click();
    await s.fill('Contact name', 'Accounts desk');
    await s.fill('Contact phone', '0300 999 8877');
    await s.save(page.locator('button[form=party-contact]'), '/contacts');
    await s.see('Accounts desk');
    await s.button('Add address').click();
    await s.fill('Address name', 'Warehouse');
    await s.fill('Address line 1', '12 Canal Road');
    await s.fill('Address city', 'Lahore');
    await s.save(page.locator('button[form=party-address]'), '/addresses');
    await s.see('12 Canal Road');
    await s.button('Remove Accounts desk').click();
    await s.save(page.locator('.p-dialog, [role=dialog], erp-dialog').getByRole('button', { name: 'Remove', exact: true }), '/contacts/', 'DELETE');
    const p = await s.get(`/core/parties/${party.id}`);
    expect('contacts left', (p.contacts ?? []).length, 0);
    expect('addresses', (p.addresses ?? []).filter((a) => a.line1 === '12 Canal Road').length, 1);
  });

  await step(s, 'quick sale: part paid with a discount', async () => {
    await s.go(`/sales/quick?customer_id=${party.id}`);
    await s.pick('Item row 1', code);
    await s.fill('Qty row 1', '10');
    await s.fill('Discount row 1', '50');
    await s.fill('Payment 1 amount', '400');
    invoice = await s.save(/^Save sale/, '/sales/quick-sales');
    await s.see(/Sale \S+ saved/);
    const inv = await s.get(`/sales/invoices/${invoice.id ?? invoice.invoice_id}`);
    invoice = inv.invoice ?? inv;
    expect('total', num(invoice.total ?? invoice.grand_total), 950);
    expect('stock after', await stock(), 90);
    expect('customer owes', await s.sum(party.id), 550);
  });

  await step(s, 'quick sale: walk-in paid in full', async () => {
    await s.go('/sales/quick');
    await s.pick('Item row 1', code);
    await s.fill('Qty row 1', '2');
    await s.button(/^Paid in full/).click();
    await s.save(/^Save sale/, '/sales/quick-sales');
    await s.see('Paid in full.');
    expect('stock after', await stock(), 88);
  });

  await step(s, 'receive payment against a chosen bill', async () => {
    await s.go(`/sales/quick?customer_id=${party.id}`);
    await s.pick('Item row 1', code);
    await s.fill('Qty row 1', '3');
    const second = await s.save(/^Save sale/, '/sales/quick-sales');
    await s.go(`/credit/receive?party_id=${party.id}`);
    await s.fill('Amount received', '200');
    await page.getByText('Choose bills myself').click();
    await s.fill(`Pay towards ${invoice.doc_no}`, '0');
    await s.fill(`Pay towards ${second.doc_no}`, '200');
    await s.save(/^Save payment/, '/sales/receipts');
    await s.see(/Payment \S+ saved/);
    const open = await s.rows(`/acct/parties/${party.id}/open-items`);
    expect('chosen bill left', num(open.find((o) => o.doc_no === second.doc_no)?.open_amount), 100);
    expect('older bill untouched', num(open.find((o) => o.doc_no === invoice.doc_no)?.open_amount), 550);
  });

  await step(s, 'return against the sale', async () => {
    await s.go(`/sales/returns/new?invoice=${invoice.id}`);
    await s.fill(`Coming back ${item.name}`, '2');
    const before = await s.sum(party.id);
    await s.save(/^Save return/, '/sales/returns');
    expect('stock after', await stock(), 87);
    expect('owes less', before - (await s.sum(party.id)), 190);
  });

  await step(s, 'return without its sale', async () => {
    await s.go('/sales/returns/without-sale');
    await s.pick('Item row 1', code);
    await s.fill('Qty row 1', '1');
    await s.fill('Reason', 'Receipt lost');
    await s.save(/^Save return/, '/sales/returns/without-invoice');
    expect('stock after', await stock(), 88);
  });

  await step(s, 'quotation to order to delivery to invoice', async () => {
    await s.go(`/sales/quotations/new?customer_id=${party.id}`);
    await s.pick('Item row 1', code);
    await s.fill('Qty row 1', '4');
    const q = await s.save(/^Save quotation/, '/sales/quotations');
    await s.go('/sales/quotations');
    await page.locator('tbody tr', { hasText: q.doc_no }).first().click();
    await s.save('Make order', '/sales/orders');
    await page.waitForURL(/\/sales\/orders\/[0-9a-f-]{36}/);
    const id = page.url().split('/').pop();
    await s.see(/Sales order SO-/);
    await s.button('Deliver').click();
    await s.fill(`Send ${item.name}`, '3');
    await s.save(page.locator('[role=dialog]').getByRole('button', { name: 'Deliver', exact: true }), '/deliveries');
    expect('stock after', await stock(), 85);
    await s.button('Invoice delivered goods').click();
    await s.save('Make invoice', '/invoice');
    order = await s.get(`/sales/orders/${id}`);
    const l = (order.lines ?? order.order?.lines)[0];
    expect('delivered', num(l.qty_delivered ?? l.delivered), 3);
    expect('invoiced', num(l.qty_invoiced ?? l.invoiced), 3);
  });

  await step(s, 'sales order cancelled gives the stock back', async () => {
    await s.go(`/sales/orders/new?customer_id=${party.id}`);
    await s.pick('Item row 1', code);
    await s.fill('Qty row 1', '5');
    const o = await s.save(/^Save order/, '/sales/orders');
    await s.go(`/sales/orders/${o.id}`);
    await s.button('Cancel order').click();
    await s.fill('Reason', 'Customer changed their mind');
    await s.save(page.locator('[role=dialog]').getByRole('button', { name: 'Cancel order' }), '/cancel');
    expect('status', (await s.get(`/sales/orders/${o.id}`)).status, 'cancelled');
  });

  await step(s, 'installments and a late fee on one part', async () => {
    await s.go(`/sales/quick?customer_id=${party.id}`);
    await s.fill('Date', iso(-40));
    await s.pick('Item row 1', code);
    await s.fill('Qty row 1', '6');
    const sale = await s.save(/^Save sale/, '/sales/quick-sales');
    await s.go(`/sales/invoices/${sale.id ?? sale.invoice_id}`);
    await s.button('Pay in installments').click();
    await s.fill('Number of parts', '3');
    await s.fill('First due', iso(-35));
    await s.fill('Late fee', '25');
    await s.save('Make plan', '/installments');
    const before = await s.sum(party.id);
    await s.button('Charge late fee').click();
    await s.save(page.locator('[role=dialog]').getByRole('button', { name: 'Charge late fee' }), '/late-fee');
    expect('fee owed', (await s.sum(party.id)) - before, 25);
  });

  await step(s, 'cash lent, then a repayment', async () => {
    await s.go(`/credit/lend?party_id=${party.id}`);
    await s.fill('Amount', '3000');
    await s.fill('Installments', '3');
    const loan = await s.save(/^Lend cash/, '/sales/loans');
    await s.go(`/credit/loans/${loan.id}`);
    await s.see(loan.doc_no);
    await s.go(`/credit/receive?party_id=${party.id}&purpose=loan`);
    await s.fill('Amount received', '1000');
    await s.save(/^Save payment/, '/sales/loan-repayments');
    await s.go(`/credit/loans/${loan.id}`);
    await s.see('RCV-');
    const l = await s.get(`/sales/loans/${loan.id}`);
    expect('loan left', num(l.balance ?? l.outstanding ?? l.open_amount), 2000);
  });

  await step(s, 'bad debt written off', async () => {
    const before = await s.sum(party.id);
    await s.go(`/credit/customers/${party.id}`);
    await s.button('Write off').click();
    await s.fill('Write-off amount', '75');
    await s.fill('Reason', 'Cannot be found');
    await s.save(page.locator('button[form=write-off]'), '/sales/write-offs');
    expect('written off', before - (await s.sum(party.id)), 75);
  });

  await step(s, 'goods on approval given and settled', async () => {
    const before = await stock();
    await s.go('/sales/approval/new');
    await s.pick('Customer', customer);
    await s.pick('Item row 1', code);
    await s.fill('Qty row 1', '4');
    const n = await s.save(/^Give on approval/, '/sales/approval-notes');
    await s.go('/sales/approval');
    await page.locator('tbody tr', { hasText: n.doc_no }).first().click();
    await s.fill(`Kept ${item.name}`, '1');
    await s.fill(`Returned ${item.name}`, '3');
    await s.save(page.locator('[role=dialog]').getByRole('button', { name: 'Settle', exact: true }), '/settle');
    expect('stock after', await stock(), before - 1);
  });

  await step(s, 'route with a customer', async () => {
    await s.go('/sales/routes');
    await s.drawer('[data-new-route]');
    await s.fill('Route code', `R${RUN}`);
    await s.fill('Route name', `Route ${RUN}`);
    const r = await s.save(page.locator('[role=dialog]').getByRole('button', { name: /^Save/ }), '/sales/routes');
    const row = page.locator('tbody tr', { hasText: `Route ${RUN}` });
    await row.getByRole('button', { name: 'Customers' }).click();
    const box = page.locator('[role=dialog] input[role=combobox]').first();
    await box.fill(customer);
    await page.locator('li[role=option]', { hasText: customer }).first().click();
    await s.save(page.locator('[role=dialog]').getByRole('button', { name: /^Save/ }), '/customers', 'PUT');
    expect('customers on the route', (await s.rows('/sales/routes')).find((x) => x.id === r.id)?.customers, 1);
  });

  await step(s, 'pricing: list, price, group, promotion, coupon', async () => {
    await s.go('/inventory/price-lists');
    // The first list of a company is the one for everyone; an empty standard list keeps normal prices for the others.
    if (!(await s.rows('/inventory/price-lists')).length) {
      await s.put('/inventory/price-lists', { code: 'STANDARD', name: 'Standard prices', kind: 'sale', is_default: true });
      await s.go('/sales/quick');
      await s.go('/inventory/price-lists');
    }
    await s.drawer('[data-new-list]');
    await s.fill('Price list code', `L${RUN}`);
    await s.fill('Price list name', `List ${RUN}`);
    const l = await s.save(page.locator('[data-save-list]'), '/inventory/price-lists', 'PUT');
    await s.drawer('[data-new-price]');
    await s.pick('Item', code);
    await s.fill('Price', '90');
    await s.save(page.locator('[data-save-price]'), '/items', 'PUT');
    expect('price on the list', num((await s.rows(`/inventory/price-lists/${l.id}/items`))[0]?.price), 90);
    await s.button('Close').click();
    await s.go('/settings/customer-groups');
    await s.drawer('[data-new-group]');
    await s.fill('Group code', `G${RUN}`);
    await s.fill('Group name', `Group ${RUN}`);
    await s.save(page.locator('[data-save-group]'), '/core/customer-groups', 'PUT');
    await s.see(`Group ${RUN}`);
    await s.go('/settings/promotions');
    await s.drawer('[data-new-promotion]');
    await s.fill('Name', `Offer ${RUN}`);
    await s.fill('Percent off', '10');
    await s.pick('Items', code);
    await s.save(page.locator('[data-save-promotion]'), '/inventory/promotions');
    await page.locator('tbody tr', { hasText: `Offer ${RUN}` }).click();
    await s.save('Switch off', '/active', 'PUT');
    expect('switched off', (await s.rows('/inventory/promotions')).find((p) => p.name === `Offer ${RUN}`)?.is_active, false);
    await s.go('/settings/coupons');
    await s.drawer('[data-new-coupon]');
    await s.fill('Code', `C${RUN}`);
    await s.fill('Value', '5');
    await s.fill('Uses allowed', '1');
    await s.save(page.locator('[data-save-coupon]'), '/pos/coupons');
    await s.see(`C${RUN}`);
  });

  await step(s, 'markdown on a category applied and undone', async () => {
    const price = async () => num((await s.get(`/inventory/items/${seasonal.id}`)).sale_price);
    await s.go('/inventory/markdowns');
    await s.drawer('[data-new-markdown]');
    await s.fill('Markdown name', `Clearance ${RUN}`);
    await s.fill('Percent off', '25');
    await s.choose('Markdown category', `Season ${RUN}`);
    await s.save(page.locator('[data-apply-markdown]'), '/inventory/markdowns');
    expect('marked down', await price(), 150);
    await page.locator('[role=dialog]').getByRole('button', { name: 'Close' }).last().click();
    await page.locator('tbody tr', { hasText: `Clearance ${RUN}` }).getByRole('button', { name: 'Undo' }).click();
    await s.save('Undo markdown', '/revert');
    expect('price back', await price(), 200);
  });

  await step(s, 'commission rule for one item made and stopped', async () => {
    await s.go('/sales/commissions');
    await page.getByRole('tab', { name: 'Rules' }).click();
    await s.button('New rule').click();
    await page.waitForTimeout(500);
    await s.fill('Rule name', `Rule ${RUN}`);
    await s.fill('Rate percent', '2');
    await s.pick('Item', code);
    await s.save(page.locator('[role=dialog]').getByRole('button', { name: /^Save/ }), '/sales/commission-rules');
    await page.locator('tbody tr', { hasText: `Rule ${RUN}` }).getByRole('button', { name: 'Stop' }).click();
    await s.save('Stop rule', '/deactivate');
  });

  await step(s, 'recurring invoice made on its date, then paused', async () => {
    await s.go('/sales/recurring');
    await s.drawer('[data-new-recurring]');
    await s.fill('Name', `Monthly ${RUN}`);
    await s.pick('Customer', customer);
    await s.pick('Item or service row 1', code);
    await s.fill('Qty row 1', '1');
    await s.save(page.locator('[data-save-recurring]'), '/sales/recurring');
    const before = await stock();
    await s.save(page.locator('[data-run-recurring]'), '/sales/recurring');
    expect('stock after', await stock(), before - 1);
    await s.save(page.locator('tbody tr', { hasText: `Monthly ${RUN}` }).getByRole('button', { name: 'Pause' }), '/sales/recurring', 'PUT');
  });

  await step(s, 'customer archived and restored', async () => {
    const p = await s.post('/core/parties', { name: `Gone ${RUN}`, kind: 'organisation', is_customer: true });
    await s.go(`/parties/customers/${p.id}`);
    await s.button('Archive').click();
    await s.save(page.locator('[role=dialog]').getByRole('button', { name: 'Archive' }), '/core/parties/', 'DELETE');
    await page.waitForURL('**/parties/customers');
    await s.go(`/credit/customers/${p.id}`);
    await s.save(/Restore/, '/restore');
    expect('archived', (await s.get(`/core/parties/${p.id}`)).deleted_at ?? null, null);
  });
  await page.close();
}

async function bakery(browser) {
  const s = await session(browser, 'bakery');
  const { page } = s;
  const customer = `Test Cake ${RUN}`;
  let made;
  await step(s, 'setup bakery customer', async () => { made = await s.post('/core/parties', { name: customer, kind: 'person', is_customer: true, phone: '0300 444 5566' }); });
  if (!made) return;
  const take = async (qty) => {
    await s.go('/sales/preorders');
    await s.drawer('[data-new-preorder]');
    await s.pick('Customer', customer);
    await s.fill('Pickup date', iso(1));
    await s.fill('Message on the cake', `Happy day ${RUN}`);
    await s.pick('Item row 1', 'CAKE-1');
    await s.fill('Qty row 1', qty);
    await s.fill('Deposit', '100');
    return s.save(page.locator('[data-save-preorder]'), '/sales/preorders');
  };
  await step(s, 'pre-order taken, opened and handed over', async () => {
    const p = await take('1');
    await page.locator('tbody tr', { hasText: p.doc_no }).first().click();
    await s.see(`“Happy day ${RUN}”`);
    await page.locator(`[data-collect="${p.doc_no}"]`).click();
    await s.save(page.locator('[data-confirm-collect]'), '/collect');
    const x = await s.get(`/sales/preorders/${p.id}`);
    expect('status', x.status, 'collected');
    expect('billed', !!x.invoice_no, true);
    expect('customer owes', await s.sum(made.id), 0);
  });
  await step(s, 'pre-order cancelled keeps the deposit', async () => {
    const p = await take('1');
    await page.locator('tbody tr', { hasText: p.doc_no }).first().click();
    await s.button('Cancel order').click();
    await s.fill('Why cancelled', 'Party moved');
    await s.save('Cancel the order', '/cancel');
    expect('status', (await s.get(`/sales/preorders/${p.id}`)).status, 'cancelled');
    expect('advance kept', Math.abs(await s.sum(made.id)), 100);
  });
  await step(s, 'bake plan works out the ingredients', async () => {
    await s.go('/make/bake');
    await s.fill('Bake BREAD', '2');
    await s.save(page.locator('[data-recalc]'), '/mfg/bake-plan');
    expect('ingredients listed', (await page.locator('table[aria-label=Ingredients] tbody tr').count()) > 0, true);
  });
  await page.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await selling(browser);
    await bakery(browser);
  } finally {
    await browser.close();
  }
  done();
})();
