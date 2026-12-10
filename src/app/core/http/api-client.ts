import { HttpClient, HttpContext, HttpContextToken, HttpParams } from '@angular/common/http';
import { Injectable, InjectionToken, inject } from '@angular/core';
import { Observable } from 'rxjs';

/** Base URL of the API. The dev server proxies /api to the Go backend. */
export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => '/api/v1',
});

/** Set on a request to stop the error interceptor from showing a toast (the caller shows the error inline). */
export const SILENT_ERRORS = new HttpContextToken<boolean>(() => false);
/** Set on auth endpoints so the auth interceptor does not attach a token or try to refresh. */
export const SKIP_AUTH = new HttpContextToken<boolean>(() => false);

/** List envelope: keyset pagination only (docs/16-api-design.md Section 2). */
export interface Page<T> {
  data: T[];
  next_cursor: string | null;
}

export type QueryValue = string | number | boolean | null | undefined;
export type Query = Record<string, QueryValue>;

export interface RequestOptions {
  silent?: boolean;
  skipAuth?: boolean;
}

/** Thin typed wrapper over HttpClient. Feature API services use only this. */
@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  get<T>(path: string, query?: Query, opts?: RequestOptions): Observable<T> {
    return this.http.get<T>(this.base + path, { params: toParams(query), context: ctx(opts) });
  }

  list<T>(path: string, query?: Query, opts?: RequestOptions): Observable<Page<T>> {
    return this.get<Page<T>>(path, query, opts);
  }

  post<T>(path: string, body: unknown, opts?: RequestOptions): Observable<T> {
    return this.http.post<T>(this.base + path, body, { context: ctx(opts), withCredentials: !!opts?.skipAuth });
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
  if (opts?.skipAuth) c = c.set(SKIP_AUTH, true);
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
