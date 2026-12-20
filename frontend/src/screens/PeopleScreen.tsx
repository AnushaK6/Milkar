import { themeStyle } from '../lib/themes';
import { PersonName, Avatar } from '../components/PersonSheet';
import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Phone, Shield, UserMinus, ChevronDown, UserCheck, Share2, UserPlus } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { Member, Event } from '../lib/types';
import { BottomNav } from '../components/BottomNav';
import { InviteModal } from '../components/InviteModal';
import toast from 'react-hot-toast';

export function PeopleScreen() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  void queryClient;
  const [tab, setTab] = useState<'members' | 'pending'>('members');

  const { data: event } = useQuery({
    queryKey: ['event', eventId],
    queryFn: () => api.get<Event>(`/events/${eventId}`),
  });

  const { data: members = [], refetch } = useQuery({
    queryKey: ['members', eventId],
    queryFn: () => api.get<Member[]>(`/events/${eventId}/members`),
  });

  const ended = event?.status === 'ended';
  // Membership is frozen once the event ends
  const isAdmin = !ended && (event?.role === 'creator' || event?.role === 'admin');
  const isCreator = event?.role === 'creator';
  const [showInvite, setShowInvite] = useState(false);
  const inviteLink = event ? `${window.location.origin}/#/join/${event.inviteCode}` : '';

  const approveMutation = useMutation({
    mutationFn: (uid: string) => api.post(`/events/${eventId}/members/${uid}/approve`),
    onSuccess: () => { toast.success('Member approved'); refetch(); },
  });

  const removeMutation = useMutation({
    mutationFn: (uid: string) => api.delete(`/events/${eventId}/members/${uid}`),
    onSuccess: () => { toast.success('Member removed'); refetch(); },
  });

  const promoteMutation = useMutation({
    mutationFn: (uid: string) => api.post(`/events/${eventId}/members/${uid}/promote`),
    onSuccess: () => { toast.success('Promoted to admin'); refetch(); },
  });

  const demoteMutation = useMutation({
    mutationFn: (uid: string) => api.post(`/events/${eventId}/members/${uid}/demote`),
    onSuccess: () => { toast.success('Demoted to member'); refetch(); },
  });

  const approved = members.filter((m) => m.status === 'approved');
  const pending = members.filter((m) => m.status === 'pending');

  const roleBadge = { creator: 'bg-purple-100 text-purple-700', admin: 'bg-blue-100 text-blue-700', member: 'bg-gray-100 text-gray-500' };

  return (
    <div className="min-h-screen bg-gray-50 pb-20">
      <div className="festive-header px-4 pt-12 pb-6" style={themeStyle(event?.theme)}>
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(`/events/${eventId}`)} className="p-2 glass-chip"><ArrowLeft size={18} /></button>
          <h1 className="text-lg font-bold flex-1">People</h1>
          <span className="text-white/80 text-sm">({approved.length} members)</span>
          {!ended && <button
            onClick={() => setShowInvite(true)}
            className="p-2 glass-chip"
            title="Invite / share"
          >
            <UserPlus size={16} />
          </button>}
          <button
            onClick={() => { navigator.clipboard.writeText(`${event?.inviteCode || ''} — ${inviteLink}`); toast.success('Invite code + link copied'); }}
            className="p-2 glass-chip"
            title="Copy invite code/link"
          >
            <Share2 size={16} />
          </button>
        </div>
      </div>

      {isAdmin && pending.length > 0 && (
        <div className="bg-white border-b border-gray-200">
          <div className="flex">
            {(['members', 'pending'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`flex-1 py-3 text-sm font-medium border-b-2 capitalize ${tab === t ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500'}`}
              >
                {t === 'pending' ? `Pending (${pending.length})` : 'Members'}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="px-4 py-5 space-y-3 max-w-2xl mx-auto">
        {tab === 'pending' && isAdmin && (
          <>
            {pending.map((m) => (
              <div key={m.userId} className="card p-4 flex items-center justify-between">
                <div>
                  <PersonName userId={m.userId} name={m.name} eventId={eventId} className="font-medium text-gray-900" />
                  <p className="text-sm text-gray-500">{m.email}</p>
                </div>
                <button
                  onClick={() => approveMutation.mutate(m.userId)}
                  className="bg-green-600 text-white text-sm px-4 py-2 rounded-lg flex items-center gap-1"
                >
                  <UserCheck size={14} /> Approve
                </button>
              </div>
            ))}
          </>
        )}

        {tab === 'members' && approved.map((m) => (
          <div key={m.userId} className="card p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Avatar userId={m.userId} name={m.name} size={40} ring={false} />
                <div>
                  <div className="flex items-center gap-2">
                    <PersonName userId={m.userId} name={m.name} eventId={eventId} className="font-medium text-gray-900" />
                    <span className={`text-xs px-1.5 py-0.5 rounded-full ${roleBadge[m.role]}`}>{m.role}</span>
                    {m.userId === user?.userId && <span className="text-xs text-gray-400">(you)</span>}
                  </div>
                  {m.preferredLanguage && (
                    <p className="text-xs text-gray-400">{m.preferredLanguage}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1">
                {m.phone && (
                  <a href={`tel:${m.phone}`} className="p-2 bg-green-100 rounded-full">
                    <Phone size={14} className="text-green-600" />
                  </a>
                )}
                {isAdmin && m.userId !== user?.userId && (
                  <div className="relative group">
                    <button className="p-2 hover:bg-gray-100 rounded-full">
                      <ChevronDown size={14} className="text-gray-500" />
                    </button>
                    <div className="absolute right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg z-10 w-44 hidden group-focus-within:block">
                      {isAdmin && m.role === 'member' && (
                        <button onClick={() => promoteMutation.mutate(m.userId)} className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 flex items-center gap-2">
                          <Shield size={14} /> Promote to admin
                        </button>
                      )}
                      {isCreator && m.role === 'admin' && (
                        <button onClick={() => demoteMutation.mutate(m.userId)} className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                          Demote to member
                        </button>
                      )}
                      <button onClick={() => removeMutation.mutate(m.userId)} className="w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50 flex items-center gap-2">
                        <UserMinus size={14} /> Remove
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      <BottomNav eventId={eventId!} active="people" />

      {showInvite && event && (
        <InviteModal event={event} onClose={() => setShowInvite(false)} onMembersChanged={refetch} />
      )}
    </div>
  );
}
