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
All in `e2e/`, against a running stack: `modules` (super admin → company → modules), `onboard` (every business type, day one), `fixes` (editing set-up records, serials, gate), `assets` (fixed assets), `pos`, `bakery`, `sell`, `people`, `stock`, `books`, `periods`, and `sweep` (every menu screen of every trade; `--lang`, `--theme`, `--width`).
## Fixed assets, limits
A sale or scrapping cannot be undone; no part sale, sale on credit or sales tax on selling an asset.


## Known gap
About 141 back-office screens have English text in the template (they had it before the redesign). Layout works right to left; the words need moving to `public/i18n`.

<<<<<<< HEAD
## Any business in one click
- The super admin picks a type of business (25, in 5 groups; `platform.industry_templates` in the backend). It switches on the modules and loads accounts, units, categories, reasons and job roles; each module then adds what it needs to work on day one (register, tables, kitchen, storage bins, work center, departments, shift, leave types, pay group and salary structure). "Something else" starts empty.
- The super admin's switches are the most a company can use. The company's own admin (Settings, Modules) can only hide and show inside them; the server refuses anything else. Restaurant needs POS, Payroll needs HR.
- A type has a `family`: hardware behaves like retail, salon like services, so trade screens and reports need no copy per type. A new type is one row in a migration.
- Home shows the first steps (`GET /company/setup`) by trade and module until they are done or hidden.
- `e2e/onboard.cjs` opens every type through the form, checks menu, steps and refusals, and takes the first sale. The backend has the same as a Go test (`TestE2EDayOneOfEveryBusinessType`), payroll included.

## Not covered yet (each needs a new module)
Appointments (salon and clinic calendars), hotel rooms and nights, school fees, hospital wards, vehicle trips, petrol pump meters, gold-rate jewellery pricing, property rent, gym memberships. Such a business can run its sales, stock, staff and accounts, not that special part. Multi-currency has no functions yet and is not offered.
=======
## Needs the backend
- Automatic pick tasks ignore picks made by hand, so an order can be picked twice and then not shipped.
- No endpoint to change one's own password; to edit or delete departments, shifts, leave types, holidays, bins; to edit recipes, routings, work centers.
- No serial numbers on a receipt against an order. Gate vehicles, count lines and transfer lines cannot be read back.
- Multi-currency is a module switch only, without endpoints.
- Fixed assets: no undo of a sale or scrapping, no part sale, no sale on credit and no sales tax on the sale of an asset.
>>>>>>> wip/fe-assets

## Local stack
1. PostgreSQL and the backend on :8080 with `ERP_PLATFORM_TOKEN` set (see the backend's README and config package).
2. `npx ng serve --port 4200` (proxies `/api`; another backend port: `--proxy-config`).
3. `ERP_PLATFORM_TOKEN=… node scripts/seed-demo.mjs` then `node e2e/sweep.cjs all` and `node e2e/modules.cjs`.
   Sign-in allows 10 tries a minute, so the scripts wait at times.
4. Unit tests: `npx ng test --watch=false --browsers=ChromeHeadless`; as root set `CHROME_BIN` to a script that adds `--no-sandbox`.
