# Redesign progress

Branch `claude/frontend-redesign`. Read `docs/DESIGN.md` first. Update this file with each push.

## Done
- Shell: module rail, module menu, overview pages, "+ New", language and theme; modules changed by the super admin show in an open window.
- Sign-in, platform console (accounts, new account, modules per company, plans, operators).
- `scripts/seed-demo.mjs`: real data for each trade. `e2e/modules.cjs`: super admin → modules → company. `e2e/sweep.cjs`: opens every screen.
- `e2e/coverage.cjs`: backend operations without a screen.

## In work
| Area | State |
|---|---|
| POS, kitchen display, restaurant set-up | in work |
| Sell, credit, customers, pricing | in work |
| Stock, buy, warehouse, handheld | in work |
| Make, projects, accounts, reports, home | in work |
| People, payroll, settings, security | in work |
| Final: build, unit tests, sweeps (all trades, dark, ur/ar, phone), modules e2e | to do |

## Local stack
1. PostgreSQL and the backend on :8080 with `ERP_PLATFORM_TOKEN` set (see the backend's README and config package).
2. `npx ng serve --port 4200` (proxies `/api`; another backend port: `--proxy-config`).
3. `ERP_PLATFORM_TOKEN=… node scripts/seed-demo.mjs` then `node e2e/sweep.cjs all` and `node e2e/modules.cjs`.
   Sign-in allows 10 tries a minute, so the scripts wait at times.
4. Unit tests: `npx ng test --watch=false --browsers=ChromeHeadless`; as root set `CHROME_BIN` to a script that adds `--no-sandbox`.
