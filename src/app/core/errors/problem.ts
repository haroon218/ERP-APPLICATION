import { HttpErrorResponse } from '@angular/common/http';

/** RFC 7807 problem document as returned by the API (docs/16-api-design.md Section 4). */
export interface ProblemFieldError {
  field: string;
  code: string;
  message: string;
  meta?: Record<string, unknown>;
}

export interface ProblemDetails {
  type?: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  instance?: string;
  request_id?: string;
  /** Field messages keyed by field path, as the API sends them: `{ "lines[0].qty": "must be > 0" }`. */
  fields?: Record<string, string>;
  /** Older draft of the contract: a list of field errors. Still read if present. */
  errors?: ProblemFieldError[];
  /** Optional hint on how to fix the problem. */
  fix?: string;
}

export interface ApiWarning {
  code: string;
  message: string;
}

const FALLBACK_TITLES: Record<number, string> = {
  0: 'Cannot reach the server',
  400: 'The request was not valid',
  401: 'Please sign in again',
  403: 'You are not allowed to do this',
  404: 'Not found',
  409: 'This was changed by someone else',
  422: 'This cannot be saved yet',
  429: 'Too many requests',
  500: 'Something went wrong on the server',
};

const FALLBACK_FIX: Record<number, string> = {
  0: 'Check your connection and try again.',
  409: 'Reload the page to get the latest version, then repeat your change.',
  429: 'Wait a few seconds and try again.',
  500: 'Try again. If it keeps failing, give support the request id.',
};

/** Turns any HTTP failure into a ProblemDetails so the UI has one shape to show. */
export function toProblem(err: unknown): ProblemDetails {
  if (err instanceof HttpErrorResponse) {
    const body = parseText(err.error) as Partial<ProblemDetails> | null;
    if (body && typeof body === 'object' && typeof body.code === 'string') {
      return { title: FALLBACK_TITLES[err.status] ?? 'Error', status: err.status, ...body, code: body.code };
    }
    return {
      title: FALLBACK_TITLES[err.status] ?? 'Request failed',
      status: err.status,
      code: err.status === 0 ? 'network_error' : 'http_error',
      detail: err.status === 0 ? undefined : err.message,
      fix: FALLBACK_FIX[err.status],
    };
  }
  if (isProblem(err)) return err;
  return {
    title: 'Something went wrong',
    status: 0,
    code: 'client_error',
    detail: err instanceof Error ? err.message : String(err),
  };
}

/** A problem sent to a text request (CSV export) arrives as a JSON string. */
function parseText(body: unknown): unknown {
  if (typeof body !== 'string' || !body.trim().startsWith('{')) return body;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return body;
  }
}

export function isProblem(v: unknown): v is ProblemDetails {
  return !!v && typeof v === 'object' && 'code' in v && 'status' in v && 'title' in v;
}

/** Field errors keyed by field path ("lines[0].qty"), for inline validation. */
export function fieldErrors(p: ProblemDetails | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of p?.errors ?? []) out[e.field] = e.message;
  for (const [field, message] of Object.entries(p?.fields ?? {})) out[field] = message;
  return out;
}
