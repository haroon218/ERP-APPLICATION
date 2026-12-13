import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthStore } from '../auth/auth.store';
import { PlatformSessionStore } from '../auth/platform-session.store';
import { ContextStore } from '../context/context.store';
import { toProblem } from '../errors/problem';
import { ToastService } from '../notify/toast.service';
import { API_BASE_URL, PLATFORM, SILENT_ERRORS, SKIP_AUTH } from './api-client';

function isApi(req: HttpRequest<unknown>, base: string): boolean {
  return req.url.startsWith(base);
}

function withBearer(req: HttpRequest<unknown>, token: string): HttpRequest<unknown> {
  return req.clone({ setHeaders: { Authorization: `Bearer ${token}` } });
}

/** Adds the bearer token. On 401 it refreshes once and repeats the request. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const base = inject(API_BASE_URL);
  if (!isApi(req, base) || req.context.get(SKIP_AUTH)) return next(req);
  const auth = inject(AuthStore);
  const router = inject(Router);
  const token = auth.accessToken();
  return next(token ? withBearer(req, token) : req).pipe(
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse) || err.status !== 401) return throwError(() => err);
      return auth.refresh().pipe(
        switchMap((fresh) => next(withBearer(req, fresh))),
        catchError((refreshErr: unknown) => {
          auth.clear();
          void router.navigate(['/login'], { queryParams: { next: router.url } });
          return throwError(() => refreshErr);
        }),
      );
    }),
  );
};

/**
 * Operator console calls (PLATFORM): adds the platform session's token. They also carry SKIP_AUTH,
 * so the company token, its refresh and X-Company-Id stay out. A 401 on a call that carried a
 * token ends the operator session (platform tokens have no refresh).
 */
export const platformInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.context.get(PLATFORM)) return next(req);
  const session = inject(PlatformSessionStore);
  const token = session.token();
  return next(token ? withBearer(req, token) : req).pipe(
    catchError((err: unknown) => {
      if (token && err instanceof HttpErrorResponse && err.status === 401) session.expire();
      return throwError(() => err);
    }),
  );
};

/** Adds X-Company-Id and X-Branch-Id from the context store. */
export const contextInterceptor: HttpInterceptorFn = (req, next) => {
  const base = inject(API_BASE_URL);
  if (!isApi(req, base) || req.context.get(SKIP_AUTH)) return next(req);
  const ctx = inject(ContextStore);
  const headers: Record<string, string> = {};
  const company = ctx.companyId();
  const branch = ctx.branchId();
  if (company && !req.headers.has('X-Company-Id')) headers['X-Company-Id'] = company;
  if (branch && !req.headers.has('X-Branch-Id')) headers['X-Branch-Id'] = branch;
  return next(Object.keys(headers).length ? req.clone({ setHeaders: headers }) : req);
};

/** Creates a random idempotency key. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/**
 * Adds an Idempotency-Key to every POST that does not carry one. A screen that retries a save
 * must set the header itself with the same key so the server can recognise the retry.
 */
export const idempotencyInterceptor: HttpInterceptorFn = (req, next) => {
  const base = inject(API_BASE_URL);
  if (req.method !== 'POST' || !isApi(req, base) || req.headers.has('Idempotency-Key')) return next(req);
  return next(req.clone({ setHeaders: { 'Idempotency-Key': newIdempotencyKey() } }));
};

/** Converts failures to RFC 7807 problems and shows a toast unless the caller asked for silence. */
export const problemInterceptor: HttpInterceptorFn = (req, next) => {
  const toast = inject(ToastService);
  const silent = req.context.get(SILENT_ERRORS);
  return next(req).pipe(
    catchError((err: unknown) => {
      const problem = toProblem(err);
      // 401 is handled by the auth interceptor (refresh, then redirect).
      if (!silent && problem.status !== 401) toast.problem(problem);
      return throwError(() => problem);
    }),
  );
};
