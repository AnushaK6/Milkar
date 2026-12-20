import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Plus, Calendar, MapPin, Users, ChevronRight, LogOut, User } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { Event } from '../lib/types';
import { CreateEventModal } from '../components/CreateEventModal';
import { JoinEventModal } from '../components/JoinEventModal';

export function HomeScreen() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);

  const { data: events = [], isLoading, refetch } = useQuery({
    queryKey: ['events'],
    queryFn: () => api.get<Event[]>('/events'),
  });

  const activeEvents = events.filter((e) => e.status === 'active');
  const endedEvents = events.filter((e) => e.status === 'ended');

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="festive-header px-4 pt-12 pb-10">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-white/80 text-sm">Namaste 🙏 welcome back</p>
            <h1 className="text-xl font-bold">{user?.name || 'Volunteer'} 👋</h1>
          </div>
          <div className="flex gap-2">
            <button onClick={() => navigate('/profile')} className="p-2 glass-chip">
              <User size={18} />
            </button>
            <button onClick={signOut} className="p-2 glass-chip">
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </div>

      <div className="px-4 -mt-6 relative z-10 max-w-3xl mx-auto">
        {/* Action buttons */}
        <div className="flex gap-3 mb-6">
          <button
            onClick={() => setShowCreate(true)}
            className="flex-1 card p-4 flex items-center gap-3 hover:bg-indigo-50 transition-colors"
          >
            <div className="bg-indigo-100 p-2 rounded-lg">
              <Plus className="text-indigo-600" size={20} />
            </div>
            <span className="font-medium text-gray-700">Create Event</span>
          </button>
          <button
            onClick={() => setShowJoin(true)}
            className="flex-1 card p-4 flex items-center gap-3 hover:bg-green-50 transition-colors"
          >
            <div className="bg-green-100 p-2 rounded-lg">
              <Users className="text-green-600" size={20} />
            </div>
            <span className="font-medium text-gray-700">Join Event</span>
          </button>
        </div>

        {/* Active events */}
        {isLoading ? (
          <div className="text-center py-12 text-gray-400">Loading events...</div>
        ) : (
          <>
            {activeEvents.length > 0 && (
              <div className="mb-6">
                <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Active Events</h2>
                <div className="grid sm:grid-cols-2 gap-4">
                  {activeEvents.map((ev) => (
                    <EventCard key={ev.eventId} event={ev} onClick={() => navigate(`/events/${ev.eventId}`)} />
                  ))}
                </div>
              </div>
            )}

            {endedEvents.length > 0 && (
              <div className="mb-6">
                <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Past Events</h2>
                <div className="grid sm:grid-cols-2 gap-4 opacity-90">
                  {endedEvents.map((ev) => (
                    <EventCard key={ev.eventId} event={ev}
                      onClick={() => navigate(`/events/${ev.eventId}`)}
                      onSummary={() => navigate(`/events/${ev.eventId}/summary`)}
                    />
                  ))}
                </div>
              </div>
            )}

            {events.length === 0 && (
              <div className="text-center py-16">
                <div className="text-5xl mb-4">🎪</div>
                <p className="text-gray-500 font-medium">No events yet</p>
                <p className="text-gray-400 text-sm mt-1">Create or join an event to get started</p>
              </div>
            )}
          </>
        )}
      </div>

      {showCreate && <CreateEventModal onClose={() => setShowCreate(false)} onCreated={() => { refetch(); setShowCreate(false); }} />}
      {showJoin && <JoinEventModal onClose={() => setShowJoin(false)} onJoined={() => { refetch(); setShowJoin(false); }} />}
    </div>
  );
}

const COVERS = [
  'from-orange-400 via-pink-500 to-fuchsia-600',
  'from-amber-300 via-orange-500 to-rose-600',
  'from-teal-400 via-emerald-500 to-lime-500',
  'from-fuchsia-500 via-purple-600 to-indigo-700',
  'from-rose-400 via-red-500 to-amber-500',
];
const EMOJI = ['🪔', '🎪', '🌼', '🎉', '🥁', '🪁'];
function hashOf(s: string) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }

function EventCard({ event, onClick, onSummary }: { event: Event; onClick: () => void; onSummary?: () => void }) {
  const start = (event.startDate || event.date || '').slice(0, 10);
  const end = (event.endDate || '').slice(0, 10);
  const dateLabel = start && end && end !== start ? `${start} → ${end}` : start;
  const h = hashOf(event.eventId);

  return (
    <div role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => { if (e.key === 'Enter') onClick(); }}
      className="card overflow-hidden text-left hover:-translate-y-0.5 hover:shadow-lg transition cursor-pointer">
      <div className={`h-20 bg-gradient-to-br ${COVERS[h % COVERS.length]} relative`}
        style={{ backgroundImage: undefined }}>
        <div className="absolute inset-0 opacity-30" style={{ backgroundImage: 'radial-gradient(circle at 10px 10px, white 1.5px, transparent 2px)', backgroundSize: '20px 20px' }} />
        <span className="absolute right-3 bottom-2 text-4xl drop-shadow">{EMOJI[h % EMOJI.length]}</span>
        <div className="absolute left-3 top-3 flex gap-1.5">
          {event.role && <span className="text-[11px] px-2 py-0.5 rounded-full font-semibold bg-white/90 text-gray-800 capitalize">{event.role}</span>}
          {event.status === 'ended' && <span className="text-[11px] px-2 py-0.5 rounded-full font-semibold bg-black/30 text-white">Ended</span>}
        </div>
      </div>
      <div className="p-4 flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <h3 className="font-bold text-gray-900 text-lg leading-tight truncate">{event.name}</h3>
          <div className="flex items-center gap-3 text-sm text-gray-500 mt-0.5 flex-wrap">
            <span className="flex items-center gap-1"><Calendar size={12} /> {dateLabel}</span>
            {event.place && <span className="flex items-center gap-1"><MapPin size={12} /> {event.place}</span>}
          </div>
          {event.memberStatus === 'pending' && (
            <span className="mt-2 inline-block text-xs bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded-full">Waiting for approval</span>
          )}
          {onSummary && event.memberStatus !== 'pending' && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onSummary(); }}
              className="mt-2 inline-flex items-center gap-1 text-xs font-medium bg-purple-50 text-purple-700 border border-purple-100 px-2.5 py-1 rounded-full hover:bg-purple-100">
              🏅 Summary &amp; thank-you note
            </button>
          )}
        </div>
        <ChevronRight size={18} className="text-gray-300 mt-1" />
      </div>
    </div>
  );
}
