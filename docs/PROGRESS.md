# Redesign progress

Branch `claude/frontend-redesign`. Read `docs/DESIGN.md` first. Update this file with each push.

## Done
- Shell: module rail, module menu, overview pages, "+ New", language and theme; modules changed by the super admin show in an open window.
- Sign-in, platform console (accounts, new account, modules per company, plans, operators).
- `scripts/seed-demo.mjs`: real data for each trade. `e2e/modules.cjs`: super admin → modules → company. `e2e/sweep.cjs`: opens every screen.
- Till, kitchen display, restaurant set-up, registers, exchanges, offline receipt review. `e2e/pos.cjs`: shift to Z report, table to kitchen to bill, delivery, offline.
- Sell, credit, customers, pricing, bakery (`e2e/sell.cjs`, `e2e/bakery.cjs`); people, payroll, settings, two-factor sign-in, audit log (`e2e/people.cjs`). Documents go out by WhatsApp.
- Items, stock, buying, warehouse, handheld (`e2e/stock.cjs`); making, projects, accounts, reports, home (`e2e/books.cjs`, `e2e/periods.cjs`).
- Own password, changing and deleting set-up records, serial numbers on goods receipts, gate, transfers and counts read from the server (`e2e/fixes.cjs`).
- `e2e/coverage.cjs`: backend operations without a screen.

## Tests
All in `e2e/`, against a running stack: `modules` (super admin → company → modules), `pos`, `bakery`, `sell`, `people`, `stock`, `books`, `periods`, `fixes`, and `sweep` (every menu screen of every trade; `--lang`, `--theme`, `--width`).

## Known gap
About 141 back-office screens have English text in the template (they had it before the redesign). Layout works right to left; the words need moving to `public/i18n`.

## Needs the backend
- Salary structures cannot be changed or deleted; pay groups and components can be changed or switched off, not deleted.
- A return to the vendor of a billed serial item does not name its serial numbers.
- Fixed assets and multi-currency are module switches only, without endpoints.

## Local stack
1. PostgreSQL and the backend on :8080 with `ERP_PLATFORM_TOKEN` set (see the backend's README and config package).
2. `npx ng serve --port 4200` (proxies `/api`; another backend port: `--proxy-config`).
3. `ERP_PLATFORM_TOKEN=… node scripts/seed-demo.mjs` then `node e2e/sweep.cjs all` and `node e2e/modules.cjs`.
   Sign-in allows 10 tries a minute, so the scripts wait at times.
4. Unit tests: `npx ng test --watch=false --browsers=ChromeHeadless`; as root set `CHROME_BIN` to a script that adds `--no-sandbox`.
