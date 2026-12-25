import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import Aura from '@primeuix/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { provideI18nTesting } from '../../core/i18n/i18n.testing';
import { passwordProblems, pinProblem } from './account.page';
import { LoginPage } from './login.page';
import { cleanCode, groupSecret } from './mfa-setup';

const ME = { user: { id: 'u1', email: 'a@shop.pk', full_name: 'Ali', locale: 'en' }, tenant: { id: 't1', name: 'Shop', slug: 'shop' }, companies: [], permissions: [] };
const TOKENS = { access_token: 'at', refresh_token: 'rt', expires_in: 900 };

describe('sign-in with two factors', () => {
  let ctrl: HttpTestingController;
  let go: jasmine.Spy;
  let f: ComponentFixture<LoginPage>;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter([]), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), providePrimeNG({ theme: { preset: Aura } }), provideI18nTesting()],
    });
    ctrl = TestBed.inject(HttpTestingController);
    go = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    f = TestBed.createComponent(LoginPage);
    await f.whenStable();
    sig('tenant').set('shop');
    sig('email').set('a@shop.pk');
    sig('password').set('secret-word');
  });
  afterEach(() => sessionStorage.clear());

  const sig = (name: string): { (): unknown; set(v: unknown): void } => (f.componentInstance as unknown as Record<string, { (): unknown; set(v: unknown): void }>)[name];
  const submit = async (): Promise<void> => {
    (f.componentInstance as unknown as { submit(): void }).submit();
    await f.whenStable();
  };
  const text = (): string => (f.nativeElement as HTMLElement).textContent ?? '';

  it('asks for the code, keeps the step after a wrong one, then goes home', async () => {
    await submit();
    ctrl.expectOne('/api/v1/auth/login').flush({ mfa_required: true, mfa_token: 'mt', mfa_expires_in: 300, methods: ['totp', 'recovery_code'] });
    await f.whenStable();
    expect(text()).toContain('Enter your code');
    expect(text()).toContain('recovery code');

    sig('code').set('12');
    await submit();
    ctrl.expectNone('/api/v1/auth/mfa/verify');

    sig('code').set('123 456');
    await submit();
    const wrong = ctrl.expectOne('/api/v1/auth/mfa/verify');
    expect(wrong.request.body).toEqual({ mfa_token: 'mt', code: '123456' });
    wrong.flush({ code: 'mfa_code_invalid', title: 'x' }, { status: 401, statusText: 'Unauthorized' });
    await f.whenStable();
    expect(text()).toContain('The code is not correct');
    expect(sig('step')()).toBe('code');

    await submit();
    ctrl.expectOne('/api/v1/auth/mfa/verify').flush(TOKENS);
    ctrl.expectOne('/api/v1/auth/me').flush(ME);
    await f.whenStable();
    expect(go).toHaveBeenCalledWith('/home');
  });

  it('shows the key and the recovery codes when the company wants it set up; an expired sign-in starts again', async () => {
    await submit();
    ctrl.expectOne('/api/v1/auth/login').flush({ mfa_required: true, mfa_token: 'mt', mfa_expires_in: 300, enrollment_required: true });
    await f.whenStable();
    ctrl.expectOne('/api/v1/auth/mfa/setup').flush({ secret: 'ABCDEFGHIJKLMNOP', otpauth_uri: 'otpauth://totp/x', issuer: 'ERP', account: 'a@shop.pk', digits: 6, period: 30, recovery_codes: ['aaaa-bbbb'] });
    await f.whenStable();
    expect(text()).toContain('ABCD EFGH IJKL MNOP');
    expect(text()).toContain('aaaa-bbbb');
    sig('code').set('123456');
    await submit();
    ctrl.expectOne('/api/v1/auth/mfa/verify').flush({ code: 'mfa_token_invalid', title: 'x' }, { status: 401, statusText: 'Unauthorized' });
    await f.whenStable();
    expect(sig('step')()).toBe('password');
    expect(text()).toContain('Sign in again');
  });

  it('checks codes and PINs before sending', () => {
    expect(groupSecret('ABCDEFGHIJ')).toBe('ABCD EFGH IJ');
    expect(cleanCode(' 12 34 56 ')).toBe('123456');
    expect(pinProblem('123', '123')).toBe('account.pinShape');
    expect(pinProblem('1234567', '1234567')).toBe('account.pinShape');
    expect(pinProblem('1234', '1235')).toBe('account.pinDiffers');
    expect(pinProblem('123456', '123456')).toBe('');
  });

  it('asks for the current password, a long new one and the same one twice', () => {
    expect(passwordProblems('', 'short', 'short')).toEqual({ current_password: 'auth.needPassword', password: 'account.passwordShape' });
    expect(passwordProblems('old', 'long-enough-1', 'long-enough-2')).toEqual({ again: 'account.passwordDiffers' });
    expect(passwordProblems('old', 'long-enough-1', 'long-enough-1')).toEqual({});
  });
});
