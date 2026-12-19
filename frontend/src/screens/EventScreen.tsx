import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Plus, Filter, Bell, Settings, Share2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import type { Event, Task, Member, Notification } from '../lib/types';
import { TaskCard } from '../components/TaskCard';
import { TaskCreationModal } from '../components/TaskCreationModal';
import { BottomNav } from '../components/BottomNav';
import { NotificationDrawer } from '../components/NotificationDrawer';
import { EventEditModal } from '../components/EventEditModal';
import { InviteModal } from '../components/InviteModal';

type Tab = 'needs_people' | 'claimed' | 'done' | 'mine';

export function EventScreen() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { displayField, toggleLanguage, showingEnglish } = useLanguage();
  const [activeTab, setActiveTab] = useState<Tab>('needs_people');
  const [showCreate, setShowCreate] = useState(false);
  const [filterPriority, setFilterPriority] = useState<string>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showEditEvent, setShowEditEvent] = useState(false);
  const [showInvite, setShowInvite] = useState(false);

  const { data: event, refetch: refetchEvent } = useQuery({
    queryKey: ['event', eventId],
    queryFn: () => api.get<Event>(`/events/${eventId}`),
  });

  const { data: tasks = [], refetch: refetchTasks } = useQuery({
    queryKey: ['tasks', eventId],
    queryFn: () => api.get<Task[]>(`/events/${eventId}/tasks`),
    refetchInterval: 15000,
  });

  const { data: members = [] } = useQuery({
    queryKey: ['members', eventId],
    queryFn: () => api.get<Member[]>(`/events/${eventId}/members`),
  });

  const { data: notifications = [] } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<Notification[]>('/notifications'),
    refetchInterval: 30000,
  });
  const unreadHere = notifications.filter((n) => !n.read && (!n.eventId || n.eventId === eventId)).length;

  const myUserId = user?.userId;
  const isAdmin = event?.role === 'creator' || event?.role === 'admin';
  const approvedMember = (event?.memberStatus ?? 'approved') === 'approved';

  const filteredTasks = tasks.filter((t) => {
    if (filterPriority !== 'all' && t.priority !== filterPriority) return false;
    return true;
  });

  const needsPeopleTasks = filteredTasks
    .filter((t) => t.status === 'open' || t.status === 'help_requested' ||
      t.status === 'escalated' ||
      (t.status === 'claimed' && t.claimedCount < t.peopleNeeded))
    .sort((a, b) => {
      // Late tasks float to the very top of Needs People, then priority, then deadline
      const late = (t: Task) =>
        t.deadline && new Date(t.deadline).getTime() < Date.now() &&
        !['done', 'approved'].includes(t.status);
      const la = late(a) ? 0 : 1;
      const lb = late(b) ? 0 : 1;
      if (la !== lb) return la - lb;
      const priorityOrder = { high: 0, medium: 1, low: 2 };
      if (priorityOrder[a.priority] !== priorityOrder[b.priority])
        return priorityOrder[a.priority] - priorityOrder[b.priority];
      if (a.deadline && b.deadline) return new Date(a.deadline).getTime() - new Date(b.deadline).getTime();
      return 0;
    });

  const claimedTasks = filteredTasks.filter((t) =>
    (t.status === 'claimed' || t.status === 'help_requested') && t.claimedCount >= t.peopleNeeded
  );

  const doneTasks = filteredTasks.filter((t) =>
    t.status === 'done' || t.status === 'approved' || t.status === 'needs_fixing'
  );

  const mineTasks = filteredTasks.filter(
    (t) => t.claimedBy?.includes(myUserId || '') || t.createdBy === myUserId
  );

  const volunteered = filteredTasks.filter(
    (t) => t.claimedBy?.includes(myUserId || '') && t.createdBy !== myUserId
  );
  const posted = filteredTasks.filter((t) => t.createdBy === myUserId);

  const tabTasks = { needs_people: needsPeopleTasks, claimed: claimedTasks, done: doneTasks, mine: mineTasks };
  const currentTasks = tabTasks[activeTab];
  // Needs-people stays one focused column; other tabs lay cards out side by side
  // on wider screens (especially the Mine tab).
  const listLayout = activeTab === 'needs_people'
    ? 'space-y-3'
    : 'grid grid-cols-1 sm:grid-cols-2 gap-3 items-start';

  const dateRange = event
    ? (event.startDate || event.endDate
        ? `${(event.startDate || event.date || '').slice(0, 10)}${event.endDate && event.endDate !== (event.startDate || event.date) ? ` → ${event.endDate.slice(0, 10)}` : ''}`
        : event.date)
    : '';

  const memberMap = Object.fromEntries(members.map((m) => [m.userId, m]));

  return (
    <div className="min-h-screen bg-gray-50 pb-20">
      {/* Header */}
      <div className="bg-indigo-600 text-white px-4 pt-12 pb-4">
        <div className="flex items-center gap-3 mb-2">
          <button onClick={() => navigate('/')} className="p-1">
            <ArrowLeft size={20} />
          </button>
          <div className="flex-1">
            <h1 className="text-lg font-bold">{event?.name}</h1>
            <p className="text-indigo-200 text-xs">
              {dateRange} {event?.place && `· ${event.place}`}
            </p>
          </div>
          <button onClick={() => setShowNotifications(true)} className="relative p-2 bg-indigo-500 rounded-full">
            <Bell size={16} />
            {unreadHere > 0 && <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs rounded-full px-1.5 min-w-[18px]">{unreadHere > 9 ? '9+' : unreadHere}</span>}
          </button>
          <button onClick={toggleLanguage} className={`text-xs font-bold px-2 py-1 rounded-full ${showingEnglish ? 'bg-white text-indigo-600' : 'bg-indigo-500 text-white'}`} title="Toggle language">
            {showingEnglish ? 'EN' : (user?.preferredLanguage || 'EN').toUpperCase().slice(0,2)}
          </button>
          {event && (
            <button onClick={() => setShowInvite(true)} className="p-2 bg-indigo-500 rounded-full" title="Invite / share">
              <Share2 size={16} />
            </button>
          )}
          {isAdmin && (
            <button onClick={() => setShowEditEvent(true)} className="p-2 bg-indigo-500 rounded-full" title="Edit event">
              <Settings size={16} />
            </button>
          )}
        </div>
        {event?.role && (
          <span className="text-xs bg-indigo-500 px-2 py-1 rounded-full">{event.role}</span>
        )}
      </div>

      {/* Tabs */}
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="flex overflow-x-auto">
          {[
            { key: 'needs_people', label: 'Needs People', count: needsPeopleTasks.length },
            { key: 'claimed', label: 'Claimed', count: claimedTasks.length },
            { key: 'done', label: 'Done', count: doneTasks.length },
            { key: 'mine', label: 'Mine', count: mineTasks.length },
          ].map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key as Tab)}
              className={`flex-shrink-0 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
                activeTab === tab.key
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              {tab.label}
              {tab.count > 0 && (
                <span className={`ml-1.5 text-xs px-1.5 py-0.5 rounded-full ${
                  activeTab === tab.key ? 'bg-indigo-100 text-indigo-600' : 'bg-gray-100 text-gray-500'
                }`}>
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Filter bar */}
      <div className="px-4 py-2 bg-white border-b border-gray-100 flex items-center gap-2">
        <button onClick={() => setShowFilters(!showFilters)} className="flex items-center gap-1 text-xs text-gray-500 border rounded-full px-3 py-1">
          <Filter size={12} /> Filter
        </button>
        {showFilters && (
          <>
            {['all', 'high', 'medium', 'low'].map((p) => (
              <button
                key={p}
                onClick={() => setFilterPriority(p)}
                className={`text-xs rounded-full px-3 py-1 capitalize ${filterPriority === p ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600'}`}
              >
                {p}
              </button>
            ))}
          </>
        )}
      </div>

      {/* Task list */}
      {activeTab === 'mine' ? (
        <div className="px-4 py-4 space-y-6">
          <section>
            <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
              Volunteered for ({volunteered.length})
            </h3>
            {volunteered.length === 0 ? (
              <p className="text-sm text-gray-400 py-2">Nothing claimed yet</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                {volunteered.map((task) => (
                  <TaskCard
                    key={task.taskId}
                    task={task}
                    currentUserId={myUserId || ''}
                    memberMap={memberMap}
                    onUpdate={refetchTasks}
                    onClick={() => navigate(`/tasks/${task.taskId}`)}
                    displayTitle={displayField(task, 'title')}
                  />
                ))}
              </div>
            )}
          </section>

          <section>
            <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
              Posted by me ({posted.length})
            </h3>
            {posted.length === 0 ? (
              <p className="text-sm text-gray-400 py-2">You haven't posted tasks</p>
            ) : (
              <>
                <p className="text-xs text-gray-400 mb-2">
                  Status and reviews of everything you posted live here — tap a card to review completions.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                  {posted.map((task) => (
                    <div key={task.taskId} className="relative">
                      {task.status === 'done' && (
                        <span className="absolute top-2 right-2 z-10 bg-amber-500 text-white text-xs px-2 py-0.5 rounded-full shadow">
                          Review needed
                        </span>
                      )}
                      <TaskCard
                        task={task}
                        currentUserId={myUserId || ''}
                        memberMap={memberMap}
                        onUpdate={refetchTasks}
                        onClick={() => navigate(`/tasks/${task.taskId}`)}
                    displayTitle={displayField(task, 'title')}
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>
      ) : (
        <div className={`px-4 py-4 ${listLayout}`}>
          {currentTasks.length === 0 ? (
            <div className="text-center py-12 sm:col-span-2">
              <p className="text-gray-400">No tasks here</p>
            </div>
          ) : (
            currentTasks.map((task) => (
              <TaskCard
                key={task.taskId}
                task={task}
                currentUserId={myUserId || ''}
                memberMap={memberMap}
                onUpdate={refetchTasks}
                onClick={() => navigate(`/tasks/${task.taskId}`)}
                    displayTitle={displayField(task, 'title')}
              />
            ))
          )}
        </div>
      )}

      {/* FAB */}
      {approvedMember && (
        <button
          onClick={() => setShowCreate(true)}
          className="fixed bottom-24 right-4 bg-indigo-600 text-white rounded-full p-4 shadow-lg hover:bg-indigo-700 transition-colors z-20"
        >
          <Plus size={24} />
        </button>
      )}

      {showCreate && eventId && (
        <TaskCreationModal
          eventId={eventId}
          onClose={() => setShowCreate(false)}
          onCreated={() => { refetchTasks(); setShowCreate(false); }}
        />
      )}

      {showNotifications && <NotificationDrawer eventId={eventId} onClose={() => setShowNotifications(false)} />}
      {showEditEvent && event && (
        <EventEditModal
          event={event}
          onClose={() => setShowEditEvent(false)}
          onSaved={() => { setShowEditEvent(false); refetchEvent(); }}
        />
      )}
      {showInvite && event && (
        <InviteModal event={event} onClose={() => setShowInvite(false)} onMembersChanged={refetchEvent} />
      )}

      <BottomNav eventId={eventId!} active="tasks" />
    </div>
  );
}
