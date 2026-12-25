/**
 * The gaps closed after the redesign, through the screens: own password, editing and deleting set-up records, serial
 * numbers on a goods receipt, gate, transfer and count read back from the server, and picks that never exceed an order.
 * After each save the result is read back from the API. Each run makes its own records, so it can run again.
 *   ERP_WEB=http://localhost:4211 ERP_API=http://localhost:8091/api/v1 node e2e/fixes.cjs [part of a step name]
 * Companies "main" and "electronics" from scripts/seed-demo.mjs; ERP_PLATFORM_TOKEN as for modules.cjs. SHOTS=1 also saves the changed screens at 1440 and 390 px.
 */
const { SHOTS, WEB, chromium, platform, open, signIn, check, done, API } = require('./lib.cjs');
const fs = require('node:fs');

const RUN = Date.now().toString(36).slice(-5).toUpperCase();
const only = (process.argv[2] || '').toLowerCase();
const PASSWORD = process.env.ERP_PASSWORD || 'DemoPassw0rd1';
const iso = (days = 0) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
const num = (v) => Number(String(v ?? 0).replace(/,/g, ''));
const expect = (what, got, want) => { if (String(got) !== String(want)) throw new Error(`${what}: got ${got}, want ${want}`); };

/** Page helpers and API calls with the page's own session. */
async function session(browser, email = 'owner@example.com', password = PASSWORD, tenant = 'main') {
  const page = await open(browser);
  page.setDefaultTimeout(12_000);
  let headers = {};
  page.on('request', (r) => {
    const h = r.headers();
    if (h.authorization) headers = { ...headers, authorization: h.authorization, ...(h['x-company-id'] ? { 'x-company-id': h['x-company-id'] } : {}) };
  });
  await signIn(page, tenant, email, password);
  await page.waitForURL('**/home');
  await page.waitForLoadState('networkidle');
  const call = async (method, url, body) => {
    const r = await fetch(API + url, { method, headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: body && JSON.stringify(body) });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(`${method} ${url}: ${r.status} ${JSON.stringify(d)}`), { code: d?.code });
    return d;
  };
  const s = {
    page,
    get: (u) => call('GET', u),
    post: (u, b) => call('POST', u, b),
    rows: async (u) => { const d = await call('GET', u); return Array.isArray(d) ? d : (d.items ?? d.data ?? []); },
    calm: async () => { await page.waitForLoadState('networkidle'); await page.waitForTimeout(300); },
    go: async (url) => {
      await page.evaluate((u) => { history.pushState(null, '', u); dispatchEvent(new PopStateEvent('popstate')); }, url);
      await s.calm();
    },
    at: (label) => page.getByLabel(label, { exact: true }).locator('visible=true').first(),
    fill: async (label, value) => { const c = s.at(label); await c.fill(String(value)); await c.blur(); },
    choose: async (label, want, within = page) => {
      const c = within.getByLabel(label, { exact: true }).locator('visible=true').first();
      if ((await c.evaluate((e) => e.tagName)) === 'SELECT') return c.selectOption({ label: want });
      await c.click();
      await page.locator('.p-select-list li[role=option]').filter({ hasText: want }).first().click();
      await s.calm();
    },
    pick: async (label, text) => {
      await s.at(label).fill(text);
      await page.locator('li[role=option]', { hasText: text }).first().click();
      await s.calm();
    },
    hook: (name) => page.locator(`[data-${name}]`).locator('visible=true').first(),
    press: async (target) => { await (typeof target === 'string' ? s.button(target) : target).click(); await s.calm(); },
    button: (name) => page.getByRole('button', { name, exact: true }).locator('visible=true').first(),
    /** Clicks and waits for the call it sends. `code` is the refusal it should get. */
    save: async (target, method, url, code) => {
      const [r] = await Promise.all([page.waitForResponse((x) => x.request().method() === method && x.url().includes(url), { timeout: 15_000 }), (typeof target === 'string' ? s.button(target) : target).click()]);
      const body = await r.json().catch(() => null);
      if (code) expect(`${method} ${url} refused`, body?.code, code);
      else if (!r.ok()) throw new Error(`${method} ${url}: ${r.status()} ${JSON.stringify(body)}`);
      await s.calm();
      return body;
    },
    see: (text) => page.getByText(text).locator('visible=true').first().waitFor({ timeout: 8000 }),
    gone: async (text) => { if (await page.locator('main').getByText(text, { exact: true }).locator('visible=true').count()) throw new Error(`${text} is still there`); },
    tab: async (name) => { await page.getByRole('tab', { name }).first().click(); await s.calm(); },
    shot: async (name) => {
      if (!process.env.SHOTS) return;
      fs.mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/fixes-${name}-1440.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${SHOTS}/fixes-${name}-390.png` });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(300);
    },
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
    await s.page.screenshot({ path: `${SHOTS}/fixes-failed-${name.replace(/\W+/g, '-')}.png` });
    check(name, false, [e.message.split('\n')[0], ...s.page.problems].join('\n     '));
    for (let i = 0; i < 3; i++) await s.page.keyboard.press('Escape');
    await s.calm();
  }
}

async function password(browser, s) {
  const email = `test-${RUN.toLowerCase()}@example.com`, first = 'First-passw0rd', next = 'Second-passw0rd';
  await step(s, 'password changed by its owner; other sessions end', async () => {
    const slug = `e2e-pw-${RUN.toLowerCase()}`;
    await platform('POST', '/platform/tenants', {
      tenant_name: 'E2E Password', slug, company_name: 'E2E Password', company_code: 'E2W', base_currency: 'PKR', country: 'PK', timezone: 'Asia/Karachi',
      industry_template: 'retail', owner_name: 'Test Owner', owner_email: email, owner_password: first, modules: ['pos'],
    });
    const other = await session(browser, email, first, slug);
    const mine = await session(browser, email, first, slug);
    await mine.go('/account');
    await mine.press(mine.hook('change-password'));
    await mine.press(mine.hook('account-ok'));
    await mine.see('At least 10 characters.');
    await mine.fill('Current password', 'not-the-password');
    await mine.fill('New password', next);
    await mine.fill('New password again', next);
    await mine.save(mine.hook('account-ok'), 'POST', '/auth/password', 'invalid_password');
    await mine.shot('password');
    await mine.fill('Current password', first);
    await mine.save(mine.hook('account-ok'), 'POST', '/auth/password');
    await mine.see('Other devices are signed out');
    await mine.page.reload();
    await mine.calm();
    expect('still signed in here', mine.page.url().includes('/login'), false);
    await other.page.reload();
    await other.page.waitForURL('**/login**');
    await signIn(other.page, slug, email, next);
    await other.page.waitForURL('**/home');
    await other.page.context().close();
    await mine.page.context().close();
  });
}

async function people(s) {
  const { page } = s;
  /** One HR list: add, change, delete through its drawer. `key` is the field that names the row. */
  const list = async (tab, path, drawer, add, change, saveName) => {
    await s.go('/people/setup');
    await s.tab(tab);
    await s.press(`Add ${drawer}`);
    await add();
    await s.save(saveName, 'POST', `/hr/${path}`);
    await s.see(`Test ${RUN}`);
    await s.press(`Change Test ${RUN}`);
    await s.see(`Change ${drawer}`);
    if (tab === 'Shifts') await s.shot('hr-shift');
    await change();
    await s.save(saveName, 'PUT', `/hr/${path}/`);
    await s.see(`Changed ${RUN}`);
    if (tab === 'Departments') await s.shot('hr-list');
    await s.press(`Delete Changed ${RUN}`);
    if (tab === 'Departments') await s.shot('hr-delete');
    await s.save(s.hook('delete'), 'DELETE', `/hr/${path}/`);
    await s.gone(`Changed ${RUN}`);
  };
  const org = (code) => async () => { await s.fill('Code', code + RUN); await s.fill('Name', `Test ${RUN}`); };
  const rename = (label) => () => s.fill(label, `Changed ${RUN}`);
  await step(s, 'hr: department, designation and grade changed and deleted', async () => {
    await list('Departments', 'departments', 'department', org('D'), rename('Name'), 'Save');
    await list('Designations', 'designations', 'designation', org('T'), rename('Name'), 'Save');
    await list('Grades', 'grades', 'grade', org('G'), rename('Name'), 'Save');
  });
  await step(s, 'hr: a department in use is not deleted', async () => {
    const dept = await s.post('/hr/departments', { code: `U${RUN}`, name: `Used ${RUN}` });
    await s.post('/hr/departments', { code: `V${RUN}`, name: `Under ${RUN}`, parent_id: dept.id });
    await s.go('/people/leave');
    await s.go('/people/setup');
    await s.press(`Delete Used ${RUN}`);
    await s.save(s.hook('delete'), 'DELETE', '/hr/departments/', 'department_in_use');
    expect('still listed', (await s.rows('/hr/departments?limit=500')).some((d) => d.id === dept.id), true);
    await s.press('Go back');
  }, /^409 DELETE/);
  await step(s, 'hr: shift, leave type and holiday changed and deleted', async () => {
    await list('Shifts', 'shifts', 'shift', async () => { await s.fill('Shift code', `S${RUN}`); await s.fill('Shift name', `Test ${RUN}`); await s.fill('Grace minutes', '7'); }, async () => {
      expect('grace kept', await s.at('Grace minutes').inputValue(), '7');
      await s.fill('Shift name', `Changed ${RUN}`);
    }, 'Save shift');
    await list('Leave types', 'leave/types', 'leave type', async () => { await s.fill('Leave code', `L${RUN}`); await s.fill('Leave name', `Test ${RUN}`); await s.fill('Days a year', '9'); }, async () => {
      expect('days kept', num(await s.at('Days a year').inputValue()), 9);
      await s.fill('Leave name', `Changed ${RUN}`);
    }, 'Save leave type');
    // One holiday a day: take one that is free.
    const y = iso().slice(0, 4);
    const taken = (await s.rows(`/hr/holidays?from=${y}-01-01&to=${y}-12-31`)).map((h) => h.holiday_date.slice(0, 10));
    const free = Array.from({ length: 28 }, (_, i) => `${y}-11-${String(i + 1).padStart(2, '0')}`).find((d) => !taken.includes(d));
    await list('Holidays', 'holidays', 'holiday', async () => { await s.fill('Holiday date', free); await s.fill('Holiday name', `Test ${RUN}`); }, rename('Holiday name'), 'Save holiday');
  });
  await step(s, 'payroll: component and pay group changed and switched off', async () => {
    await s.go('/payroll/setup');
    await s.press('Add component');
    await s.fill('Component code', `T_${RUN}`);
    await s.fill('Component name', `Test ${RUN}`);
    await s.save('Save component', 'POST', '/payroll/components');
    await s.press(`Change Test ${RUN}`);
    await s.shot('payroll-component');
    await s.fill('Component name', `Changed ${RUN}`);
    await page.getByRole('switch', { name: 'Used in payroll' }).click();
    await s.save('Save component', 'PUT', '/payroll/components/');
    const c = (await s.rows('/payroll/components?limit=500')).find((x) => x.code === `T_${RUN}`);
    expect('component', `${c.name} ${c.is_active}`, `Changed ${RUN} false`);
    await s.tab('Pay groups');
    await s.press('Add pay group');
    await s.fill('Pay group code', `G${RUN}`);
    await s.fill('Pay group name', `Test ${RUN}`);
    await s.fill('Period start day', '26');
    await s.save('Save pay group', 'POST', '/payroll/pay-groups');
    await s.press(`Change Test ${RUN}`);
    expect('start day kept', await s.at('Period start day').inputValue(), '26');
    await s.fill('Pay group name', `Changed ${RUN}`);
    await page.getByRole('switch', { name: 'In use' }).click();
    await s.save('Save pay group', 'PUT', '/payroll/pay-groups/');
    const g = (await s.rows('/payroll/pay-groups?limit=500')).find((x) => x.code === `G${RUN}`);
    expect('pay group', `${g.name} ${g.is_active} ${g.calendar.start_day}`, `Changed ${RUN} false 26`);
  });
}

async function making(s) {
  await step(s, 'make: work center and routing changed', async () => {
    await s.go('/make/work-centers');
    await s.press(s.hook('new-wc'));
    await s.fill('Work center code', `W${RUN}`);
    await s.fill('Work center name', `Test ${RUN}`);
    await s.fill('Labor per hour', '100');
    await s.save(s.hook('save-wc'), 'POST', '/mfg/work-centers');
    await s.press(`Change Test ${RUN}`);
    await s.shot('work-center');
    await s.fill('Work center name', `Bench ${RUN}`);
    await s.fill('Labor per hour', '150');
    await s.save(s.hook('save-wc'), 'PUT', '/mfg/work-centers/');
    const w = (await s.rows('/mfg/work-centers')).find((x) => x.code === `W${RUN}`);
    expect('rate', num(w.labor_rate), 150);
    const item = await s.post('/inventory/items', { name: `Test Table ${RUN}`, unit: 'pcs', sale_price: '900' });
    await s.go('/make/routings');
    await s.press(s.hook('new-routing'));
    await s.pick('Product', item.name);
    await s.fill('Routing code', `R${RUN}`);
    await s.choose('Work center step 1', `Bench ${RUN}`);
    await s.fill('Run step 1', '12');
    await s.save(s.hook('save-routing'), 'POST', '/mfg/routings');
    await s.press(`Change R${RUN}`);
    await s.press(s.hook('add-step'));
    await s.choose('Work center step 2', `Bench ${RUN}`);
    await s.fill('Setup step 2', '5');
    await s.shot('routing');
    await s.save(s.hook('save-routing'), 'PUT', '/mfg/routings/');
    const r = (await s.rows(`/mfg/routings?item_id=${item.id}`))[0];
    expect('steps', r.operations.map((o) => `${o.seq}:${num(o.setup_minutes)}+${num(o.run_minutes_per_unit)}`).join(' '), '10:0+12 20:5+0');
  });
}

async function warehouse(s) {
  const { page } = s;
  const name = `Test Bolt ${RUN}`, shelf = `P-${RUN}`, bulk = `B-${RUN}`;
  let main, depot, vendor, customer, item;
  const at = async (url) => {
    await s.go(url);
    const head = page.locator('erp-page-header').first();
    if (!(await head.getByLabel('Warehouse', { exact: true }).first().innerText()).includes(depot.name)) await s.choose('Warehouse', depot.name, head);
  };
  const buy = async (id, qty) => {
    let o = await s.post('/purchase/orders', { vendor_id: vendor.id, warehouse_id: depot.id, doc_date: iso(), lines: [{ item_id: id, entered_qty: String(qty), uom: 'pcs', unit_price: '50' }] });
    o = await s.post(`/purchase/orders/${o.id}/submit`, { version: o.version });
    return o.status === 'approved' ? o : s.post(`/purchase/orders/${o.id}/approve`, { version: o.version });
  };

  await step(s, 'setup: warehouse, vendor, customer, item', async () => {
    const all = await s.rows('/warehouses');
    main = all.find((w) => w.code !== 'ZTEST');
    depot = all.find((w) => w.code === 'ZTEST') ?? (await s.post('/warehouses', { branch_id: main.branch_id, code: 'ZTEST', name: 'Test Depot', kind: main.kind }));
    vendor = await s.post('/core/parties', { name: `Test Supplier ${RUN}`, kind: 'organisation', is_vendor: true });
    customer = await s.post('/core/parties', { name: `Test Store ${RUN}`, kind: 'organisation', is_customer: true });
    item = await s.post('/inventory/items', { name, unit: 'pcs', cost_price: '50', sale_price: '80' });
    await page.reload();
    await s.calm();
    await at('/warehouse/locations');
    if (await page.locator('[data-setup]').isVisible()) await s.save(s.hook('setup'), 'POST', '/setup');
  });

  await step(s, 'wms: bin changed and deleted; system and full bins stay', async () => {
    await at('/warehouse/locations');
    for (const [code, kind] of [[shelf, 'Picking shelf'], [`X-${RUN}`, 'Bulk storage']]) {
      await s.press(s.hook('new-bin'));
      await s.fill('Location code', code);
      await s.choose('Kind of bin', kind);
      await s.save(s.hook('add-bin'), 'POST', '/wms/bins');
      await s.press('Close');
    }
    await s.fill('Search locations', RUN);
    await s.press(`Change X-${RUN}`);
    await s.shot('bin');
    await s.fill('Location code', bulk);
    await s.fill('Capacity', '500');
    await s.fill('Pick order', '7');
    await s.save(s.hook('add-bin'), 'PUT', '/wms/bins/');
    const bin = (await s.rows(`/wms/bins?warehouse_id=${depot.id}`)).find((b) => b.code === bulk);
    expect('bin', `${num(bin.capacity_qty)} ${bin.pick_sequence} ${bin.bin_type}`, '500 7 bulk');
    await s.press(s.hook('new-bin'));
    await s.fill('Location code', `Y-${RUN}`);
    await s.save(s.hook('add-bin'), 'POST', '/wms/bins');
    await s.press('Close');
    await s.shot('bins');
    await s.press(`Delete Y-${RUN}`);
    await s.save(s.hook('delete'), 'DELETE', '/wms/bins/');
    expect('deleted', (await s.rows(`/wms/bins?warehouse_id=${depot.id}`)).some((b) => b.code === `Y-${RUN}`), false);
    await s.fill('Search locations', 'RECV');
    expect('a system bin has no delete', await page.getByRole('button', { name: 'Delete RECV' }).count(), 0);
  });

  await step(s, 'wms: putaway rule and refill rule changed and deleted', async () => {
    await at('/warehouse/locations?tab=rules');
    await s.press(s.hook('new-rule'));
    await s.pick('Rule item', name);
    await s.choose('Rule location', bulk);
    await s.fill('Rule order', '1');
    const { id } = await s.save(s.hook('add-rule'), 'POST', '/putaway-rules');
    const rules = () => s.rows(`/wms/putaway-rules?warehouse_id=${depot.id}`);
    const mine = () => page.locator('[data-putaway-rules] tr', { hasText: name });
    await s.press(mine().getByRole('button', { name: /^Change/ }));
    await s.fill('Rule order', '2');
    await s.shot('rule');
    await s.save(s.hook('add-rule'), 'PUT', '/putaway-rules/');
    const r = (await rules()).find((x) => x.id === id);
    expect('rule', `${r.priority} ${r.item_id === item.id} ${r.bin_code}`, `2 true ${bulk}`);
    await s.go('/warehouse/locations?tab=refill');
    await s.press(s.hook('new-refill'));
    await s.pick('Refill item', name);
    await s.choose('Picking shelf', shelf);
    await s.fill('Least', '5');
    await s.fill('Most', '10');
    await s.save(s.hook('save-refill'), 'POST', '/replenishment-rules');
    await s.press(`Change refill of ${name}`);
    await s.fill('Most', '20');
    await s.save(s.hook('save-refill'), 'PUT', '/replenishment-rules/');
    const refill = async () => (await s.rows(`/wms/replenishment-rules?warehouse_id=${depot.id}`)).find((x) => x.item_id === item.id);
    expect('most', num((await refill()).max_qty), 20);
    await s.shot('refill');
    await s.press(`Delete refill of ${name}`);
    await s.save(s.hook('delete'), 'DELETE', '/replenishment-rules/');
    expect('refill rule gone', await refill(), undefined);
    await s.go('/warehouse/locations?tab=rules');
    await s.press(mine().getByRole('button', { name: /^Delete/ }));
    await s.save(s.hook('delete'), 'DELETE', '/putaway-rules/');
    expect('rule gone', (await rules()).some((x) => x.id === id), false);
  });

  await step(s, 'gate, transfer and count show on another device', async () => {
    await at('/warehouse/gate');
    await s.press(s.hook('gate-in'));
    await s.fill('Vehicle number', `LEA-${RUN}`);
    await s.fill('Driver', 'Aslam');
    await s.save(s.hook('save-gate'), 'POST', '/gate-entries');
    const o = await buy(item.id, 20);
    await s.post(`/purchase/orders/${o.id}/receive`, { doc_date: iso(), lines: [{ po_line_id: o.lines[0].id, entered_qty: '20' }] });
    // Put away by the first putaway task, so the goods lie in a bin.
    const open = async () => (await s.rows(`/wms/tasks?warehouse_id=${depot.id}&type=putaway&limit=100`)).find((t) => t.item_id === item.id && t.status !== 'done');
    let task;
    for (let i = 0; i < 20 && !(task = await open()); i++) await page.waitForTimeout(500);
    await s.post(`/wms/tasks/${task.id}/confirm`, { qty: '20', bin_code: shelf });
    await at('/warehouse/transfers');
    await s.press(s.hook('new-transfer'));
    await s.choose('To warehouse', main.name);
    await s.pick('Item 1', name);
    await s.fill('Quantity 1', '3');
    const t = await s.save(s.hook('save-transfer'), 'POST', '/wms/transfers');
    await s.see(name);
    await s.save(s.hook('ship-transfer'), 'POST', '/ship');
    // Nothing of this is kept in the browser: empty its storage of the old lists and open the app again elsewhere.
    expect('nothing kept on the device', await page.evaluate(() => Object.keys(localStorage).filter((k) => /wms\.(gate|transfer)/.test(k)).length), 0);
    const two = await session(page.context().browser());
    two.page.problems.length = 0;
    await two.page.evaluate((id) => localStorage.setItem('erp.wms.warehouse', id), depot.id);
    await two.page.goto(WEB + '/warehouse/gate');
    await two.calm();
    await two.see(`LEA-${RUN}`);
    await two.see('Aslam');
    await two.save(two.page.locator('[data-inside] tr', { hasText: `LEA-${RUN}` }).locator('[data-gate-out]'), 'POST', '/out');
    await two.page.locator('[data-left] tr', { hasText: `LEA-${RUN}` }).waitFor();
    await two.shot('gate');
    await two.go('/warehouse/transfers');
    await two.page.getByText(t.doc_no).first().click();
    await two.calm();
    await two.see(name);
    await two.fill(`Received ${name}`, '1');
    await two.shot('transfer');
    await two.save(two.hook('receive-transfer'), 'POST', '/receive');
    await two.page.getByText(t.doc_no).first().click();
    await two.calm();
    expect('two still to come', num(await two.at(`Received ${name}`).inputValue()), 2);
    await two.save(two.hook('receive-transfer'), 'POST', '/receive');
    expect('transfer', (await s.get(`/wms/transfers/${t.id}`)).status, 'received');
    const c = await s.post('/wms/counts', { warehouse_id: depot.id, kind: 'cycle', item_ids: [item.id] });
    await two.go(`/warehouse/counts/${c.id}`);
    await two.see(c.doc_no);
    await s.post(`/wms/counts/${c.id}/cancel`);
    check('no errors on the second device', !two.page.problems.length, two.page.problems.join('\n     '));
    await two.page.context().close();
  });

  await step(s, 'an order is never picked twice', async () => {
    const sale = await s.post('/sales/orders', { customer_id: customer.id, warehouse_id: depot.id, date: `${iso()}T00:00:00Z`, lines: [{ item_id: item.id, qty: '4', uom: 'pcs', unit_price: '80' }] });
    // By hand, at the same moment as the automatic tasks: whichever is first, the order gets 4 and no more.
    const stage = (await s.rows(`/wms/bins?warehouse_id=${depot.id}`)).find((b) => b.bin_type === 'staging');
    const byHand = () => s.post('/wms/picks', { warehouse_id: depot.id, strategy: 'single', staging_bin_id: stage.id, orders: [{ source_type: 'sales.order', source_id: sale.id, lines: [{ item_id: item.id, qty: '4' }] }] });
    await byHand().catch((e) => { if (e.code !== 'pick_exceeds_order') throw e; });
    await page.waitForTimeout(4000);
    const planned = async () => (await s.rows(`/wms/tasks?warehouse_id=${depot.id}&type=pick&limit=100`)).filter((t) => t.source_id === sale.id && t.status !== 'cancelled').reduce((n, t) => n + num(t.qty), 0);
    expect('planned', await planned(), 4);
    const code = await byHand().then(() => 'accepted', (e) => e.code);
    expect('a second plan', code, 'pick_exceeds_order');
    await at('/warehouse/shipping');
    await page.locator('[data-orders] a', { hasText: sale.doc_no }).first().click();
    await s.calm();
    expect('nothing left to plan on the screen', await page.locator('[data-make-picks]').count(), 0);
    await s.shot('picks');
    // An order without cartons has no packing slip yet; the screen then shows "No carton packed yet".
  }, /^404 GET \S+\/packing-slips\//);
}

/** Serial numbers are kept in companies of the electronics trade. */
async function electronics(s) {
  const { page } = s;
  await step(s, 'serial numbers received against an order and one rejected', async () => {
    const phone = await s.post('/inventory/items', { name: `Test Phone ${RUN}`, unit: 'pcs', cost_price: '50', sale_price: '90' });
    const [wh] = await s.rows('/warehouses');
    const vendor = await s.post('/core/parties', { name: `Test Importer ${RUN}`, kind: 'organisation', is_vendor: true });
    let order = await s.post('/purchase/orders', { vendor_id: vendor.id, warehouse_id: wh.id, doc_date: iso(), lines: [{ item_id: phone.id, entered_qty: '3', uom: 'pcs', unit_price: '50' }] });
    order = await s.post(`/purchase/orders/${order.id}/submit`, { version: order.version });
    if (order.status !== 'approved') await s.post(`/purchase/orders/${order.id}/approve`, { version: order.version });
    await s.go(`/purchase/orders/${order.id}/receive`);
    await s.see('0 of 3');
    await s.press(s.hook('save-receipt'));
    await s.see('enter 3 serial numbers');
    await s.fill(`Serial numbers, ${phone.name}`, [1, 2, 3].map((n) => `SN${n}-${RUN}`).join(' '));
    await s.see('3 of 3');
    await s.shot('receive-serials');
    await s.hook('qc').check();
    await s.save(s.hook('save-receipt'), 'POST', '/receive');
    await s.see(`SN2-${RUN}`);
    await s.shot('grn-serials');
    await s.press(s.hook('check-grn'));
    await page.getByRole('checkbox', { name: `SN2-${RUN}` }).check();
    await s.fill('Quality note', 'Broken glass');
    await s.shot('grn-check');
    await s.save(s.hook('save-check'), 'POST', '/qc');
    const units = Object.fromEntries((await s.rows(`/inventory/serials?item_id=${phone.id}`)).map((u) => [u.serial_no.slice(0, 3), u.status]));
    expect('units', JSON.stringify(units, Object.keys(units).sort()), '{"SN1":"in_stock","SN2":"returned","SN3":"in_stock"}');
  });
}

(async () => {
  const browser = await chromium.launch();
  try {
    const s = await session(browser);
    await password(browser, s);
    await people(s);
    await making(s);
    await warehouse(s);
    await electronics(await session(browser, undefined, undefined, 'electronics'));
    await step(s, 'home: the overdue alert reads right', async () => {
      const a = (await s.get('/dashboards/owner')).alerts.find((x) => /overdue/.test(x.message));
      if (a && /^1 customers|customers is|\d{4,}/.test(a.message)) throw new Error(a.message);
      console.log('     ' + (a?.message ?? 'nobody is overdue'));
    });
  } finally {
    await browser.close();
  }
  done();
})();
