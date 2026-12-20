import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { confetti } from '../lib/confetti';
import { useNavigate } from 'react-router-dom';
import { Plus, Calendar, MapPin, LogOut, Ticket, ChevronRight, Sparkles, Mail, Check, X, Bell } from 'lucide-react';
import { useNotifications } from '../lib/useNotifications';
import { ACTION_TYPES, notifTarget } from '../lib/notifMeta';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { Event } from '../lib/types';
import { CreateEventModal } from '../components/CreateEventModal';
import { JoinEventModal } from '../components/JoinEventModal';
import { LanguageMenu } from '../components/LanguageMenu';
import { Avatar } from '../components/PersonSheet';
import { Logo } from '../components/Logo';
import { themeOf, themeStyle } from '../lib/themes';
import { HomeSidebar } from '../components/HomeSidebar';
import { whenLabel } from '../lib/eventDates';
import { format } from 'date-fns';

// Decorative party of occasions floating in the header on wider screens
const HERO_EMOJI = [
  { e: '🎂', right: '33%', top: 118, size: 60, rot: -8 },
  { e: '💍', right: '24%', top: 158, size: 52, rot: 6 },
  { e: '🎆', right: '14%', top: 108, size: 64, rot: 4 },
  { e: '🎄', right: '5%', top: 150, size: 54, rot: -6 },
  { e: '🪔', right: '41%', top: 168, size: 46, rot: 10 },
];

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

export function HomeScreen() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [showCreate, setShowCreate] = useState(false);
  const [createTheme, setCreateTheme] = useState<string | undefined>();
  const openCreate = (theme?: string) => { setCreateTheme(theme); setShowCreate(true); };
  const [showJoin, setShowJoin] = useState(false);
  const { unread, relevant } = useNotifications();
  const needsYou = relevant.filter((n) => !n.read && ACTION_TYPES.has(n.type));

  const { data: events = [], isLoading, refetch } = useQuery({
    queryKey: ['events'],
    queryFn: () => api.get<Event[]>('/events'),
    // A join request is waiting: check every few seconds so the card turns
    // into the real event as soon as an organiser approves
    refetchInterval: (q) => ((q.state.data || []).some((e) => e.memberStatus === 'pending') ? 6000 : 60000),
  });

  // Tell the person the moment a pending request goes through
  const pendingIds = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (isLoading) return;
    const nowPending = new Set(events.filter((e) => e.memberStatus === 'pending').map((e) => e.eventId));
    if (pendingIds.current) {
      for (const id of pendingIds.current) {
        const ev = events.find((e) => e.eventId === id);
        if (ev && !nowPending.has(id) && (ev.memberStatus ?? 'approved') === 'approved') {
          toast.success((tt) => (
            <span className="flex items-center gap-2">You're in <b>{ev.name}</b>!
              <button className="text-indigo-600 font-semibold" onClick={() => { toast.dismiss(tt.id); navigate(`/events/${id}`); }}>Open →</button>
            </span>), { duration: 8000 });
        }
      }
    }
    pendingIds.current = nowPending;
  }, [events, isLoading, navigate]);

  const invites = events.filter((e) => e.memberStatus === 'invited' && e.status === 'active');
  const visible = events.filter((e) => e.memberStatus !== 'invited');
  const activeEvents = visible.filter((e) => e.status === 'active');
  const endedEvents = visible.filter((e) => e.status === 'ended');
  const firstName = (user?.name || 'there').split(' ')[0];

  const needsYouBlock = (needsYou.length > 0 || unread.length > 0) && (
    <section className="mb-8 lg:mb-0">
      <div className="flex items-center justify-between mb-3">
        <h2 className="section-title flex items-center gap-1.5"><Bell size={13} /> {needsYou.length ? `Needs you (${needsYou.length})` : `New updates (${unread.length})`}</h2>
        <button onClick={() => navigate('/inbox')} className="text-xs font-semibold text-indigo-600">See all →</button>
      </div>
      <div className="card divide-y divide-gray-50 overflow-hidden">
        {(needsYou.length ? needsYou : unread).slice(0, 3).map((n) => {
          const ev = events.find((e) => e.eventId === n.eventId);
          return (
            <button key={n.updateId} onClick={() => { const to = notifTarget(n); if (to) navigate(to); }}
              className="w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-gray-50">
              <span className="text-lg leading-none mt-0.5">{themeOf(ev?.theme).emoji}</span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium text-gray-900 line-clamp-2">{n.message || n.text}</span>
                {ev && <span className="block text-xs text-gray-400 mt-0.5 truncate">{ev.name}</span>}
              </span>
              <ChevronRight size={16} className="text-gray-300 mt-1" />
            </button>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="min-h-screen pb-10">
      <div className="festive-header px-4 pt-10 pb-14 lg:pb-16">
        <div aria-hidden data-notranslate className="occasion-decor pointer-events-none select-none absolute inset-0 overflow-hidden hidden md:block" style={{ borderRadius: 'inherit' }}>
          {HERO_EMOJI.map((x, i) => (
            <span key={i} className="absolute flex items-center justify-center rounded-full bg-white/15 ring-1 ring-white/25 backdrop-blur-sm shadow-lg animate-float"
              style={{ right: x.right, top: x.top, width: x.size, height: x.size, fontSize: x.size * 0.5, ['--r' as string]: `${x.rot}deg`, animationDelay: `${i * 0.7}s` }}>{x.e}</span>
          ))}
        </div>
        <div className="max-w-6xl mx-auto">
          <div className="flex items-center justify-between">
            <Logo size={34} />
            <div className="flex items-center gap-2">
              <button onClick={() => navigate('/inbox')} className="relative p-2 glass-chip" title="All updates" aria-label="All updates">
                <Bell size={16} />
                {unread.length > 0 && <span className="absolute -top-1 -right-1 bg-amber-400 text-amber-950 font-bold text-[10px] rounded-full px-1.5 min-w-[18px]">{unread.length > 9 ? '9+' : unread.length}</span>}
              </button>
              <LanguageMenu />
              <button onClick={() => navigate('/profile')} className="rounded-full ring-2 ring-white/40 hover:ring-white transition" title="Profile">
                <Avatar userId={user?.userId} name={user?.name} size={34} ring={false} />
              </button>
              <button onClick={signOut} className="p-2 glass-chip" title="Sign out"><LogOut size={16} /></button>
            </div>
          </div>
          <div className="mt-6 lg:mt-8">
            <p className="text-white/70 text-xs font-semibold uppercase tracking-[.14em]">{format(new Date(), 'EEEE, d MMMM')}</p>
            <p className="text-white/85 text-sm mt-2">{greeting()},</p>
            <h1 data-notranslate className="text-3xl lg:text-4xl font-extrabold leading-tight">{firstName} 👋</h1>
            <p className="text-white/85 text-sm mt-1">
              {activeEvents.length ? `${activeEvents.length} event${activeEvents.length > 1 ? 's' : ''} on the go` : 'Plan something together'}
            </p>
          </div>
        </div>
      </div>

      <div className="px-4 -mt-9 relative z-10"><div className="max-w-6xl mx-auto grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] items-start">
        <main className="min-w-0">
        <div className="grid grid-cols-2 gap-3 mb-7">
          <button onClick={() => openCreate()} className="card p-4 text-left hover:shadow-lift hover:-translate-y-0.5 transition group">
            <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-pink-500 text-white flex items-center justify-center shadow-md shadow-indigo-200 group-hover:scale-105 transition"><Plus size={22} /></span>
            <p className="font-bold text-gray-900 mt-3">Create event</p>
            <p className="text-xs text-gray-500">Birthday, wedding, party, drive…</p>
          </button>
          <button onClick={() => setShowJoin(true)} className="card p-4 text-left hover:shadow-lift hover:-translate-y-0.5 transition group">
            <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 text-white flex items-center justify-center shadow-md shadow-emerald-100 group-hover:scale-105 transition"><Ticket size={20} /></span>
            <p className="font-bold text-gray-900 mt-3">Join event</p>
            <p className="text-xs text-gray-500">Have a code or link?</p>
          </button>
        </div>

        {isLoading ? (
          <div className="grid sm:grid-cols-2 gap-4">
            {[0, 1].map((i) => <div key={i} className="h-44 rounded-2xl skeleton" />)}
          </div>
        ) : (
          <>
            {/* Across all events: what's waiting on me (in the sidebar on wide screens) */}
            <div className="lg:hidden">{needsYouBlock}</div>

            {invites.length > 0 && (
              <section className="mb-8">
                <h2 className="section-title mb-3 flex items-center gap-1.5"><Mail size={13} /> Invitations ({invites.length})</h2>
                <div className="space-y-3">
                  {invites.map((ev) => <InviteCard key={ev.eventId} event={ev} onOpen={() => navigate(`/events/${ev.eventId}`)} />)}
                </div>
              </section>
            )}

            {activeEvents.length > 0 && (
              <section className="mb-8">
                <h2 className="section-title mb-3">Your events</h2>
                <div className="grid sm:grid-cols-2 gap-4">
                  {activeEvents.map((ev, i) => (
                    <EventCard key={ev.eventId} event={ev} delay={i} onClick={() => navigate(`/events/${ev.eventId}`)} />
                  ))}
                </div>
              </section>
            )}

            {endedEvents.length > 0 && (
              <section className="mb-6">
                <h2 className="section-title mb-3">Past events</h2>
                <div className="grid sm:grid-cols-2 gap-4">
                  {endedEvents.map((ev, i) => (
                    <EventCard key={ev.eventId} event={ev} delay={i} past
                      onClick={() => navigate(`/events/${ev.eventId}`)}
                      onSummary={() => navigate(`/events/${ev.eventId}/summary`)} />
                  ))}
                </div>
              </section>
            )}

            {events.length === 0 && (
              <div className="card text-center py-12 px-6">
                <div className="text-5xl mb-3">🎈</div>
                <p className="font-bold text-gray-800 text-lg">No events yet</p>
                <p className="text-gray-500 text-sm mt-1 max-w-xs mx-auto">Create one and invite your people, or join with a code someone shared.</p>
                <button onClick={() => openCreate()} className="btn-primary mt-5"><Sparkles size={16} /> Create your first event</button>
              </div>
            )}
          </>
        )}
        </main>

        {/* Sidebar: fills the empty space on wide screens, stacks below on phones */}
        <aside className="min-w-0 pb-4">
          {isLoading
            ? <div className="space-y-4">{[0, 1].map((i) => <div key={i} className="h-40 rounded-3xl skeleton" />)}</div>
            : <HomeSidebar events={events} onCreate={openCreate} needsYou={<div className="hidden lg:block">{needsYouBlock}</div>} />}
        </aside>
      </div>

      </div>
      {showCreate && (
        <CreateEventModal initialTheme={createTheme} onClose={() => setShowCreate(false)}
          onCreated={(ev) => { refetch(); setShowCreate(false); if (ev) navigate(`/events/${ev.eventId}`); }} />
      )}
      {showJoin && <JoinEventModal onClose={() => setShowJoin(false)} onJoined={() => { refetch(); setShowJoin(false); }} />}
    </div>
  );
}

// An invite someone sent me: accept to join, or decline. Nothing about the
// event beyond its public card is visible until I accept.
function InviteCard({ event, onOpen }: { event: Event; onOpen: () => void }) {
  const qc = useQueryClient();
  const th = themeOf(event.theme);
  const start = (event.startDate || event.date || '').slice(0, 10);
  const answer = useMutation({
    mutationFn: (a: 'accept' | 'decline') => api.post(`/events/${event.eventId}/invite/${a}`),
    onSuccess: (_r, a) => {
      qc.invalidateQueries({ queryKey: ['events'] });
      qc.invalidateQueries({ queryKey: ['event', event.eventId] });
      if (a === 'accept') { toast.success(`You joined ${event.name}!`); confetti({ count: 80, originY: 0.3 }); }
      else toast('Invite declined');
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="card overflow-hidden flex flex-col sm:flex-row animate-fade-up ring-2 ring-indigo-200">
      <button onClick={onOpen} className="sm:w-28 h-16 sm:h-auto flex items-center justify-center text-4xl" style={themeStyle(event.theme)} aria-label="View invite">{th.emoji}</button>
      <div className="p-4 flex-1 min-w-0">
        <p className="text-xs text-indigo-600 font-semibold">{event.invitedByName || 'An organiser'} invited you</p>
        <h3 className="font-bold text-gray-900 text-lg leading-tight truncate">{event.name}</h3>
        <div className="flex items-center gap-3 text-sm text-gray-500 mt-0.5 flex-wrap">
          {start && <span className="flex items-center gap-1"><Calendar size={13} /> {start}</span>}
          {event.place && <span className="flex items-center gap-1 truncate"><MapPin size={13} /> {event.place}</span>}
        </div>
        <div className="flex gap-2 mt-3">
          <button onClick={() => answer.mutate('decline')} disabled={answer.isPending} className="btn-ghost !py-2 flex-1 text-sm"><X size={15} /> Decline</button>
          <button onClick={() => answer.mutate('accept')} disabled={answer.isPending} className="btn-festive !py-2 flex-1 text-sm"><Check size={15} /> Accept</button>
        </div>
      </div>
    </div>
  );
}

function EventCard({ event, onClick, onSummary, past, delay = 0 }: { event: Event; onClick: () => void; onSummary?: () => void; past?: boolean; delay?: number }) {
  const start = (event.startDate || event.date || '').slice(0, 10);
  const end = (event.endDate || '').slice(0, 10);
  const dateLabel = start && end && end !== start ? `${start} → ${end}` : start;
  const th = themeOf(event.theme);
  const when = past ? null : whenLabel(event);

  return (
    <div role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => { if (e.key === 'Enter') onClick(); }}
      style={{ animationDelay: `${delay * 60}ms` }}
      className={`card overflow-hidden text-left hover:-translate-y-1 hover:shadow-lift transition cursor-pointer animate-fade-up ${past ? 'opacity-90' : ''}`}>
      <div className="h-28 relative overflow-hidden" style={themeStyle(event.theme)}>
        {th.motif.map((m, i) => (
          <span key={i} className="absolute text-white/30 select-none" style={{ left: `${18 + i * 27}%`, top: `${15 + (i % 2) * 40}%`, fontSize: 14 + i * 6 }}>{m}</span>
        ))}
        <span className="absolute right-4 bottom-2 text-5xl drop-shadow-lg">{th.emoji}</span>
        <div className="absolute left-3 top-3 flex gap-1.5">
          {event.role && event.memberStatus !== 'pending' && <span className="chip bg-white/90 text-gray-800 capitalize">{event.role}</span>}
          {past && <span className="chip bg-black/30 text-white">Ended</span>}
          {event.memberStatus === 'pending' && <span className="chip bg-amber-300 text-amber-900">Awaiting approval</span>}
        </div>
      </div>
      <div className="p-4 flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[.12em] text-gray-400">{th.label}{when && <span className="text-pink-600"> · {when}</span>}</p>
          <h3 className="font-bold text-gray-900 text-lg leading-tight truncate" style={{ fontFamily: 'var(--font-display)' }}>{event.name}</h3>
          <div className="flex items-center gap-3 text-sm text-gray-500 mt-1 flex-wrap">
            {dateLabel && <span className="flex items-center gap-1"><Calendar size={13} /> {dateLabel}</span>}
            {event.place && <span className="flex items-center gap-1 truncate"><MapPin size={13} /> {event.place}</span>}
          </div>
          {onSummary && event.memberStatus !== 'pending' && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onSummary(); }}
              className="mt-3 chip bg-indigo-50 text-indigo-700 hover:bg-indigo-100">
              🏅 Summary &amp; thank-you note
            </button>
          )}
        </div>
        <ChevronRight size={18} className="text-gray-300 mt-1" />
      </div>
    </div>
  );
}
