// Reports gzipped bundle sizes and fails when a budget from docs/17 Section 14 is exceeded.
// Usage: node scripts/check-budgets.mjs   (after `npm run build`)
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const dir = 'dist/erp-web/browser';
const INITIAL_JS_LIMIT = 300 * 1024;
const LAZY_CHUNK_LIMIT = 150 * 1024;
// Library chunks fetched after a route has rendered (ADR-0013): ECharts only, with its own limit.
const LIBRARY_CHUNK_LIMIT = 200 * 1024;
const isLibraryChunk = (f) => readFileSync(join(dir, f), 'utf8').includes('echarts');

const html = readFileSync(join(dir, 'index.html'), 'utf8');
const initial = new Set();
for (const m of html.matchAll(/(?:src|href)="([^"]+\.js)"/g)) initial.add(m[1]);

const gz = (f) => gzipSync(readFileSync(join(dir, f))).length;
const kb = (n) => (n / 1024).toFixed(1) + ' kB';

let initialJs = 0;
let failed = false;
const lazy = [];
for (const f of readdirSync(dir).filter((f) => f.endsWith('.js'))) {
  const size = gz(f);
  if (initial.has(f)) initialJs += size;
  else lazy.push([f, size]);
}
const css = readdirSync(dir).filter((f) => f.endsWith('.css')).reduce((n, f) => n + gz(f), 0);
lazy.sort((a, b) => b[1] - a[1]);

console.log(`Initial JS (gzip): ${kb(initialJs)}  (limit ${kb(INITIAL_JS_LIMIT)})`);
console.log(`Initial CSS (gzip): ${kb(css)}`);
console.log(`Lazy chunks: ${lazy.length}, largest:`);
for (const [f, s] of lazy.slice(0, 8)) console.log(`  ${kb(s).padStart(9)}  ${f}`);
if (initialJs > INITIAL_JS_LIMIT) {
  console.error('FAIL: initial JS is over budget');
  failed = true;
}
for (const [f, s] of lazy) {
  const library = s > LAZY_CHUNK_LIMIT && isLibraryChunk(f);
  if (library) console.log(`  library chunk ${f}: ${kb(s)} (limit ${kb(LIBRARY_CHUNK_LIMIT)}, ADR-0013)`);
  if (s > (library ? LIBRARY_CHUNK_LIMIT : LAZY_CHUNK_LIMIT)) {
    console.error(`FAIL: lazy chunk ${f} is over budget (${kb(s)})`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
