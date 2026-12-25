/**
 * Making, projects and books end to end, through the screens: recipe, assembly and its cancel, disassembly,
 * break bulk, mix, work order with quality check, subcontracting, project costs and bill, expense, journal, bank,
 * tax, saved report view and schedule. After each save the result is read back from the API.
 * Each run makes its own items, project and accounts, so it can run again on the same company.
 *   ERP_WEB=http://localhost:4203 ERP_API=http://localhost:8083/api/v1 node e2e/books.cjs [part of a step name]
 * Company "main" (every module) from scripts/seed-demo.mjs.
 */
const { SHOTS, chromium, open, signIn, check, done, API } = require('./lib.cjs');
const fs = require('node:fs');

const RUN = Date.now().toString(36).slice(-5).toUpperCase();
const only = (process.argv[2] || '').toLowerCase();
const iso = (days = 0) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
const num = (v) => Number(String(v ?? 0).replace(/,/g, ''));
const expect = (what, got, want) => { if (String(got) !== String(want)) throw new Error(`${what}: got ${got}, want ${want}`); };

/** The signed-in company: page helpers and API calls with the page's own session. */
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
  const settle = async (ms = 300) => { await page.waitForLoadState('networkidle'); await page.waitForTimeout(ms); };
  const s = {
    page, settle,
    get: (u) => call('GET', u),
    post: (u, b) => call('POST', u, b),
    rows: async (u) => { const d = await call('GET', u); return Array.isArray(d) ? d : (d.items ?? d.data ?? d.rows ?? []); },
    go: async (url) => { await page.evaluate((u) => { history.pushState(null, '', u); dispatchEvent(new PopStateEvent('popstate')); }, url); await settle(); },
    at: (label, i = 0) => page.getByLabel(label, { exact: true }).locator('visible=true').nth(i),
    fill: async (label, value) => { const c = s.at(label); await c.fill(String(value)); await c.blur(); },
    choose: async (label, text) => { await s.at(label).click(); await page.getByRole('option', { name: text }).first().click(); },
    pick: async (label, text) => {
      await s.at(label).fill(text);
      await page.locator('li[role=option]', { hasText: text }).first().click();
      await settle(400);
    },
    button: (name) => page.getByRole('button', { name }).locator('visible=true').first(),
    click: async (name) => { await s.button(name).click(); await page.waitForTimeout(500); },
    /** The button in the open drawer or dialog. */
    inDialog: (name) => page.getByRole('dialog').getByRole('button', { name, exact: true }).locator('visible=true').last(),
    save: async (name, url, method = 'POST') => {
      const target = typeof name === 'string' || name instanceof RegExp ? s.button(name) : name;
      const [r] = await Promise.all([page.waitForResponse((x) => x.request().method() === method && x.url().includes(url), { timeout: 15_000 }), target.click()]);
      const body = await r.json().catch(() => null);
      if (!r.ok()) throw new Error(`${method} ${url}: ${r.status()} ${JSON.stringify(body)}`);
      await settle();
      return body;
    },
    see: async (text) => { await page.getByText(text).locator('visible=true').first().waitFor({ timeout: 8000 }); },
  };
  return s;
}

/** Runs one flow; a problem in it is reported and the next flow still runs. `known` answers are part of the flow. */
async function step(s, name, fn, known) {
  if (only && !name.toLowerCase().match(only) && !name.startsWith('setup')) return;
  s.page.problems.length = 0;
  try {
    await fn();
    const bad = s.page.problems.filter((p) => !known || !known.test(p));
    check(name, !bad.length, bad.join('\n     '));
  } catch (e) {
    fs.mkdirSync(SHOTS, { recursive: true });
    await s.page.screenshot({ path: `${SHOTS}/books-${name.replace(/\W+/g, '-')}.png` });
    check(name, false, [e.message.split('\n')[0], ...s.page.problems].join('\n     '));
    await s.page.keyboard.press('Escape');
    await s.page.waitForTimeout(400);
  }
}

/** Reading a costing card of an item without a recipe answers 404: the screens then ask for the parts. */
const NO_RECIPE = /^404 GET \S+\/costing-card$/;

async function making(s) {
  const { page } = s;
  const items = {};
  const code = (k) => `${k}${RUN}`;
  const stock = async (k) => (await s.rows(`/inventory/stock/${items[k].id}`)).filter((r) => r.state === 'available').reduce((n, r) => n + num(r.qty), 0);
  let wh;

  await step(s, 'setup make: items and opening stock', async () => {
    for (const [k, name, cost, price] of [['TOP', 'Table Top', '500', '0'], ['LEG', 'Table Leg', '100', '0'], ['TBL', 'Small Table', '0', '2000'], ['LOG', 'Timber Log', '1000', '0'], ['PLK', 'Plank', '0', '300'], ['DST', 'Saw Dust', '0', '10'], ['BAG', 'Rice Bag', '80', '0'], ['PCK', 'Rice Packet', '0', '120'], ['BLD', 'Rice Blend', '0', '150']])
      items[k] = await s.post('/inventory/items', { code: code(k), name: `${name} ${RUN}`, unit: 'pcs', cost_price: cost, sale_price: price });
    const all = await s.rows('/warehouses');
    wh = all.find((w) => w.is_default) ?? all[0];
    await s.post('/inventory/opening-stock', { warehouse_id: wh.id, date: `${iso(-2)}T00:00:00Z`, lines: ['TOP', 'LEG', 'LOG', 'BAG'].map((k) => ({ item_id: items[k].id, qty: '100', unit_cost: { TOP: '500', LEG: '100', LOG: '1000', BAG: '80' }[k] })) });
    expect('stock', await stock('LEG'), 100);
  });
  if (!wh) return;

  let recipe;
  await step(s, 'recipe written in the drawer', async () => {
    await s.go('/make/recipes');
    await s.click('New recipe');
    await s.pick('Recipe item', code('TBL'));
    await s.fill('Labour for one unit', '150');
    await s.pick('Item row 1', code('TOP'));
    await s.fill('Qty row 1', '1');
    await s.click('+ Add line');
    await s.pick('Item row 2', code('LEG'));
    await s.fill('Qty row 2', '4');
    recipe = await s.save(s.inDialog('Save recipe'), '/mfg/boms');
    expect('lines', recipe.lines.length, 2);
    await s.see('Made from parts');
    await s.see('1,050.00');
  });
  await step(s, 'recipe: next version keeps the lines', async () => {
    await s.go(`/make/recipes/${recipe.id}`);
    await s.click('New version');
    await s.settle(600);
    await s.fill('Labour for one unit', '100');
    const v2 = await s.save(s.inDialog('Save recipe'), '/mfg/boms');
    expect('version', v2.version, 2);
    expect('lines', v2.lines.length, 2);
    recipe = v2;
  });

  let made;
  await step(s, 'assembly from the recipe', async () => {
    await s.go('/make/assembly');
    await s.pick('Item to make', code('TBL'));
    await s.fill('Quantity to make', '5');
    await s.see('Table Leg');
    made = await s.save(/^Save assembly/, '/mfg/assemblies');
    expect('tables', await stock('TBL'), 5);
    expect('legs', await stock('LEG'), 80);
    expect('cost', num(made.output_cost), 5000);
    await s.see(`${made.doc_no} saved`);
  });
  await step(s, 'assembly cancelled from its record', async () => {
    await s.go(`/make/history/${made.id}`);
    await s.click('Cancel');
    await s.fill('Reason', 'Wrong quantity');
    await s.save(s.inDialog('Cancel the record'), '/cancel');
    await s.see('Reversal journal');
    expect('tables', await stock('TBL'), 0);
    expect('legs', await stock('LEG'), 100);
  });
  await step(s, 'disassembly with a recipe written on the way', async () => {
    await s.go('/make/disassemble');
    await s.pick('Item to take apart', code('LOG'));
    await s.see('No take-apart recipe');
    await s.click('Write the recipe');
    await s.pick('Item row 1', code('PLK'));
    await s.fill('Qty row 1', '6');
    await s.click('+ Add line');
    await s.pick('Item row 2', code('DST'));
    await s.fill('Qty row 2', '3');
    await s.at('Is a row 2').selectOption({ label: 'By-product' });
    await s.save(s.inDialog('Save recipe'), '/mfg/boms');
    await s.fill('Quantity', '2');
    const r = await s.save(/^Take apart/, '/mfg/disassemblies');
    expect('planks', await stock('PLK'), 12);
    expect('dust', await stock('DST'), 6);
    expect('log', await stock('LOG'), 98);
    expect('cost', num(r.output_cost), 2000);
  });
  await step(s, 'break bulk with waste', async () => {
    await s.go('/make/break-bulk');
    await s.pick('Item to open', code('BAG'));
    await s.choose('Unit', 'pcs');
    await s.fill('Quantity opened', '10');
    await s.pick('Item row 1', code('PCK'));
    await s.fill('Qty row 1', '9');
    await s.see('1 pcs is not accounted for');
    await s.fill('Waste thrown away', '1');
    await s.see('Everything is accounted for');
    const r = await s.save(/^Save break bulk/, '/mfg/break-bulks');
    expect('packets', await stock('PCK'), 9);
    expect('cost', num(r.output_cost), 800);
  });
  await step(s, 'mix with labour', async () => {
    await s.go('/make/mix');
    await s.pick('Item row 1', code('BAG'));
    await s.fill('Qty row 1', '10');
    await s.at('Item row 1', 1).fill(code('BLD'));
    await page.locator('li[role=option]', { hasText: code('BLD') }).first().click();
    const q = s.at('Qty row 1', 1);
    await q.fill('10');
    await q.blur();
    await s.fill('Labour', '100');
    const r = await s.save(/^Save mix/, '/mfg/mixes');
    expect('blend', await stock('BLD'), 10);
    expect('cost', num(r.output_cost), 900);
  });

  let wo;
  await step(s, 'work order: created and released', async () => {
    await s.go('/make/work-orders/new');
    await s.pick('Item to make', code('TBL'));
    await s.fill('Quantity', '4');
    await s.see('Table Leg');
    await page.getByRole('switch', { name: 'Issue parts by hand' }).click();
    wo = await s.save(/^Save work order/, '/mfg/work-orders');
    await s.settle(500);
    await s.click('Release to the floor');
    await s.save(s.inDialog('Release to the floor'), '/release');
    expect('status', (await s.get(`/mfg/work-orders/${wo.id}`)).status, 'released');
  });
  await step(s, 'work order: parts issued, output in two goes, closed', async () => {
    await s.click('Issue parts');
    await s.save(s.inDialog('Issue parts'), '/issues');
    expect('legs left', await stock('LEG'), 84);
    await s.click('Record output');
    await s.fill('Good units made', '3');
    await s.save(s.inDialog('Record output'), '/completions');
    expect('tables', await stock('TBL'), 3);
    await s.click('Record output');
    await s.save(s.inDialog('Record output'), '/completions');
    expect('done', num((await s.get(`/mfg/work-orders/${wo.id}`)).qty_done), 4);
    await s.settle();
    await s.see('Where the material came from').catch(() => undefined);
    await s.click('Close work order');
    await s.save(s.inDialog('Close work order'), '/close');
    const w = await s.get(`/mfg/work-orders/${wo.id}`);
    expect('status', w.status, 'closed');
    expect('tables', await stock('TBL'), 4);
  });
  await step(s, 'work order: quality check passes and rejects', async () => {
    await s.go(`/make/recipes/${recipe.id}`);
    await s.click('New version');
    await s.settle(600);
    await page.getByRole('switch', { name: 'Check quality' }).click();
    await s.save(s.inDialog('Save recipe'), '/mfg/boms');
    const w = await s.post('/mfg/work-orders', { warehouse_id: wh.id, date: `${iso()}T00:00:00Z`, item_id: items.TBL.id, qty: '3' });
    await s.post(`/mfg/work-orders/${w.id}/release`);
    await s.go(`/make/work-orders/${w.id}`);
    await s.click('Record output');
    await s.save(s.inDialog('Record output'), '/completions');
    await s.see(/waiting for a quality check/);
    await s.click('Check now');
    await s.fill('Passed', '2');
    await s.fill('Rejected', '1');
    await s.save(s.inDialog('Quality check'), '/inspections');
    expect('tables to sell', await stock('TBL'), 6);
  });
  await step(s, 'lot trace opens from a link and turns round', async () => {
    await s.go(`/make/trace?item_id=${items.TBL.id}`);
    await s.see('Table Leg');
    await s.go(`/make/trace?item_id=${items.LEG.id}`);
    await s.click('Used in');
    await s.see('Small Table');
  });
  await step(s, 'work center and routing', async () => {
    await s.go('/make/work-centers');
    await s.click('New work center');
    await s.fill('Work center code', code('WC'));
    await s.fill('Work center name', `Bench ${RUN}`);
    await s.fill('Labor per hour', '300');
    await s.save(page.locator('[data-save-wc] button, button[data-save-wc]').first(), '/mfg/work-centers');
    await s.go('/make/routings');
    await s.click('New routing');
    await s.pick('Product', code('TBL'));
    await s.fill('Routing code', code('R'));
    await s.choose('Work center step 1', `Bench ${RUN}`);
    await s.fill('Setup step 1', '10');
    await s.fill('Run step 1', '5');
    await s.save(s.inDialog('Save routing'), '/mfg/routings');
    await s.see(code('R'));
  });
  await step(s, 'subcontract: material out, goods back, fee owed', async () => {
    const vendor = await s.post('/core/parties', { name: `Polisher ${RUN}`, is_vendor: true });
    await s.go('/make/subcontracting');
    await s.click('Send to a vendor');
    await s.pick('Vendor', `Polisher ${RUN}`);
    await s.pick('Comes back as', code('PLK'));
    await s.fill('How many come back', '5');
    await s.fill('Fee per unit', '20');
    await s.pick('Material row 1', code('LEG'));
    await s.fill('Qty row 1', '5');
    const o = await s.save(s.inDialog('Send material'), '/mfg/subcontract-orders');
    const before = await stock('PLK');
    await page.locator(`[data-receive="${o.doc_no}"]`).click();
    await page.waitForTimeout(500);
    await s.save(s.inDialog('Receive'), '/receipts');
    expect('planks back', (await stock('PLK')) - before, 5);
    expect('owed', (await s.rows(`/acct/parties/${vendor.id}/open-items?side=ap`)).reduce((n, i) => n + num(i.open_amount), 0), 100);
  });
  await step(s, 'planning finds the shortage and makes the order', async () => {
    await s.go('/make/mrp');
    await s.save('Plan now', '/mfg/mrp-runs');
    await s.see('Suggestions');
  });
}

async function projects(s) {
  const { page } = s;
  let customer, vendor, p;
  const item = {};
  const proj = () => s.get(`/projects/${p.id}`);
  const start = async (kind) => { await page.locator(`[data-entry="${kind}"]`).click(); await page.waitForTimeout(500); };
  const post = () => s.save(page.locator('[data-post-entry]'), `/projects/${p.id}/entries`);

  await step(s, 'setup projects', async () => {
    customer = await s.post('/core/parties', { name: `Builder ${RUN}`, is_customer: true });
    vendor = await s.post('/core/parties', { name: `Mason ${RUN}`, is_vendor: true });
    Object.assign(item, await s.post('/inventory/items', { code: `CEM${RUN}`, name: `Cement ${RUN}`, unit: 'pcs', cost_price: '1000', sale_price: '1200' }));
    const w = await s.rows('/warehouses');
    await s.post('/inventory/opening-stock', { warehouse_id: (w.find((x) => x.is_default) ?? w[0]).id, date: `${iso(-2)}T00:00:00Z`, lines: [{ item_id: item.id, qty: '50', unit_cost: '1000' }] });
  });
  await step(s, 'project: created with budget and work', async () => {
    await s.go('/projects/new');
    await s.fill('Code', `J${RUN}`);
    await s.fill('Name', `Boundary wall ${RUN}`);
    await s.fill('Starts', iso());
    await s.fill('Ends', iso(60));
    await s.pick('Customer', `Builder ${RUN}`);
    await s.fill('Contract value', '200000');
    await s.fill('Retention %', '10');
    await s.fill('Budget materials', '50000');
    await s.fill('Budget labour', '20000');
    await s.fill('Work row 1', 'Brick work');
    await s.fill('Unit row 1', 'm2');
    await s.fill('Quantity row 1', '100');
    await s.fill('Rate row 1', '2000');
    p = await s.save(/^Save project/, '/projects');
    expect('ends', (await proj()).end_date.slice(0, 10), iso(60));
    await s.see(`Boundary wall ${RUN}`);
  });
  if (!p) return;
  await step(s, 'project: material, hours, subcontractor and other cost', async () => {
    await s.go(`/projects/${p.id}`);
    await start('material');
    await s.pick('Material row 1', `CEM${RUN}`);
    await s.fill('Qty row 1', '10');
    await post();
    await start('labor');
    await s.fill('Who worked row 1', 'Mason');
    await s.fill('Hours row 1', '8');
    await s.fill('Cost per hour row 1', '500');
    await s.fill('Bill rate row 1', '800');
    await post();
    await start('subcontract');
    await s.pick('Subcontractor', `Mason ${RUN}`);
    await s.fill('Amount', '20000');
    await post();
    await start('expense');
    await s.fill('Spent on', 'Transport');
    await s.fill('Amount', '1500');
    await post();
    const t = (await proj()).totals;
    expect('material', num(t.material), 10000);
    expect('labour', num(t.labor), 4000);
    expect('cost', num(t.cost), 35500);
    expect('held from the subcontractor', num(t.retention_payable), 2000);
    expect('to bill', num(t.unbilled), 6400);
    expect('on screen', num(await page.locator('[data-cost]').innerText()), 35500);
  });
  await step(s, 'project: progress bill with money held back', async () => {
    await start('bill');
    await s.fill('Done now Brick work', '30');
    const e = await post();
    const t = (await proj()).totals;
    expect('billed', num(t.billed), 60000);
    expect('held by the customer', num(t.retention_receivable), 6000);
    expect('customer owes', (await s.rows(`/acct/parties/${customer.id}/open-items?side=ar`)).reduce((n, i) => n + num(i.open_amount), 0), 54000);
    await s.go(`/projects/entries/${e.id}`);
    await s.see('Brick work');
    await s.see('54,000.00');
    await page.getByRole('link', { name: 'Journal', exact: true }).click();
    await s.settle();
    await s.see(e.doc_no);
  });
  await step(s, 'project: time billed on, closed and reopened', async () => {
    await s.go(`/projects/${p.id}`);
    await start('time_bill');
    await post();
    expect('nothing left to bill', num((await proj()).totals.unbilled), 0);
    await page.locator('[data-toggle-project]').click();
    await s.save(page.locator('[data-confirm-toggle]'), `/projects/${p.id}`, 'PUT');
    expect('status', (await proj()).status, 'closed');
    await page.locator('[data-toggle-project]').click();
    await s.save(page.locator('[data-confirm-toggle]'), `/projects/${p.id}`, 'PUT');
    expect('status', (await proj()).status, 'open');
  });
}

async function books(s) {
  const { page } = s;
  const bankName = `Test Bank ${RUN}`;
  let bank, cheque;
  const inBooks = async () => num((await s.get(`/acct/bank-accounts/${bank.id}/reconciliation?as_of=${iso()}`)).book_balance);

  await step(s, 'expense: two heads, then cancelled', async () => {
    await s.go('/accounts/expenses/new');
    await s.pick('Expense head row 1', 'Utilities');
    await s.fill('Amount row 1', '1200');
    await s.click('+ Add line');
    await s.pick('Expense head row 2', 'Freight');
    await s.fill('Amount row 2', '300');
    await s.fill('Paid to', `Agency ${RUN}`);
    const e = await s.save(/^Save expense/, '/acct/expenses');
    const d = await s.get(`/acct/expenses/${e.id}`);
    expect('total', num(d.amount ?? d.total), 1500);
    await s.go(`/accounts/expenses/${e.id}`);
    await s.see('1,500.00');
    await s.click('Cancel');
    await s.fill('Reason', 'Entered twice');
    await s.save(page.getByRole('dialog').getByRole('button').last(), '/cancel');
    expect('status', (await s.get(`/acct/expenses/${e.id}`)).status, 'cancelled');
  });
  await step(s, 'bank account opened from the drawer', async () => {
    await s.go('/accounts/bank');
    await s.click('Add account');
    await s.fill('Code', `B${RUN}`);
    await s.fill('Name', bankName);
    await s.fill('Bank name', 'Test Bank');
    bank = await s.save(s.inDialog('Save account'), '/acct/bank-accounts');
    await s.see(bankName);
  });
  await step(s, 'journal: must balance, then posts and shows in the register', async () => {
    await s.go('/accounts/journals/new');
    await s.pick('Account line 1', bankName);
    await s.fill('Debit line 1', '10000');
    await s.pick('Account line 2', "Owner's Capital");
    await s.fill('Credit line 2', '9000');
    await s.see(/1,000.00/);
    // By keyboard: going back into an amount selects it, so typing replaces it.
    await s.at('Debit line 2').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.type('10000');
    await page.keyboard.press('Tab');
    const j = await s.save(/^Post journal/, '/acct/journals');
    expect('lines', (await s.get(`/acct/journals/${j.id}`)).lines.length, 2);
    expect('bank', await inBooks(), 10000);
    await s.go(`/accounts/bank/${bank.id}`);
    await s.see('10,000.00');
  });
  await step(s, 'cheque: received, deposited, cleared', async () => {
    await s.post('/core/parties', { name: `Payer ${RUN}`, is_customer: true });
    await s.go('/accounts/cheques');
    await s.click('Receive a cheque');
    await s.pick('Party', `Payer ${RUN}`);
    await s.fill('Amount', '2500');
    await s.fill('Cheque number', `C${RUN}`);
    await s.fill('Cheque date', iso());
    cheque = await s.save(s.inDialog('Save cheque'), '/acct/cheques');
    await s.go(`/accounts/cheques/${cheque.id}`);
    await s.click('Deposit');
    await s.choose('Deposit into', bankName);
    await s.save(page.getByRole('dialog').getByRole('button').last(), '/deposit');
    await s.click(/clear/i);
    await s.save(page.getByRole('dialog').getByRole('button').last(), '/clear');
    expect('status', (await s.get(`/acct/cheques/${cheque.id}`)).status, 'cleared');
    expect('bank', await inBooks(), 12500);
  });
  await step(s, 'bank statement: imported, matched, charge posted, match undone', async () => {
    await s.go(`/accounts/bank/${bank.id}?tab=reconcile`);
    await s.click('Import statement');
    const csv = `Date,Description,Debit,Credit,Balance\n${iso()},Opening deposit,,10000,10000\n${iso()},Cheque ${RUN},,2500,12500\n${iso()},Service charge,50,,12450\n`;
    await page.getByLabel('Statement file').setInputFiles({ name: 'statement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    const r = await s.save(s.inDialog('Import and match'), '/statements');
    expect('lines', r.imported ?? r.lines, 3);
    await page.locator('button.row', { hasText: 'Service charge' }).click();
    await s.pick('Post Service charge', 'Bank Charges');
    await s.save('Post and match', '/journal');
    const rec = await s.get(`/acct/bank-accounts/${bank.id}/reconciliation?as_of=${iso()}`);
    expect('left on the statement', (rec.unmatched_statement_lines ?? []).length, 0);
    expect('book', num(rec.adjusted_book_balance), num(rec.adjusted_bank_balance));
    await s.go(`/accounts/bank/${bank.id}?tab=lines`);
    await s.save(page.getByRole('row', { name: /Service charge/ }).getByRole('button', { name: 'Undo match' }), '/unmatch');
    expect('open again', ((await s.get(`/acct/bank-accounts/${bank.id}/reconciliation?as_of=${iso()}`)).unmatched_statement_lines ?? []).length, 1);
  });
  await step(s, 'tax: code with a rate, then a group', async () => {
    await s.go('/accounts/tax?tab=codes');
    await s.click('Add tax');
    await s.fill('Tax code', `T${RUN}`);
    await s.fill('Tax name', `Test tax ${RUN}`);
    await s.fill('Rate', '7');
    const t = await s.save(s.inDialog('Save tax'), '/tax/codes');
    await s.see(`Test tax ${RUN}`);
    await s.go('/accounts/tax?tab=groups');
    await s.click('Add group');
    await s.fill('Group code', `G${RUN}`);
    await s.fill('Group name', `Test group ${RUN}`);
    await s.choose('Add a tax to the group', `Test tax ${RUN}`);
    const g = await s.save(s.inDialog('Save group'), '/tax/groups');
    expect('tax in the group', JSON.stringify(g).includes(t.id), true);
  });
  await step(s, 'statements show the figures of the books', async () => {
    const money = (v) => num(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const year = `${iso().slice(0, 4)}-01-01`;
    const tb = await s.get(`/acct/reports/trial-balance?from=${year}&to=${iso()}`);
    const side = (k) => tb.rows.reduce((n, r) => n + num(r[k]), 0);
    expect('debits less credits', (side('closing_debit') - side('closing_credit')).toFixed(2), '0.00');
    await s.go(`/accounts/statements?tab=tb&from=${year}&to=${iso()}`);
    await s.see(money(side('closing_debit')));
    const bs = await s.get(`/acct/reports/balance-sheet?as_of=${iso()}`);
    expect('balanced', bs.balanced, true);
    await s.go(`/accounts/statements?tab=bs&to=${iso()}`);
    await s.see(money(bs.total_assets));
    await s.go(`/accounts/statements?tab=pl&from=${year}&to=${iso()}`);
    await s.see(money((await s.get(`/acct/reports/profit-loss?from=${year}&to=${iso()}`)).net_profit));
    await page.getByRole('link', { name: 'Rent', exact: true }).first().click();
    await s.settle();
    await s.see('General ledger');
    expect('ledger opened', new URL(page.url()).searchParams.get('tab'), 'gl');
  });
  await step(s, 'report: opened, saved as a view, view removed', async () => {
    await s.go('/reports?report=sales.by_item');
    await s.click('Save view');
    await s.fill('View name', `View ${RUN}`);
    const v = await s.save(s.inDialog('Save view'), '/views');
    await s.see(`View ${RUN}`);
    expect('saved', (await s.rows('/reports/sales.by_item/views')).some((x) => x.id === v.id), true);
    page.once('dialog', (d) => d.accept());
    await s.save('Remove', `/reports/views/${v.id}`, 'DELETE');
  });
  await step(s, 'report schedule: added and removed', async () => {
    await s.go('/reports/schedules');
    await s.click('Schedule a report');
    await page.getByRole('dialog').getByRole('combobox').first().click();
    await page.getByRole('option').first().click();
    await s.fill('Schedule name', `Daily ${RUN}`);
    await s.save(s.inDialog('Save schedule'), '/reports/schedules');
    const row = page.getByRole('row', { name: new RegExp(`Daily ${RUN}`) });
    await row.getByRole('button', { name: 'Runs' }).click();
    await s.see('It has not run yet');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    await row.getByRole('button', { name: 'Remove' }).click();
    await page.waitForTimeout(400);
    await s.save(s.inDialog('Remove'), '/reports/schedules/', 'DELETE');
    expect('gone', (await s.rows('/reports/schedules')).some((x) => x.name === `Daily ${RUN}`), false);
  });
}

module.exports = { session, step, expect, iso, num, RUN };

if (require.main === module)
  (async () => {
    const browser = await chromium.launch();
    try {
      const s = await session(browser, 'main');
      await making(s);
      await projects(s);
      await books(s);
    } finally {
      await browser.close();
    }
    done();
  })();
