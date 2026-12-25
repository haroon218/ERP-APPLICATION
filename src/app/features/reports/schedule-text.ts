import { ReportSchedule } from './reports.api';

export type Every = 'day' | 'week' | 'month' | 'other';
export interface When {
  every: Every;
  /** HH:MM */
  time: string;
  /** 1 Monday … 7 Sunday */
  weekday: string;
  /** Day of the month */
  day: string;
  cron: string;
}

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const two = (s: string | number): string => String(s).padStart(2, '0');

/** Reads the five fields of a schedule back into "every week on Monday at 08:00"; anything else stays as it is. */
export function readCron(cron: string): When {
  const m = /^(\d{1,2}) (\d{1,2}) (\*|\d{1,2}) \* (\*|\d)$/.exec(cron.trim());
  const base: When = { every: 'other', time: '08:00', weekday: '1', day: '1', cron };
  if (!m || (m[3] !== '*' && m[4] !== '*')) return base;
  const time = `${two(m[2])}:${two(m[1])}`;
  if (m[3] !== '*') return { ...base, every: 'month', time, day: m[3] };
  if (m[4] !== '*') return { ...base, every: 'week', time, weekday: m[4] === '0' ? '7' : m[4] };
  return { ...base, every: 'day', time };
}

export function writeCron(w: When): string {
  if (w.every === 'other') return w.cron.trim();
  const [h, m] = w.time.split(':').map(Number);
  return `${m} ${h} ${w.every === 'month' ? w.day : '*'} * ${w.every === 'week' ? w.weekday : '*'}`;
}

/** "Every Monday at 08:00" */
export function whenText(cron: string): string {
  const w = readCron(cron);
  if (w.every === 'day') return `Every day at ${w.time}`;
  if (w.every === 'week') return `Every ${WEEKDAYS[+w.weekday - 1]} at ${w.time}`;
  if (w.every === 'month') return `Day ${w.day} of every month at ${w.time}`;
  return cron;
}

/** Addresses typed with commas, spaces or new lines between them. */
export function readRecipients(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
}

export function scheduleProblem(name: string, recipients: string[], w: When): string | null {
  if (!name.trim()) return 'Give the schedule a name.';
  if (w.every === 'other' ? w.cron.trim().split(/\s+/).length !== 5 : !/^\d{2}:\d{2}/.test(w.time)) return 'Choose when it runs.';
  const bad = recipients.find((r) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r));
  return bad ? `${bad} is not an e-mail address.` : null;
}

/** Whether a schedule reads a period that moves with the calendar; fixed dates send the same figures each time. */
export function movesAlong(s: Pick<ReportSchedule, 'params'>): boolean {
  return !s.params['from'] && !s.params['to'];
}
