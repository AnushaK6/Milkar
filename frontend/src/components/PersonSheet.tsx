import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { X, Phone, MessageCircle, Mail, Pencil, CheckCircle2, Clock, ClipboardList, Heart, Globe } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { LANGUAGES } from '../lib/i18n';
import type { Member, Task } from '../lib/types';

// A profile card that opens from any name in the app: tasks this person is
// on / posted / finished in the current event, kudos, language and (when the
// backend allows it) a phone to call or WhatsApp.

interface Target { userId: string; eventId?: string; name?: string }
const Ctx = createContext<{ open: (t: Target) => void }>({ open: () => {} });

// eslint-disable-next-line react-refresh/only-export-components
export function usePersonSheet() { return useContext(Ctx); }

export function PersonSheetProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<Target | null>(null);
  const open = useCallback((t: Target) => setTarget(t), []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {target && <PersonSheet target={target} onClose={() => setTarget(null)} />}
    </Ctx.Provider>
  );
}

/** A name that opens the profile sheet. Names are never machine-translated. */
export function PersonName({ userId, name, eventId, className = '' }: { userId?: string; name?: string; eventId?: string; className?: string }) {
  const { open } = usePersonSheet();
  if (!userId) return <span data-notranslate className={className}>{name || 'Someone'}</span>;
  return (
    <button type="button" data-notranslate
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); open({ userId, eventId, name }); }}
      className={`font-semibold hover:underline decoration-dotted underline-offset-2 text-left ${className}`}>
      {name || 'Someone'}
    </button>
  );
}

const AVATAR = ['from-orange-400 to-pink-500', 'from-pink-500 to-fuchsia-600', 'from-amber-400 to-orange-500', 'from-emerald-400 to-teal-500', 'from-violet-500 to-purple-600', 'from-sky-400 to-indigo-500'];
// eslint-disable-next-line react-refresh/only-export-components
export function avatarGradient(id = '') { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0; return AVATAR[Math.abs(h) % AVATAR.length]; }

export function Avatar({ userId, name, size = 32, ring = true }: { userId?: string; name?: string; size?: number; ring?: boolean }) {
  return (
    <span data-notranslate style={{ width: size, height: size, fontSize: size * 0.42 }}
      className={`inline-flex items-center justify-center rounded-full font-bold text-white bg-gradient-to-br ${avatarGradient(userId)} ${ring ? 'ring-2 ring-white' : ''} flex-shrink-0`}>
      {(name || '?').trim()[0]?.toUpperCase() || '?'}
    </span>
  );
}

function PersonSheet({ target, onClose }: { target: Target; onClose: () => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { displayField } = useLanguage();
  const { eventId, userId } = target;
  const isMe = user?.userId === userId;

  const { data: members = [] } = useQuery({
    queryKey: ['members', eventId],
    queryFn: () => api.get<Member[]>(`/events/${eventId}/members`),
    enabled: !!eventId,
  });
  const { data: tasks = [] } = useQuery({
    queryKey: ['tasks', eventId],
    queryFn: () => api.get<Task[]>(`/events/${eventId}/tasks`),
    enabled: !!eventId,
  });

  const m = members.find((x) => x.userId === userId);
  const name = m?.name || target.name || (isMe ? user?.name : '') || 'Member';
  const langName = LANGUAGES.find((l) => l.code === m?.preferredLanguage)?.label;

  const onIt = tasks.filter((t) => t.claimedBy?.includes(userId) && !['done', 'approved', 'cancelled'].includes(t.status));
  const finished = tasks.filter((t) => t.claimedBy?.includes(userId) && (t.status === 'done' || t.status === 'approved'));
  const posted = tasks.filter((t) => t.createdBy === userId);
  const kudos = finished.filter((t) => t.kudos).length;
  const phone = m?.phone || (isMe ? user?.phone : undefined);
  const wa = phone ? phone.replace(/[^\d]/g, '') : '';

  const go = (path: string) => { onClose(); navigate(path); };

  const TaskRow = ({ t }: { t: Task }) => (
    <button onClick={() => go(`/tasks/${t.taskId}`)} className="w-full text-left flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-indigo-50">
      <span className="text-sm text-gray-800 flex-1 truncate">{displayField(t, 'title')}</span>
      <span className="text-[11px] text-gray-400 capitalize">{t.status.replace('_', ' ')}</span>
    </button>
  );

  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl max-h-[85vh] overflow-y-auto animate-pop shadow-2xl">
        <div className="festive-header rounded-t-3xl px-5 pt-5 pb-10">
          <div className="flex justify-end"><button onClick={onClose} className="p-1.5 glass-chip"><X size={16} /></button></div>
          <div className="flex items-center gap-4 -mt-2">
            <Avatar userId={userId} name={name} size={64} />
            <div className="min-w-0">
              <h2 data-notranslate className="text-xl font-bold truncate">{name}{isMe && <span className="text-white/70 text-sm font-medium"> (you)</span>}</h2>
              <div className="flex items-center gap-2 flex-wrap text-xs mt-1">
                {m?.role && <span className="bg-white/25 px-2 py-0.5 rounded-full capitalize">{m.role}</span>}
                {m?.status === 'pending' && <span className="bg-amber-300 text-amber-900 px-2 py-0.5 rounded-full">Pending approval</span>}
                {m?.accountDeleted ? <span className="bg-black/25 px-2 py-0.5 rounded-full">Deleted account</span>
                  : (m?.status === 'left' || m?.status === 'removed') && <span className="bg-black/25 px-2 py-0.5 rounded-full">{m.status === 'left' ? 'Left the event' : 'No longer in the event'}</span>}
                {langName && <span className="bg-white/25 px-2 py-0.5 rounded-full flex items-center gap-1"><Globe size={11} /> {langName}</span>}
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 -mt-6 relative z-10 space-y-4 pb-6">
          {eventId && (
            <div className="grid grid-cols-4 gap-2">
              {[
                { icon: Clock, label: 'On now', v: onIt.length, c: 'text-orange-600' },
                { icon: CheckCircle2, label: 'Finished', v: finished.length, c: 'text-emerald-600' },
                { icon: ClipboardList, label: 'Posted', v: posted.length, c: 'text-indigo-600' },
                { icon: Heart, label: 'Kudos', v: kudos, c: 'text-pink-600' },
              ].map(({ icon: I, label, v, c }) => (
                <div key={label} className="card p-2.5 text-center">
                  <I size={16} className={`mx-auto ${c}`} />
                  <div className="text-lg font-bold text-gray-900 leading-tight">{v}</div>
                  <div className="text-[10px] text-gray-500">{label}</div>
                </div>
              ))}
            </div>
          )}

          <div className="flex gap-2 flex-wrap">
            {phone && !isMe && (
              <>
                <a href={`tel:${phone}`} className="flex-1 min-w-[6rem] flex items-center justify-center gap-1.5 bg-emerald-50 text-emerald-700 rounded-xl py-2.5 text-sm font-semibold"><Phone size={15} /> Call</a>
                <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className="flex-1 min-w-[6rem] flex items-center justify-center gap-1.5 bg-green-50 text-green-700 rounded-xl py-2.5 text-sm font-semibold"><MessageCircle size={15} /> WhatsApp</a>
              </>
            )}
            {m?.email && !isMe && (
              <a href={`mailto:${m.email}`} className="flex-1 min-w-[6rem] flex items-center justify-center gap-1.5 bg-sky-50 text-sky-700 rounded-xl py-2.5 text-sm font-semibold"><Mail size={15} /> Email</a>
            )}
            {isMe && (
              <button onClick={() => go('/profile')} className="flex-1 btn-primary py-2.5 text-sm flex items-center justify-center gap-1.5"><Pencil size={14} /> Edit my profile</button>
            )}
          </div>
          {!phone && !isMe && eventId && (
            <p className="text-xs text-gray-400 -mt-2">Their phone shows up once you're on a task together (you posted it or they did), or if they share it with everyone.</p>
          )}

          {onIt.length > 0 && (
            <section>
              <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Working on</h3>
              <div className="card divide-y divide-gray-50">{onIt.map((t) => <TaskRow key={t.taskId} t={t} />)}</div>
            </section>
          )}
          {finished.length > 0 && (
            <section>
              <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Finished</h3>
              <div className="card divide-y divide-gray-50">{finished.slice(0, 6).map((t) => <TaskRow key={t.taskId} t={t} />)}</div>
            </section>
          )}
          {posted.length > 0 && (
            <section>
              <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Posted</h3>
              <div className="card divide-y divide-gray-50">{posted.slice(0, 6).map((t) => <TaskRow key={t.taskId} t={t} />)}</div>
            </section>
          )}
          {eventId && (
            <button onClick={() => go(`/events/${eventId}/people`)} className="w-full text-sm text-indigo-600 font-semibold py-1">See everyone in this event →</button>
          )}
        </div>
      </div>
    </div>
  );
}
