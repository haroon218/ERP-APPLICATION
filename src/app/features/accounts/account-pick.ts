import { Observable, of } from 'rxjs';
import { Account } from './accounts.api';

/** An account as a line of an entry picks it: found by typing its code or any part of its name. */
export type AccountPick = Pick<Account, 'id' | 'code' | 'name'> & { type?: string; is_control?: boolean };

export const accountText = (a: unknown): string => (a as AccountPick).name;
export const accountCode = (a: unknown): string => (a as AccountPick).code;

/** Accounts matching what was typed: a code that starts with it first, then any word of the name. */
export function findAccounts<T extends AccountPick>(all: T[], q: string, limit = 40): T[] {
  const s = q.trim().toLowerCase();
  if (!s) return all.slice(0, limit);
  const byCode = all.filter((a) => a.code.toLowerCase().startsWith(s));
  const byName = all.filter((a) => !byCode.includes(a) && s.split(/\s+/).every((w) => a.name.toLowerCase().includes(w)));
  return [...byCode, ...byName].slice(0, limit);
}

/** Search of a lookup cell over accounts already loaded. */
export const accountSearch = <T extends AccountPick>(all: () => T[]) => (q: string): Observable<T[]> => of(findAccounts(all(), q));
