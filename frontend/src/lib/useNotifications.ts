import { useCallback, useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { DECISION_TYPES } from './notifMeta';
import { api } from './api';
import type { Notification } from './types';

/** My notifications (optionally only this event's), with mark-read helpers. */
export function useNotifications(eventId?: string) {
  const qc = useQueryClient();
  const { data: notifications = [], refetch } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<Notification[]>('/notifications'),
    refetchInterval: 20000,
  });
  const relevant = eventId ? notifications.filter((n) => !n.eventId || n.eventId === eventId) : notifications;
  const unread = relevant.filter((n) => !n.read);
  const markRead = useMutation({
    mutationFn: (updateId: string) => api.post(`/notifications/${updateId}/read`),
    onSuccess: () => refetch(),
  });
  const markAll = useMutation({
    mutationFn: async () => {
      const ids = unread.map((n) => n.updateId).slice(0, 100);
      try { await api.post('/notifications/read', { ids }); }
      catch { await Promise.all(ids.slice(0, 40).map((id) => api.post(`/notifications/${id}/read`))); }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  return { relevant, unread, markRead, markAll };
}


// ─── Mark as read once seen ──────────────────────────────────────────────────
// A notification counts as seen when at least 60% of it has been on screen
// for 1.2 s while the tab is visible. Seen ids are sent in one batch
// (POST /notifications/read). Decisions (invites, join requests, reviews,
// money approvals) are skipped: they stay unread until someone acts on them.
const SEEN_MS = 1200;
const pendingIds = new Set<string>();
const timers = new Map<string, number>();
let flushTimer: number | undefined;
let observer: IntersectionObserver | null = null;
let onFlush: ((ids: string[]) => void) | null = null;

function flushSoon() {
  window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(() => {
    const ids = [...pendingIds];
    pendingIds.clear();
    if (ids.length) onFlush?.(ids);
  }, 700);
}

function getObserver() {
  if (observer || typeof IntersectionObserver === 'undefined') return observer;
  observer = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const id = (e.target as HTMLElement).dataset.notifId;
      if (!id) continue;
      if (e.isIntersecting && document.visibilityState === 'visible') {
        if (!timers.has(id)) {
          timers.set(id, window.setTimeout(() => {
            timers.delete(id);
            pendingIds.add(id);
            observer?.unobserve(e.target);
            flushSoon();
          }, SEEN_MS));
        }
      } else if (timers.has(id)) {
        window.clearTimeout(timers.get(id));
        timers.delete(id);
      }
    }
  }, { threshold: 0.6 });
  return observer;
}

/** Returns a ref factory: <div ref={seenRef(n)}> marks n read once it has been seen. */
export function useSeenRef() {
  const qc = useQueryClient();
  useEffect(() => {
    onFlush = (ids) => {
      const set = new Set(ids);
      qc.setQueryData<Notification[]>(['notifications'], (list) => list?.map((n) => (set.has(n.updateId) ? { ...n, read: true } : n)));
      api.post('/notifications/read', { ids }).catch(() => {
        // Older backend without the batch route: mark one by one
        ids.forEach((id) => api.post(`/notifications/${id}/read`).catch(() => {}));
      });
    };
  }, [qc]);
  return useCallback((n: Notification) => (el: HTMLElement | null) => {
    if (!el || n.read || DECISION_TYPES.has(n.type)) return;
    el.dataset.notifId = n.updateId;
    getObserver()?.observe(el);
  }, []);
}

/**
 * Ids that were unread at some point while this list was open, so a
 * notification marked read on sight doesn't vanish from an "Unread" view
 * while the person is still looking at it.
 */
export function useKeptUnread(unread: Notification[]) {
  const ids = unread.map((n) => n.updateId).join(',');
  const [kept, setKept] = useState<Set<string>>(() => new Set(unread.map((n) => n.updateId)));
  const [lastIds, setLastIds] = useState(ids);
  if (ids !== lastIds) {
    setLastIds(ids);
    setKept((k) => new Set([...k, ...unread.map((n) => n.updateId)]));
  }
  return kept;
}
