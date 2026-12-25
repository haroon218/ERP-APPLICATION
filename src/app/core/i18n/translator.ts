import { Signal, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslocoService } from '@jsverse/transloco';
import { filter, merge } from 'rxjs';

/** Values put into a translation's {{ placeholders }}. */
export type TranslateParams = Record<string, unknown>;

/** Translates a key, e.g. t('sales.quick.title') or t('common.cancel', { n: 2 }). */
export type Translate = (key: string, params?: TranslateParams) => string;

/**
 * For text built in TypeScript (grid headers, validation messages, toasts). Loads the feature's
 * lazy scope (public/i18n/<scope>/<lang>.json) and changes whenever the language or the scope's
 * translation arrives, so a `computed` that reads it re-runs. Templates use the transloco pipe.
 * Call in an injection context.
 */
export function translator(scope?: string): Signal<Translate> {
  const svc = inject(TranslocoService);
  // Any translation arriving (the scope, or the root file of a newly chosen language) re-runs readers.
  const loaded = toSignal(merge(scope ? svc.selectTranslation(scope) : svc.langChanges$, svc.events$.pipe(filter((e) => e.type === 'translationLoadSuccess'))), {
    initialValue: null,
  });
  return computed(() => {
    loaded();
    return (key: string, params?: TranslateParams) => {
      const text = svc.translate(key, params);
      // Until the scope's file is here the answer is the key itself: show nothing instead of it.
      if (text === key && scope && !Object.keys(svc.getTranslation(`${scope}/${svc.getActiveLang()}`) ?? {}).length) return '';
      return text;
    };
  });
}
