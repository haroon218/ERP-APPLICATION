import { DOCUMENT, Injectable, computed, inject, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { Observable, catchError, map, of } from 'rxjs';
import { DEFAULT_LANG, LangId, dirOf, isLang } from './languages';

const KEY = 'erp.lang';

/** The user's language: Transloco's active language, <html lang> and <html dir>, kept across visits. */
@Injectable({ providedIn: 'root' })
export class LanguageService {
  private readonly transloco = inject(TranslocoService);
  private readonly doc = inject(DOCUMENT);
  private readonly current = signal<LangId>(DEFAULT_LANG);

  readonly lang = this.current.asReadonly();
  readonly dir = computed(() => dirOf(this.current()));
  readonly rtl = computed(() => this.dir() === 'rtl');

  /** Applies the saved language and loads its root translation. */
  init(): Observable<void> {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(KEY);
    } catch {
      // Storage blocked: English.
    }
    const lang = isLang(saved) ? saved : DEFAULT_LANG;
    this.apply(lang);
    return this.transloco.load(lang).pipe(
      map(() => undefined),
      catchError(() => of(undefined)),
    );
  }

  use(lang: LangId): void {
    this.apply(lang);
    try {
      localStorage.setItem(KEY, lang);
    } catch {
      // Storage blocked: the choice lasts for this visit.
    }
  }

  private apply(lang: LangId): void {
    this.current.set(lang);
    this.transloco.setActiveLang(lang);
    const html = this.doc.documentElement;
    html.lang = lang;
    html.dir = dirOf(lang);
  }
}
