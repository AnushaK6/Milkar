import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle, XCircle, AlertTriangle } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { Event, Expense } from '../lib/types';
import { BottomNav } from '../components/BottomNav';
import toast from 'react-hot-toast';
import { useState } from 'react';

interface ExpenseSummary {
  userId: string;
  totalRequested: number;
  totalApproved: number;
  totalSpent: number;
  totalSettled: number;
  unsettled: number;
}

interface EventExpensesResponse {
  expenses: Expense[];
  summary: ExpenseSummary[];
  mine?: Expense[];
  totalApproved?: number;
  totalSpent?: number;
}

export function MoneyScreen() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [tab, setTab] = useState<'requests' | 'summary'>('requests');

  const { data: event } = useQuery({
    queryKey: ['event', eventId],
    queryFn: () => api.get<Event>(`/events/${eventId}`),
  });

  const { data: expData, refetch } = useQuery({
    queryKey: ['event-expenses', eventId],
    queryFn: () => api.get<EventExpensesResponse>(`/events/${eventId}/expenses`),
  });

  const isAdmin = event?.role === 'creator' || event?.role === 'admin';
  const expenses = expData?.expenses || expData?.mine || [];
  const summary = expData?.summary || [];
  const pending = expenses.filter((e) => e.status === 'pending');

  const approveMutation = useMutation({
    mutationFn: ({ expenseId, verdict }: { expenseId: string; verdict: string }) =>
      api.post(`/expenses/${expenseId}/approve`, { verdict }),
    onSuccess: () => { toast.success('Decision saved'); refetch(); },
  });

  const settleMutation = useMutation({
    mutationFn: (expenseId: string) =>
      api.post(`/expenses/${expenseId}/settle`, { method: 'manual' }),
    onSuccess: () => { toast.success('Marked as settled'); refetch(); },
  });

  const statusColor = (status: string) => {
    if (status === 'settled') return 'bg-green-100 text-green-700';
    if (status === 'approved' || status === 'approved_different') return 'bg-blue-100 text-blue-700';
    if (status === 'declined') return 'bg-red-100 text-red-700';
    return 'bg-yellow-100 text-yellow-700';
  };

  return (
    <div className="min-h-screen bg-gray-50 pb-20">
      <div className="bg-indigo-600 text-white px-4 pt-12 pb-4">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(`/events/${eventId}`)}><ArrowLeft size={20} /></button>
          <h1 className="text-lg font-bold">Money</h1>
        </div>
      </div>

      <div className="bg-white border-b border-gray-200">
        <div className="flex">
          {(['requests', 'summary'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`flex-1 py-3 text-sm font-medium border-b-2 capitalize ${tab === t ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500'}`}
            >
              {t === 'requests' && pending.length > 0 ? `Requests (${pending.length})` : t.charAt(0).toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <div className="px-4 py-4 space-y-3">
        {tab === 'requests' && (
          <>
            {expenses.length === 0 && (
              <div className="text-center py-8 text-gray-400">No expense requests</div>
            )}
            {expenses.map((exp) => (
              <div key={exp.expenseId} className={`bg-white rounded-xl p-4 ${exp.overspent || exp.duplicateFlag ? 'border-l-4 border-orange-400' : ''}`}>
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <p className="font-medium text-gray-900">{exp.reason}</p>
                    <p className="text-sm text-gray-500">Requested: ₹{exp.amount}</p>
                    {exp.approvedAmount !== undefined && exp.approvedAmount !== exp.amount && (
                      <p className="text-sm text-blue-600">Approved: ₹{exp.approvedAmount}</p>
                    )}
                    {exp.amountSpent !== undefined && (
                      <p className="text-sm text-gray-700">Spent: ₹{exp.amountSpent}</p>
                    )}
                  </div>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${statusColor(exp.status)}`}>
                    {exp.status.replace('_', ' ')}
                  </span>
                </div>

                {(exp.overspent || exp.duplicateFlag) && (
                  <div className="flex items-center gap-1 text-orange-600 text-xs mb-2">
                    <AlertTriangle size={12} />
                    {exp.overspent && <span>Overspent</span>}
                    {exp.duplicateFlag && <span>Duplicate receipt detected</span>}
                  </div>
                )}

                {isAdmin && exp.status === 'pending' && (
                  <div className="flex gap-2 mt-3">
                    <button
                      onClick={() => approveMutation.mutate({ expenseId: exp.expenseId, verdict: 'approved' })}
                      className="flex-1 bg-green-600 text-white text-sm py-2 rounded-lg flex items-center justify-center gap-1"
                    >
                      <CheckCircle size={14} /> Approve
                    </button>
                    <button
                      onClick={() => approveMutation.mutate({ expenseId: exp.expenseId, verdict: 'declined' })}
                      className="flex-1 border border-red-200 text-red-600 text-sm py-2 rounded-lg flex items-center justify-center gap-1"
                    >
                      <XCircle size={14} /> Decline
                    </button>
                  </div>
                )}

                {isAdmin && (exp.status === 'approved' || exp.status === 'approved_different') && exp.amountSpent !== undefined && (
                  <button
                    onClick={() => settleMutation.mutate(exp.expenseId)}
                    className="mt-2 w-full border border-gray-200 text-gray-600 text-sm py-2 rounded-lg"
                  >
                    Mark as settled (paid back)
                  </button>
                )}
              </div>
            ))}
          </>
        )}

        {tab === 'summary' && isAdmin && (
          <>
            {summary.length === 0 && (
              <div className="text-center py-8 text-gray-400">No expenses yet</div>
            )}
            {summary.map((s) => (
              <div key={s.userId} className="bg-white rounded-xl p-4">
                <div className="flex items-center justify-between mb-2">
                  <p className="font-medium text-gray-900">
                    {s.userId === user?.userId ? 'You' : s.userId}
                  </p>
                  {s.unsettled > 0 && (
                    <span className="text-sm font-semibold text-red-600">Owed ₹{s.unsettled}</span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-gray-50 rounded-lg p-2">
                    <p className="text-xs text-gray-500">Requested</p>
                    <p className="font-semibold text-sm">₹{s.totalRequested}</p>
                  </div>
                  <div className="bg-blue-50 rounded-lg p-2">
                    <p className="text-xs text-gray-500">Spent</p>
                    <p className="font-semibold text-sm text-blue-700">₹{s.totalSpent}</p>
                  </div>
                  <div className="bg-green-50 rounded-lg p-2">
                    <p className="text-xs text-gray-500">Settled</p>
                    <p className="font-semibold text-sm text-green-700">₹{s.totalSettled}</p>
                  </div>
                </div>
              </div>
            ))}
          </>
        )}

        {tab === 'summary' && !isAdmin && (
          <div className="bg-white rounded-xl p-4">
            <p className="text-sm text-gray-500 mb-3">Your expenses</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-indigo-50 rounded-lg p-3 text-center">
                <p className="text-xs text-gray-500">Total approved</p>
                <p className="font-bold text-indigo-700">₹{expData?.totalApproved || 0}</p>
              </div>
              <div className="bg-green-50 rounded-lg p-3 text-center">
                <p className="text-xs text-gray-500">Total spent</p>
                <p className="font-bold text-green-700">₹{expData?.totalSpent || 0}</p>
              </div>
            </div>
          </div>
        )}
      </div>

      <BottomNav eventId={eventId!} active="money" />
    </div>
  );
}
