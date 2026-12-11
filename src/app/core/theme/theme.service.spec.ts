import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ContextStore } from '../context/context.store';
import { ThemeService } from './theme.service';

/** Light/dark mode (saved in localStorage, else the OS preference) and the company brand colour. */
describe('ThemeService', () => {
  const company = signal<{ brand_color?: string | null } | null>(null);
  const root = (): HTMLElement => document.documentElement;

  function make(): ThemeService {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: ContextStore, useValue: { company } }],
    });
    const svc = TestBed.inject(ThemeService);
    TestBed.tick();
    return svc;
  }

  function prefersDark(dark: boolean): void {
    spyOn(window, 'matchMedia').and.returnValue({ matches: dark } as MediaQueryList);
  }

  beforeEach(() => {
    localStorage.clear();
    company.set(null);
    root().classList.remove('dark');
    for (const p of ['--brand-500', '--brand-600', '--brand-50']) root().style.removeProperty(p);
  });

  afterEach(() => {
    root().classList.remove('dark');
    for (const p of ['--brand-500', '--brand-600', '--brand-50']) root().style.removeProperty(p);
    localStorage.clear();
  });

  it('starts in the saved mode, whatever the OS prefers', () => {
    localStorage.setItem('erp.theme', 'dark');
    prefersDark(false);
    const svc = make();
    expect(svc.mode()).toBe('dark');
    expect(root().classList.contains('dark')).toBeTrue();
  });

  it('follows the OS preference when nothing is saved', () => {
    prefersDark(true);
    expect(make().mode()).toBe('dark');
  });

  it('is light when nothing is saved and the OS prefers light', () => {
    prefersDark(false);
    const svc = make();
    expect(svc.mode()).toBe('light');
    expect(root().classList.contains('dark')).toBeFalse();
  });

  it('ignores a saved value that is not a mode', () => {
    localStorage.setItem('erp.theme', 'purple');
    prefersDark(false);
    expect(make().mode()).toBe('light');
  });

  it('toggle switches the class on <html> and remembers the choice', () => {
    prefersDark(false);
    const svc = make();
    svc.toggle();
    TestBed.tick();
    expect(svc.mode()).toBe('dark');
    expect(root().classList.contains('dark')).toBeTrue();
    expect(localStorage.getItem('erp.theme')).toBe('dark');

    svc.toggle();
    TestBed.tick();
    expect(svc.mode()).toBe('light');
    expect(root().classList.contains('dark')).toBeFalse();
    expect(localStorage.getItem('erp.theme')).toBe('light');
  });

  it('applyBrand sets the brand tokens for a hex colour', () => {
    prefersDark(false);
    const svc = make();
    svc.applyBrand('#1F6FEB');
    expect(root().style.getPropertyValue('--brand-500').trim().toLowerCase()).toBe('#1f6feb');
    expect(root().style.getPropertyValue('--brand-600')).toContain('color-mix');
    expect(root().style.getPropertyValue('--brand-50')).toContain('color-mix');
  });

  it('applyBrand with null or a bad value restores the default tokens', () => {
    prefersDark(false);
    const svc = make();
    svc.applyBrand('#1F6FEB');
    svc.applyBrand(null);
    expect(root().style.getPropertyValue('--brand-500')).toBe('');
    svc.applyBrand('#1F6FEB');
    svc.applyBrand('blue');
    expect(root().style.getPropertyValue('--brand-500')).toBe('');
    expect(root().style.getPropertyValue('--brand-600')).toBe('');
    expect(root().style.getPropertyValue('--brand-50')).toBe('');
  });

  it('follows the brand colour of the company the user works in', () => {
    prefersDark(false);
    make();
    company.set({ brand_color: '#AA3300' });
    TestBed.tick();
    expect(root().style.getPropertyValue('--brand-500').trim().toLowerCase()).toBe('#aa3300');
    company.set({ brand_color: null });
    TestBed.tick();
    expect(root().style.getPropertyValue('--brand-500')).toBe('');
  });
});
