/**
 * Date helpers for the API contract.
 *
 * Purchase and sales bodies take plain dates (YYYY-MM-DD). Manufacturing, warehouse, HR and payroll
 * bodies decode Go `time.Time` and need RFC 3339 ("2026-12-10T00:00:00Z"). Responses send RFC 3339.
 */

/** YYYY-MM-DD → RFC 3339 at midnight UTC. Empty stays empty (the caller then leaves the field out). */
export function rfc3339(date: string): string {
  return date ? `${date.slice(0, 10)}T00:00:00Z` : '';
}

/** RFC 3339 or YYYY-MM-DD → YYYY-MM-DD. */
export function dateOnly(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : '';
}

/** First and last day of the month of a YYYY-MM-DD date. */
export function monthRange(date: string): { from: string; to: string } {
  const y = +date.slice(0, 4);
  const m = +date.slice(5, 7);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}` };
}

/** YYYY-MM-DD plus `days`. */
export function addDays(date: string, days: number): string {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + days));
  return d.toISOString().slice(0, 10);
}
