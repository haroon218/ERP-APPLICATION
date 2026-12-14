import { DOCUMENT, Injectable, inject } from '@angular/core';
import { dec, formatMoney, formatQty } from '../shared/util/decimal';
import { KitchenLine } from './pos-cart';
import { LocalReceipt } from './pos-sync.service';

export type Paper = 'thermal80' | 'thermal58';

const PAPER_KEY = 'erp.pos.paper';

/** Paper of the register: the terminal's printer setting, else what was chosen on this PC, else 80 mm. */
export function paperOf(printer: { paper?: string } | null | undefined): Paper {
  const p = printer?.paper;
  if (p === 'thermal58' || p === 'thermal80') return p;
  try {
    const saved = localStorage.getItem(PAPER_KEY);
    if (saved === 'thermal58' || saved === 'thermal80') return saved;
  } catch {
    // Storage blocked.
  }
  return 'thermal80';
}

export function savePaper(p: Paper): void {
  try {
    localStorage.setItem(PAPER_KEY, p);
  } catch {
    // Storage blocked: the choice lasts for this visit.
  }
}

/** Words on the receipt printed while offline (the templates module prints the online ones). */
export interface ReceiptLabels {
  title: string;
  offline: string;
  receipt: string;
  date: string;
  customer: string;
  subtotal: string;
  discount: string;
  total: string;
  change: string;
  tenders: Record<string, string>;
  thanks: string;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/**
 * A plain receipt for a sale rung up offline, laid out like pos_receipt_80 / pos_receipt_58.
 * It says "offline" and carries the register's number; the server's number comes on sync.
 */
export function offlineReceiptHtml(r: LocalReceipt, labels: ReceiptLabels, paper: Paper, dir: 'ltr' | 'rtl' = 'ltr'): string {
  const width = paper === 'thermal58' ? '48mm' : '72mm';
  const lines = r.lines
    .map(
      (l) => `<tr><td colspan="2">${esc(l.name)}</td></tr>
<tr><td>${esc(formatQty(l.qty))} ${esc(l.uom)} × ${esc(formatMoney(l.price))}${dec(l.discount).gt(0) ? ` − ${esc(formatMoney(l.discount))}` : ''}</td><td class="r">${esc(formatMoney(l.total))}</td></tr>`,
    )
    .join('\n');
  const tenders = r.tenders
    .filter((t) => dec(t.amount).gt(0))
    .map((t) => `<tr><td>${esc(labels.tenders[t.method] ?? t.method)}</td><td class="r">${esc(formatMoney(t.amount))}</td></tr>`)
    .join('\n');
  return `<!DOCTYPE html>
<html dir="${dir}"><head><meta charset="utf-8"><title>${esc(r.local_no)}</title>
<style>
@page { size: ${paper === 'thermal58' ? '58mm' : '80mm'} auto; margin: 2mm; }
body { width: ${width}; margin: 0; font: 12px/1.35 monospace; color: #000; }
h1 { font-size: 14px; text-align: center; margin: 0 0 4px; }
.c { text-align: center; } .r { text-align: end; } table { width: 100%; border-collapse: collapse; }
.tot td { font-weight: 700; font-size: 14px; border-top: 1px dashed #000; padding-top: 2px; }
</style></head><body>
<h1>${esc(labels.title)}</h1>
<p class="c"><strong>${esc(labels.offline)}</strong></p>
<p>${esc(labels.receipt)}: ${esc(r.doc_no ?? r.local_no)}<br>${esc(labels.date)}: ${esc(new Date(r.at).toLocaleString())}${r.customer ? `<br>${esc(labels.customer)}: ${esc(r.customer)}` : ''}</p>
<table>${lines}</table>
<table>
<tr><td>${esc(labels.subtotal)}</td><td class="r">${esc(formatMoney(r.subtotal))}</td></tr>
${dec(r.discount).gt(0) ? `<tr><td>${esc(labels.discount)}</td><td class="r">${esc(formatMoney(r.discount))}</td></tr>` : ''}
<tr class="tot"><td>${esc(labels.total)}</td><td class="r">${esc(formatMoney(r.total))}</td></tr>
${tenders}
${dec(r.change).gt(0) ? `<tr><td>${esc(labels.change)}</td><td class="r">${esc(formatMoney(r.change))}</td></tr>` : ''}
</table>
<p class="c">${esc(labels.thanks)}</p>
</body></html>`;
}

/** Prints HTML through a hidden frame, so the register screen stays as it is. Tests spy on `print`. */
@Injectable({ providedIn: 'root' })
export class PosPrinter {
  private readonly doc = inject(DOCUMENT);

  print(html: string): void {
    const frame = this.doc.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;inset-inline-end:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    const before = this.doc.activeElement as HTMLElement | null;
    frame.onload = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } finally {
        // Give the keyboard back to the page: with focus left in the frame, the till's shortcuts stop working.
        this.doc.defaultView?.focus();
        if (before && before !== this.doc.body && before.isConnected) before.focus();
        else frame.blur();
        setTimeout(() => frame.remove(), 60_000);
      }
    };
    frame.srcdoc = html;
    this.doc.body.appendChild(frame);
  }
}

export interface KitchenTicket {
  no: number;
  /** Table code; empty for a takeaway. */
  table: string;
  covers: number;
  at: Date;
  by: string;
  lines: KitchenLine[];
}

export interface KitchenLabels {
  title: string;
  table: string;
  takeaway: string;
  guests: string;
  ticket: string;
}

/** A kitchen order ticket: big quantities, no prices (the KOT layout of docs/14). */
export function kotHtml(k: KitchenTicket, labels: KitchenLabels, paper: Paper, dir: 'ltr' | 'rtl' = 'ltr'): string {
  const width = paper === 'thermal58' ? '48mm' : '72mm';
  const rows = k.lines.map((l) => `<tr><td class="q">${esc(formatQty(l.qty))}</td><td>${esc(l.name)}${l.uom && l.uom !== 'pcs' ? ` (${esc(l.uom)})` : ''}${l.detail ? `<br><span class="d">${esc(l.detail)}</span>` : ''}</td></tr>`).join('\n');
  return `<!DOCTYPE html>
<html dir="${dir}"><head><meta charset="utf-8"><title>${esc(labels.title)} ${k.no}</title>
<style>
@page { size: ${paper === 'thermal58' ? '58mm' : '80mm'} auto; margin: 2mm; }
body { width: ${width}; margin: 0; font: 13px/1.4 monospace; color: #000; }
h1 { font-size: 16px; text-align: center; margin: 0 0 4px; }
.big { font-size: 18px; font-weight: 700; text-align: center; margin: 2px 0; }
table { width: 100%; border-collapse: collapse; border-top: 1px dashed #000; }
td { padding: 3px 0; font-size: 15px; vertical-align: top; } .q { width: 3.5em; font-weight: 700; } .d { font-size: 13px; font-weight: 700; }
</style></head><body>
<h1>${esc(labels.title)}</h1>
<p class="big">${k.table ? `${esc(labels.table)} ${esc(k.table)}` : esc(labels.takeaway)}</p>
<p>${esc(labels.ticket)} ${k.no}${k.covers ? ` · ${esc(labels.guests)}: ${k.covers}` : ''}<br>${esc(k.at.toLocaleString())}${k.by ? ` · ${esc(k.by)}` : ''}</p>
<table>${rows}</table>
</body></html>`;
}
