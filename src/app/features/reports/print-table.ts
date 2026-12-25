/** What a printed report needs: headings, which columns are numbers, and rows of text. */
export interface PrintDoc {
  title: string;
  subtitle: string;
  company: string;
  columns: { label: string; num?: boolean }[];
  rows: { cells: string[]; strong?: boolean }[];
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The page as HTML: plain black on white, the headings repeated on every sheet. */
export function printHtml(d: PrintDoc): string {
  const cls = (i: number): string => (d.columns[i]?.num ? ' class="n"' : '');
  const head = d.columns.map((c, i) => `<th${cls(i)}>${esc(c.label)}</th>`).join('');
  const body = d.rows.map((r) => `<tr${r.strong ? ' class="s"' : ''}>${r.cells.map((c, i) => `<td${cls(i)}>${esc(c)}</td>`).join('')}</tr>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.title)}</title><style>
    @page{margin:14mm} body{font:12px/1.4 "IBM Plex Sans",system-ui,sans-serif;color:#000;margin:0}
    h1{font-size:17px;margin:0} p{margin:2px 0 12px;color:#444} table{width:100%;border-collapse:collapse}
    thead{display:table-header-group} tr{break-inside:avoid} th{text-align:start;border-bottom:1.5px solid #000;padding:4px 6px;font-size:11px}
    td{padding:3px 6px;border-bottom:.5px solid #ccc;vertical-align:top} .n{text-align:end;font-variant-numeric:tabular-nums;white-space:nowrap} .s td{font-weight:600;border-bottom-color:#000}
  </style></head><body><h1>${esc(d.title)}</h1><p>${esc([d.company, d.subtitle].filter(Boolean).join(' · '))}</p><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></body></html>`;
}

/** Prints a table on its own page, without the menus around it. */
export function printTable(d: PrintDoc): void {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  frame.setAttribute('aria-hidden', 'true');
  frame.srcdoc = printHtml(d);
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 1000);
  };
  document.body.append(frame);
}
