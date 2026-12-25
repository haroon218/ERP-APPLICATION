/** Modules that cannot work alone (the server refuses them the same way, core.moduleNeeds). */
const NEEDS: Record<string, string> = { restaurant: 'pos', payroll: 'hr' };

/** The modules on after one is switched: on brings what it needs, off takes along what needs it. */
export function switchModule(on: readonly string[], key: string, checked: boolean): string[] {
  const set = new Set(on);
  if (checked) {
    set.add(key);
    if (NEEDS[key]) set.add(NEEDS[key]);
  } else {
    set.delete(key);
    for (const [k, needs] of Object.entries(NEEDS)) if (needs === key) set.delete(k);
  }
  return [...set];
}
