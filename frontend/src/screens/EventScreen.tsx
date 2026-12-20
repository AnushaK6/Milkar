import { themeStyle, themeOf } from '../lib/themes';
import { OccasionDecor } from '../components/OccasionDecor';
import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Plus, Bell, Settings, Share2, Trophy, Flag, Hourglass, ChevronDown, ChevronUp, Sparkles, Trash2 } from 'lucide-react';
import { DeleteEventDialog } from '../components/DeleteEventDialog';
import { AskMilkar } from '../components/AskMilkar';
import { confetti } from '../lib/confetti';
import { useNow } from '../lib/useNow';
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

type Scope = 'all' | 'mine' | 'posted';
type ColumnKey = 'needs' | 'progress' | 'done';

interface ExpenseLite { status: string; canApprove?: boolean }

export function EventScreen() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { displayField, t } = useLanguage();

  const endEventMutation = useMutation({
    mutationFn: () => api.post(`/events/${eventId}/end`),
    onSuccess: () => {
      toast.success('Event ended — thank-you notes sent to everyone 🎉');
      confetti({ count: 160, originY: 0.4 });
      setShowEndConfirm(false);
      navigate(`/events/${eventId}/summary`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const scopeKey = `milkar.scope.${eventId}`;
  const [scope, setScopeState] = useState<Scope>(() => (sessionStorage.getItem(scopeKey) as Scope) || 'all');
  const setScope = (s: Scope) => { setScopeState(s); sessionStorage.setItem(scopeKey, s); };
  const [expanded, setExpanded] = useState<Record<ColumnKey, boolean>>({ needs: false, progress: false, done: false });
  const [showCreate, setShowCreate] = useState(false);
  // Filters persist per event for the browser session
  const filterKey = `milkar.filters.${eventId}`;
  const [filters, setFiltersState] = useState<TaskFilterState>(() => {
    try { return { ...EMPTY_FILTERS, ...JSON.parse(sessionStorage.getItem(filterKey) || '{}') }; } catch { return EMPTY_FILTERS; }
  });
  const setFilters = (f: TaskFilterState) => { setFiltersState(f); sessionStorage.setItem(filterKey, JSON.stringify(f)); };
  const [showFilters, setShowFilters] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showAsk, setShowAsk] = useState(false);
  const [showEditEvent, setShowEditEvent] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const { data: event, refetch: refetchEvent } = useQuery({
    queryKey: ['event', eventId],
    queryFn: () => api.get<Event>(`/events/${eventId}`),
  });

  const { data: tasks = [], refetch: refetchTasks, isLoading: tasksLoading } = useQuery({
    queryKey: ['tasks', eventId],
    queryFn: () => api.get<Task[]>(`/events/${eventId}/tasks`),
    refetchInterval: 15000,
  });

  const { data: members = [], isLoading: membersLoading } = useQuery({
    queryKey: ['members', eventId],
    queryFn: () => api.get<Member[]>(`/events/${eventId}/members`),
  });

  const { data: notifications = [] } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<Notification[]>('/notifications'),
    refetchInterval: 30000,
  });
  const unreadList = notifications.filter((n) => !n.read && (!n.eventId || n.eventId === eventId));
  const unreadHere = unreadList.length;

  // Until the first task list arrives, show placeholders rather than "0 of 0"
  const loadingTasks = tasksLoading && tasks.length === 0;
  const Dots = () => <span className="inline-block w-5 h-3 align-middle rounded skeleton opacity-60" />;

  const now = useNow();
  const myUserId = user?.userId || '';
  const isAdmin = event?.role === 'creator' || event?.role === 'admin';
  const approvedMember = (event?.memberStatus ?? 'approved') === 'approved';
  const ended = event?.status === 'ended';

  const { data: money } = useQuery({
    queryKey: ['event-expenses', eventId],
    queryFn: () => api.get<{ expenses: ExpenseLite[] }>(`/events/${eventId}/expenses`),
    enabled: !!event && approvedMember,
  });
  const moneyToApprove = (money?.expenses || []).filter((e) => e.status === 'pending' && e.canApprove).length;

  const filteredTasks = applyTaskFilters(tasks, filters, {
    userId: myUserId,
    text: (t) => `${displayField(t, 'title')} ${displayField(t, 'description')}`,
  });
  const scoped = filteredTasks.filter((tk) =>
    scope === 'mine' ? tk.claimedBy?.includes(myUserId)
      : scope === 'posted' ? tk.createdBy === myUserId
        : true);

  // Order comes from the chosen sort (default: late first, then priority, then deadline)
  const isFinished = (tk: Task) => tk.status === 'done' || tk.status === 'approved' || tk.status === 'needs_fixing';
  const needsPeopleTasks = scoped.filter((tk) => !isFinished(tk) && tk.status !== 'cancelled' && (tk.claimedCount || 0) < tk.peopleNeeded);
  const claimedTasks = scoped.filter((tk) => !isFinished(tk) && tk.status !== 'cancelled' && (tk.claimedCount || 0) >= tk.peopleNeeded);
  const doneTasks = scoped.filter(isFinished);

  // "For you" — the things that need *me*, pulled up from everywhere
  const myActive = tasks.filter((tk) => tk.claimedBy?.includes(myUserId) && !isFinished(tk) && tk.status !== 'cancelled');
  const myNeedsFixing = tasks.filter((tk) => tk.claimedBy?.includes(myUserId) && tk.status === 'needs_fixing');
  const reviewsForMe = tasks.filter((tk) => tk.createdBy === myUserId && tk.status === 'done');
  const pendingMembers = isAdmin ? members.filter((m) => m.status === 'pending').length : 0;
  const lateCount = tasks.filter((tk) => tk.deadline && new Date(tk.deadline).getTime() < now && !isFinished(tk) && tk.status !== 'cancelled').length;
  const openSpots = tasks.filter((tk) => !isFinished(tk) && tk.status !== 'cancelled')
    .reduce((n, tk) => n + Math.max(0, tk.peopleNeeded - (tk.claimedCount || 0)), 0);
  const total = tasks.filter((tk) => tk.status !== 'cancelled').length;
  const doneCount = tasks.filter((tk) => tk.status === 'done' || tk.status === 'approved').length;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;

  const dateRange = event
    ? (event.startDate || event.endDate
        ? `${(event.startDate || event.date || '').slice(0, 10)}${event.endDate && event.endDate !== (event.startDate || event.date) ? ` → ${event.endDate.slice(0, 10)}` : ''}`
        : event.date)
    : '';

  const memberMap = Object.fromEntries(members.map((m) => [m.userId, m]));
  const occasion = themeOf(event?.theme);

  const forYou = [
    unreadHere > 0 && { key: 'notifs', emoji: '🔔', title: `${unreadHere} new update${unreadHere > 1 ? 's' : ''}`, sub: unreadList[0]?.message || unreadList[0]?.text || 'Tap to see', tone: 'from-violet-600 to-indigo-600', onClick: () => setShowNotifications(true) },
    myNeedsFixing.length > 0 && { key: 'fix', emoji: '🛠️', title: `${myNeedsFixing.length} to fix`, sub: 'Sent back by the poster', tone: 'from-rose-500 to-orange-500', onClick: () => navigate(`/tasks/${myNeedsFixing[0].taskId}`) },
    { key: 'mine', emoji: '🙋', title: loadingTasks ? "I'm on…" : `${myActive.length} I'm on`, sub: loadingTasks ? 'Loading your tasks' : myActive[0] ? displayField(myActive[0], 'title') : 'Pick something below', tone: 'from-pink-500 to-fuchsia-600', onClick: () => setScope('mine') },
    reviewsForMe.length > 0 && { key: 'review', emoji: '✅', title: `${reviewsForMe.length} to review`, sub: 'Marked done on tasks you posted', tone: 'from-amber-400 to-orange-500', onClick: () => reviewsForMe.length === 1 ? navigate(`/tasks/${reviewsForMe[0].taskId}`) : setScope('posted') },
    pendingMembers > 0 && { key: 'members', emoji: '👋', title: `${pendingMembers} waiting to join`, sub: 'Approve new members', tone: 'from-sky-500 to-indigo-500', onClick: () => navigate(`/events/${eventId}/people`) },
    moneyToApprove > 0 && { key: 'money', emoji: '💰', title: `${moneyToApprove} money request${moneyToApprove > 1 ? 's' : ''}`, sub: 'Need your approval', tone: 'from-emerald-500 to-teal-500', onClick: () => navigate(`/events/${eventId}/money`) },
  ].filter(Boolean) as Array<{ key: string; emoji: string; title: string; sub: string; tone: string; onClick: () => void }>;

  const columns: Array<{ key: ColumnKey; title: string; emoji: string; tasks: Task[]; tint: string }> = [
    { key: 'needs', title: t('needsPeople'), emoji: '🙌', tasks: needsPeopleTasks, tint: 'bg-amber-50/70 border-amber-100' },
    { key: 'progress', title: t('claimed'), emoji: '⏳', tasks: claimedTasks, tint: 'bg-indigo-50/60 border-indigo-100' },
    { key: 'done', title: t('done'), emoji: '🎉', tasks: doneTasks, tint: 'bg-emerald-50/70 border-emerald-100' },
  ];
  const COLLAPSED = 4;

  return (
    <div className="min-h-screen pb-24">
      {/* Header + hero, dressed in the event's occasion */}
      <div className="festive-header px-4 pt-10 pb-8" style={themeStyle(event?.theme)}>
        {event && <OccasionDecor theme={event.theme} />}
        <div className="max-w-6xl mx-auto">
          <div className="flex items-center gap-2 mb-3">
            <button onClick={() => navigate('/')} className="p-2 glass-chip" title="All events"><ArrowLeft size={18} /></button>
            <div className="flex-1 min-w-0">
              {event ? <h1 className="text-xl sm:text-2xl font-extrabold truncate">{event.name}</h1> : <div className="h-6 w-44 rounded-lg skeleton opacity-40" />}
              <p className="text-white/80 text-xs truncate">{dateRange} {event?.place && `· ${event.place}`}</p>
              {event && <p className="text-white/90 text-xs sm:text-sm mt-0.5 truncate" style={{ fontFamily: 'var(--font-display)' }}>{occasion.emoji} {occasion.tagline}</p>}
            </div>
            {event && approvedMember && (
              <button onClick={() => setShowAsk(true)} className="p-2 glass-chip flex items-center gap-1" title="Ask Milkar">
                <Sparkles size={16} /><span className="hidden sm:inline text-xs font-semibold pr-0.5">Ask Milkar</span>
              </button>
            )}
            <button onClick={() => setShowNotifications(true)} className="relative p-2 glass-chip">
              <Bell size={16} />
              {unreadHere > 0 && <span className="absolute -top-1 -right-1 bg-amber-400 text-amber-950 font-bold text-[10px] rounded-full px-1.5 min-w-[18px]">{unreadHere > 9 ? '9+' : unreadHere}</span>}
            </button>
            <LanguageMenu />
            {event && !ended && (
              <button onClick={() => setShowInvite(true)} className="p-2 glass-chip" title="Invite / share"><Share2 size={16} /></button>
            )}
            {isAdmin && !ended && (
              <button onClick={() => setShowEditEvent(true)} className="p-2 glass-chip" title="Edit event"><Settings size={16} /></button>
            )}
          </div>

          <div className="flex items-center gap-4">
            <ProgressRing pct={pct} />
            <div className="flex-1 min-w-0">
              {loadingTasks
                ? <div className="h-4 w-36 rounded skeleton opacity-40" />
                : <p className="text-sm font-semibold">{doneCount} of {total} tasks done</p>}
              <div className="flex gap-1.5 flex-wrap mt-1.5">
                {!loadingTasks && <span className="text-xs bg-white/20 px-2 py-0.5 rounded-full">🙌 {openSpots} spots open</span>}
                {lateCount > 0 && <span className="text-xs bg-rose-500/80 px-2 py-0.5 rounded-full">⚠ {lateCount} late</span>}
                <span className="text-xs bg-white/20 px-2 py-0.5 rounded-full">👥 {membersLoading && !members.length ? '…' : members.filter((m) => m.status === 'approved').length}</span>
                {event?.role && <span className="text-xs bg-white/20 px-2 py-0.5 rounded-full capitalize">{event.role}</span>}
                {event && <span className="text-xs bg-white/20 px-2 py-0.5 rounded-full">{occasion.emoji} {occasion.label}</span>}
              </div>
            </div>
            <div className="flex flex-col gap-1.5 items-end">
              {approvedMember && event && (
                <button onClick={() => navigate(`/events/${eventId}/summary`)} className="text-xs glass-chip px-2.5 py-1 font-semibold flex items-center gap-1">
                  <Trophy size={12} /> {t('summary')}
                </button>
              )}
              {event?.role === 'creator' && !ended && (
                <button onClick={() => setShowEndConfirm(true)} className="text-xs bg-white text-rose-600 hover:bg-rose-50 px-2.5 py-1 rounded-full font-semibold flex items-center gap-1" title={t('endEvent')}>
                  <Flag size={12} /> {t('endEvent')}
                </button>
              )}
              {event?.role === 'creator' && (
                <button onClick={() => setShowDeleteConfirm(true)} className="text-xs glass-chip px-2.5 py-1 font-semibold flex items-center gap-1" title="Delete event">
                  <Trash2 size={12} /> Delete event
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto">
        {/* Ended event banner */}
        {ended && (
          <div className="mx-4 mt-5 bg-gradient-to-r from-purple-50 to-pink-50 border border-purple-200 rounded-2xl p-4 flex items-center justify-between">
            <div>
              <p className="text-sm font-bold text-purple-800">🏁 {t('eventEnded')}</p>
              <p className="text-xs text-purple-600">Everything is read-only now (money can still be settled). Your thank-you note is ready.</p>
            </div>
            <button onClick={() => navigate(`/events/${eventId}/summary`)} className="btn-festive text-xs px-3 py-2 ml-3 flex-shrink-0">
              {t('viewSummary')} →
            </button>
          </div>
        )}

        {/* Pending approval banner */}
        {event && !approvedMember && (
          <div className="mx-4 mt-5 bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-center gap-3">
            <Hourglass size={18} className="text-amber-500 flex-shrink-0" />
            <div>
              <p className="text-sm font-semibold text-amber-800">Waiting for approval</p>
              <p className="text-xs text-amber-700">An admin has been notified. The event opens up once you're approved.</p>
            </div>
          </div>
        )}

        {/* For you strip */}
        {approvedMember && (
          <div className="mt-5">
            <h2 className="px-4 text-xs font-sans font-bold text-gray-500 uppercase tracking-wider mb-2">✨ For you</h2>
            <div className="flex gap-3 overflow-x-auto no-scrollbar px-4 pb-1">
              {forYou.map((c) => (
                <button key={c.key} onClick={c.onClick}
                  className={`flex-shrink-0 w-44 text-left rounded-2xl p-3 text-white bg-gradient-to-br ${c.tone} shadow-md hover:brightness-110 transition`}>
                  <div className="text-2xl leading-none">{c.emoji}</div>
                  <div className="font-bold mt-1.5">{c.title}</div>
                  <div className="text-[11px] text-white/85 line-clamp-1">{c.sub}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Scope segmented control */}
        <div className="px-4 mt-5">
          <div className="inline-flex bg-white rounded-full p-1 shadow-soft border border-gray-100 w-full sm:w-auto">
            {([
              { k: 'all', label: 'Everything', n: filteredTasks.length },
              { k: 'mine', label: "I'm on", n: filteredTasks.filter((tk) => tk.claimedBy?.includes(myUserId)).length },
              { k: 'posted', label: 'I posted', n: filteredTasks.filter((tk) => tk.createdBy === myUserId).length },
            ] as const).map((o) => (
              <button key={o.k} onClick={() => setScope(o.k)}
                className={`flex-1 sm:flex-none px-4 py-1.5 rounded-full text-sm font-semibold transition ${scope === o.k ? 'bg-gradient-to-r from-indigo-600 to-pink-500 text-white shadow' : 'text-gray-600 hover:text-gray-900'}`}>
                {o.label} {!loadingTasks && <span className={`ml-0.5 text-xs ${scope === o.k ? 'text-white/80' : 'text-gray-400'}`}>{o.n}</span>}
              </button>
            ))}
          </div>
        </div>

        {/* Search + fine-grained filters */}
        <div className="mt-2">
          <TaskFilters value={filters} onChange={setFilters} open={showFilters} onToggle={() => setShowFilters((v) => !v)}
            resultCount={scoped.length} />
        </div>

        {/* The board: all three lists side by side (stacked on phones) */}
        <div className="px-4 py-4 grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
          {columns.map((col) => {
            const showAll = expanded[col.key];
            const list = showAll ? col.tasks : col.tasks.slice(0, COLLAPSED);
            return (
              <section key={col.key} className={`rounded-2xl border p-3 ${col.tint}`}>
                <h3 className="flex items-center gap-2 font-bold text-gray-800 mb-2 px-1">
                  <span className="text-lg">{col.emoji}</span> {col.title}
                  <span className="ml-auto text-xs font-semibold bg-white rounded-full px-2 py-0.5 text-gray-600 shadow-sm">{loadingTasks ? <Dots /> : col.tasks.length}</span>
                </h3>
                <div className="space-y-2.5">
                  {loadingTasks && [0, 1].map((i) => <div key={i} className="h-28 rounded-2xl skeleton" />)}
                  {!loadingTasks && list.length === 0 && (
                    <p className="text-sm text-gray-400 text-center py-6">
                      {col.key === 'needs' ? 'All spots filled 🎊' : t('noTasks')}
                    </p>
                  )}
                  {list.map((task) => (
                    <TaskCard
                      key={task.taskId}
                      task={task}
                      currentUserId={myUserId}
                      memberMap={memberMap}
                      onUpdate={refetchTasks}
                      onClick={() => navigate(`/tasks/${task.taskId}`)}
                      displayTitle={displayField(task, 'title')}
                      readOnly={ended || !approvedMember}
                      badge={task.createdBy === myUserId && task.status === 'done' ? 'Review' : undefined}
                    />
                  ))}
                </div>
                {col.tasks.length > COLLAPSED && (
                  <button onClick={() => setExpanded((e) => ({ ...e, [col.key]: !showAll }))}
                    className="w-full mt-2 text-sm font-semibold text-indigo-600 flex items-center justify-center gap-1 py-1">
                    {showAll ? <>Show less <ChevronUp size={14} /></> : <>Show all {col.tasks.length} <ChevronDown size={14} /></>}
                  </button>
                )}
              </section>
            );
          })}
        </div>
        {scoped.length === 0 && activeFilterCount(filters) > 0 && (
          <div className="text-center -mt-2 mb-4">
            <button onClick={() => setFilters({ ...EMPTY_FILTERS, sort: filters.sort })} className="text-sm text-indigo-600 font-semibold">Clear filters</button>
          </div>
        )}
      </div>

      {/* FAB */}
      {approvedMember && event && !ended && (
        <button
          onClick={() => setShowCreate(true)}
          className="fixed bottom-24 right-4 btn-festive rounded-full p-4 shadow-xl z-20 flex items-center gap-2" title="Post a task"
        >
          <Plus size={24} /><span className="hidden sm:inline pr-1">Post a task</span>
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
      {showAsk && eventId && <AskMilkar eventId={eventId} eventName={event?.name} onClose={() => setShowAsk(false)} />}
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
            {total - doneCount > 0 && (
              <p className="text-xs bg-amber-50 text-amber-700 rounded-lg px-3 py-2">
                {total - doneCount} task(s) are still open or in progress.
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

      {showDeleteConfirm && event && <DeleteEventDialog event={event} onClose={() => setShowDeleteConfirm(false)} />}

      <BottomNav eventId={eventId!} active="tasks" />
    </div>
  );
}

function ProgressRing({ pct }: { pct: number }) {
  const r = 26, c = 2 * Math.PI * r;
  return (
    <div className="relative w-16 h-16 flex-shrink-0">
      <svg viewBox="0 0 64 64" className="w-16 h-16 -rotate-90">
        <circle cx="32" cy="32" r={r} stroke="rgba(255,255,255,.25)" strokeWidth="7" fill="none" />
        <circle cx="32" cy="32" r={r} stroke="#fde047" strokeWidth="7" fill="none" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c - (pct / 100) * c} style={{ transition: 'stroke-dashoffset .6s ease' }} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-extrabold">{pct}%</span>
    </div>
  );
}
