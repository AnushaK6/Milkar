import { useEffect, useRef, type ReactNode } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, MapPin, Hourglass, Mail, Check, X, UserX } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../lib/api';
import { themeStyle, themeOf, useOccasion } from '../lib/themes';
import { OccasionDecor } from './OccasionDecor';
import { useAuth } from '../contexts/AuthContext';
import { confetti } from '../lib/confetti';
import type { Event } from '../lib/types';

const fmt = (d?: string) => {
  if (!d) return '';
  try { return new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return d; }
};

/**
 * Wraps every event screen. Only approved members get past it — someone who
 * has asked to join, or has an invite they haven't answered, sees just the
 * public card (name, dates, place, description) and the right next step.
 * The server enforces the same rule; this keeps the UI from even asking.
 */
export function EventGate({ children }: { children: ReactNode }) {
  const { eventId } = useParams<{ eventId: string }>();
  const qc = useQueryClient();
  const { data: event, error, isLoading } = useQuery({
    queryKey: ['event', eventId],
    queryFn: () => api.get<Event>(`/events/${eventId}`),
    retry: false,
    // While a join request waits, keep checking (a light GET) so the person is
    // let in the moment an organiser approves — no manual reload needed.
    refetchInterval: (q) => (q.state.data?.memberStatus === 'pending' ? 5000 : false),
    refetchIntervalInBackground: false,
  });
  // Every screen inside the event wears its occasion (colours, font, pattern)
  useOccasion(event ? event.theme || 'celebration' : undefined);

  // pending → approved while this screen is open: celebrate and open the event
  const wasPending = useRef(false);
  useEffect(() => {
    if (event?.memberStatus === 'pending') { wasPending.current = true; return; }
    if (wasPending.current && event && !event.preview && (!event.memberStatus || event.memberStatus === 'approved')) {
      wasPending.current = false;
      toast.success(`You're in! Welcome to ${event.name}`, { duration: 5000 });
      confetti({ count: 90, originY: 0.3 });
      qc.invalidateQueries({ queryKey: ['events'] });
      qc.invalidateQueries({ queryKey: ['tasks', eventId] });
      qc.invalidateQueries({ queryKey: ['members', eventId] });
    }
  }, [event, eventId, qc]);

  if (isLoading) {
    return (
      <div className="min-h-screen">
        <div className="festive-header px-4 pt-12 pb-10"><div className="skeleton h-6 w-40 rounded-lg opacity-40" /></div>
        <div className="p-4 space-y-3 max-w-2xl mx-auto">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-20 rounded-2xl" />)}</div>
      </div>
    );
  }
  if (error || !event) return <NotMember message={(error as Error)?.message} />;
  if (event.preview || (event.memberStatus && event.memberStatus !== 'approved')) return <OutsideView event={event} />;
  return <>{children}</>;
}

function NotMember({ message }: { message?: string }) {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="card p-6 max-w-sm w-full text-center space-y-3">
        <UserX className="mx-auto text-gray-400" size={36} />
        <p className="font-semibold text-gray-900">{message || "You're not part of this event"}</p>
        <p className="text-sm text-gray-500">If you think this is a mistake, ask an organiser for a fresh invite link.</p>
        <button onClick={() => navigate('/')} className="btn-primary w-full">Back to my events</button>
      </div>
    </div>
  );
}

function OutsideView({ event }: { event: Event }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuth();
  const invited = event.memberStatus === 'invited';
  const theme = themeOf(event.theme);
  const start = event.startDate || event.date;
  const end = event.endDate && event.endDate !== start ? event.endDate : null;

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ['event', event.eventId] });
    qc.invalidateQueries({ queryKey: ['events'] });
    qc.invalidateQueries({ queryKey: ['notifications'] });
  };

  const answer = useMutation({
    mutationFn: (a: 'accept' | 'decline') => api.post<{ status: string | null }>(`/events/${event.eventId}/invite/${a}`),
    onSuccess: (_r, a) => {
      refreshAll();
      if (a === 'accept') { toast.success(`Welcome to ${event.name}!`); confetti({ count: 90, originY: 0.3 }); }
      else { toast('Invite declined'); navigate('/'); }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const withdraw = useMutation({
    mutationFn: () => api.delete(`/events/${event.eventId}/members/${user?.userId}`),
    onSuccess: () => { refreshAll(); toast('Request withdrawn'); navigate('/'); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="min-h-screen">
      <div className="festive-header px-4 pt-12 pb-10" style={themeStyle(event.theme)}>
        <OccasionDecor theme={event.theme} />
        <button onClick={() => navigate('/')} className="p-2 glass-chip mb-4" aria-label="Back"><ArrowLeft size={18} /></button>
        <p className="text-white/80 text-sm">{theme.emoji} {invited ? "You're invited" : 'Join request sent'}</p>
        <h1 className="text-2xl font-extrabold mt-1">{event.name}</h1>
      </div>

      <div className="px-4 -mt-6 max-w-lg mx-auto space-y-4 relative">
        <div className="card p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm text-gray-700">
            <CalendarDays size={16} className="text-indigo-500" />
            <span>{fmt(start)}{end ? ` – ${fmt(end)}` : ''}</span>
          </div>
          {event.place && (
            <div className="flex items-center gap-2 text-sm text-gray-700"><MapPin size={16} className="text-pink-500" /> {event.place}</div>
          )}
          {event.description && <p className="text-sm text-gray-600 whitespace-pre-line">{event.description}</p>}
        </div>

        {invited ? (
          <div className="card p-5 space-y-4">
            <p className="text-sm text-gray-700 flex items-start gap-2">
              <Mail size={16} className="text-indigo-500 mt-0.5 flex-shrink-0" />
              <span><strong>{event.invitedByName || 'An organiser'}</strong> invited you to help with this event. You'll only join if you accept.</span>
            </p>
            {event.status === 'ended' ? (
              <p className="text-sm text-gray-500">This event has already ended.</p>
            ) : (
              <div className="flex gap-2">
                <button onClick={() => answer.mutate('decline')} disabled={answer.isPending}
                  className="btn-ghost flex-1"><X size={16} /> Decline</button>
                <button onClick={() => answer.mutate('accept')} disabled={answer.isPending}
                  className="btn-festive flex-1"><Check size={16} /> Accept & join</button>
              </div>
            )}
          </div>
        ) : (
          <div className="card p-5 space-y-3 text-center">
            <Hourglass className="mx-auto text-amber-500" size={30} />
            <p className="font-semibold text-gray-900">Waiting for an organiser to approve you</p>
            <p className="text-sm text-gray-500">Tasks, people and updates open up once you're approved. Keep this page open — it opens by itself the moment you're let in.</p>
            <button onClick={() => withdraw.mutate()} disabled={withdraw.isPending} className="text-sm text-red-500 font-medium">Withdraw request</button>
          </div>
        )}
      </div>
    </div>
  );
}
