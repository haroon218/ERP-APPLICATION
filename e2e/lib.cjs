/**
 * Helpers of the browser tests in this folder. They drive the real app against a real backend:
 * see docs/PROGRESS.md for how to start both. Playwright must be installed on the machine.
 */
const { createHmac } = require('node:crypto');
const path = require('node:path');
const { chromium } = require('playwright');

const WEB = process.env.ERP_WEB || 'http://localhost:4200';
const API = process.env.ERP_API || 'http://localhost:8080/api/v1';
const PLATFORM_TOKEN = process.env.ERP_PLATFORM_TOKEN || 'local-demo-token-0123456789abcdef0123';
const SHOTS = path.join(__dirname, 'shots');

/** RFC 6238 code of an authenticator secret (base32). */
function totp(secret, at = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/\s|=/g, '')) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

/** A call to the platform API with the bootstrap token. */
async function platform(method, url, body) {
  const r = await fetch(API + url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Platform-Token': PLATFORM_TOKEN, 'Idempotency-Key': crypto.randomUUID() },
    body: body && JSON.stringify(body),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${JSON.stringify(data)}`);
  return data;
}

/** A page that records console errors and failed requests in `page.problems`. */
async function open(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: opts.width || 1440, height: opts.height || 900 } });
  await ctx.addInitScript(([lang, theme]) => {
    if (lang) localStorage.setItem('erp.lang', lang);
    localStorage.setItem('erp.theme', theme);
  }, [opts.lang || '', opts.theme || 'light']);
  const page = await ctx.newPage();
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push('page error: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && page.problems.push('console: ' + m.text().slice(0, 300)));
  page.on('response', (r) => r.status() >= 400 && page.problems.push(`${r.status()} ${r.request().method()} ${r.url().replace(/^https?:\/\/[^/]+/, '')}`));
  return page;
}

async function signIn(page, tenant, email, password) {
  await page.goto(WEB + '/login');
  const box = page.locator('erp-auth-frame input');
  await box.nth(0).fill(tenant);
  await box.nth(1).fill(email);
  await box.nth(2).fill(password);
  // Sign-in is limited per minute; a sweep of many accounts waits its turn.
  for (let i = 0; i < 12; i++) {
    const [r] = await Promise.all([page.waitForResponse((x) => x.url().endsWith('/auth/login')), page.locator('button[type=submit]').click()]);
    if (r.status() !== 429) return;
    if (page.problems) page.problems.length = 0;
    await page.waitForTimeout(12_000);
  }
}

/** Calls the API as a user of the account with its own session: `(path, method, body) => json`, waiting out the sign-in limit. */
async function apiAs(tenant, email, password) {
  let s;
  for (let i = 0; i < 8; i++) {
    const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant, email, password }) });
    s = await r.json();
    if (r.status !== 429) break;
    await new Promise((go) => setTimeout(go, 10_000));
  }
  const headers = { Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' };
  const me = await fetch(API + '/auth/me', { headers }).then((r) => r.json());
  headers['X-Company-Id'] = me.companies[0].id;
  return (path, method = 'GET', body) => fetch(API + path, { method, headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, body: body && JSON.stringify(body) }).then((r) => r.json());
}

/** Module names on the rail, in order. */
const rail = (page) => page.locator('.rail .mod').allInnerTexts().then((l) => l.map((t) => t.trim()));

let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : '\n     ' + detail}`);
}
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
const done = () => {
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exitCode = failed ? 1 : 0;
};

module.exports = { apiAs, WEB, API, SHOTS, chromium, totp, platform, open, signIn, rail, check, same, done };
