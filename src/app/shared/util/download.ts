/** Saves what the API sent (CSV and Excel exports, bank files) as a file download. */
export function saveText(fileName: string, text: string | Blob, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(typeof text === 'string' ? new Blob([text], { type }) : text);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

/** "stock-on-hand-2026-12-10.csv" */
export function csvName(base: string, day: string): string {
  return `${base.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase()}-${day}.csv`;
}
