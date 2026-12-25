/**
 * Any business in one click: a super admin opens an account for every business type through the form, its owner signs
 * in, sees exactly the modules that were opened and the first steps, adds a product, and takes the first sale.
 *   ERP_PLATFORM_TOKEN=… node e2e/onboard.cjs [type,type…]
 */
const { WEB, SHOTS, chromium, totp, platform, open, signIn, apiAs, rail, check, same, done } = require('./lib.cjs');

const run = Date.now().toString(36);
const PASS = 'E2e-pass-' + run;
const OWNER = 'owner@e2e.example';
const RAIL = { Restaurant: ['restaurant'], Warehouse: ['wms'], Make: ['assembly', 'manufacturing'], Projects: ['projects'], People: ['hr'], Payroll: ['payroll'] };

async function operator(browser) {
  const email = `ops-${run}@e2e.example`;
  await platform('POST', '/platform/admins', { email, full_name: 'E2E Operator', password: PASS });
  const p = await open(browser);
  await p.goto(WEB + '/platform');
  await p.waitForURL('**/platform/sign-in');
  await p.locator('input[type=email]').fill(email);
  await p.locator('input[type=password]').fill(PASS);
  await p.locator('button[type=submit]').click();
  const secret = await p.locator('[data-secret]').innerText();
  await p.locator('input').last().fill(totp(secret));
  await p.locator('button[type=submit]').click();
  await p.waitForURL(WEB + '/platform');
  return p;
}

/** One account through the form: names, one click on the type, create. */
async function create(ops, type) {
  const slug = `${type.code.replace(/_/g, '-')}-${run}`;
  await ops.locator('nav a', { hasText: 'New account' }).click();
  if (await ops.locator('button', { hasText: 'Create another' }).isVisible()) await ops.locator('button', { hasText: 'Create another' }).click();
  const field = (label) => ops.locator(`input[aria-label="${label}"]`);
  await field('Company name').fill('E2E ' + type.name);
  await field('Company account short name').fill(slug);
  await field('Owner name').fill('Test Owner');
  await field('Owner email').fill(OWNER);
  await field('Owner password').fill(PASS);
  await ops.locator(`[data-type="${type.code}"]`).click();
  await ops.locator(`[data-type="${type.code}"][aria-checked="true"]`).waitFor();
  const ticked = await ops.locator('input[data-module]:checked').evaluateAll((l) => l.map((i) => i.dataset.module));
  same(`${type.code}: one click ticks its modules`, [...ticked].sort(), type.modules.filter((m) => m !== 'quick_flows').sort());
  if (type.code === 'restaurant') await ops.screenshot({ path: SHOTS + '/onboard-type.png', fullPage: true });
  await ops.locator('button[type=submit]').click();
  await ops.locator('a', { hasText: 'Open the account' }).waitFor();
  return slug;
}

async function dayOne(browser, type, slug) {
  const has = (m) => type.modules.includes(m);
  const p = await open(browser);
  p.setDefaultTimeout(15_000);
  await signIn(p, slug, OWNER, PASS);
  await p.waitForURL('**/home');
  await p.locator('.rail .mod').first().waitFor();
  const names = await rail(p);
  const wrong = Object.entries(RAIL).filter(([g, m]) => names.includes(g) !== m.some(has)).map(([g]) => g);
  same(`${type.code}: the menu is what was opened, no more and no less`, wrong, []);
  const guide = p.locator('erp-setup-guide');
  await guide.locator('li').first().waitFor();
  const steps = await guide.locator('a[data-step]').evaluateAll((l) => l.map((a) => a.dataset.step));
  same(`${type.code}: the first steps fit the modules`, [steps.includes('till'), steps.includes('employees'), steps.includes('project')], [has('pos'), has('hr'), has('projects')]);
  await p.screenshot({ path: `${SHOTS}/onboard-${type.code}.png`, fullPage: true });

  // The company's own module page lists what was opened, nothing else.
  await p.goto(WEB + '/settings/modules');
  await p.locator('[data-module]').first().waitFor();
  const own = await p.locator('[data-module]').evaluateAll((l) => l.map((i) => i.dataset.module));
  same(`${type.code}: Settings, Modules offers only those`, [...own].sort(), [...type.modules].sort());

  const api = await apiAs(slug, OWNER, PASS);
  const refused = await api('/company/modules', 'PUT', { modules: ['projects', 'wms', 'pos', 'hr', 'manufacturing'] });
  same(`${type.code}: and refuses the others`, refused.code, 'module_not_allowed');

  if (has('pos')) {
    const item = await api('/inventory/items', 'POST', { name: 'First service', item_type: 'service', unit: 'pcs', sale_price: '150' });
    if (!item.id) return check(`${type.code}: an item`, false, JSON.stringify(item));
    await p.goto(WEB + '/pos');
    const pick = p.locator('pos-terminal-pick');
    await pick.waitFor();
    await pick.locator('button').first().waitFor();
    if (type.code === 'restaurant' || type.code === 'salon') await p.screenshot({ path: `${SHOTS}/onboard-${type.code}-till.png` });
    await pick.locator('.tile').first().click();
    const start = p.locator('button', { hasText: /open shift|start shift/i }).first();
    const grid = p.locator('pos-menu-grid .tile', { hasText: 'First service' }).first();
    await Promise.race([start.waitFor(), grid.waitFor()]);
    if (await start.isVisible()) await start.click();
    await grid.click();
    await p.waitForTimeout(450);
    await p.keyboard.press('F10');
    for (const d of ['1', '5', '0']) await p.locator('pos-modal .digits button', { hasText: new RegExp(`^${d}$`) }).click();
    await p.waitForTimeout(450);
    await p.locator('pos-modal .big').click();
    await p.locator('.done').waitFor();
    check(`${type.code}: the till that came with the company takes the first sale`, true);
  }
  same(`${type.code}: no errors on the way`, p.problems, []);
  await p.context().close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    const only = (process.argv[2] || '').split(',').filter(Boolean);
    const types = (await platform('GET', '/platform/industry-templates')).items.filter((t) => !only.length || only.includes(t.code));
    const ops = await operator(browser);
    const queue = [];
    let creating = true;
    const maker = (async () => {
      for (const t of types) queue.push([t, await create(ops, t)]);
    })().finally(() => (creating = false));
    // Four owners at a time.
    const worker = async () => {
      while (creating || queue.length) {
        const job = queue.shift();
        if (!job) await new Promise((go) => setTimeout(go, 200));
        else await dayOne(browser, ...job).catch((e) => check(`${job[0].code}: day one`, false, e.message.slice(0, 400)));
      }
    };
    await Promise.all([maker, worker(), worker(), worker(), worker()]);
    same('no errors in the console', ops.problems, []);
  } finally {
    await browser.close();
  }
  done();
})();
