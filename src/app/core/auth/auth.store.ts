import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, catchError, finalize, map, of, shareReplay, tap, throwError } from 'rxjs';
import { ApiClient } from '../http/api-client';

export interface CompanyAccess {
  id: string;
  code: string;
  name: string;
  base_currency: string;
  brand_color?: string | null;
  branches: { id: string; code: string; name: string }[];
}

export interface Me {
  user: { id: string; email: string; full_name: string; locale: string };
  tenant: { id: string; name: string; slug: string };
  companies: CompanyAccess[];
  /** Permission codes "module.resource.action". "*" means everything (owner). */
  permissions: string[];
  features: string[];
}

export interface LoginRequest {
  tenant: string;
  email: string;
  password: string;
}

export interface TokenResponse {
  access_token: string;
  expires_in: number;
  /** Present only when the server does not use an httpOnly cookie for the refresh token. */
  refresh_token?: string;
}

const REFRESH_KEY = 'erp.refresh';

/**
 * Session state. The access token lives in memory only. The refresh token is an httpOnly cookie
 * set by the API; if the API returns it in the body instead, it is kept in sessionStorage.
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

  accessToken(): string | null {
    return this.token();
  }

  can(permission: string): boolean {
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
    this.refreshInFlight = this.api
      .post<TokenResponse>('/auth/refresh', stored ? { refresh_token: stored } : {}, {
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

  loadMe(): Observable<Me> {
    return this.api.get<Me>('/auth/me', undefined, { silent: true }).pipe(tap((me) => this.meSignal.set(me)));
  }

  logout(): void {
    const stored = sessionStorage.getItem(REFRESH_KEY);
    this.api
      .post<void>('/auth/logout', stored ? { refresh_token: stored } : {}, { silent: true, skipAuth: true })
      .pipe(catchError(() => of(undefined)))
      .subscribe(() => {
        this.clear();
        void this.router.navigate(['/login']);
      });
  }

  /** Drops the session locally (used when refresh fails). */
  clear(): void {
    this.token.set(null);
    this.meSignal.set(null);
    sessionStorage.removeItem(REFRESH_KEY);
  }

  private acceptTokens(t: TokenResponse): void {
    this.token.set(t.access_token);
    if (t.refresh_token) sessionStorage.setItem(REFRESH_KEY, t.refresh_token);
  }
}
