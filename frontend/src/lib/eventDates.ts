import { differenceInCalendarDays, startOfDay } from 'date-fns';
import type { Event } from './types';

/** "2026-12-24" (or an ISO time) → local midnight that day */
export const parseDay = (s?: string) => {
  const m = (s || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
};

/** First and last day an event runs (one-day events: both the same) */
export const eventSpan = (ev: Event) => {
  const start = parseDay(ev.startDate || ev.date);
  if (!start) return null;
  const end = parseDay(ev.endDate);
  return { start, end: end && end >= start ? end : start };
};

/** "Today", "Tomorrow", "In 5 days", "On now" — or null for past / undated */
export function whenLabel(ev: Event, today = startOfDay(new Date())): string | null {
  const s = eventSpan(ev);
  if (!s || s.end < today) return null;
  if (s.start <= today) return s.start.getTime() === today.getTime() ? 'Today' : 'On now';
  const d = differenceInCalendarDays(s.start, today);
  return d === 1 ? 'Tomorrow' : `In ${d} days`;
}
