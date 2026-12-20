import { themeStyle } from '../lib/themes';
import { ListenButton } from '../components/ListenButton';
import { VoiceTranscript } from '../components/VoiceTranscript';
import { PersonName, Avatar } from '../components/PersonSheet';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useParams, useNavigate } from 'react-router-dom';
import { Bell, Pin, Trash2, ArrowLeft, Pencil } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { Notification, Event } from '../lib/types';
import { formatDistanceToNow } from 'date-fns';
import { BottomNav } from '../components/BottomNav';
import { AttachmentPicker, type Attachment } from '../components/AttachmentPicker';
import { toApiAttachments } from '../lib/uploads';
import { Translated } from '../components/Translated';
import { LanguageMenu } from '../components/LanguageMenu';
import { useLanguage } from '../contexts/LanguageContext';
import { MediaPreview } from '../components/MediaPreview';
import toast from 'react-hot-toast';
import { useState } from 'react';

export function UpdatesScreen() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t, pick } = useLanguage();
  const [tab, setTab] = useState<'notifications' | 'announcements'>('announcements');
  const [newAnnouncement, setNewAnnouncement] = useState('');
  const [annAttachments, setAnnAttachments] = useState<Attachment[]>([]);
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  const { data: event } = useQuery({ queryKey: ['event', eventId], queryFn: () => api.get<Event>(`/events/${eventId}`) });
  const { data: notifications = [], refetch: refetchNotifs } = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<Notification[]>('/notifications'), refetchInterval: 20000 });
  const { data: announcements = [], refetch: refetchAnn } = useQuery({ queryKey: ['announcements', eventId], queryFn: () => api.get<Notification[]>(`/events/${eventId}/announcements`) });

  const readMutation = useMutation({ mutationFn: (id: string) => api.post(`/notifications/${id}/read`), onSuccess: () => refetchNotifs() });
  const pinMutation = useMutation({ mutationFn: (id: string) => api.post(`/events/${eventId}/announcements/${id}/pin`), onSuccess: () => refetchAnn() });
  const deleteMutation = useMutation({ mutationFn: (id: string) => api.delete(`/events/${eventId}/announcements/${id}`), onSuccess: () => refetchAnn() });

  const announceMutation = useMutation({
    mutationFn: () => api.post(`/events/${eventId}/announcements`, {
      text: newAnnouncement.trim(),
      attachments: toApiAttachments(annAttachments),
    }),
    onSuccess: () => { setNewAnnouncement(''); setAnnAttachments([]); refetchAnn(); toast.success('Announcement posted'); },
    onError: (e: Error) => toast.error(e.message),
  });

  const annEditMutation = useMutation({
    mutationFn: ({ updateId, text }: { updateId: string; text: string }) => api.put(`/events/${eventId}/announcements/${updateId}`, { text }),
    onSuccess: () => { setEditingAnnId(null); setEditText(''); refetchAnn(); toast.success('Updated'); },
    onError: (e: Error) => toast.error(e.message),
  });

  const isAdmin = event?.role === 'creator' || event?.role === 'admin';
  // After the event ends, announcements stay readable but can't be changed
  const ended = event?.status === 'ended';
  const eventNotifs = notifications.filter((n) => n.eventId === eventId);
  const unread = eventNotifs.filter((n) => !n.read).length;

  return (
    <div className="min-h-screen bg-gray-50 pb-20">
      <div className="festive-header px-4 pt-12 pb-6" style={themeStyle(event?.theme)}>
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(`/events/${eventId}`)} className="p-2 glass-chip"><ArrowLeft size={18} /></button>
          <h1 className="text-lg font-bold flex-1">{t('updates')}</h1>
          <LanguageMenu />
        </div>
      </div>

      <div className="bg-white border-b border-gray-200">
        <div className="flex">
          {(['announcements', 'notifications'] as const).map((k) => (
            <button key={k} onClick={() => setTab(k)}
              className={`flex-1 py-3 text-sm font-medium border-b-2 capitalize ${tab === k ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500'}`}>
              {t(k)}{k === 'notifications' && unread > 0 && <span className="ml-1.5 bg-red-500 text-white text-xs rounded-full px-1.5">{unread}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="px-4 py-5 space-y-3 max-w-2xl mx-auto">
        {tab === 'announcements' && (<>
          {ended ? (
            <p className="text-sm bg-purple-50 border border-purple-200 text-purple-800 rounded-xl px-3 py-2">🏁 The event has ended — announcements are kept for the record but can't be added or changed.</p>
          ) : (
          <div className="card p-4 space-y-2">
            <textarea className="input resize-none h-16" placeholder="Post an announcement..." value={newAnnouncement} onChange={(e) => setNewAnnouncement(e.target.value)} />
            <AttachmentPicker eventId={eventId} value={annAttachments} onChange={setAnnAttachments}
              onTranscript={(tx) => setNewAnnouncement((v) => (v ? `${v} ${tx}` : tx))} />
            <button onClick={() => (newAnnouncement.trim() || annAttachments.length) && announceMutation.mutate()}
              disabled={announceMutation.isPending || (!newAnnouncement.trim() && !annAttachments.length)} className="btn-primary w-full">{announceMutation.isPending ? '…' : t('post')}</button>
          </div>
          )}

          {announcements.map((ann) => {
            const mine = ann.userId === user?.userId;
            const canModerate = !ended && (isAdmin || mine);
            return (
              <div key={ann.updateId} className={`card p-4 ${ann.pinned ? 'border-l-4 border-indigo-500' : ''}`}>
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      {ann.pinned && <Pin size={12} className="text-indigo-500" />}
                      <Avatar userId={ann.userId} name={ann.userName} size={22} ring={false} />
                      <PersonName userId={ann.userId} name={ann.userName} eventId={eventId} className="text-sm text-gray-700" />
                      <span className="text-xs text-gray-400">{formatDistanceToNow(new Date(ann.createdAt), { addSuffix: true })}</span>
                    </div>
                    {editingAnnId === ann.updateId ? (
                      <div className="space-y-2">
                        <textarea className="input resize-none h-16" value={editText} onChange={(e) => setEditText(e.target.value)} />
                        <div className="flex gap-2">
                          <button onClick={() => annEditMutation.mutate({ updateId: ann.updateId, text: editText })} disabled={annEditMutation.isPending || !editText.trim()} className="bg-indigo-600 text-white text-xs px-3 py-1.5 rounded-lg">Save</button>
                          <button onClick={() => { setEditingAnnId(null); setEditText(''); }} className="border border-gray-200 text-gray-600 text-xs px-3 py-1.5 rounded-lg">Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {ann.text && (
                          <div className="flex items-start gap-2">
                            <p className="text-sm text-gray-800 whitespace-pre-line flex-1"><Translated original={ann.text} translated={ann.displayText} /></p>
                            <ListenButton tone="light" iconOnly text={ann.displayText || ann.text} gender={ann.voiceGender} speakerId={ann.userId} />
                          </div>
                        )}
                        {(ann.attachments || []).length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {ann.attachments!.map((a, i) => (
                              <div key={i} className={a.kind === 'voice' ? 'w-full max-w-xs' : a.kind === 'proof' ? 'w-36' : ''}>
                                <MediaPreview fileUrl={a.fileUrl} kind={a.kind === 'voice' ? 'audio' : a.kind === 'proof' ? 'image' : 'file'} fileName={a.fileName} />
                                {a.kind === 'voice' && a.transcript && a.transcript !== ann.text && (
                                  <VoiceTranscript original={a.transcript} translated={a.displayTranscript} gender={a.voiceGender} speakerId={ann.userId} />
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  {canModerate && (
                    <div className="flex gap-1 ml-2">
                      {mine && <button onClick={() => { setEditingAnnId(ann.updateId); setEditText(ann.text || ''); }} className="p-1.5 hover:bg-gray-100 rounded"><Pencil size={14} className="text-gray-400" /></button>}
                      {isAdmin && <button onClick={() => pinMutation.mutate(ann.updateId)} className="p-1.5 hover:bg-gray-100 rounded"><Pin size={14} className={ann.pinned ? 'text-indigo-500' : 'text-gray-400'} /></button>}
                      {isAdmin && <button onClick={() => { if (confirm('Delete this announcement?')) deleteMutation.mutate(ann.updateId); }} className="p-1.5 hover:bg-red-50 rounded"><Trash2 size={14} className="text-red-400" /></button>}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {announcements.length === 0 && <div className="text-center py-8 text-gray-400">No announcements yet</div>}
        </>)}

        {tab === 'notifications' && (<>
          {eventNotifs.map((n) => (
            <button key={n.updateId} onClick={() => {
              if (!n.read) readMutation.mutate(n.updateId);
              const taskId = n.metadata?.taskId as string | undefined;
              if (n.type === 'EVENT_ENDED') navigate(`/events/${eventId}/summary`);
              else if (taskId) navigate(`/tasks/${taskId}`);
            }}
              className={`w-full text-left bg-white rounded-xl p-4 flex items-start gap-3 ${!n.read ? 'border-l-4 border-indigo-500' : ''}`}>
              <Bell size={16} className={`mt-0.5 flex-shrink-0 ${!n.read ? 'text-indigo-500' : 'text-gray-400'}`} />
              <div>
                <p className={`text-sm ${!n.read ? 'font-medium text-gray-900' : 'text-gray-600'}`}>{pick(n.message || n.text, n.displayMessage).text}</p>
                <p className="text-xs text-gray-400 mt-0.5">{formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}</p>
              </div>
            </button>
          ))}
          {eventNotifs.length === 0 && <div className="text-center py-8 text-gray-400">No notifications</div>}
        </>)}
      </div>

      <BottomNav eventId={eventId!} active="updates" />
    </div>
  );
}
