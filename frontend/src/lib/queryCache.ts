import { dehydrate, hydrate, type QueryClient, type DehydratedState } from '@tanstack/react-query';

// Remember the last-seen events, tasks, people, notifications and updates on
// this device, so a reload (or reopening the PWA) paints real content at once
// and refreshes it in the background, instead of showing empty lists.
const KEY = 'milkar.cache.v1';
const MAX_AGE = 3 * 24 * 3600 * 1000;
const KEEP = new Set(['events', 'event', 'tasks', 'members', 'notifications', 'announcements', 'event-expenses', 'summary', 'task', 'comments']);

let owner: string | null = null;
let storedOwner: string | null = null;

export function restoreQueryCache(qc: QueryClient) {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as { owner: string; at: number; state: DehydratedState };
    if (Date.now() - saved.at > MAX_AGE) { localStorage.removeItem(KEY); return; }
    storedOwner = saved.owner;
    hydrate(qc, saved.state);
  } catch { localStorage.removeItem(KEY); }
}

/** Call with the signed-in user's id (or null when signed out). */
export function setCacheOwner(qc: QueryClient, userId: string | null) {
  if (userId === owner) return;
  if (!userId || (storedOwner && storedOwner !== userId)) {
    // Someone else's data must never show: drop it
    qc.clear();
    localStorage.removeItem(KEY);
    storedOwner = null;
  }
  owner = userId;
}

export function persistQueryCache(qc: QueryClient) {
  let timer: number | undefined;
  const save = () => {
    if (!owner) return;
    try {
      const state = dehydrate(qc, {
        shouldDehydrateQuery: (q) => q.state.status === 'success' && KEEP.has(String(q.queryKey[0])),
      });
      localStorage.setItem(KEY, JSON.stringify({ owner, at: Date.now(), state }));
      storedOwner = owner;
    } catch { /* storage full: skip */ }
  };
  qc.getQueryCache().subscribe(() => { window.clearTimeout(timer); timer = window.setTimeout(save, 1500); });
  window.addEventListener('pagehide', save);
}

/** Refetch what's on screen a few seconds after the server says translations are still coming. */
export function refetchWhenTranslated(qc: QueryClient) {
  let timer: number | undefined;
  let rounds = 0; let windowStart = Date.now();
  window.addEventListener('milkar:translations-pending', () => {
    if (Date.now() - windowStart > 60_000) { rounds = 0; windowStart = Date.now(); }
    if (rounds >= 4 || timer) return; // don't loop if a translation keeps failing
    timer = window.setTimeout(() => {
      timer = undefined; rounds += 1;
      qc.invalidateQueries({ refetchType: 'active' });
    }, 4000);
  });
}
