import { HttpClient, HttpContext } from '@angular/common/http';
import { EnvironmentProviders, Injectable, Provider, inject, isDevMode, provideAppInitializer } from '@angular/core';
import { Translation, TranslocoLoader, provideTransloco } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { SILENT_ERRORS } from '../http/api-client';
import { LanguageService } from './language.service';
import { DEFAULT_LANG, LANGUAGES } from './languages';

export * from './languages';

/**
 * Loads /i18n/<lang>.json for the root and /i18n/<scope>/<lang>.json for a feature scope
 * (Transloco asks for "pos/ur"). Failures are silent: missing keys fall back to English.
 */
@Injectable({ providedIn: 'root' })
export class I18nLoader implements TranslocoLoader {
  private readonly http = inject(HttpClient);

  getTranslation(path: string) {
    return this.http.get<Translation>(`/i18n/${path}.json`, { context: new HttpContext().set(SILENT_ERRORS, true) });
  }
}

/** Transloco for the app: English default, Urdu and Arabic, lazy scopes per feature. */
export function provideI18n(): (Provider | EnvironmentProviders)[] {
  return [
    provideTransloco({
      config: {
        availableLangs: LANGUAGES.map((l) => l.id),
        defaultLang: DEFAULT_LANG,
        fallbackLang: DEFAULT_LANG,
        reRenderOnLangChange: true,
        prodMode: !isDevMode(),
        missingHandler: { useFallbackTranslation: true, logMissingKey: isDevMode() },
      },
      loader: I18nLoader,
    }),
    // The saved language and its direction are applied before the first screen renders.
    provideAppInitializer(() => firstValueFrom(inject(LanguageService).init())),
  ];
}
