import { HIDDEN, dec, formatMoney, formatQty } from '../../shared/util/decimal';
import { statusLabel } from '../../shared/util/status';
import type { ReportRow } from './reports.api';

/**
 * Turns the rows of any catalog report into columns a person can read. The catalog names a report's
 * columns as in its CSV; the rows carry the same values in the same order under technical names, with
 * ids between them. Both lists are lined up here, so the screen, the file and a saved view agree.
 */

export type CellKind = 'text' | 'date' | 'time' | 'money' | 'qty' | 'count' | 'pct' | 'label' | 'yesno' | 'weekday';

export interface ReportColumn {
  key: string;
  label: string;
  /** The column's name in the catalog (saved views and files use it); null when the file has no such column. */
  header: string | null;
  kind: CellKind;
  num: boolean;
}

const NUMBER = /^-?\d+(\.\d+)?$/;
const ISO = /^\d{4}-\d{2}-\d{2}/;
const PCT = /(_pct|percent|_rate|sell_through|share)$|%/;
const MONEY = /amount|value|cost|price|revenue|profit|sales|cogs|spend|_total|discount|commission|per_receipt|per_cover|payable|debit|credit/;
const QTY = /qty|quantity|on_hand|on hand|reserved|available|hours|minutes|\bto_(start|ready|serve)|(^|_)turns|days|weight|ordered|delivered|received|order_invoiced|pending$|\bstock$|reorder|opening_qty|made|wasted|sold|share|packages|present|absent|leave|taken|accrued/;
const COUNT = /^(rows|items|lines|orders|receipts|documents|customers|vendors|bills|events|users|shipments|deliveries|employees|days|hour|voids|seq|level|year)$/;
const LABELS = /(^|_)(status|kind|type|move|method|class|bucket|action|direction|purpose|state|entity|treatment|result|basis)$/;
/** Areas whose plain numbers are quantities, not money. */
const COUNTED = new Set(['inventory', 'hr', 'mfg', 'wms', 'pharmacy', 'stock']);
/** Reports of a counted area that show costs all the same. */
const COSTED = new Set(['mfg.assembly_cost', 'mfg.cost_vs_standard', 'mfg.wip']);
const DOC_WORDS = new Set(['document', 'journal', 'bill', 'po', 'order', 'invoice', 'receipt', 'delivery', 'shipment', 'batch', 'return', 'transfer', 'adjustment', 'work']);
const SAME: Record<string, string> = { uom: 'unit', labor: 'labour', covers: 'guests', pct: '%', percent: '%', ot: 'overtime', plus: 'over', d90: '90', prev: 'previous', cum: 'cumulative', cogs: 'cogs', terminal: 'register', party: 'customer' };
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/^d(\d)/, '$1')
    .split(/[^a-z0-9%]+/)
    .filter(Boolean)
    .map((w) => SAME[w] ?? w);

/** How well a technical name fits a column name: 1 for "could be", more for each word they share. */
function fit(header: string, key: string): number {
  const h = words(header);
  const k = words(key);
  let n = 1 + 2 * h.filter((w) => k.includes(w)).length;
  if (k[0] === 'doc' && h.some((w) => DOC_WORDS.has(w)) && !h.includes('type')) n += k.includes('no') ? 3 : 0;
  if (h.join(' ') === k.join(' ')) n += 3;
  if ((header === 'Receipt' && key === 'debit') || (header === 'Payment' && key === 'credit')) n += 4;
  if (h.includes('%') !== k.includes('%')) n -= 0.5;
  if (h.includes('code') !== k.includes('code')) n -= 0.5;
  return n;
}

/** Lines the catalog's column names up with the technical names, both in order. */
export function matchHeaders(headers: string[], keys: string[]): Map<string, string> {
  const [m, n] = [headers.length, keys.length];
  const best = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], best[i + 1][j + 1] + fit(headers[i], keys[j]));
  const out = new Map<string, string>();
  for (let i = 0, j = 0; i < m && j < n; ) {
    if (best[i][j] === best[i + 1][j + 1] + fit(headers[i], keys[j])) out.set(keys[j++], headers[i++]);
    else if (best[i][j] === best[i][j + 1]) j++;
    else i++;
  }
  // A few reports send a field out of step with the file: pair what is left when the words agree.
  const used = new Set(out.values());
  for (const h of headers.filter((x) => !used.has(x))) {
    const k = keys.filter((x) => !out.has(x)).sort((a, b) => fit(h, b) - fit(h, a))[0];
    if (k && fit(h, k) >= 2.5) out.set(k, h);
  }
  return out;
}

/** Lists inside a row (stock by age) as fields of their own: buckets → "0-30 qty", "0-30 value". */
export function flatRow(row: ReportRow): ReportRow {
  const lists = Object.entries(row).filter(([, v]) => Array.isArray(v) && typeof v[0] === 'object');
  if (!lists.length) return row;
  const out: ReportRow = {};
  for (const [k, v] of Object.entries(row)) {
    if (!lists.some(([l]) => l === k)) out[k] = v;
    else for (const part of v as Record<string, unknown>[]) for (const [pk, pv] of Object.entries(part)) if (pk !== 'label') out[`${String(part['label'] ?? '')} days ${pk}`] = pv;
  }
  return out;
}

/** Technical names of the rows in order; a name left out of the first rows keeps its place. Ids are left out. */
export function reportColumns(rows: ReportRow[]): string[] {
  const keys: string[] = [];
  for (const row of rows.slice(0, 50)) {
    let wait: string[] = [];
    for (const k of Object.keys(row)) {
      const i = keys.indexOf(k);
      if (i < 0) wait.push(k);
      else {
        keys.splice(i, 0, ...wait);
        wait = [];
      }
    }
    keys.push(...wait);
  }
  return keys.filter((k) => k !== 'id' && !k.endsWith('_id'));
}

function kindOf(key: string, label: string, values: unknown[], id: string): CellKind {
  const area = id.split('.')[0];
  if (key === 'weekday') return 'weekday';
  const v = values.find((x) => x !== null && x !== undefined && x !== '');
  if (typeof v === 'boolean') return 'yesno';
  const given = values.filter((x) => x !== null && x !== undefined && x !== '');
  if (given.length && given.every((x) => typeof x === 'string' && ISO.test(x))) return given.some((x) => /T(?!00:00:00(\.0+)?Z)/.test(String(x))) ? 'time' : 'date';
  if (/(^|_)(code|no|phone|email|reference|ref|month|lot|serial|ip)$/.test(key)) return 'text';
  if (LABELS.test(key)) return 'label';
  if (!given.length) return PCT.test(key) ? 'pct' : MONEY.test(key) ? 'money' : 'text';
  if (!given.every((x) => typeof x === 'number' || (typeof x === 'string' && NUMBER.test(x)))) return 'text';
  if (PCT.test(key) || PCT.test(label)) return 'pct';
  if (given.every((x) => typeof x === 'number') || (COUNT.test(key) && !COSTED.has(id) && area !== 'acct')) return 'count';
  if (QTY.test(key) || QTY.test(label.toLowerCase())) return MONEY.test(key) && !/qty/.test(key) ? 'money' : 'qty';
  if (MONEY.test(key)) return 'money';
  return COUNTED.has(area) && !COSTED.has(id) ? 'qty' : 'money';
}

const title = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The columns of a report, from its catalog entry and the rows loaded. */
export function columnsOf(id: string, headers: string[], rows: ReportRow[]): ReportColumn[] {
  const keys = reportColumns(rows);
  const named = matchHeaders(headers, keys);
  const place = (k: string): number => headers.indexOf(named.get(k) ?? '');
  return keys
    .filter((k) => named.has(k) || headers.length < 2)
    .sort((a, b) => place(a) - place(b))
    .filter((k) => k !== 'key' && k !== 'seq' && !(k === 'kind' && keys.includes('section')) && named.get(k) !== 'Entity id' && named.get(k) !== 'Request')
    .map((key) => {
      const header = named.get(key) ?? null;
      const name = title(header ?? statusLabel(key));
      const label = /^(\d+-\d+|Over \d+)$/.test(name) ? `${name} days` : name;
      const kind = kindOf(key, name, rows.map((r) => r[key]), id);
      return { key, label, header, kind, num: kind === 'money' || kind === 'qty' || kind === 'count' || kind === 'pct' };
    })
    .filter((c) => rows.some((r) => r[c.key] !== undefined && r[c.key] !== ''));
}

/** One cell as text. null is a figure the person may not see: "—", never 0. */
export function cellOf(kind: CellKind, v: unknown): string {
  if (v === null) return kind === 'money' ? HIDDEN : '';
  if (v === undefined || v === '') return '';
  const s = String(v);
  switch (kind) {
    case 'yesno':
      return v === true ? 'Yes' : 'No';
    case 'weekday':
      return DAYS[Number(v)] ?? s;
    case 'date':
      return s.slice(0, 10);
    case 'time':
      return stamp(s);
    case 'pct':
      return `${formatQty(s, 1)}%`;
    case 'qty':
      return formatQty(s, 3);
    case 'money':
      return formatMoney(s);
    case 'label':
      return statusLabel(s.includes('.') ? s.split('.').pop()! : s);
    default:
      return typeof v === 'object' ? JSON.stringify(v) : s;
  }
}

function stamp(s: string): string {
  const d = new Date(s);
  const p = (n: number): string => String(n).padStart(2, '0');
  return Number.isNaN(d.getTime()) ? s : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** One value by its technical name alone (totals, small lists). */
export function reportCell(key: string, v: unknown): string {
  if (v === null) return HIDDEN;
  return cellOf(kindOf(key, key, [v], 'stock') === 'qty' && MONEY.test(key) ? 'money' : kindOf(key, key, [v], 'stock'), v);
}

/** The figures of the whole report, for the strip above it. Money first, at most six, never lists or texts. */
export function totalTiles(id: string, totals: Record<string, unknown> | null, columns: ReportColumn[] = []): { label: string; value: string }[] {
  const skip = new Set(['from', 'to', 'as_of', 'difference', 'balanced', 'note', 'days', 'item_id', 'a', 'b', 'c', 'basis', 'snapshot_days', 'gl_balance', 'gl_inventory', 'rows']);
  const list = Object.entries(totals ?? {})
    .filter(([k, v]) => !skip.has(k) && v !== undefined && v !== '' && (v === null || typeof v === 'number' || (typeof v === 'string' && NUMBER.test(v))))
    .map(([k, v]) => ({ k, kind: kindOf(k, k, [v], id), v }))
    .filter((x) => x.v !== null || x.kind === 'money');
  const weight = (x: (typeof list)[number]): number => (x.k === 'total' || x.k === 'total_value' ? -1 : x.kind === 'count' ? 1 : 0);
  return list
    .map((x, i) => ({ ...x, i }))
    .sort((a, b) => weight(a) - weight(b) || a.i - b.i)
    .slice(0, 5)
    .map((x) => ({ label: columns.find((c) => c.key === x.k)?.label ?? title(statusLabel(x.k.replace(/_pct$|_percent$/, ' %').replace('cogs', 'cost_of_sales'))), value: cellOf(x.kind, x.v) }));
}

/** Rows in the order of one column; numbers by size, everything else by text. */
export function sortRows(rows: ReportRow[], col: ReportColumn | null, desc: boolean): ReportRow[] {
  if (!col) return rows;
  const sign = desc ? -1 : 1;
  const empty = (v: unknown): boolean => v === null || v === undefined || v === '';
  return [...rows].sort((a, b) => {
    const [x, y] = [a[col.key], b[col.key]];
    if (empty(x) || empty(y)) return empty(x) === empty(y) ? 0 : empty(x) ? 1 : -1;
    return sign * (col.num ? dec(String(x)).cmp(dec(String(y))) : String(x).localeCompare(String(y)));
  });
}
