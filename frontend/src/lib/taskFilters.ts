import type { Task, TaskStatus, Priority, ProofType } from './types';

export type TimingFilter = 'late' | 'due_today' | 'due_24h' | 'no_deadline';
export type PeopleFilter = 'claimed_by_me' | 'posted_by_me' | 'unclaimed' | 'spots_open';
export type SortKey = 'smart' | 'deadline' | 'newest' | 'priority';

export interface TaskFilterState {
  q: string;
  statuses: TaskStatus[];
  priorities: Priority[];
  timing: TimingFilter[];
  people: PeopleFilter[];
  proof: ProofType[];
  followUpOnly: boolean;
  sort: SortKey;
}

export const EMPTY_FILTERS: TaskFilterState = {
  q: '', statuses: [], priorities: [], timing: [], people: [], proof: [], followUpOnly: false, sort: 'smart',
};

export const activeFilterCount = (f: TaskFilterState) =>
  (f.q.trim() ? 1 : 0) + f.statuses.length + f.priorities.length + f.timing.length + f.people.length + f.proof.length + (f.followUpOnly ? 1 : 0);

const DONE: TaskStatus[] = ['done', 'approved'];
export const isLate = (t: Task) => !!t.deadline && new Date(t.deadline).getTime() < Date.now() && !DONE.includes(t.status);

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

/** Within a group: OR. Across groups: AND. */
export function applyTaskFilters(tasks: Task[], f: TaskFilterState, ctx: { userId?: string; text: (t: Task) => string }) {
  const q = f.q.trim().toLowerCase();
  const now = Date.now();
  const out = tasks.filter((t) => {
    if (q && !`${ctx.text(t)} ${t.title} ${t.description || ''} ${t.location || ''}`.toLowerCase().includes(q)) return false;
    if (f.statuses.length && !f.statuses.includes(t.status)) return false;
    if (f.priorities.length && !f.priorities.includes(t.priority)) return false;
    if (f.proof.length && !f.proof.includes(t.proofType)) return false;
    if (f.followUpOnly && !t.isFollowUp) return false;
    if (f.timing.length) {
      const d = t.deadline ? new Date(t.deadline) : null;
      const hit = f.timing.some((k) =>
        k === 'late' ? isLate(t)
        : k === 'no_deadline' ? !d
        : k === 'due_today' ? !!d && sameDay(d, new Date()) && !DONE.includes(t.status)
        : !!d && d.getTime() >= now && d.getTime() - now <= 24 * 3600 * 1000 && !DONE.includes(t.status));
      if (!hit) return false;
    }
    if (f.people.length) {
      const hit = f.people.some((k) =>
        k === 'claimed_by_me' ? !!ctx.userId && (t.claimedBy || []).includes(ctx.userId)
        : k === 'posted_by_me' ? t.createdBy === ctx.userId
        : k === 'unclaimed' ? (t.claimedCount || 0) === 0 && !DONE.includes(t.status)
        : (t.claimedCount || 0) < t.peopleNeeded && !DONE.includes(t.status));
      if (!hit) return false;
    }
    return true;
  });

  const byDeadline = (a: Task, b: Task) =>
    (a.deadline ? new Date(a.deadline).getTime() : Infinity) - (b.deadline ? new Date(b.deadline).getTime() : Infinity);
  const sorters: Record<SortKey, (a: Task, b: Task) => number> = {
    smart: (a, b) => (isLate(a) ? 0 : 1) - (isLate(b) ? 0 : 1) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || byDeadline(a, b),
    deadline: byDeadline,
    newest: (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    priority: (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || byDeadline(a, b),
  };
  return out.sort(sorters[f.sort]);
}
