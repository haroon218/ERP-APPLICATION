import { HttpClient, HttpContext, HttpContextToken, HttpParams } from '@angular/common/http';
import { Injectable, InjectionToken, inject } from '@angular/core';
import { Observable, map } from 'rxjs';

/** Base URL of the API. The dev server proxies /api to the Go backend. */
export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => '/api/v1',
});

/** Set on a request to stop the error interceptor from showing a toast (the caller shows the error inline). */
export const SILENT_ERRORS = new HttpContextToken<boolean>(() => false);
/** Set on auth endpoints so the auth interceptor does not attach a token or try to refresh. */
export const SKIP_AUTH = new HttpContextToken<boolean>(() => false);
/**
 * Set on operator console calls (/platform/...): the platform interceptor attaches the operator's
 * platform token; the company user's token and X-Company-Id are not sent (SKIP_AUTH is set too).
 */
export const PLATFORM = new HttpContextToken<boolean>(() => false);

/**
 * List page as the app uses it: keyset pagination only (docs/16-api-design.md Section 2).
 * The wire format is `{ items, next_cursor? }` (next_cursor is left out on the last page);
 * `ApiClient.list` converts it to this shape so screens see one form.
 */
export interface Page<T> {
  data: T[];
  next_cursor: string | null;
}

/** List body as the API sends it. `data` is accepted too, for endpoints written to the older draft. */
export interface WirePage<T> {
  items?: T[] | null;
  data?: T[] | null;
  next_cursor?: string | null;
}

/** A report page: rows plus grand totals of the whole result (sent with the first page only). */
export interface ReportPage<T, Totals = unknown> extends Page<T> {
  totals: Totals | null;
}

/** Converts a wire list body to a Page. */
export function toPage<T>(body: WirePage<T> | null | undefined): Page<T> {
  return { data: body?.items ?? body?.data ?? [], next_cursor: body?.next_cursor || null };
}

export type QueryValue = string | number | boolean | null | undefined;
export type Query = Record<string, QueryValue>;

export interface RequestOptions {
  silent?: boolean;
  skipAuth?: boolean;
  /** An operator console call: sends the platform session's token instead of the company sign-in. */
  platform?: boolean;
  /** Reuse one key for every retry of the same save, so the server does not post the document twice. */
  idempotencyKey?: string;
}

/** Thin typed wrapper over HttpClient. Feature API services use only this. */
@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  get<T>(path: string, query?: Query, opts?: RequestOptions): Observable<T> {
    return this.http.get<T>(this.base + path, { params: toParams(query), context: ctx(opts) });
  }

  /** A file the API sends as text (CSV exports). Errors are left to the caller. */
  text(path: string, query?: Query): Observable<string> {
    return this.http.get(this.base + path, { params: toParams(query), context: ctx({ silent: true }), responseType: 'text' });
  }

  /** A file the API sends as bytes (Excel exports). Errors are left to the caller. */
  blob(path: string, query?: Query): Observable<Blob> {
    return this.http.get(this.base + path, { params: toParams(query), context: ctx({ silent: true }), responseType: 'blob' });
  }

  list<T>(path: string, query?: Query, opts?: RequestOptions): Observable<Page<T>> {
    return this.get<WirePage<T>>(path, query, opts).pipe(map((body) => toPage(body)));
  }

  /** A report list ({items, next_cursor, totals}). */
  report<T, Totals = unknown>(path: string, query?: Query, opts?: RequestOptions): Observable<ReportPage<T, Totals>> {
    return this.get<WirePage<T> & { totals?: Totals | null }>(path, query, opts).pipe(map((body) => ({ ...toPage(body), totals: body?.totals ?? null })));
  }

  post<T>(path: string, body: unknown, opts?: RequestOptions): Observable<T> {
    return this.http.post<T>(this.base + path, body, {
      context: ctx(opts),
      headers: opts?.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : undefined,
    });
  }

  /** A POST whose answer is a file sent as text (rendered print HTML). Errors are left to the caller. */
  postText(path: string, body: unknown): Observable<string> {
    return this.http.post(this.base + path, body, { context: ctx({ silent: true }), responseType: 'text' });
  }

  put<T>(path: string, body: unknown, opts?: RequestOptions): Observable<T> {
    return this.http.put<T>(this.base + path, body, { context: ctx(opts) });
  }

  patch<T>(path: string, body: unknown, opts?: RequestOptions): Observable<T> {
    return this.http.patch<T>(this.base + path, body, { context: ctx(opts) });
  }

  delete<T>(path: string, opts?: RequestOptions): Observable<T> {
    return this.http.delete<T>(this.base + path, { context: ctx(opts) });
  }
}

function ctx(opts?: RequestOptions): HttpContext {
  let c = new HttpContext();
  if (opts?.silent) c = c.set(SILENT_ERRORS, true);
  if (opts?.skipAuth || opts?.platform) c = c.set(SKIP_AUTH, true);
  if (opts?.platform) c = c.set(PLATFORM, true);
  return c;
}

/** Builds query params, dropping empty values. */
export function toParams(query?: Query): HttpParams {
  let p = new HttpParams();
  if (!query) return p;
  for (const [k, v] of Object.entries(query)) {
    if (v === null || v === undefined || v === '') continue;
    p = p.set(k, String(v));
  }
  return p;
}
