# Redesign progress

Branch `claude/frontend-redesign`. Read `docs/DESIGN.md` first. Update this file with each push.

## Done
- Shell: module rail, module menu, overview pages, "+ New", language and theme; modules changed by the super admin show in an open window.
- Sign-in, platform console (accounts, new account, modules per company, plans, operators).
- `scripts/seed-demo.mjs`: real data for each trade. `e2e/modules.cjs`: super admin → modules → company. `e2e/sweep.cjs`: opens every screen.
- Till, kitchen display, restaurant set-up, registers, exchanges, offline receipt review. `e2e/pos.cjs`: shift to Z report, table to kitchen to bill, delivery, offline.
- Sell, credit, customers, pricing, bakery (`e2e/sell.cjs`, `e2e/bakery.cjs`); people, payroll, settings, two-factor sign-in, audit log (`e2e/people.cjs`). Documents go out by WhatsApp.
- Items, stock, buying, warehouse, handheld (`e2e/stock.cjs`); making, projects, accounts, reports, home (`e2e/books.cjs`, `e2e/periods.cjs`).
- `e2e/coverage.cjs`: backend operations without a screen.

## Tests
All in `e2e/`, against a running stack: `modules` (super admin → company → modules), `pos`, `bakery`, `sell`, `people`, `stock`, `books`, `periods`, `assets`, and `sweep` (every menu screen of every trade; `--lang`, `--theme`, `--width`).

## Known gap
About 141 back-office screens have English text in the template (they had it before the redesign). Layout works right to left; the words need moving to `public/i18n`.

## Needs the backend
- Automatic pick tasks ignore picks made by hand, so an order can be picked twice and then not shipped.
- No endpoint to change one's own password; to edit or delete departments, shifts, leave types, holidays, bins; to edit recipes, routings, work centers.
- No serial numbers on a receipt against an order. Gate vehicles, count lines and transfer lines cannot be read back.
- Multi-currency is a module switch only, without endpoints.
- Fixed assets: no undo of a sale or scrapping, no part sale, no sale on credit and no sales tax on the sale of an asset.

## Local stack
1. PostgreSQL and the backend on :8080 with `ERP_PLATFORM_TOKEN` set (see the backend's README and config package).
2. `npx ng serve --port 4200` (proxies `/api`; another backend port: `--proxy-config`).
3. `ERP_PLATFORM_TOKEN=… node scripts/seed-demo.mjs` then `node e2e/sweep.cjs all` and `node e2e/modules.cjs`.
   Sign-in allows 10 tries a minute, so the scripts wait at times.
4. Unit tests: `npx ng test --watch=false --browsers=ChromeHeadless`; as root set `CHROME_BIN` to a script that adds `--no-sandbox`.
