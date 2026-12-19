import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { X, Bell } from 'lucide-react';
import { api } from '../lib/api';
import type { Notification } from '../lib/types';
import { formatDistanceToNow } from 'date-fns';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../contexts/LanguageContext';

interface Props {
  eventId?: string;
  onClose: () => void;
}

// Slide-over panel for system + activity notifications so reminders, approvals,
// reviews and escalations surface without hunting for the Updates tab.
export function NotificationDrawer({ eventId, onClose }: Props) {
  const [showRead, setShowRead] = useState(true);
  const navigate = useNavigate();
  const { pick } = useLanguage();

  const { data: notifications = [], refetch } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<Notification[]>('/notifications'),
    refetchInterval: 20000,
  });

  const readMutation = useMutation({
    mutationFn: (updateId: string) => api.post(`/notifications/${updateId}/read`),
    onSuccess: () => refetch(),
  });

  const relevant = eventId
    ? notifications.filter((n) => !n.eventId || n.eventId === eventId)
    : notifications;
  const unread = relevant.filter((n) => !n.read);
  const visible = showRead ? relevant : unread;

  return (
    <div className="fixed inset-0 z-40 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div
        className="relative w-full max-w-sm h-full bg-white shadow-xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <h2 className="font-semibold flex items-center gap-2"><Bell size={16} className="text-indigo-600" /> Notifications</h2>
            <p className="text-xs text-gray-400">{unread.length} unread</p>
          </div>
          <button onClick={onClose} className="p-1"><X size={20} /></button>
        </div>

        <div className="px-4 py-2 border-b border-gray-100 flex gap-2">
          <button
            onClick={() => setShowRead(!showRead)}
            className={`text-xs rounded-full px-3 py-1 ${!showRead ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600'}`}
          >
            {showRead ? 'Show unread only' : 'Show all'}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {visible.length === 0 && (
            <div className="text-center py-12 text-gray-400 text-sm">Nothing here yet</div>
          )}
          {visible.map((n) => (
            <button
              key={n.updateId}
              onClick={() => {
                if (!n.read) readMutation.mutate(n.updateId);
                const taskId = n.metadata?.taskId as string | undefined;
                if (n.type === 'EVENT_ENDED' && n.eventId) { onClose(); navigate(`/events/${n.eventId}/summary`); }
                else if (taskId) { onClose(); navigate(`/tasks/${taskId}`); }
              }}
              className={`w-full text-left rounded-xl p-3 border ${
                !n.read ? 'border-indigo-200 bg-indigo-50' : 'border-gray-100 bg-white'
              }`}
            >
              <p className={`text-sm ${!n.read ? 'font-medium text-gray-900' : 'text-gray-600'}`}>
                {pick(n.message || n.text, n.displayMessage).text}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                {n.type.replace(/_/g, ' ').toLowerCase()} · {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
              </p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
