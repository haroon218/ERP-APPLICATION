import { Injectable, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { ContextStore } from '../context/context.store';
import { ProblemDetails } from '../errors/problem';
import { ApiClient } from '../http/api-client';

/** POST /auth/overrides body (backend/internal/platform/auth/pin.go OverrideRequest). */
export interface OverrideRequest {
  supervisor_id?: string;
  supervisor_email?: string;
  pin: string;
  /** The permission the signed-in user lacks, e.g. "pos.sale.void". */
  action: string;
  /** The document the action applies to; for a sale not posted yet, the cart's client_uuid. */
  document_id?: string;
  /** The value approved (discount, refund, cash out); "0" when the action has none. */
  amount: string;
  branch_id: string;
  reason?: string;
}

/** POST /auth/overrides answer: a single-use token, valid 60 seconds, bound to action, document and amount. */
export interface OverrideGrant {
  override_token: string;
  expires_at: string;
  action: string;
  document_id?: string;
  amount: string;
  branch_id: string;
  supervisor_id: string;
  supervisor_name: string;
}

/** What the PIN dialog is asked to approve. */
export interface OverrideAsk {
  action: string;
  documentId: string | null;
  amount: string;
  branchId: string | null;
  reason: string;
}

/**
 * Supervisor PIN override (docs/15 §1). A screen calls `requestOverride` when the signed-in user
 * lacks the permission for an action; the PIN dialog (`erp-supervisor-pin`) asks a supervisor for
 * their email and PIN, the server checks them, and the promise resolves to the override token
 * (or null when the dialog is cancelled). The screen then sends the action again with the token
 * (POS: `override_token` on voids and the no-sale drawer, `overrides[action]` on a sale).
 *
 * The server says when an approval is needed: a 403 whose fields carry override_action,
 * override_amount and override_document_id (see `overrideAsked`).
 */
@Injectable({ providedIn: 'root' })
export class SupervisorService {
  private readonly api = inject(ApiClient);
  private readonly ctx = inject(ContextStore);
  private resolver: ((token: string | null) => void) | null = null;

  /** The approval the PIN dialog is showing, or null. */
  readonly pending = signal<OverrideAsk | null>(null);
  /** The last approval given: who approved what. */
  readonly lastGrant = signal<OverrideGrant | null>(null);

  /**
   * Asks a supervisor to approve `action` on `docId` for `amount` (a decimal string, at most 4 decimals). Resolves to the override token,
   * or null when nobody approved. `branchId` defaults to the branch the user works in.
   */
  requestOverride(action: string, docId: string | null, amount: string, opts: { branchId?: string | null; reason?: string } = {}): Promise<string | null> {
    this.finish(null);
    return new Promise<string | null>((resolve) => {
      this.resolver = resolve;
      this.pending.set({
        action,
        documentId: docId || null,
        amount: amount?.trim() || '0',
        branchId: opts.branchId || this.ctx.branchId(),
        reason: opts.reason ?? '',
      });
    });
  }

  /** The dialog's Approve: checks the PIN on the server and hands the token to the waiting screen. */
  approve(supervisorEmail: string, pin: string): Observable<OverrideGrant> {
    const ask = this.pending();
    if (!ask) throw new Error('No approval is pending');
    return this.grant(overrideBody(ask, supervisorEmail, pin)).pipe(
      tap((g) => {
        this.lastGrant.set(g);
        this.finish(g.override_token);
      }),
    );
  }

  /** The dialog's Cancel. */
  cancel(): void {
    this.finish(null);
  }

  /** POST /auth/overrides. */
  grant(body: OverrideRequest): Observable<OverrideGrant> {
    return this.api.post<OverrideGrant>('/auth/overrides', body, { silent: true });
  }

  private finish(token: string | null): void {
    const r = this.resolver;
    this.resolver = null;
    this.pending.set(null);
    r?.(token);
  }
}

/** The request body for an approval: empty ids are left out (the API rejects "" for a uuid). */
export function overrideBody(ask: OverrideAsk, supervisorEmail: string, pin: string): OverrideRequest {
  const body: OverrideRequest = {
    supervisor_email: supervisorEmail.trim(),
    pin: pin.trim(),
    action: ask.action,
    amount: ask.amount,
    branch_id: ask.branchId ?? '',
  };
  if (ask.documentId) body.document_id = ask.documentId;
  if (ask.reason.trim()) body.reason = ask.reason.trim();
  return body;
}

/** The approval a refused request asks for, read from the problem's fields; null when it asks for none. */
export function overrideAsked(p: ProblemDetails | null | undefined): { action: string; amount: string; documentId: string | null } | null {
  const f = p?.fields;
  const action = f?.['override_action'];
  if (!p || p.status !== 403 || !action) return null;
  return { action, amount: f['override_amount'] || '0', documentId: f['override_document_id'] || null };
}
