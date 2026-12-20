import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { ArrowLeft, CheckCheck, Zap, Inbox as InboxIcon, ChevronRight } from 'lucide-react';
import { api } from '../lib/api';
import { useNotifications, useSeenRef, useKeptUnread } from '../lib/useNotifications';
import { iconFor, notifTarget, ACTION_TYPES } from '../lib/notifMeta';
import { themeOf } from '../lib/themes';
import { useLanguage } from '../contexts/LanguageContext';
import type { Event, Notification } from '../lib/types';

type Filter = 'action' | 'unread' | 'all';

/**
 * Everything you should know about, across every event you're in: invites,
 * requests to approve, tasks to review or fix, money to settle, reminders.
 * Grouped by event, newest first.
 */
export function InboxScreen() {
  const navigate = useNavigate();
  const { pick } = useLanguage();
  const { relevant, unread, markRead, markAll } = useNotifications();
  const seenRef = useSeenRef();
  const kept = useKeptUnread(unread);
  const { data: events = [] } = useQuery({ queryKey: ['events'], queryFn: () => api.get<Event[]>('/events') });
  const evById = Object.fromEntries(events.map((e) => [e.eventId, e]));
  const actionable = relevant.filter((n) => ACTION_TYPES.has(n.type) && !n.read);
  const [filter, setFilter] = useState<Filter>(actionable.length ? 'action' : 'unread');

  const list = filter === 'action' ? actionable : filter === 'unread' ? relevant.filter((n) => !n.read || kept.has(n.updateId)) : relevant;
  const groups = new Map<string, Notification[]>();
  for (const n of list) {
    const k = n.eventId || '_';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(n);
  }

  const open = (n: Notification) => {
    if (!n.read) markRead.mutate(n.updateId);
    const to = notifTarget(n);
    if (to) navigate(to);
  };

  const chips: Array<{ k: Filter; label: string; count: number }> = [
    { k: 'action', label: 'Needs you', count: actionable.length },
    { k: 'unread', label: 'Unread', count: unread.length },
    { k: 'all', label: 'Everything', count: relevant.length },
  ];

  return (
    <div className="min-h-screen pb-12">
      <div className="festive-header px-4 pt-10 pb-6">
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/')} className="p-2 glass-chip" aria-label="Back"><ArrowLeft size={18} /></button>
            <h1 className="text-lg font-bold flex-1">All updates</h1>
            {unread.length > 0 && (
              <button onClick={() => markAll.mutate()} disabled={markAll.isPending} className="glass-chip px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5">
                <CheckCheck size={13} /> Mark all read
              </button>
            )}
          </div>
          <p className="text-white/80 text-sm mt-2">From every event you're part of</p>
          <div className="flex gap-2 mt-4 overflow-x-auto no-scrollbar">
            {chips.map((c) => (
              <button key={c.k} onClick={() => setFilter(c.k)}
                className={`flex-shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold flex items-center gap-1.5 transition ${filter === c.k ? 'bg-white text-indigo-700 shadow' : 'bg-white/15 text-white hover:bg-white/25'}`}>
                {c.k === 'action' && <Zap size={13} />}{c.label}
                <span className={`text-[11px] rounded-full px-1.5 ${filter === c.k ? 'bg-indigo-100' : 'bg-white/20'}`}>{c.count}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="px-4 py-5 max-w-2xl mx-auto space-y-5">
        {list.length === 0 && (
          <div className="card text-center py-12 px-6">
            <InboxIcon className="mx-auto text-gray-300" size={40} />
            <p className="font-semibold text-gray-700 mt-3">{filter === 'action' ? 'Nothing needs you right now' : "You're all caught up"}</p>
            <p className="text-sm text-gray-500 mt-1">New invites, approvals, reviews and reminders will show up here.</p>
          </div>
        )}

        {[...groups.entries()].map(([evId, items]) => {
          const ev = evById[evId];
          const th = themeOf(ev?.theme);
          return (
            <section key={evId}>
              <button onClick={() => ev && navigate(`/events/${evId}`)} disabled={!ev}
                className="w-full flex items-center gap-2 mb-2 px-1 text-left group">
                <span className="w-7 h-7 rounded-lg flex items-center justify-center text-sm" style={{ background: th.gradient }}>{th.emoji}</span>
                <span className="font-bold text-gray-900 flex-1 truncate">{ev?.name || (evId === '_' ? 'Milkar' : (items.find((n) => n.metadata?.eventName)?.metadata?.eventName as string | undefined) || 'An event you left')}</span>
                {ev && <ChevronRight size={16} className="text-gray-300 group-hover:text-gray-500" />}
              </button>
              <div className="card divide-y divide-gray-50 overflow-hidden">
                {items.map((n) => {
                  const Icon = iconFor(n.type);
                  const act = ACTION_TYPES.has(n.type) && !n.read;
                  return (
                    <button key={n.updateId} ref={seenRef(n)} onClick={() => open(n)}
                      className={`w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-gray-50 transition ${!n.read ? 'bg-indigo-50/40' : ''}`}>
                      <span className={`mt-0.5 w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${act ? 'bg-amber-400 text-amber-950' : !n.read ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-400'}`}><Icon size={15} /></span>
                      <span className="flex-1 min-w-0">
                        <span className={`block text-sm ${!n.read ? 'font-medium text-gray-900' : 'text-gray-600'}`}>{pick(n.message || n.text, n.displayMessage).text}</span>
                        <span className="block text-xs text-gray-400 mt-0.5">{formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}{act ? ' · needs you' : ''}</span>
                      </span>
                      {!n.read && <span className="w-2 h-2 rounded-full bg-indigo-500 mt-2" />}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
