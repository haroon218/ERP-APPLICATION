import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ButtonComponent } from './basics';

@Component({
  imports: [ButtonComponent],
  template: `<button erp-button type="button" [disabled]="off()" [loading]="busy()">Go</button>`,
})
class Host {
  off = signal(true);
  busy = signal(false);
}

describe('erp-button', () => {
  it('is disabled by [disabled] and while loading', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const f = TestBed.createComponent(Host);
    const btn = () => f.nativeElement.querySelector('button') as HTMLButtonElement;
    f.detectChanges();
    expect(btn().disabled).toBeTrue();
    f.componentInstance.off.set(false);
    f.detectChanges();
    expect(btn().disabled).toBeFalse();
    f.componentInstance.busy.set(true);
    f.detectChanges();
    expect(btn().disabled).toBeTrue();
  });
});
