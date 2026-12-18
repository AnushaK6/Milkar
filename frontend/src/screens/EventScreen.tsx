import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Plus, Filter } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { Event, Task, Member } from '../lib/types';
import { TaskCard } from '../components/TaskCard';
import { TaskCreationModal } from '../components/TaskCreationModal';
import { BottomNav } from '../components/BottomNav';

type Tab = 'needs_people' | 'claimed' | 'done' | 'mine';

export function EventScreen() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<Tab>('needs_people');
  const [showCreate, setShowCreate] = useState(false);
  const [filterPriority, setFilterPriority] = useState<string>('all');
  const [showFilters, setShowFilters] = useState(false);

  const { data: event } = useQuery({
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

  const myUserId = user?.userId;

  const filteredTasks = tasks.filter((t) => {
    if (filterPriority !== 'all' && t.priority !== filterPriority) return false;
    return true;
  });

  const needsPeopleTasks = filteredTasks
    .filter((t) => t.status === 'open' || t.status === 'help_requested' ||
      (t.status === 'claimed' && t.claimedCount < t.peopleNeeded))
    .sort((a, b) => {
      const priorityOrder = { high: 0, medium: 1, low: 2 };
      if (priorityOrder[a.priority] !== priorityOrder[b.priority])
        return priorityOrder[a.priority] - priorityOrder[b.priority];
      if (a.deadline && b.deadline) return new Date(a.deadline).getTime() - new Date(b.deadline).getTime();
      return 0;
    });

  const claimedTasks = filteredTasks.filter((t) =>
    (t.status === 'claimed' || t.status === 'help_requested') && t.claimedCount >= t.peopleNeeded
  );

  const doneTasks = filteredTasks.filter((t) => t.status === 'done' || t.status === 'approved');

  const mineTasks = filteredTasks.filter(
    (t) => t.claimedBy?.includes(myUserId || '') || t.createdBy === myUserId
  );

  const tabTasks = { needs_people: needsPeopleTasks, claimed: claimedTasks, done: doneTasks, mine: mineTasks };
  const currentTasks = tabTasks[activeTab];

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
            <p className="text-indigo-200 text-xs">{event?.date} {event?.place && `· ${event.place}`}</p>
          </div>
          {event?.role && (
            <span className="text-xs bg-indigo-500 px-2 py-1 rounded-full">{event.role}</span>
          )}
        </div>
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
      <div className="px-4 py-4 space-y-3">
        {currentTasks.length === 0 ? (
          <div className="text-center py-12">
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
            />
          ))
        )}
      </div>

      {/* FAB */}
      {event?.memberStatus === 'approved' && (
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

      <BottomNav eventId={eventId!} active="tasks" />
    </div>
  );
}
