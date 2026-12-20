import { themeStyle } from '../lib/themes';
import { OccasionDecor } from '../components/OccasionDecor';
import { PersonName, Avatar } from '../components/PersonSheet';
import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { ArrowLeft, Phone, Shield, ShieldOff, UserMinus, MoreVertical, UserCheck, Share2, UserPlus, X, LogOut, Mail, Undo2, Info, UserX, Crown } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { Member, Event } from '../lib/types';
import { BottomNav } from '../components/BottomNav';
import { InviteModal } from '../components/InviteModal';
import toast from 'react-hot-toast';

const ago = (d?: string) => { try { return d ? formatDistanceToNow(new Date(d), { addSuffix: true }) : ''; } catch { return ''; } };

// Who can do what (enforced by the server too):
//  · nobody can remove the creator
//  · admins approve, decline and remove members, and can make members admins
//  · only the creator can demote or remove an admin
//  · the owner (creator) can hand the event to another member at any time, and
//    can leave once they've picked who takes over
//  · removed / left people stay on record so their past work keeps a name
export function PeopleScreen() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'remove' | 'leave' | 'transfer'; member: Member } | null>(null);
  const [successor, setSuccessor] = useState('');
  const qc = useQueryClient();
  const [showInvite, setShowInvite] = useState(false);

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
  const inviteLink = event ? `${window.location.origin}/#/join/${event.inviteCode}` : '';
  const me = user?.userId;

  const act = <T,>(fn: (uid: string) => Promise<T>, msg: string) => ({
    mutationFn: fn,
    onSuccess: () => { toast.success(msg); setMenuFor(null); setConfirm(null); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const approve = useMutation(act((uid) => api.post(`/events/${eventId}/members/${uid}/approve`), 'Approved — they can see everything now'));
  const decline = useMutation(act((uid) => api.delete(`/events/${eventId}/members/${uid}`), 'Request declined'));
  const withdraw = useMutation(act((uid) => api.delete(`/events/${eventId}/members/${uid}`), 'Invite withdrawn'));
  const remove = useMutation(act((uid) => api.delete(`/events/${eventId}/members/${uid}`), 'Removed — their past work stays on record'));
  const promote = useMutation(act((uid) => api.post(`/events/${eventId}/members/${uid}/promote`), 'Now an admin'));
  const demote = useMutation(act((uid) => api.post(`/events/${eventId}/members/${uid}/demote`), 'Now a member'));
  const leave = useMutation({
    mutationFn: () => api.delete(`/events/${eventId}/members/${me}${isCreator && successor ? `?transferTo=${encodeURIComponent(successor)}` : ''}`),
    onSuccess: () => { toast(isCreator ? 'You left — the event has a new owner' : 'You left the event'); qc.invalidateQueries({ queryKey: ['events'] }); navigate('/'); },
    onError: (e: Error) => toast.error(e.message),
  });
  const transfer = useMutation({
    mutationFn: (uid: string) => api.post(`/events/${eventId}/members/${uid}/transfer`),
    onSuccess: () => {
      toast.success("Ownership handed over — you're an admin now");
      setMenuFor(null); setConfirm(null); refetch();
      qc.invalidateQueries({ queryKey: ['event', eventId] });
      qc.invalidateQueries({ queryKey: ['events'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rank = { creator: 0, admin: 1, member: 2 } as const;
  const approved = members.filter((m) => m.status === 'approved').sort((a, b) => rank[a.role] - rank[b.role] || (a.name || '').localeCompare(b.name || ''));
  const pending = members.filter((m) => m.status === 'pending');
  const invited = members.filter((m) => m.status === 'invited');
  const formerAll = members.filter((m) => m.status === 'removed' || m.status === 'left');
  const former = formerAll.filter((m) => !m.accountDeleted);
  const deletedAccounts = formerAll.filter((m) => m.accountDeleted);

  const canRemove = (m: Member) => isAdmin && m.userId !== me && m.role !== 'creator' && (m.role === 'member' || isCreator);
  const hasMenu = (m: Member) => m.userId !== me && isAdmin && (canRemove(m) || m.role === 'member' || (isCreator && m.role === 'admin'));
  // Who the owner could hand over to: admins first, then longest-serving
  const candidates = approved.filter((m) => m.userId !== me)
    .sort((a, b) => rank[a.role] - rank[b.role] || String(a.joinedAt || '').localeCompare(String(b.joinedAt || '')));
  const openLeave = (m: Member) => { setSuccessor(candidates[0]?.userId || ''); setConfirm({ kind: 'leave', member: m }); };

  const roleBadge = { creator: 'bg-purple-100 text-purple-700', admin: 'bg-blue-100 text-blue-700', member: 'bg-gray-100 text-gray-500' };

  return (
    <div className="min-h-screen pb-24">
      <div className="festive-header px-4 pt-12 pb-6" style={themeStyle(event?.theme)}>
        <OccasionDecor theme={event?.theme} watermark={false} />
        <div className="flex items-center gap-3 max-w-2xl mx-auto">
          <button onClick={() => navigate(`/events/${eventId}`)} className="p-2 glass-chip"><ArrowLeft size={18} /></button>
          <h1 className="text-lg font-bold flex-1">People</h1>
          <span className="text-white/80 text-sm">{approved.length} member{approved.length === 1 ? '' : 's'}</span>
          {isAdmin && <button onClick={() => setShowInvite(true)} className="p-2 glass-chip" title="Invite people"><UserPlus size={16} /></button>}
          {!ended && (
            <button
              onClick={() => { navigator.clipboard.writeText(`${event?.inviteCode || ''} — ${inviteLink}`); toast.success('Invite code + link copied'); }}
              className="p-2 glass-chip" title="Copy invite code/link"><Share2 size={16} /></button>
          )}
        </div>
      </div>

      <div className="px-4 py-5 space-y-3 max-w-2xl mx-auto">
        {/* Join requests: right here, above the list, for admins */}
        {isAdmin && pending.length > 0 && (
          <section className="rounded-2xl border-2 border-amber-200 bg-amber-50/70 p-3 space-y-2">
            <p className="section-title !text-amber-800 px-1">Asking to join ({pending.length})</p>
            {pending.map((m) => (
              <div key={m.userId} className="bg-white rounded-xl p-3 flex items-center gap-3 shadow-sm">
                <Avatar userId={m.userId} name={m.name} size={36} ring={false} />
                <div className="flex-1 min-w-0">
                  <PersonName userId={m.userId} name={m.name} eventId={eventId} className="text-gray-900" />
                  <p className="text-xs text-gray-500 truncate">{m.email}{m.requestedAt ? ` · ${ago(m.requestedAt)}` : ''}{m.leftAt ? ' · was in this event before' : ''}</p>
                </div>
                <button onClick={() => decline.mutate(m.userId)} disabled={decline.isPending}
                  className="p-2 rounded-full text-gray-500 hover:bg-gray-100" title="Decline" aria-label={`Decline ${m.name}`}><X size={16} /></button>
                <button onClick={() => approve.mutate(m.userId)} disabled={approve.isPending}
                  className="bg-green-600 text-white text-sm px-3 py-2 rounded-xl flex items-center gap-1 font-semibold"><UserCheck size={14} /> Approve</button>
              </div>
            ))}
          </section>
        )}

        {approved.map((m) => (
          <div key={m.userId} className="card p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar userId={m.userId} name={m.name} size={40} ring={false} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <PersonName userId={m.userId} name={m.name} eventId={eventId} className="font-medium text-gray-900" />
                    <span className={`text-xs px-1.5 py-0.5 rounded-full capitalize ${roleBadge[m.role]}`}>{m.role}</span>
                    {m.userId === me && <span className="text-xs text-gray-400">(you)</span>}
                  </div>
                  {m.preferredLanguage && <p className="text-xs text-gray-400">{m.preferredLanguage}</p>}
                </div>
              </div>
              <div className="flex items-center gap-1 relative">
                {m.phone && m.userId !== me && (
                  <a href={`tel:${m.phone}`} className="p-2 bg-green-100 rounded-full" title={`Call ${m.name}`}><Phone size={14} className="text-green-600" /></a>
                )}
                {m.userId === me && !ended && (m.role !== 'creator' || candidates.length > 0) && (
                  <button onClick={() => openLeave(m)} className="text-xs text-gray-500 hover:text-red-600 flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-red-50">
                    <LogOut size={13} /> Leave
                  </button>
                )}
                {hasMenu(m) && (
                  <>
                    <button onClick={() => setMenuFor(menuFor === m.userId ? null : m.userId)} className="p-2 hover:bg-gray-100 rounded-full" aria-label={`Options for ${m.name}`}>
                      <MoreVertical size={16} className="text-gray-500" />
                    </button>
                    {menuFor === m.userId && (
                      <>
                        <div className="fixed inset-0 z-10" onClick={() => setMenuFor(null)} />
                        <div className="absolute right-0 top-10 bg-white border border-gray-200 rounded-xl shadow-lg z-20 w-52 py-1 animate-fade-up">
                          {m.role === 'member' && (
                            <button onClick={() => promote.mutate(m.userId)} className="w-full text-left px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 flex items-center gap-2"><Shield size={14} /> Make admin</button>
                          )}
                          {isCreator && (
                            <button onClick={() => { setMenuFor(null); setConfirm({ kind: 'transfer', member: m }); }} className="w-full text-left px-4 py-2.5 text-sm text-purple-700 hover:bg-purple-50 flex items-center gap-2"><Crown size={14} /> Make owner</button>
                          )}
                          {isCreator && m.role === 'admin' && (
                            <button onClick={() => demote.mutate(m.userId)} className="w-full text-left px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 flex items-center gap-2"><ShieldOff size={14} /> Make member</button>
                          )}
                          {canRemove(m) ? (
                            <button onClick={() => { setMenuFor(null); setConfirm({ kind: 'remove', member: m }); }} className="w-full text-left px-4 py-2.5 text-sm text-red-600 hover:bg-red-50 flex items-center gap-2"><UserMinus size={14} /> Remove from event</button>
                          ) : m.role === 'admin' && (
                            <p className="px-4 py-2 text-xs text-gray-400 flex gap-1.5"><Info size={13} className="flex-shrink-0 mt-px" /> Only the creator can remove an admin</p>
                          )}
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        ))}

        {/* Open invites (admins): withdraw any of them */}
        {isAdmin && invited.length > 0 && (
          <section className="pt-2">
            <p className="section-title mb-2 px-1">Invited, not answered yet ({invited.length})</p>
            <div className="space-y-2">
              {invited.map((m) => (
                <div key={m.userId} className="bg-white/70 border border-dashed border-gray-300 rounded-xl p-3 flex items-center gap-3">
                  <span className="w-9 h-9 rounded-full bg-indigo-50 text-indigo-500 flex items-center justify-center"><Mail size={16} /></span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-800 truncate">{m.name || m.email}</p>
                    <p className="text-xs text-gray-500 truncate">{m.invitedByName ? `by ${m.invitedByName} ` : ''}{ago(m.invitedAt)}</p>
                  </div>
                  <button onClick={() => withdraw.mutate(m.userId)} disabled={withdraw.isPending}
                    className="text-xs font-semibold text-indigo-600 flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-indigo-50"><Undo2 size={13} /> Withdraw</button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Not current: shown last, apart from the list above */}
        {(former.length > 0 || deletedAccounts.length > 0) && (
          <div className="pt-4 mt-2 border-t border-dashed border-gray-200 space-y-4">
            {former.length > 0 && (
              <section>
                <p className="section-title mb-2 px-1">Past members ({former.length})</p>
                <div className="space-y-2">
                  {former.map((m) => (
                    <div key={m.userId} className="bg-white/60 rounded-xl p-3 flex items-center gap-3">
                      <span className="grayscale opacity-70"><Avatar userId={m.userId} name={m.name} size={32} ring={false} /></span>
                      <div className="flex-1 min-w-0">
                        <PersonName userId={m.userId} name={m.name} eventId={eventId} className="text-gray-600 text-sm" />
                        <p className="text-xs text-gray-400">{m.status === 'left' ? 'Left' : 'Removed'} {ago(m.leftAt)} · their tasks and updates are kept</p>
                      </div>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">{m.status === 'left' ? 'Left' : 'Removed'}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {deletedAccounts.length > 0 && (
              <section>
                <p className="section-title mb-2 px-1">Deleted accounts ({deletedAccounts.length})</p>
                <div className="space-y-2">
                  {deletedAccounts.map((m) => (
                    <div key={m.userId} className="bg-white/40 rounded-xl p-3 flex items-center gap-3">
                      <span className="w-8 h-8 rounded-full bg-gray-200 text-gray-400 flex items-center justify-center"><UserX size={15} /></span>
                      <div className="flex-1 min-w-0">
                        <p data-notranslate className="text-sm text-gray-500 truncate">{m.name || 'Former member'}</p>
                        <p className="text-xs text-gray-400">Deleted their account{m.leftAt ? ` ${ago(m.leftAt)}` : ''} · past work is kept</p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {confirm && (
        <div className="sheet-backdrop" onClick={() => setConfirm(null)}>
          <div className="sheet p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            {confirm.kind === 'remove' ? (
              <>
                <h2 className="text-lg font-bold">Remove {confirm.member.name}?</h2>
                <ul className="text-sm text-gray-600 space-y-1.5 list-disc pl-5">
                  <li>They lose access to this event straight away.</li>
                  <li>Tasks they posted, finished work, comments and expenses stay — with their name.</li>
                  <li>Spots they'd taken on unfinished tasks open up again.</li>
                  <li>They and the other admins are notified.</li>
                </ul>
                <div className="flex gap-2">
                  <button onClick={() => setConfirm(null)} className="btn-ghost flex-1">Cancel</button>
                  <button onClick={() => remove.mutate(confirm.member.userId)} disabled={remove.isPending} className="flex-1 bg-red-600 text-white rounded-xl py-2.5 font-semibold">Remove</button>
                </div>
              </>
            ) : confirm.kind === 'transfer' ? (
              <>
                <h2 className="text-lg font-bold flex items-center gap-2"><Crown size={18} className="text-purple-600" /> Make {confirm.member.name} the owner?</h2>
                <ul className="text-sm text-gray-600 space-y-1.5 list-disc pl-5">
                  <li>They can end the event, edit it, and manage admins.</li>
                  <li>You stay on as an admin.</li>
                  <li>They and the other admins are notified.</li>
                </ul>
                <div className="flex gap-2">
                  <button onClick={() => setConfirm(null)} className="btn-ghost flex-1">Cancel</button>
                  <button onClick={() => transfer.mutate(confirm.member.userId)} disabled={transfer.isPending} className="flex-1 btn-primary">Hand over</button>
                </div>
              </>
            ) : (
              <>
                <h2 className="text-lg font-bold">Leave {event?.name}?</h2>
                <p className="text-sm text-gray-600">Your past work stays on record. Spots you'd taken on unfinished tasks open up, and the organisers are told. You can ask to rejoin later with the invite link.</p>
                {isCreator && (
                  <label className="block">
                    <span className="text-sm font-semibold text-gray-800 flex items-center gap-1.5"><Crown size={14} className="text-purple-600" /> You own this event — who takes over?</span>
                    <select className="input mt-1.5" value={successor} onChange={(e) => setSuccessor(e.target.value)}>
                      {candidates.map((c) => <option key={c.userId} value={c.userId}>{c.name || 'Member'}{c.role === 'admin' ? ' (admin)' : ''}</option>)}
                    </select>
                    <span className="text-xs text-gray-500 mt-1 block">They become the owner and are notified straight away.</span>
                  </label>
                )}
                <div className="flex gap-2">
                  <button onClick={() => setConfirm(null)} className="btn-ghost flex-1">Stay</button>
                  <button onClick={() => leave.mutate()} disabled={leave.isPending} className="flex-1 bg-red-600 text-white rounded-xl py-2.5 font-semibold">Leave event</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <BottomNav eventId={eventId!} active="people" />

      {showInvite && event && (
        <InviteModal event={event} onClose={() => setShowInvite(false)} onMembersChanged={refetch} />
      )}
    </div>
  );
}
