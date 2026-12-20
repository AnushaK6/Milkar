import { useState } from 'react';
import { X, Bell, CheckCheck, UserPlus, UserMinus, Mail, ClipboardCheck, Wallet, PartyPopper, AlarmClock } from 'lucide-react';
import { useNotifications } from '../lib/useNotifications';
import type { Notification } from '../lib/types';
import { formatDistanceToNow } from 'date-fns';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../contexts/LanguageContext';

interface Props {
  eventId?: string;
  onClose: () => void;
}

const iconFor = (type: string) => {
  if (/INVITE/.test(type)) return Mail;
  if (/JOIN|PROMOTED/.test(type)) return UserPlus;
  if (/REMOVED|LEFT/.test(type)) return UserMinus;
  if (/EXPENSE|SETTLE/.test(type)) return Wallet;
  if (/ENDED/.test(type)) return PartyPopper;
  if (/DEADLINE|REMINDER|LATE|OVERDUE/.test(type)) return AlarmClock;
  if (/TASK|REVIEW|DONE|CLAIM/.test(type)) return ClipboardCheck;
  return Bell;
};

/** The list itself: used in the slide-over drawer and beside announcements. */
export function NotificationList({ eventId, onNavigate, compact = false, limit }: { eventId?: string; onNavigate?: () => void; compact?: boolean; limit?: number }) {
  const [showRead, setShowRead] = useState(true);
  const navigate = useNavigate();
  const { pick } = useLanguage();
  const { relevant, unread, markRead, markAll } = useNotifications(eventId);
  const visible = (showRead ? relevant : unread).slice(0, limit ?? 200);

  const go = (n: Notification) => {
    if (!n.read) markRead.mutate(n.updateId);
    const taskId = n.metadata?.taskId as string | undefined;
    const ev = n.eventId || eventId;
    const to =
      n.type === 'EVENT_ENDED' && ev ? `/events/${ev}/summary`
      : taskId ? `/tasks/${taskId}`
      : /JOIN_REQUEST|MEMBER_LEFT|MEMBER_REMOVED|INVITE_ACCEPTED|INVITE_DECLINED/.test(n.type) && ev ? `/events/${ev}/people`
      : /EXPENSE|SETTLE/.test(n.type) && ev ? `/events/${ev}/money`
      : /EVENT_INVITE|JOIN_APPROVED|PROMOTED/.test(n.type) && ev ? `/events/${ev}`
      : null;
    if (to) { onNavigate?.(); navigate(to); }
  };

  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <button onClick={() => setShowRead(!showRead)}
          className={`text-xs rounded-full px-3 py-1 ${!showRead ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600'}`}>
          {showRead ? 'Unread only' : 'Show all'}
        </button>
        {unread.length > 0 && (
          <button onClick={() => markAll.mutate()} disabled={markAll.isPending}
            className="text-xs text-indigo-600 font-medium flex items-center gap-1 ml-auto"><CheckCheck size={14} /> Mark all read</button>
        )}
      </div>
      <div className="space-y-2">
        {visible.length === 0 && <div className="text-center py-8 text-gray-400 text-sm">{showRead ? 'Nothing here yet' : "You're all caught up"}</div>}
        {visible.map((n) => {
          const Icon = iconFor(n.type);
          return (
            <button key={n.updateId} onClick={() => go(n)}
              className={`w-full text-left rounded-xl ${compact ? 'p-2.5' : 'p-3'} border flex items-start gap-2.5 transition hover:shadow-sm ${
                !n.read ? 'border-indigo-200 bg-indigo-50' : 'border-gray-100 bg-white'}`}>
              <span className={`mt-0.5 w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${!n.read ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-400'}`}><Icon size={14} /></span>
              <span className="min-w-0">
                <span className={`block text-sm ${!n.read ? 'font-medium text-gray-900' : 'text-gray-600'}`}>
                  {pick(n.message || n.text, n.displayMessage).text}
                </span>
                <span className="block text-xs text-gray-400 mt-0.5">{formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Slide-over panel for system + activity notifications so reminders, approvals,
// reviews and escalations surface without hunting for the Updates tab.
export function NotificationDrawer({ eventId, onClose }: Props) {
  const { unread } = useNotifications(eventId);
  return (
    <div className="fixed inset-0 z-40 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative w-full max-w-sm h-full bg-white shadow-xl flex flex-col animate-fade-up" onClick={(e) => e.stopPropagation()}>
        <div className="px-4 py-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <h2 className="font-semibold flex items-center gap-2"><Bell size={16} className="text-indigo-600" /> Notifications</h2>
            <p className="text-xs text-gray-400">{unread.length} unread</p>
          </div>
          <button onClick={onClose} className="p-1" aria-label="Close"><X size={20} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <NotificationList eventId={eventId} onNavigate={onClose} />
        </div>
      </div>
    </div>
  );
}
