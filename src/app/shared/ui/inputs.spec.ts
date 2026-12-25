import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DecimalInputComponent } from './inputs';

describe('DecimalInputComponent', () => {
  it('selects the whole amount on focus, so typing replaces it', async () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const f = TestBed.createComponent(DecimalInputComponent);
    f.componentRef.setInput('value', '9000');
    document.body.appendChild(f.nativeElement);
    f.detectChanges();
    const el = (f.nativeElement as HTMLElement).querySelector('input')!;
    expect(el.value).toBe('9,000');
    el.focus();
    el.dispatchEvent(new Event('focus'));
    await Promise.resolve();
    f.detectChanges();
    expect([el.value, el.selectionStart, el.selectionEnd]).toEqual(['9000', 0, 4]);
  });
});
