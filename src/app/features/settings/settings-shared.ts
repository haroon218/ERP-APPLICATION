import { Translate } from '../../core/i18n/translator';

/** Field problem codes as text in the current language (`settings.err.<code>`). */
export function problemText(problems: Record<string, string>, t: Translate): Record<string, string> {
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

/** Styles of a record form made of form sections (company, branch, warehouse, user). */
export const RECORD_FORM_STYLES = `
  .readonly {
    display: block;
    padding-block: 7px;
    font-weight: 600;
  }
  .switch {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    font-weight: 550;
  }
`;
