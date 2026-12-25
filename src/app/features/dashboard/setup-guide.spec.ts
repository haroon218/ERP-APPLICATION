import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { provideI18nTesting } from '../../core/i18n/i18n.testing';
import { SetupGuideComponent } from './setup-guide';

describe('first steps of a new company', () => {
  let ctrl: HttpTestingController;
  let can: Set<string>;
  const industry = signal('restaurant');

  const render = async (items: { key: string; done: boolean }[]): Promise<ComponentFixture<SetupGuideComponent>> => {
    const f = TestBed.createComponent(SetupGuideComponent);
    await f.whenStable();
    ctrl.expectOne((r) => r.url.endsWith('/company/setup')).flush({ items, done: 0 });
    await f.whenStable();
    return f;
  };
  const text = (f: ComponentFixture<unknown>): string => (f.nativeElement as HTMLElement).textContent ?? '';

  beforeEach(() => {
    localStorage.clear();
    can = new Set(['core.company.view', 'inventory.item.create', 'pos.shift.open', 'sales.quick_sale.post']);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideI18nTesting(),
        { provide: AuthStore, useValue: { can: (p: string) => can.has(p) } },
        { provide: ContextStore, useValue: { companyId: signal('c1'), industry } },
      ],
    });
    ctrl = TestBed.inject(HttpTestingController);
  });

  it('speaks the trade, shows only what this person can do, and leads to the next step', async () => {
    const f = await render([
      { key: 'items', done: true },
      { key: 'till', done: false },
      { key: 'employees', done: false }, // not allowed to
      { key: 'sale', done: false }, // a restaurant sells at the till
    ]);
    expect(text(f)).toContain('Add your menu');
    expect(text(f)).toContain('1 of 2 done');
    expect(text(f)).not.toContain('Add your employees');
    expect(text(f)).not.toContain('Make your first sale');
    expect((f.nativeElement as HTMLElement).querySelector('a[data-step]')?.getAttribute('href')).toBe('/pos');
  });

  it('opens the menu step of a restaurant on a dish, which uses its recipe when it is sold', async () => {
    const f = await render([{ key: 'items', done: false }]);
    expect((f.nativeElement as HTMLElement).querySelector('a[data-step="items"]')?.getAttribute('href')).toBe('/items/new?kind=combo');
  });

  it('is gone when everything is done, or when hidden', async () => {
    let f = await render([{ key: 'items', done: true }]);
    expect(text(f).trim()).toBe('');
    f.destroy();
    f = await render([{ key: 'items', done: false }]);
    (f.nativeElement as HTMLElement).querySelector('button')!.click();
    await f.whenStable();
    expect(text(f).trim()).toBe('');
    expect(localStorage.getItem('erp.setup.hidden.c1')).toBe('1');
  });
});
