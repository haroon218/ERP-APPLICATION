import { Translate } from '../../core/i18n/translator';
import { FieldProblems } from './settings.api';

/** Field problem codes as text in the current language (`settings.err.<code>`). */
export function problemText(problems: FieldProblems, t: Translate): Record<string, string> {
  return Object.fromEntries(Object.entries(problems).map(([field, code]) => [field, t(`settings.err.${code}`)]));
}

/** Styles shared by the settings forms (each form imports them as its styles). */
export const SETTINGS_FORM_STYLES = `
  form {
    max-width: 880px;
  }
  .check {
    display: inline-flex;
    gap: var(--sp-2);
    align-items: center;
    margin-top: var(--sp-4);
  }
  .readonly {
    display: block;
    padding-block: var(--sp-2);
    font-weight: 600;
  }
`;
