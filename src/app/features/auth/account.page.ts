import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { AuthStore, MfaEnrollment } from '../../core/auth/auth.store';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  FormSectionComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { loadState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { MfaSetupComponent, RecoveryCodesComponent, cleanCode } from './mfa-setup';

/** GET /auth/security: the signed-in person's own sign-in. */
export interface SecurityStatus {
  mfa: { enabled: boolean; enabled_at?: string | null; pending: boolean; required: boolean; recovery_codes_remaining: number };
  pin: { set: boolean; locked_until?: string | null };
}

/** A supervisor PIN is 4 to 6 digits. Returns the text key of what is wrong, or ''. */
export function pinProblem(pin: string, again: string): '' | 'account.pinShape' | 'account.pinDiffers' {
  if (!/^\d{4,6}$/.test(pin)) return 'account.pinShape';
  return pin === again ? '' : 'account.pinDiffers';
}

/** The server's rule for passwords (auth.MinPasswordLen). */
export const MIN_PASSWORD = 10;

/** What is wrong with a password change, as text keys by field. */
export function passwordProblems(current: string, next: string, again: string): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!current) errors['current_password'] = 'auth.needPassword';
  if (next.length < MIN_PASSWORD) errors['password'] = 'account.passwordShape';
  else if (next !== again) errors['again'] = 'account.passwordDiffers';
  return errors;
}

type Dialog = 'setup' | 'disable' | 'codes' | 'pin' | 'password';

/** My account: who I am, my password, two-factor sign-in and the supervisor PIN. Reached from the user menu. */
@Component({
  selector: 'erp-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    TranslocoPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FormFieldComponent,
    FormSectionComponent,
    InputComponent,
    MfaSetupComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    RecoveryCodesComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="'account.title' | transloco" [subtitle]="'account.sub' | transloco" />
    <erp-card [flush]="true">
      <erp-form-section [title]="'account.person' | transloco" [help]="'account.personHelp' | transloco">
        <dl class="facts full">
          <div><dt>{{ 'account.name' | transloco }}</dt><dd>{{ auth.me()?.user?.full_name }}</dd></div>
          <div><dt>{{ 'auth.email' | transloco }}</dt><dd>{{ auth.me()?.user?.email }}</dd></div>
          <div><dt>{{ 'auth.tenant' | transloco }}</dt><dd>{{ auth.me()?.tenant?.slug }}</dd></div>
        </dl>
      </erp-form-section>
      <erp-form-section [title]="'auth.password' | transloco" [help]="'account.passwordHelp' | transloco">
        <div class="full line"><button erp-button type="button" data-change-password (click)="ask('password')">{{ 'account.passwordChange' | transloco }}</button></div>
      </erp-form-section>
      @if (state.error(); as err) {
        <erp-error-state [problem]="err" (retry)="load()" />
      } @else if (!state.data()) {
        <div class="wait"><erp-skeleton [lines]="4" height="28px" /></div>
      }
      @if (state.data(); as s) {
        <erp-form-section [title]="'mfa.title' | transloco" [help]="'mfa.help' | transloco">
          <div class="full block">
            <div class="line">
              <erp-badge [tone]="s.mfa.enabled ? 'success' : 'neutral'" data-mfa-state>{{ (s.mfa.enabled ? 'mfa.on' : 'mfa.off') | transloco }}</erp-badge>
              @if (s.mfa.enabled) {
                <span class="muted">{{ 'mfa.since' | transloco: { date: (s.mfa.enabled_at | date: 'yyyy-MM-dd') } }} · {{ 'mfa.left' | transloco: { n: s.mfa.recovery_codes_remaining } }}</span>
              }
            </div>
            @if (s.mfa.required) {<p class="muted">{{ 'mfa.required' | transloco }}</p>}
            <div class="line">
              @if (!s.mfa.enabled) {
                <button erp-button variant="primary" type="button" [loading]="submit.saving() && !dialog()" (click)="enrol()">{{ 'mfa.turnOn' | transloco }}</button>
              } @else {
                <button erp-button type="button" (click)="ask('codes')">{{ 'mfa.newCodes' | transloco }}</button>
                @if (!s.mfa.required) {<button erp-button type="button" (click)="ask('disable')">{{ 'mfa.turnOff' | transloco }}</button>}
              }
            </div>
            @if (!dialog()) {<erp-problem-note [problem]="submit.problem()" />}
          </div>
        </erp-form-section>
        <erp-form-section [title]="'account.pin' | transloco" [help]="'account.pinHelp' | transloco">
          <div class="full block">
            <div class="line">
              <erp-badge [tone]="s.pin.set ? 'success' : 'neutral'" data-pin-state>{{ (s.pin.set ? 'account.pinSet' : 'account.pinNone') | transloco }}</erp-badge>
              @if (s.pin.locked_until) {<span class="muted">{{ 'account.pinLocked' | transloco: { time: (s.pin.locked_until | date: 'HH:mm') } }}</span>}
            </div>
            <div class="line"><button erp-button type="button" (click)="ask('pin')">{{ (s.pin.set ? 'account.pinChange' : 'account.pinAdd') | transloco }}</button></div>
          </div>
        </erp-form-section>
      }
    </erp-card>

    <erp-dialog [title]="titleKey() | transloco" [side]="true" [visible]="!!dialog()" (visibleChange)="$event || close()" width="480px">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        @if (newCodes(); as codes) {
          <erp-recovery-codes [codes]="codes" />
        } @else if (dialog() === 'password') {
          <erp-form-field [label]="'account.passwordCurrent' | transloco" [required]="true" [error]="submit.errors()['current_password']"><erp-input type="password" [(value)]="current" autocomplete="current-password" [ariaLabel]="'account.passwordCurrent' | transloco" /></erp-form-field>
          <erp-form-field [label]="'account.passwordNew' | transloco" [required]="true" [hint]="'account.passwordShape' | transloco" [error]="submit.errors()['password']"><erp-input type="password" [(value)]="next" autocomplete="new-password" [ariaLabel]="'account.passwordNew' | transloco" /></erp-form-field>
          <erp-form-field [label]="'account.passwordAgain' | transloco" [required]="true" [error]="submit.errors()['again']"><erp-input type="password" [(value)]="again" autocomplete="new-password" [ariaLabel]="'account.passwordAgain' | transloco" (enter)="run()" /></erp-form-field>
        } @else if (dialog() === 'pin') {
          @if (state.data()?.pin?.set) {
            <erp-form-field [label]="'account.pinCurrent' | transloco" [required]="true" [error]="submit.errors()['current_pin']"><erp-input type="password" [(value)]="current" autocomplete="off" [ariaLabel]="'account.pinCurrent' | transloco" /></erp-form-field>
          } @else {
            <erp-form-field [label]="'account.yourPassword' | transloco" [required]="true" [error]="submit.errors()['password']"><erp-input type="password" [(value)]="current" autocomplete="current-password" [ariaLabel]="'account.yourPassword' | transloco" /></erp-form-field>
          }
          <erp-form-field [label]="'account.pinNew' | transloco" [required]="true" [hint]="'account.pinShape' | transloco" [error]="submit.errors()['pin']"><erp-input type="password" [(value)]="pin" autocomplete="off" [ariaLabel]="'account.pinNew' | transloco" /></erp-form-field>
          <erp-form-field [label]="'account.pinAgain' | transloco" [required]="true"><erp-input type="password" [(value)]="again" autocomplete="off" [ariaLabel]="'account.pinAgain' | transloco" (enter)="run()" /></erp-form-field>
        } @else {
          @if (enrollment(); as e) {
            <erp-mfa-setup [enrollment]="e" />
          } @else {
            <p class="muted">{{ (dialog() === 'disable' ? 'mfa.turnOffText' : 'mfa.newCodesText') | transloco }}</p>
          }
          <erp-form-field [label]="'mfa.code' | transloco" [required]="true" [error]="submit.errors()['code']" [hint]="'mfa.codeHint' | transloco"><erp-input [(value)]="code" autocomplete="one-time-code" [ariaLabel]="'mfa.code' | transloco" (enter)="run()" /></erp-form-field>
        }
      </div>
      <ng-container dialog-footer>
        @if (newCodes()) {
          <button erp-button variant="primary" type="button" (click)="close()">{{ 'mfa.saved' | transloco }}</button>
        } @else {
          <button erp-button type="button" (click)="close()">{{ 'common.cancel' | transloco }}</button>
          <button erp-button variant="primary" type="button" data-account-ok [loading]="submit.saving()" (click)="run()">{{ okKey() | transloco }}</button>
        }
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .block {
      display: grid;
      gap: var(--sp-3);
    }
    .block p {
      margin: 0;
    }
    .line {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--sp-2) var(--sp-3);
    }
    .wait {
      padding: var(--sp-4);
    }
  `,
})
export class AccountPage {
  private readonly api = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(TranslocoService);
  protected readonly auth = inject(AuthStore);

  protected readonly state = loadState<SecurityStatus>();
  protected readonly submit = submitState();
  protected readonly dialog = signal<Dialog | null>(null);
  protected readonly enrollment = signal<MfaEnrollment | null>(null);
  protected readonly newCodes = signal<string[] | null>(null);
  protected readonly code = signal('');
  protected readonly current = signal('');
  protected readonly pin = signal('');
  protected readonly next = signal('');
  protected readonly again = signal('');

  protected readonly titleKey = computed(() => ({ setup: 'mfa.setupTitle', disable: 'mfa.turnOff', codes: 'mfa.newCodes', pin: 'account.pin', password: 'account.passwordChange' })[this.dialog() ?? 'pin']);
  protected readonly okKey = computed(() => ({ setup: 'mfa.turnOn', disable: 'mfa.turnOff', codes: 'mfa.newCodes', pin: 'common.save', password: 'account.passwordChange' })[this.dialog() ?? 'pin']);

  constructor() {
    this.load();
  }

  protected load(): void {
    this.state.run(this.api.get<SecurityStatus>('/auth/security', undefined, { silent: true }));
  }

  protected ask(d: Dialog): void {
    this.submit.reset();
    for (const s of [this.code, this.current, this.pin, this.next, this.again]) s.set('');
    this.newCodes.set(null);
    this.dialog.set(d);
  }

  protected close(): void {
    this.dialog.set(null);
    this.enrollment.set(null);
    this.newCodes.set(null);
    this.submit.reset();
  }

  protected enrol(): void {
    this.submit.run(
      () => this.api.post<MfaEnrollment>('/auth/mfa/enroll', {}, { silent: true }),
      (e) => {
        this.ask('setup');
        this.enrollment.set(e);
      },
    );
  }

  protected run(): void {
    const d = this.dialog();
    if (d === 'pin') return this.savePin();
    if (d === 'password') return this.savePassword();
    const code = cleanCode(this.code());
    if (!this.submit.check(code.length >= 6 ? {} : { code: this.i18n.translate('mfa.needCode') })) return;
    if (d === 'codes') {
      this.submit.run(
        () => this.api.post<{ recovery_codes: string[] }>('/auth/mfa/recovery-codes', { code }, { silent: true }),
        (r) => {
          this.newCodes.set(r.recovery_codes);
          this.load();
        },
      );
      return;
    }
    const on = d === 'setup';
    this.submit.run(
      () => this.api.post<unknown>(on ? '/auth/mfa/confirm' : '/auth/mfa/disable', { code }, { silent: true }),
      () => this.done(on ? 'mfa.nowOn' : 'mfa.nowOff'),
    );
  }

  private savePin(): void {
    const has = !!this.state.data()?.pin.set;
    const p = pinProblem(this.pin(), this.again());
    const errors: Record<string, string> = {};
    if (!this.current()) errors[has ? 'current_pin' : 'password'] = this.i18n.translate(has ? 'account.needPin' : 'auth.needPassword');
    if (p) errors['pin'] = this.i18n.translate(p);
    if (!this.submit.check(errors)) return;
    this.submit.run(
      () =>
        has
          ? this.api.put<unknown>('/auth/pin', { current_pin: this.current(), pin: this.pin() }, { silent: true })
          : this.api.post<unknown>('/auth/pin', { password: this.current(), pin: this.pin() }, { silent: true }),
      () => this.done('account.pinSaved'),
    );
  }

  private savePassword(): void {
    const errors = passwordProblems(this.current(), this.next(), this.again());
    if (!this.submit.check(Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, this.i18n.translate(v)])))) return;
    this.submit.run(
      () => this.api.post<unknown>('/auth/password', { current_password: this.current(), password: this.next() }, { silent: true }),
      () => this.done('account.passwordSaved'),
    );
  }

  private done(key: string): void {
    this.toast.success(this.i18n.translate(key));
    this.close();
    this.load();
  }
}
