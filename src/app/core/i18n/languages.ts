/** Languages the app ships. Adding one is a JSON file per scope plus a row here. */
export const LANGUAGES = [
  { id: 'en', label: 'English', dir: 'ltr' },
  { id: 'ur', label: 'اردو', dir: 'rtl' },
  { id: 'ar', label: 'العربية', dir: 'rtl' },
] as const;

export type LangId = (typeof LANGUAGES)[number]['id'];
export const DEFAULT_LANG: LangId = 'en';

export function isLang(v: unknown): v is LangId {
  return LANGUAGES.some((l) => l.id === v);
}

export function dirOf(lang: LangId): 'ltr' | 'rtl' {
  return LANGUAGES.find((l) => l.id === lang)?.dir ?? 'ltr';
}
