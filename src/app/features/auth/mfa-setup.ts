import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { MfaEnrollment } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent } from '../../shared/ui';

/** "ABCDEFGH" → "ABCD EFGH", easier to type into a phone. */
export function groupSecret(secret: string): string {
  return secret.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
}

/** Codes are typed with spaces or dashes; the server wants them bare apart from a recovery code's dash. */
export function cleanCode(code: string): string {
  return code.replace(/\s+/g, '').trim();
}

/** Recovery codes with a copy button and the advice to keep them. */
@Component({
  selector: 'erp-recovery-codes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent],
  template: `
    <div class="note note-warning">
      <strong>{{ 'mfa.recoveryTitle' | transloco }}</strong>
      <span>{{ 'mfa.recoveryHint' | transloco }}</span>
      <ul data-recovery>
        @for (c of codes(); track c) {
          <li><code>{{ c }}</code></li>
        }
      </ul>
      <div><button erp-button size="sm" type="button" (click)="copy()">{{ 'mfa.copyCodes' | transloco }}</button></div>
    </div>
  `,
  styles: `
    ul {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 16px;
      margin: var(--sp-2) 0;
      padding: 0;
      list-style: none;
    }
    code {
      font-size: 13px;
    }
  `,
})
export class RecoveryCodesComponent {
  private readonly toast = inject(ToastService);
  readonly codes = input.required<string[]>();

  protected copy(): void {
    void navigator.clipboard?.writeText(this.codes().join('\n')).then(() => this.toast.success('OK'));
  }
}

/** Steps to add the account to an authenticator app: used while signing in and on the account page. */
@Component({
  selector: 'erp-mfa-setup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RecoveryCodesComponent],
  template: `
    <ol>
      <li>{{ 'mfa.step1' | transloco }}</li>
      <li>
        {{ 'mfa.step2' | transloco }}
        <div class="secret">
          <code data-secret>{{ secret() }}</code>
          <span class="muted">{{ enrollment().account }} · {{ enrollment().issuer }}</span>
        </div>
        <a [href]="enrollment().otpauth_uri">{{ 'mfa.openApp' | transloco }}</a>
      </li>
      <li>{{ 'mfa.step3' | transloco }}</li>
    </ol>
    @if (enrollment().recovery_codes?.length) {
      <erp-recovery-codes [codes]="enrollment().recovery_codes ?? []" />
    }
  `,
  styles: `
    ol {
      list-style: decimal;
      display: grid;
      gap: var(--sp-2);
      margin: 0 0 var(--sp-4);
      padding-inline-start: 20px;
      font-size: 13px;
    }
    .secret {
      display: grid;
      gap: 2px;
      margin-block: var(--sp-2);
      padding: var(--sp-3);
      border: 1px solid var(--border);
      border-radius: var(--r-md);
      background: var(--surface-2);
    }
    .secret code {
      font-size: 15px;
      font-weight: 600;
      overflow-wrap: anywhere;
    }
  `,
})
export class MfaSetupComponent {
  readonly enrollment = input.required<MfaEnrollment>();
  protected readonly secret = computed(() => groupSecret(this.enrollment().secret));
}
