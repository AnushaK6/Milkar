import { useQuery, useMutation } from '@tanstack/react-query';
import { useParams, useNavigate } from 'react-router-dom';
import { Bell, Pin, Trash2, ArrowLeft, Pencil } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { Notification, Event } from '../lib/types';
import { formatDistanceToNow } from 'date-fns';
import { BottomNav } from '../components/BottomNav';
import toast from 'react-hot-toast';
import { useState } from 'react';

export function UpdatesScreen() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [tab, setTab] = useState<'notifications' | 'announcements'>('announcements');
  const [newAnnouncement, setNewAnnouncement] = useState('');
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  const { data: event } = useQuery({
    queryKey: ['event', eventId],
    queryFn: () => api.get<Event>(`/events/${eventId}`),
  });

  const { data: notifications = [], refetch: refetchNotifs } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<Notification[]>('/notifications'),
    refetchInterval: 20000,
  });

  const { data: announcements = [], refetch: refetchAnn } = useQuery({
    queryKey: ['announcements', eventId],
    queryFn: () => api.get<Notification[]>(`/events/${eventId}/announcements`),
  });

  const readMutation = useMutation({
    mutationFn: (updateId: string) => api.post(`/notifications/${updateId}/read`),
    onSuccess: () => refetchNotifs(),
  });

  const announceMutation = useMutation({
    mutationFn: () => api.post(`/events/${eventId}/announcements`, { text: newAnnouncement }),
    onSuccess: () => { setNewAnnouncement(''); refetchAnn(); toast.success('Announcement posted'); },
    onError: (e: Error) => toast.error(e.message),
  });

  const pinMutation = useMutation({
    mutationFn: (updateId: string) => api.post(`/events/${eventId}/announcements/${updateId}/pin`),
    onSuccess: () => refetchAnn(),
  });

  const deleteMutation = useMutation({
    mutationFn: (updateId: string) => api.delete(`/events/${eventId}/announcements/${updateId}`),
    onSuccess: () => refetchAnn(),
  });

  const annEditMutation = useMutation({
    mutationFn: ({ updateId, text }: { updateId: string; text: string }) =>
      api.put(`/events/${eventId}/announcements/${updateId}`, { text }),
    onSuccess: () => { setEditingAnnId(null); setEditText(''); refetchAnn(); toast.success('Announcement updated'); },
    onError: (e: Error) => toast.error(e.message),
  });

  const isAdmin = event?.role === 'creator' || event?.role === 'admin';
  const eventNotifs = notifications.filter((n) => n.eventId === eventId);
  const unread = eventNotifs.filter((n) => !n.read).length;

  return (
    <div className="min-h-screen bg-gray-50 pb-20">
      <div className="bg-indigo-600 text-white px-4 pt-12 pb-4">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(`/events/${eventId}`)}><ArrowLeft size={20} /></button>
          <h1 className="text-lg font-bold">Updates</h1>
        </div>
      </div>

      <div className="bg-white border-b border-gray-200">
        <div className="flex">
          {(['announcements', 'notifications'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`flex-1 py-3 text-sm font-medium border-b-2 capitalize ${tab === t ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500'}`}
            >
              {t}
              {t === 'notifications' && unread > 0 && (
                <span className="ml-1.5 bg-red-500 text-white text-xs rounded-full px-1.5">{unread}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="px-4 py-4 space-y-3">
        {tab === 'announcements' && (
          <>
            {/* Post announcement */}
            <div className="bg-white rounded-xl p-4">
              <textarea
                className="input resize-none h-16 mb-2"
                placeholder="Post an announcement..."
                value={newAnnouncement}
                onChange={(e) => setNewAnnouncement(e.target.value)}
              />
              <button
                onClick={() => newAnnouncement.trim() && announceMutation.mutate()}
                className="btn-primary w-full"
              >
                Post
              </button>
            </div>

            {announcements.map((ann) => {
              const mine = ann.userId === user?.userId;
              const canModerate = isAdmin || mine;
              return (
              <div key={ann.updateId} className={`bg-white rounded-xl p-4 ${ann.pinned ? 'border-l-4 border-indigo-500' : ''}`}>
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      {ann.pinned && <Pin size={12} className="text-indigo-500" />}
                      <span className="text-sm font-medium text-gray-700">{ann.userName}</span>
                      <span className="text-xs text-gray-400">{formatDistanceToNow(new Date(ann.createdAt), { addSuffix: true })}</span>
                    </div>
                    {editingAnnId === ann.updateId ? (
                      <div className="space-y-2">
                        <textarea
                          className="input resize-none h-16"
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                        />
                        <div className="flex gap-2">
                          <button
                            onClick={() => annEditMutation.mutate({ updateId: ann.updateId, text: editText })}
                            disabled={annEditMutation.isPending || !editText.trim()}
                            className="bg-indigo-600 text-white text-xs px-3 py-1.5 rounded-lg"
                          >
                            Save
                          </button>
                          <button onClick={() => { setEditingAnnId(null); setEditText(''); }} className="border border-gray-200 text-gray-600 text-xs px-3 py-1.5 rounded-lg">
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-gray-800">{ann.text}</p>
                    )}
                  </div>
                  {canModerate && (
                    <div className="flex gap-1 ml-2">
                      {mine && (
                        <button onClick={() => { setEditingAnnId(ann.updateId); setEditText(ann.text || ''); }} className="p-1.5 hover:bg-gray-100 rounded">
                          <Pencil size={14} className="text-gray-400" />
                        </button>
                      )}
                      {isAdmin && (
                        <button onClick={() => pinMutation.mutate(ann.updateId)} className="p-1.5 hover:bg-gray-100 rounded">
                          <Pin size={14} className={ann.pinned ? 'text-indigo-500' : 'text-gray-400'} />
                        </button>
                      )}
                      <button onClick={() => deleteMutation.mutate(ann.updateId)} className="p-1.5 hover:bg-red-50 rounded">
                        <Trash2 size={14} className="text-red-400" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
              );
            })}

            {announcements.length === 0 && (
              <div className="text-center py-8 text-gray-400">No announcements yet</div>
            )}
          </>
        )}

        {tab === 'notifications' && (
          <>
            {eventNotifs.map((n) => (
              <button
                key={n.updateId}
                onClick={() => { if (!n.read) readMutation.mutate(n.updateId); }}
                className={`w-full text-left bg-white rounded-xl p-4 flex items-start gap-3 ${!n.read ? 'border-l-4 border-indigo-500' : ''}`}
              >
                <Bell size={16} className={`mt-0.5 flex-shrink-0 ${!n.read ? 'text-indigo-500' : 'text-gray-400'}`} />
                <div>
                  <p className={`text-sm ${!n.read ? 'font-medium text-gray-900' : 'text-gray-600'}`}>
                    {n.message || n.text}
                  </p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                  </p>
                </div>
              </button>
            ))}
            {eventNotifs.length === 0 && (
              <div className="text-center py-8 text-gray-400">No notifications</div>
            )}
          </>
        )}
      </div>

      <BottomNav eventId={eventId!} active="updates" />
    </div>
  );
}
