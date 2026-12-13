import { Injectable, computed, signal } from '@angular/core';

/** POST /platform/auth/mfa/verify response (auth.PlatformTokens). */
export interface PlatformTokens {
  access_token: string;
  token_type?: string;
  expires_in: number;
}

interface StoredSession {
  token: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  email: string;
}

const KEY = 'erp.platform.session';

function read(): StoredSession | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as StoredSession | null;
    if (s && typeof s.token === 'string' && typeof s.expiresAt === 'number' && s.expiresAt > Date.now()) return s;
  } catch {
    // A damaged entry is the same as none.
  }
  sessionStorage.removeItem(KEY);
  return null;
}

/**
 * The operator (platform super admin) session of the /platform console. It is kept apart from the
 * company sign-in: its own sessionStorage key, and only requests marked `platform` carry its token
 * (platformInterceptor), never the company user's token or X-Company-Id. A platform token lives
 * 15 minutes and has no refresh token: when it runs out the operator signs in again.
 */
@Injectable({ providedIn: 'root' })
export class PlatformSessionStore {
  private readonly state = signal<StoredSession | null>(read());

  /** Set when the session ran out (a request came back 401); the sign-in page says so. */
  readonly ended = signal(false);
  readonly signedIn = computed(() => this.state() !== null);
  readonly email = computed(() => this.state()?.email ?? '');

  /** The operator's token, or null when signed out or expired. */
  token(): string | null {
    const s = this.state();
    if (!s) return null;
    if (s.expiresAt <= Date.now()) {
      this.expire();
      return null;
    }
    return s.token;
  }

  start(tokens: PlatformTokens, email: string): void {
    const s: StoredSession = { token: tokens.access_token, expiresAt: Date.now() + tokens.expires_in * 1000, email };
    sessionStorage.setItem(KEY, JSON.stringify(s));
    this.state.set(s);
    this.ended.set(false);
  }

  signOut(): void {
    sessionStorage.removeItem(KEY);
    this.state.set(null);
    this.ended.set(false);
  }

  /** The token was refused or ran out. */
  expire(): void {
    sessionStorage.removeItem(KEY);
    this.state.set(null);
    this.ended.set(true);
  }
}
