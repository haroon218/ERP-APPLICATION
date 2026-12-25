/** Lists backend operations no screen calls: node e2e/coverage.cjs <path to openapi.json> */
const fs = require('node:fs'), path = require('node:path');
const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const files = [];
(function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(path.join(d, f.name)) : /(?<!spec)\.ts$/.test(f.name) && files.push(path.join(d, f.name)); })(path.join(__dirname, '../src/app'));
const src = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
// Every path-like string or template, with ${…} read as one path part.
const used = new Set([...src.matchAll(/[`'"]((?:\/|\$\{[^}]+\}\/)?[a-z][\w-]*(?:\/(?:\$\{(?:[^{}]|\{[^}]*\})+\}|[\w-]+))*)/g)].map((m) => m[1].replace(/\$\{(?:[^{}]|\{[^}]*\})+\}/g, '{}').replace(/^\//, '')));
const missing = [];
for (const [p, ops] of Object.entries(spec.paths)) {
  const u = p.replace('/api/v1/', '').replace(/\{[^}]+\}/g, '{}');
  const hit = [...used].some((x) => x === u || (x.startsWith('{}/') && u.endsWith(x.slice(2))));
  if (!hit) missing.push(Object.keys(ops).join(',').toUpperCase() + ' /' + p.replace('/api/v1/', ''));
}
console.log(`${Object.keys(spec.paths).length} paths, ${missing.length} not found in the app`);
console.log(missing.join('\n'));
