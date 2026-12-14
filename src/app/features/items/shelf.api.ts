import { Injectable, inject } from '@angular/core';
import { Observable, EMPTY, expand, map, reduce } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { code128Svg } from '../../shared/util/code128';
import { dec, formatMoney } from '../../shared/util/decimal';
import { rfc3339 } from '../../shared/util/dates';
import { Adjustment } from './write-off.api';

/** An item as the shelf label prints it. Labels carry the item code as the barcode (KNOWN-ISSUES). */
export interface LabelItem {
  id: string;
  code: string;
  name: string;
  sale_price: string;
}

/** One stock row of GET /inventory/stock (inventory.StockRow), for a count. */
export interface StockRow {
  item_id: string;
  code: string;
  name: string;
  uom: string;
  qty: string;
}

/** A counted line: book qty from the ledger, counted qty as typed ('' = not counted yet). */
export interface CountLine {
  item_id: string;
  code: string;
  name: string;
  uom: string;
  book: string;
  counted: string;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** A printable page of shelf labels: `copies` of each item, name, price and a Code 128 of its code. */
export function labelsHtml(items: LabelItem[], copies: number, currency = ''): string {
  const n = Math.max(1, Math.min(100, Math.floor(copies) || 1));
  const cells = items.flatMap((it) =>
    Array.from({ length: n }, () =>
      `<div class="lbl"><div class="nm">${esc(it.name)}</div><div class="pr">${esc(currency ? `${currency} ` : '')}${esc(formatMoney(it.sale_price))}</div>` +
      `<div class="bc">${code128Svg(it.code, 36, 1.2)}</div><div class="cd">${esc(it.code)}</div></div>`,
    ),
  );
  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Shelf labels</title><style>' +
    '@page{margin:8mm}body{font-family:Arial,sans-serif;margin:0}' +
    '.sheet{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm}' +
    '.lbl{border:1px dashed #999;padding:2mm;text-align:center;break-inside:avoid}' +
    '.nm{font-size:11pt;font-weight:bold;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}' +
    '.pr{font-size:16pt;font-weight:bold;margin:1mm 0}.cd{font-size:8pt;letter-spacing:1px}' +
    `</style></head><body><div class="sheet">${cells.join('')}</div></body></html>`
  );
}

/** The difference a count makes: counted − book, for counted lines that differ. */
export function countDiff(l: CountLine): string | null {
  if (l.counted.trim() === '') return null;
  try {
    const d = dec(l.counted).minus(dec(l.book));
    return d.eq(0) ? null : d.toString();
  } catch {
    return null;
  }
}

/** A typed count must be a number of zero or more. */
export function countProblem(l: CountLine): string | null {
  const t = l.counted.trim();
  if (t === '') return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return 'Enter the number counted (0 or more).';
  return null;
}

/**
 * The POST /inventory/adjustments body of a count. Shortages go out as THEFT (shrinkage), surpluses come
 * in as FOUND, both in the base unit. Lines that match the book are left out. null when nothing differs.
 */
export function countBody(warehouseId: string, date: string, section: string, lines: CountLine[]) {
  const out = lines
    .map((l) => ({ l, d: countDiff(l) }))
    .filter((x): x is { l: CountLine; d: string } => x.d !== null)
    .map(({ l, d }) => ({ item_id: l.item_id, qty: d, reason_code: d.startsWith('-') ? 'THEFT' : 'FOUND' }));
  if (!out.length) return null;
  return clean({
    warehouse_id: warehouseId,
    date: rfc3339(date),
    reason_code: 'THEFT',
    notes: `Count: ${section}`,
    lines: out,
  });
}

@Injectable({ providedIn: 'root' })
export class ShelfApi {
  private readonly api = inject(ApiClient);

  /** Items of a category or matching a search, up to 200. */
  items(q: string, categoryId: string | null): Observable<LabelItem[]> {
    return this.api.list<LabelItem>('/inventory/items', { q, category_id: categoryId ?? undefined, limit: 200 }).pipe(map((p) => p.data));
  }

  /** Every stock row of a warehouse and category, following the cursor. */
  stock(warehouseId: string, categoryId: string | null): Observable<StockRow[]> {
    const page = (cursor: string | null) =>
      this.api.list<StockRow>('/inventory/stock', { warehouse_id: warehouseId, category_id: categoryId ?? undefined, cursor, limit: 200 });
    return page(null).pipe(
      expand((p: Page<StockRow>) => (p.next_cursor ? page(p.next_cursor) : EMPTY)),
      reduce((all, p) => all.concat(p.data), [] as StockRow[]),
    );
  }

  postCount(body: object, key: string): Observable<Adjustment> {
    return this.api.post<Adjustment>('/inventory/adjustments', body, { silent: true, idempotencyKey: key });
  }
}
