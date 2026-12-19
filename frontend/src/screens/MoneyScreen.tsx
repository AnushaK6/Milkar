import { useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation } from '@tanstack/react-query';
import { ArrowLeft, AlertTriangle, PiggyBank, Pencil } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import type { Event, Expense, Member } from '../lib/types';
import { BottomNav } from '../components/BottomNav';
import { ExpenseCard } from '../components/ExpenseCard';
import { expenseStage, expenseFlagged } from '../lib/expenses';

interface PersonRow { userId: string; name: string; totalRequested: number; totalApproved: number; totalSpent: number; totalSettled: number; advance: number; owed: number; holding: number }
interface Totals { requested: number; approved: number; spent: number; advanced: number; settled: number; pending: number }
interface EventExpensesResponse {
  isAdmin?: boolean;
  expenses: Expense[];
  mine?: Expense[];
  summary: PersonRow[];
  totals?: Totals;
  budget?: number | null;
  overBudget?: boolean;
}

const rupees = (n?: number | null) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

const STAGES = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Needs approval' },
  { key: 'awaiting_spend', label: 'Awaiting spend' },
  { key: 'to_settle', label: 'To settle' },
  { key: 'settled', label: 'Settled' },
  { key: 'declined', label: 'Declined' },
  { key: 'flagged', label: '⚠ Flagged' },
] as const;

export function MoneyScreen() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t } = useLanguage();
  const [tab, setTab] = useState<'requests' | 'people'>('requests');
  const [stage, setStage] = useState<string>('all');
  const [editBudget, setEditBudget] = useState<string | null>(null);

  const { data: event, refetch: refetchEvent } = useQuery({ queryKey: ['event', eventId], queryFn: () => api.get<Event>(`/events/${eventId}`) });
  const { data: members = [] } = useQuery({ queryKey: ['members', eventId], queryFn: () => api.get<Member[]>(`/events/${eventId}/members`) });
  const { data, refetch } = useQuery({
    queryKey: ['event-expenses', eventId],
    queryFn: () => api.get<EventExpensesResponse>(`/events/${eventId}/expenses`),
    refetchInterval: 20000,
  });

  const isAdmin = data?.isAdmin ?? (event?.role === 'creator' || event?.role === 'admin');
  const expenses = useMemo(() => data?.expenses || data?.mine || [], [data]);
  const names = Object.fromEntries(members.map((m) => [m.userId, m.name]));
  const nameOf = (id: string) => (id === user?.userId ? 'You' : names[id] || 'Member');

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: expenses.length, flagged: 0 };
    for (const e of expenses) { c[expenseStage(e)] = (c[expenseStage(e)] || 0) + 1; if (expenseFlagged(e)) c.flagged += 1; }
    return c;
  }, [expenses]);
  const shown = expenses
    .filter((e) => stage === 'all' || (stage === 'flagged' ? expenseFlagged(e) : expenseStage(e) === stage))
    .sort((a, b) => {
      const order = ['pending', 'to_settle', 'awaiting_spend', 'settled', 'declined'];
      return order.indexOf(expenseStage(a)) - order.indexOf(expenseStage(b)) || +new Date(b.createdAt) - +new Date(a.createdAt);
    });

  const budgetM = useMutation({
    mutationFn: (budget: number | null) => api.put(`/events/${eventId}`, { budget }),
    onSuccess: () => { toast.success('Budget saved'); setEditBudget(null); refetchEvent(); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const totals = data?.totals;
  const budget = data?.budget ?? event?.budget ?? null;
  const owedTotal = (data?.summary || []).reduce((n, p) => n + (p.owed || 0), 0);
  const holdingTotal = (data?.summary || []).reduce((n, p) => n + (p.holding || 0), 0);
  const budgetPct = budget && totals ? Math.min(100, (totals.approved / budget) * 100) : 0;

  return (
    <div className="min-h-screen bg-gray-50 pb-20">
      <div className="bg-gradient-to-br from-emerald-600 to-teal-700 text-white px-4 pt-12 pb-5">
        <div className="flex items-center gap-3 mb-4">
          <button onClick={() => navigate(`/events/${eventId}`)}><ArrowLeft size={20} /></button>
          <h1 className="text-lg font-bold flex-1">{t('money')}</h1>
        </div>
        {totals && (
          <div className="grid grid-cols-3 gap-2">
            {[
              { l: 'Approved', v: totals.approved },
              { l: 'Spent', v: totals.spent },
              { l: isAdmin ? 'Still owed' : 'Settled', v: isAdmin ? owedTotal : totals.settled },
            ].map((x) => (
              <div key={x.l} className="bg-white/15 rounded-xl p-2.5 text-center ring-1 ring-white/15">
                <p className="text-lg font-bold tabular-nums">{rupees(x.v)}</p>
                <p className="text-[11px] text-white/80">{x.l}</p>
              </div>
            ))}
          </div>
        )}
        {/* Budget */}
        <div className="mt-3">
          {editBudget !== null ? (
            <div className="flex gap-2">
              <input className="input !py-2 text-gray-900" type="number" min={0} placeholder="Event budget (₹)" value={editBudget} onChange={(e) => setEditBudget(e.target.value)} />
              <button onClick={() => budgetM.mutate(editBudget === '' ? null : Number(editBudget))} className="bg-white text-emerald-700 rounded-xl px-4 text-sm font-medium">Save</button>
            </div>
          ) : budget ? (
            <button onClick={() => isAdmin && setEditBudget(String(budget))} className="w-full text-left">
              <div className="flex justify-between text-xs text-white/85 mb-1">
                <span className="flex items-center gap-1"><PiggyBank size={12} /> {rupees(totals?.approved)} of {rupees(budget)} budget approved</span>
                {data?.overBudget && <span className="font-semibold text-amber-200">Over budget</span>}
              </div>
              <div className="h-1.5 rounded-full bg-white/20 overflow-hidden"><div className={`h-full rounded-full ${data?.overBudget ? 'bg-amber-300' : 'bg-white'}`} style={{ width: `${budgetPct}%` }} /></div>
            </button>
          ) : isAdmin ? (
            <button onClick={() => setEditBudget('')} className="text-xs text-white/85 flex items-center gap-1 hover:text-white"><Pencil size={11} /> Set an event budget</button>
          ) : null}
        </div>
      </div>

      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="flex">
          {(['requests', 'people'] as const).map((k) => (
            <button key={k} onClick={() => setTab(k)}
              className={`flex-1 py-3 text-sm font-medium border-b-2 ${tab === k ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-gray-500'}`}>
              {k === 'requests' ? `Requests${counts.pending ? ` (${counts.pending})` : ''}` : isAdmin ? 'Who is owed' : 'My balance'}
            </button>
          ))}
        </div>
        {tab === 'requests' && (
          <div className="flex gap-1.5 overflow-x-auto px-4 py-2 no-scrollbar">
            {STAGES.filter((s) => s.key === 'all' || counts[s.key]).map((s) => (
              <button key={s.key} onClick={() => setStage(s.key)}
                className={`flex-shrink-0 text-xs rounded-full px-3 py-1 border ${stage === s.key ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-gray-600 border-gray-200'}`}>
                {s.label} <span className="opacity-70">{counts[s.key] || 0}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="px-4 py-4 space-y-3 max-w-2xl mx-auto">
        {tab === 'requests' && (<>
          {shown.length === 0 && (
            <div className="text-center py-12 text-gray-400 text-sm">
              {expenses.length ? 'Nothing in this stage' : 'No money requests yet. Helpers can tap “Need money” on a task they are doing.'}
            </div>
          )}
          {shown.map((e) => (
            <ExpenseCard key={e.expenseId} expense={e} myUserId={user?.userId} canApprove={!!e.canApprove || isAdmin}
              nameOf={nameOf} onChanged={refetch} showTask onOpenTask={() => navigate(`/tasks/${e.taskId}`)} />
          ))}
        </>)}

        {tab === 'people' && (<>
          {isAdmin && (owedTotal > 0 || holdingTotal > 0) && (
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-rose-50 text-rose-700 p-3"><p className="text-lg font-bold">{rupees(owedTotal)}</p><p className="text-xs">to pay back</p></div>
              <div className="rounded-xl bg-amber-50 text-amber-800 p-3"><p className="text-lg font-bold">{rupees(holdingTotal)}</p><p className="text-xs">advance cash still out</p></div>
            </div>
          )}
          {(data?.summary || []).length === 0 && <div className="text-center py-12 text-gray-400 text-sm">No expenses yet</div>}
          {(data?.summary || []).map((p) => (
            <div key={p.userId} className="bg-white rounded-2xl p-4 shadow-sm ring-1 ring-gray-100">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-semibold">{(p.name || '?')[0]}</div>
                <p className="font-medium flex-1">{p.userId === user?.userId ? 'You' : p.name}</p>
                {p.owed > 0 && <span className="text-sm font-semibold text-rose-600">owed {rupees(p.owed)}</span>}
                {p.holding > 0 && <span className="text-sm font-semibold text-amber-700">holds {rupees(p.holding)}</span>}
                {!p.owed && !p.holding && <span className="text-xs text-emerald-600 font-medium">✓ all square</span>}
              </div>
              <div className="grid grid-cols-4 gap-1.5 text-center">
                {[['Approved', p.totalApproved], ['Advance', p.advance], ['Spent', p.totalSpent], ['Settled', p.totalSettled]].map(([l, v]) => (
                  <div key={l as string} className="bg-gray-50 rounded-lg py-1.5">
                    <p className="text-sm font-semibold tabular-nums">{rupees(v as number)}</p>
                    <p className="text-[10px] text-gray-500">{l}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!isAdmin && (
            <p className="text-xs text-gray-400 text-center flex items-center justify-center gap-1"><AlertTriangle size={11} /> Detailed records are visible to the task poster and admins.</p>
          )}
        </>)}
      </div>

      <BottomNav eventId={eventId!} active="money" />
    </div>
  );
}
