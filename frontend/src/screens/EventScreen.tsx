import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Plus, Bell, Settings, Share2, Trophy, Flag, Hourglass } from 'lucide-react';
import { LanguageMenu } from '../components/LanguageMenu';
import { TaskFilters } from '../components/TaskFilters';
import { applyTaskFilters, activeFilterCount, EMPTY_FILTERS, type TaskFilterState } from '../lib/taskFilters';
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
import { useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';

type Tab = 'needs_people' | 'claimed' | 'done' | 'mine';

export function EventScreen() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { displayField, t } = useLanguage();

  const endEventMutation = useMutation({
    mutationFn: () => api.post(`/events/${eventId}/end`),
    onSuccess: () => {
      toast.success('Event ended — thank-you notes sent to everyone 🎉');
      setShowEndConfirm(false);
      navigate(`/events/${eventId}/summary`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const [activeTab, setActiveTab] = useState<Tab>('needs_people');
  const [showCreate, setShowCreate] = useState(false);
  // Filters persist per event for the browser session
  const filterKey = `milkar.filters.${eventId}`;
  const [filters, setFiltersState] = useState<TaskFilterState>(() => {
    try { return { ...EMPTY_FILTERS, ...JSON.parse(sessionStorage.getItem(filterKey) || '{}') }; } catch { return EMPTY_FILTERS; }
  });
  const setFilters = (f: TaskFilterState) => { setFiltersState(f); sessionStorage.setItem(filterKey, JSON.stringify(f)); };
  const [showFilters, setShowFilters] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showEditEvent, setShowEditEvent] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [showEndConfirm, setShowEndConfirm] = useState(false);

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

  const filteredTasks = applyTaskFilters(tasks, filters, {
    userId: myUserId,
    text: (t) => `${displayField(t, 'title')} ${displayField(t, 'description')}`,
  });

  // Order comes from the chosen sort (default: late first, then priority, then deadline)
  const needsPeopleTasks = filteredTasks
    .filter((t) => t.status === 'open' || t.status === 'help_requested' ||
      t.status === 'escalated' ||
      (t.status === 'claimed' && t.claimedCount < t.peopleNeeded));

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
          <LanguageMenu />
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
        <div className="flex items-center gap-2 flex-wrap">
          {event?.role && (
            <span className="text-xs bg-white/15 px-2 py-1 rounded-full capitalize">{event.role}</span>
          )}
          <span className="flex-1" />
          {approvedMember && event && (
            <button onClick={() => navigate(`/events/${eventId}/summary`)} className="text-xs bg-white/15 hover:bg-white/25 px-2.5 py-1 rounded-full font-medium flex items-center gap-1">
              <Trophy size={12} /> {t('summary')}
            </button>
          )}
          {event?.role === 'creator' && event?.status === 'active' && (
            <button onClick={() => setShowEndConfirm(true)} className="text-xs bg-rose-500 hover:bg-rose-600 text-white px-2.5 py-1 rounded-full font-medium flex items-center gap-1" title={t('endEvent')}>
              <Flag size={12} /> {t('endEvent')}
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="flex overflow-x-auto">
          {[
            { key: 'needs_people', label: t('needsPeople'), count: needsPeopleTasks.length },
            { key: 'claimed', label: t('claimed'), count: claimedTasks.length },
            { key: 'done', label: t('done'), count: doneTasks.length },
            { key: 'mine', label: t('mine'), count: mineTasks.length },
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

      {/* Search + fine-grained filters */}
      <TaskFilters value={filters} onChange={setFilters} open={showFilters} onToggle={() => setShowFilters((v) => !v)}
        resultCount={filteredTasks.length} />

      {/* Ended event banner */}
      {event?.status === 'ended' && (
        <div className="mx-4 mt-4 bg-purple-50 border border-purple-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold text-purple-800">{t('eventEnded')}</p>
            <p className="text-xs text-purple-600">Your thank-you note and the event wrap-up are ready</p>
          </div>
          <button
            onClick={() => navigate(`/events/${eventId}/summary`)}
            className="bg-purple-600 text-white text-xs font-medium px-3 py-2 rounded-lg ml-3 flex-shrink-0"
          >
            {t('viewSummary')} →
          </button>
        </div>
      )}

      {/* Pending approval banner */}
      {event && !approvedMember && (
        <div className="mx-4 mt-4 bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center gap-3">
          <Hourglass size={18} className="text-amber-500 flex-shrink-0" />
          <div>
            <p className="text-sm font-semibold text-amber-800">Waiting for approval</p>
            <p className="text-xs text-amber-700">An admin has been notified. You can look around; you'll be able to take tasks once approved.</p>
          </div>
        </div>
      )}

      {/* Task list */}
      {activeTab === 'mine' ? (
        <div className="px-4 py-4 space-y-6">
          <section>
            <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
              {t('volunteered')} ({volunteered.length})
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
              {t('postedByMe')} ({posted.length})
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
              <p className="text-gray-400">{t('noTasks')}</p>
              {activeFilterCount(filters) > 0 && (
                <button onClick={() => setFilters({ ...EMPTY_FILTERS, sort: filters.sort })} className="mt-2 text-sm text-indigo-600 font-medium">Clear filters</button>
              )}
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
      {approvedMember && event?.status !== 'ended' && (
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

      {/* End event confirmation dialog */}
      {showEndConfirm && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm space-y-4">
            <h2 className="text-lg font-bold text-gray-900">{t('endEvent')}?</h2>
            <p className="text-sm text-gray-600">
              This marks <strong>{event?.name}</strong> as ended. Every member gets a thank-you note written from their real record (tasks done, kudos), in their own language, and anyone with unsettled expenses gets a reminder.
            </p>
            {needsPeopleTasks.length + claimedTasks.length > 0 && (
              <p className="text-xs bg-amber-50 text-amber-700 rounded-lg px-3 py-2">
                {needsPeopleTasks.length + claimedTasks.length} task(s) are still open or in progress.
              </p>
            )}
            <p className="text-xs text-gray-400">This cannot be undone. No new tasks can be posted afterwards.</p>
            <div className="flex gap-3">
              <button onClick={() => setShowEndConfirm(false)} className="flex-1 border border-gray-200 text-gray-600 rounded-xl py-3 text-sm">
                Cancel
              </button>
              <button
                onClick={() => endEventMutation.mutate()}
                disabled={endEventMutation.isPending}
                className="flex-1 bg-red-600 text-white rounded-xl py-3 text-sm font-medium"
              >
                {endEventMutation.isPending ? 'Ending…' : 'Yes, end event'}
              </button>
            </div>
          </div>
        </div>
      )}

      <BottomNav eventId={eventId!} active="tasks" />
    </div>
  );
}
