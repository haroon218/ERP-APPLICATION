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
  /** The industry template the company was set up from, e.g. pharmacy; empty for a blank company. */
  industry_template?: string;
  /** The type whose trade-specific screens it shares: a hardware shop works like a retail one. */
  industry_family?: string;
  /** What a new item starts as: stockable or service. */
  default_item_type?: string;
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
  /** The platform super admin is managing this account from the console (ADR-0032). */
  operator?: boolean;
}

/** POST /platform/tenants/{id}/session (core.OperatorSession): "Manage account" in the console. */
export interface OperatorSession {
  access_token: string;
  token_type?: string;
  expires_in: number;
  tenant: { id: string; name: string; slug: string; status?: string };
}

/** The account the super admin is managing, kept for the tab so a reload stays in it. */
export interface OperatorAccount {
  tenant_id: string;
  name: string;
  slug: string;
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

/** POST /auth/login when the password is right and a second step is needed. */
export interface MfaChallenge {
  mfa_required: true;
  mfa_token: string;
  mfa_expires_in: number;
  /** The company wants two-factor sign-in and this person has not set it up yet. */
  enrollment_required?: boolean;
  /** "totp" and, when some are left, "recovery_code". */
  methods?: string[];
}

/** POST /auth/mfa/setup and /auth/mfa/enroll: what the authenticator app needs. */
export interface MfaEnrollment {
  secret: string;
  otpauth_uri: string;
  issuer: string;
  account: string;
  digits: number;
  period: number;
  recovery_codes: string[] | null;
}

/** True when signing in still needs a code. */
export function needsCode(r: Me | MfaChallenge): r is MfaChallenge {
  return (r as MfaChallenge).mfa_required === true;
}

const REFRESH_KEY = 'erp.refresh';
const OPERATOR_KEY = 'erp.operator';

function readOperator(): OperatorAccount | null {
  try {
    const a = JSON.parse(sessionStorage.getItem(OPERATOR_KEY) ?? 'null') as OperatorAccount | null;
    if (a && typeof a.tenant_id === 'string' && a.tenant_id) return a;
  } catch {
    // A damaged entry is the same as none.
  }
  sessionStorage.removeItem(OPERATOR_KEY);
  return null;
}

/**
 * Session state. The access token lives in memory only; it is never written to storage.
 * The refresh token comes in the response body and is kept in sessionStorage, so a reload in
 * the same tab stays signed in and closing the tab signs out.
 *
 * Super admin mode ("Manage account", ADR-0032): the console hands over a tenant access token for
 * the account's system user. There is no refresh token: a new access token is asked of the console
 * with the operator's platform token, so the mode lasts as long as the console sign-in.
 */
@Injectable({ providedIn: 'root' })
export class AuthStore {
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);

  private readonly token = signal<string | null>(null);
  private readonly meSignal = signal<Me | null>(null);
  private refreshInFlight: Observable<string> | null = null;
  private restoreInFlight: Observable<boolean> | null = null;
  private readonly operatorSignal = signal<OperatorAccount | null>(readOperator());

  readonly me = this.meSignal.asReadonly();
  /** The account the super admin is managing, or null for a normal company sign-in. */
  readonly operatorAccount = this.operatorSignal.asReadonly();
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

  /** Signs in; gives the challenge instead when a code from the authenticator app is needed. */
  login(req: LoginRequest): Observable<Me | MfaChallenge> {
    return this.api
      .post<TokenResponse | MfaChallenge>('/auth/login', req, { silent: true, skipAuth: true })
      .pipe(switchMap((r) => ('mfa_required' in r && r.mfa_required ? of(r) : this.enter(r as TokenResponse))));
  }

  /** First set-up of two-factor sign-in, asked for while signing in. */
  setupMfa(mfaToken: string): Observable<MfaEnrollment> {
    return this.api.post<MfaEnrollment>('/auth/mfa/setup', { mfa_token: mfaToken }, { silent: true, skipAuth: true });
  }

  /** The second step: a code from the app, or a recovery code. */
  verifyMfa(mfaToken: string, code: string): Observable<Me> {
    return this.api
      .post<TokenResponse>('/auth/mfa/verify', { mfa_token: mfaToken, code }, { silent: true, skipAuth: true })
      .pipe(switchMap((t) => this.enter(t)));
  }

  private enter(t: TokenResponse): Observable<Me> {
    this.acceptTokens(t);
    return this.loadMe();
  }

  /**
   * Called at startup and by the guards: restores the session from the refresh token (or, in super
   * admin mode, from the console). Concurrent callers share one restore: the guards of one route
   * run at the same time, and a permission guard must see the restored permissions.
   */
  restore(): Observable<boolean> {
    if (this.isAuthenticated()) return of(true);
    if (this.restoreInFlight) return this.restoreInFlight;
    this.restoreInFlight = this.refresh().pipe(
      switchMap(() => this.loadMe().pipe(map(() => true))),
      catchError(() => of(false)),
      finalize(() => (this.restoreInFlight = null)),
      shareReplay(1),
    );
    return this.restoreInFlight;
  }

  /**
   * Enters super admin mode for one account: drops any company sign-in in this tab, takes the
   * console's token and loads the account's /auth/me.
   */
  startOperator(s: OperatorSession): Observable<Me> {
    const account: OperatorAccount = { tenant_id: s.tenant.id, name: s.tenant.name, slug: s.tenant.slug };
    this.clear();
    sessionStorage.setItem(OPERATOR_KEY, JSON.stringify(account));
    this.operatorSignal.set(account);
    this.token.set(s.access_token);
    return this.loadMe();
  }

  /** Gets a new access token. Concurrent callers share one request. */
  refresh(): Observable<string> {
    if (this.refreshInFlight) return this.refreshInFlight;
    const account = this.operatorSignal();
    if (account) {
      this.refreshInFlight = this.api
        .post<OperatorSession>(`/platform/tenants/${account.tenant_id}/session`, { reason: 'manage account' }, { platform: true, silent: true })
        .pipe(
          tap((s) => this.token.set(s.access_token)),
          map((s) => s.access_token),
          catchError((e) => {
            this.clear();
            return throwError(() => e);
          }),
          finalize(() => (this.refreshInFlight = null)),
          shareReplay(1),
        );
      return this.refreshInFlight;
    }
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
    const account = this.operatorSignal();
    if (account) {
      // Leaving super admin mode goes back to the account in the console.
      this.clear();
      void this.router.navigate(['/platform/accounts', account.tenant_id]);
      return;
    }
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
    sessionStorage.removeItem(OPERATOR_KEY);
    this.operatorSignal.set(null);
  }

  private acceptTokens(t: TokenResponse): void {
    this.token.set(t.access_token);
    // Refresh tokens rotate: always keep the newest one.
    if (t.refresh_token) sessionStorage.setItem(REFRESH_KEY, t.refresh_token);
  }
}
