/** Keeps a phone number or code in its written order inside right-to-left text (spaces would reorder the groups). */
export function ltr(v: string | null | undefined): string {
  return v ? `\u2066${v}\u2069` : '';
}
