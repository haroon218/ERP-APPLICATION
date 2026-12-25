/**
 * Opens every screen a company's menu offers and reports errors, failed requests, error states and
 * pages wider than the window. Also checks that the rail matches the company's modules.
 *   node e2e/sweep.cjs [tenant,tenant…|all] [--lang ur] [--theme dark] [--width 390] [--shots] [--only /sales]
 * Demo tenants come from scripts/seed-demo.mjs.
 */
const { WEB, SHOTS, chromium, open, signIn, rail, check, done } = require('./lib.cjs');
const fs = require('node:fs');

const TRADES = ['retail', 'restaurant', 'pharmacy', 'wholesale', 'manufacturing', 'construction', 'bakery', 'electronics', 'apparel', 'fmcg', 'process-manufacturing', 'services'];
const args = process.argv.slice(2);
const opt = (n, d = '') => (args.includes('--' + n) ? args[args.indexOf('--' + n) + 1] : d);
const which = args[0] && !args[0].startsWith('--') ? args[0] : 'main';
const tenants = which === 'all' ? TRADES : which.split(',');
const [lang, theme, width, only] = [opt('lang'), opt('theme', 'light'), +opt('width', '1440'), opt('only')];

/** Which switched-off module takes which rail entry away; the others are always there for an owner. */
const NEEDS = { Restaurant: ['restaurant'], Warehouse: ['wms'], Make: ['assembly', 'manufacturing'], Projects: ['projects'], People: ['hr'], Payroll: ['payroll'] };

async function sweep(browser, tenant) {
  const page = await open(browser, { lang, theme, width });
  await signIn(page, tenant, process.env.ERP_EMAIL || 'owner@example.com', process.env.ERP_PASSWORD || 'DemoPassw0rd1');
  await page.waitForURL('**/home');
  await page.locator('.rail .mod').first().waitFor({ state: 'attached' });
  // On a phone the rail is in a closed drawer and its names cannot be read.
  if (!lang && width > 900) {
    const mods = await page.evaluate(async () => {
      const s = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: sessionStorage.getItem('erp.refresh') }) }).then((r) => r.json());
      sessionStorage.setItem('erp.refresh', s.refresh_token);
      return fetch('/api/v1/company/modules', { headers: { Authorization: 'Bearer ' + s.access_token, 'X-Company-Id': localStorage.getItem('erp.company') } }).then((r) => r.json());
    });
    const names = await rail(page);
    for (const [g, needs] of Object.entries(NEEDS)) {
      const want = needs.some((k) => mods.modules.includes(k));
      if (names.includes(g) !== want) check(`${tenant}: ${g} on the rail`, false, `modules ${mods.modules.join(' ')}`);
    }
  }
  const routes = new Set();
  const count = await page.locator('.rail .mod').count();
  if (width <= 900) await page.locator('.burger').click();
  for (let i = 0; i < count; i++) {
    const m = page.locator('.rail .mod').nth(i);
    const href = await m.getAttribute('href');
    if (href) routes.add(href);
    else {
      await m.click();
      await page.waitForTimeout(200); // the menu still shows the module before this one
      // The menu redraws after the click: read it only when it has settled, or the module before is read again.
      await page.waitForTimeout(400);
      for (const h of await page.locator('.menu a').evaluateAll((l) => l.map((a) => a.getAttribute('href')))) routes.add(h);
    }
  }
  const list = [...routes].filter((r) => !only || r.startsWith(only));
  let bad = 0;
  // Navigate inside the app so the session is kept and each page starts fast.
  for (const r of list) {
    page.problems.length = 0;
    await page.evaluate((u) => { history.pushState(null, '', u); dispatchEvent(new PopStateEvent('popstate')); }, r);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page.waitForTimeout(120);
    const at = new URL(page.url()).pathname;
    const seen = await page.evaluate(() => ({
      error: document.querySelector('erp-error-state')?.textContent?.trim().slice(0, 140),
      wide: document.documentElement.scrollWidth - innerWidth,
      main: (() => { const m = document.querySelector('#main, main'); return m ? m.scrollWidth - m.clientWidth : 0; })(),
      raw: [...document.body.innerText.matchAll(/\b(?:nav|shell|common|sales|pos|settings|purchase|credit|roster|scanner|platform)\.[a-z]\w*(?:\.\w+)+/g)].map((x) => x[0]).slice(0, 3),
    }));
    // The server answers 404 until a company has saved its fiscal settings; the screen then shows an empty form.
    const why = [...new Set(page.problems)].filter((p) => p !== '404 GET /api/v1/pos/fiscal/settings');
    if (at !== r && !(r === '/m' || at.startsWith(r))) why.push('went to ' + at);
    if (seen.error) why.push('error state: ' + seen.error);
    if (seen.wide > 1 || seen.main > 1) why.push(`wider than the window by ${Math.max(seen.wide, seen.main)}px`);
    if (seen.raw.length && r !== '/settings/webhooks') // lists event names like purchase.bill.posted
      why.push('untranslated: ' + seen.raw.join(', '));
    if (why.length) { bad++; check(`${tenant} ${r}`, false, why.join('\n     ')); }
    if (args.includes('--shots')) await page.screenshot({ path: `${SHOTS}/${tenant}${lang && '-' + lang}${theme === 'dark' ? '-dark' : ''}${width < 900 ? '-phone' : ''}${r.replace(/\W+/g, '_')}.png` });
  }
  check(`${tenant}: ${list.length} screens open cleanly`, bad === 0, `${bad} with problems`);
  await page.context().close();
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const queue = [...tenants];
  await Promise.all([0, 1, 2].map(async () => { while (queue.length) { const t = queue.shift(); await sweep(browser, t).catch((e) => check(`${t}: sweep`, false, e.stack)); } }));
  await browser.close();
  done();
})();
