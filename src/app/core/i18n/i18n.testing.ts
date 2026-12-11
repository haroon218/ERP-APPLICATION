import { EnvironmentProviders, importProvidersFrom } from '@angular/core';
import { TranslocoTestingModule } from '@jsverse/transloco';
import en from '../../../../public/i18n/en.json';
import creditEn from '../../../../public/i18n/credit/en.json';
import posEn from '../../../../public/i18n/pos/en.json';
import purchaseEn from '../../../../public/i18n/purchase/en.json';
import salesEn from '../../../../public/i18n/sales/en.json';
import settingsEn from '../../../../public/i18n/settings/en.json';

/**
 * Transloco for specs: the real English files, loaded synchronously, so screens render the same
 * text as in the app and no /i18n request reaches HttpTestingController. Test-only (excluded from
 * the app build by tsconfig.app.json).
 */
export function provideI18nTesting(): EnvironmentProviders {
  return importProvidersFrom(
    TranslocoTestingModule.forRoot({
      langs: {
        en,
        'credit/en': creditEn,
        'pos/en': posEn,
        'purchase/en': purchaseEn,
        'sales/en': salesEn,
        'settings/en': settingsEn,
      },
      translocoConfig: { availableLangs: ['en', 'ur', 'ar'], defaultLang: 'en', missingHandler: { logMissingKey: false } },
      preloadLangs: true,
    }),
  );
}
