import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, catchError, finalize, map, of, shareReplay, switchMap, tap, throwError } from 'rxjs';
import { ApiClient } from '../http/api-client';

export interface BranchRef {
  id: string;
  code: string;
  name: string;
  is_active?: boolean;
}

/** A company the user can switch to (GET /auth/me `companies[]`). */
export interface CompanyAccess {
  id: string;
  code: string;
  name: string;
  base_currency: string;
  brand_color?: string | null;
  /** Not sent by /auth/me today; branches are loaded from GET /branches. Used when present. */
  branches?: BranchRef[];
}

/** Branches and warehouses the user may work in, within the active company. */
export interface AccessScope {
  all_branches: boolean;
  branch_ids?: string[];
  all_warehouses: boolean;
  warehouse_ids?: string[];
}

/** GET /auth/me */
export interface Me {
  user: { id: string; email: string; full_name: string; locale: string };
  tenant: { id: string; name: string; slug: string };
  companies: CompanyAccess[];
  /** The company named by X-Company-Id on the /auth/me call, if any. */
  company_id?: string | null;
  /** Permission codes "module.resource.action". "*" means everything (owner) except the denied ones. */
  permissions: string[];
  /**
   * Taken away even from "*" in the active company: modules the platform switched off for it, and
   * platform-only permissions such as creating a company (ADR-0032).
   */
  denied_permissions?: string[];
  scope?: AccessScope;
  /** Tenant feature flags, if the API sends them. */
  features?: string[];
}

export interface LoginRequest {
  tenant: string;
  email: string;
  password: string;
}

/** POST /auth/login and POST /auth/refresh */
export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type?: string;
  expires_in: number;
}

const REFRESH_KEY = 'erp.refresh';

/**
 * Session state. The access token lives in memory only; it is never written to storage.
 * The refresh token comes in the response body and is kept in sessionStorage, so a reload in
 * the same tab stays signed in and closing the tab signs out.
 */
@Injectable({ providedIn: 'root' })
export class AuthStore {
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);

  private readonly token = signal<string | null>(null);
  private readonly meSignal = signal<Me | null>(null);
  private refreshInFlight: Observable<string> | null = null;

  readonly me = this.meSignal.asReadonly();
  readonly isAuthenticated = computed(() => this.token() !== null && this.meSignal() !== null);
  readonly permissions = computed(() => new Set(this.meSignal()?.permissions ?? []));
  private readonly denied = computed(() => new Set(this.meSignal()?.denied_permissions ?? []));

  accessToken(): string | null {
    return this.token();
  }

  can(permission: string): boolean {
    if (this.denied().has(permission)) return false;
    const p = this.permissions();
    return p.has('*') || p.has(permission);
  }

  login(req: LoginRequest): Observable<Me> {
    return new Observable<Me>((sub) => {
      const s = this.api
        .post<TokenResponse>('/auth/login', req, { silent: true, skipAuth: true })
        .pipe(tap((t) => this.acceptTokens(t)))
        .subscribe({
          next: () => this.loadMe().subscribe(sub),
          error: (e) => sub.error(e),
        });
      return () => s.unsubscribe();
    });
  }

  /** Called once at startup and by the guard: restores the session from the refresh token. */
  restore(): Observable<boolean> {
    if (this.isAuthenticated()) return of(true);
    return new Observable<boolean>((sub) => {
      const s = this.refresh().subscribe({
        next: () =>
          this.loadMe().subscribe({
            next: () => {
              sub.next(true);
              sub.complete();
            },
            error: () => {
              sub.next(false);
              sub.complete();
            },
          }),
        error: () => {
          sub.next(false);
          sub.complete();
        },
      });
      return () => s.unsubscribe();
    });
  }

  /** Gets a new access token. Concurrent callers share one request. */
  refresh(): Observable<string> {
    if (this.refreshInFlight) return this.refreshInFlight;
    const stored = sessionStorage.getItem(REFRESH_KEY);
    if (!stored) {
      this.clear();
      return throwError(() => ({ title: 'Please sign in', status: 401, code: 'no_refresh_token' }));
    }
    this.refreshInFlight = this.api
      .post<TokenResponse>('/auth/refresh', { refresh_token: stored }, {
        silent: true,
        skipAuth: true,
      })
      .pipe(
        tap((t) => this.acceptTokens(t)),
        map((t) => t.access_token),
        catchError((e) => {
          this.clear();
          return throwError(() => e);
        }),
        finalize(() => (this.refreshInFlight = null)),
        shareReplay(1),
      );
    return this.refreshInFlight;
  }

  /**
   * Loads GET /auth/me. Without X-Company-Id the API answers for the whole tenant (all the user's
   * roles, no module switch applied). Once the companies are known the context interceptor sends
   * the active one, so a tenant-level answer is followed by a second call that gives the active
   * company's permissions. If that call fails the tenant-level answer stays.
   */
  loadMe(): Observable<Me> {
    const fetch = (): Observable<Me> => this.api.get<Me>('/auth/me', undefined, { silent: true }).pipe(tap((me) => this.meSignal.set(me)));
    return fetch().pipe(
      switchMap((me) => (me.company_id || !me.companies?.length ? of(me) : fetch().pipe(catchError(() => of(me))))),
    );
  }

  /** Revokes the refresh token on the server (if there is one), then drops the session locally. */
  logout(): void {
    const stored = sessionStorage.getItem(REFRESH_KEY);
    const done = (): void => {
      this.clear();
      void this.router.navigate(['/login']);
    };
    if (!stored) return done();
    this.api
      .post<void>('/auth/logout', { refresh_token: stored }, { silent: true, skipAuth: true })
      .pipe(catchError(() => of(undefined)))
      .subscribe(done);
  }

  /** Drops the session locally (used when refresh fails). */
  clear(): void {
    this.token.set(null);
    this.meSignal.set(null);
    sessionStorage.removeItem(REFRESH_KEY);
  }

  private acceptTokens(t: TokenResponse): void {
    this.token.set(t.access_token);
    // Refresh tokens rotate: always keep the newest one.
    if (t.refresh_token) sessionStorage.setItem(REFRESH_KEY, t.refresh_token);
  }
}
