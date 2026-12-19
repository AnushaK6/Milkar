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
      <div className="bg-indigo-600 text-white px-4 pt-12 pb-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-indigo-200 text-sm">Welcome back</p>
            <h1 className="text-xl font-bold">{user?.name || 'Volunteer'} 👋</h1>
          </div>
          <div className="flex gap-2">
            <button onClick={() => navigate('/profile')} className="p-2 bg-indigo-500 rounded-full">
              <User size={18} />
            </button>
            <button onClick={signOut} className="p-2 bg-indigo-500 rounded-full">
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </div>

      <div className="px-4 -mt-3">
        {/* Action buttons */}
        <div className="flex gap-3 mb-6">
          <button
            onClick={() => setShowCreate(true)}
            className="flex-1 bg-white rounded-xl shadow-sm border border-gray-100 p-4 flex items-center gap-3 hover:bg-indigo-50 transition-colors"
          >
            <div className="bg-indigo-100 p-2 rounded-lg">
              <Plus className="text-indigo-600" size={20} />
            </div>
            <span className="font-medium text-gray-700">Create Event</span>
          </button>
          <button
            onClick={() => setShowJoin(true)}
            className="flex-1 bg-white rounded-xl shadow-sm border border-gray-100 p-4 flex items-center gap-3 hover:bg-green-50 transition-colors"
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
                <div className="space-y-3">
                  {activeEvents.map((ev) => (
                    <EventCard key={ev.eventId} event={ev} onClick={() => navigate(`/events/${ev.eventId}`)} />
                  ))}
                </div>
              </div>
            )}

            {endedEvents.length > 0 && (
              <div className="mb-6">
                <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Past Events</h2>
                <div className="space-y-3 opacity-80">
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

function EventCard({ event, onClick, onSummary }: { event: Event; onClick: () => void; onSummary?: () => void }) {
  const roleBadge = { creator: 'bg-purple-100 text-purple-700', admin: 'bg-blue-100 text-blue-700', member: 'bg-gray-100 text-gray-600' };
  const start = (event.startDate || event.date || '').slice(0, 10);
  const end = (event.endDate || '').slice(0, 10);
  const dateLabel = start && end && end !== start ? `${start} → ${end}` : start;

  return (
    <div role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => { if (e.key === 'Enter') onClick(); }}
      className="w-full bg-white rounded-xl shadow-sm border border-gray-100 p-4 text-left hover:shadow-md transition-shadow cursor-pointer">
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <div className="flex items-center gap-2 mb-1">
            <h3 className="font-semibold text-gray-900">{event.name}</h3>
            {event.role && (
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${roleBadge[event.role]}`}>
                {event.role}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-sm text-gray-500">
            <span className="flex items-center gap-1">
              <Calendar size={12} /> {dateLabel}
            </span>
            {event.place && (
              <span className="flex items-center gap-1">
                <MapPin size={12} /> {event.place}
              </span>
            )}
          </div>
          {event.memberStatus === 'pending' && (
            <span className="mt-2 inline-block text-xs bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded-full">
              Waiting for approval
            </span>
          )}
          {onSummary && event.memberStatus !== 'pending' && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onSummary(); }}
              className="mt-2 inline-flex items-center gap-1 text-xs font-medium bg-purple-50 text-purple-700 border border-purple-100 px-2.5 py-1 rounded-full hover:bg-purple-100">
              🏅 Summary &amp; thank-you note
            </button>
          )}
        </div>
        <ChevronRight size={16} className="text-gray-400 mt-1" />
      </div>
    </div>
  );
}
