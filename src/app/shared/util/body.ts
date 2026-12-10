/**
 * Request bodies for the API, which decodes with unknown fields rejected and does not accept "" for a
 * UUID or a decimal. Optional values that are empty must be left out, not sent as "".
 */

type Plain = Record<string, unknown>;

/**
 * Copy of `value` without keys whose value is undefined, null or "" (recursively in objects and
 * arrays). `false`, `0` and empty arrays are kept: they are real values.
 */
export function clean<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => clean(v)) as T;
  if (value === null || typeof value !== 'object') return value;
  const out: Plain = {};
  for (const [k, v] of Object.entries(value as Plain)) {
    if (v === undefined || v === null || v === '') continue;
    out[k] = clean(v);
  }
  return out as T;
}

/** Non-empty trimmed text, or undefined (so `clean` drops it). */
export function opt(text: string | null | undefined): string | undefined {
  const t = (text ?? '').trim();
  return t ? t : undefined;
}
