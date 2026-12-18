import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Phone, CheckCircle, XCircle, MessageCircle, DollarSign, ChevronDown, ChevronUp } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { Task, Member, Comment, Expense } from '../lib/types';
import { PriorityBadge } from '../components/PriorityBadge';
import { StatusBadge } from '../components/StatusBadge';
import toast from 'react-hot-toast';
import { formatDistanceToNow, format } from 'date-fns';

export function TaskDetailScreen() {
  const { taskId } = useParams<{ taskId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  // queryClient used by mutations via cache invalidation
  void queryClient;
  const [comment, setComment] = useState('');
  const [showProof, setShowProof] = useState(false);
  const [proofNote, setProofNote] = useState('');
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseReason, setExpenseReason] = useState('');
  const [showHistory, setShowHistory] = useState(false);

  const { data: task, refetch } = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => api.get<Task>(`/tasks/${taskId}`),
  });

  const { data: comments = [], refetch: refetchComments } = useQuery({
    queryKey: ['comments', taskId],
    queryFn: () => api.get<Comment[]>(`/tasks/${taskId}/comments`),
  });

  const { data: expenses = [] } = useQuery({
    queryKey: ['expenses', taskId],
    queryFn: () => api.get<Expense[]>(`/tasks/${taskId}/expenses`),
    enabled: !!task,
  });

  const { data: members = [] } = useQuery({
    queryKey: ['members', task?.eventId],
    queryFn: () => api.get<Member[]>(`/events/${task!.eventId}/members`),
    enabled: !!task?.eventId,
  });

  const myId = user?.userId;
  const isClaimer = task?.claimedBy?.includes(myId || '') || false;
  const isPoster = task?.createdBy === myId;

  const claimMutation = useMutation({
    mutationFn: () => api.post(`/tasks/${taskId}/claim`),
    onSuccess: () => { toast.success('You\'re on this task!'); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const releaseMutation = useMutation({
    mutationFn: () => api.post(`/tasks/${taskId}/release`),
    onSuccess: () => { toast.success(task?.title ? `You've stepped back from "${task.title}"` : 'Released'); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const doneMutation = useMutation({
    mutationFn: () => api.post(`/tasks/${taskId}/done`, { note: proofNote }),
    onSuccess: () => { toast.success('Marked as done!'); setShowProof(false); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const reviewMutation = useMutation({
    mutationFn: (verdict: 'approved' | 'needs_fixing') =>
      api.post(`/tasks/${taskId}/review`, { verdict }),
    onSuccess: (_, verdict) => {
      toast.success(verdict === 'approved' ? 'Task approved with kudos! 🎉' : 'Follow-up task created');
      refetch();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const commentMutation = useMutation({
    mutationFn: () => api.post(`/tasks/${taskId}/comments`, { text: comment }),
    onSuccess: () => { setComment(''); refetchComments(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const expenseMutation = useMutation({
    mutationFn: () => api.post(`/tasks/${taskId}/expenses`, { amount: Number(expenseAmount), reason: expenseReason }),
    onSuccess: () => { toast.success('Expense requested'); setShowExpenseForm(false); setExpenseAmount(''); setExpenseReason(''); },
    onError: (e: Error) => toast.error(e.message),
  });

  const memberMap = Object.fromEntries(members.map((m) => [m.userId, m]));

  if (!task) return <div className="flex items-center justify-center h-screen text-gray-400">Loading...</div>;

  const isLate = task.deadline && new Date(task.deadline) < new Date() && task.status !== 'done' && task.status !== 'approved';

  return (
    <div className="min-h-screen bg-gray-50 pb-10">
      {/* Header */}
      <div className={`text-white px-4 pt-12 pb-4 ${isLate ? 'bg-red-600' : 'bg-indigo-600'}`}>
        <div className="flex items-center gap-3 mb-3">
          <button onClick={() => navigate(-1)} className="p-1"><ArrowLeft size={20} /></button>
          <h1 className="text-lg font-bold flex-1 leading-tight">{task.displayTitle || task.title}</h1>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <PriorityBadge priority={task.priority} />
          <StatusBadge status={task.status} />
          {isLate && <span className="text-xs bg-red-500 px-2 py-0.5 rounded-full">LATE</span>}
          {task.isFollowUp && <span className="text-xs bg-orange-400 px-2 py-0.5 rounded-full">Follow-up</span>}
        </div>
      </div>

      <div className="px-4 py-4 space-y-4">
        {/* Core details */}
        <div className="bg-white rounded-xl p-4 space-y-3">
          {task.displayDescription && (
            <p className="text-gray-700">{task.displayDescription}</p>
          )}
          {task.description !== task.displayDescription && task.description && (
            <p className="text-xs text-gray-400 italic">{task.description}</p>
          )}

          <div className="grid grid-cols-2 gap-3 text-sm">
            {task.deadline && (
              <div>
                <p className="text-xs text-gray-500">Deadline</p>
                <p className={`font-medium ${isLate ? 'text-red-600' : 'text-gray-900'}`}>
                  {format(new Date(task.deadline), 'dd MMM, h:mm a')}
                </p>
              </div>
            )}
            {task.location && (
              <div>
                <p className="text-xs text-gray-500">Location</p>
                <p className="font-medium text-gray-900">{task.location}</p>
              </div>
            )}
            <div>
              <p className="text-xs text-gray-500">People needed</p>
              <p className="font-medium text-gray-900">{task.claimedCount} of {task.peopleNeeded} filled</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Proof required</p>
              <p className="font-medium text-gray-900 capitalize">{task.proofType}</p>
            </div>
          </div>

          {task.helpRequest && (
            <div className="bg-orange-50 border border-orange-200 rounded-lg p-3">
              <p className="text-sm font-medium text-orange-700">Help requested</p>
              <p className="text-xs text-orange-600">{task.helpRequest.reason}</p>
            </div>
          )}
        </div>

        {/* People on this task */}
        {task.claimedBy && task.claimedBy.length > 0 && (
          <div className="bg-white rounded-xl p-4">
            <h3 className="text-sm font-semibold text-gray-700 mb-3">People on this task</h3>
            <div className="space-y-2">
              {task.claimedBy.map((uid) => {
                const m = memberMap[uid];
                return (
                  <div key={uid} className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 bg-indigo-100 rounded-full flex items-center justify-center text-sm font-medium text-indigo-600">
                        {m?.name?.[0] || '?'}
                      </div>
                      <span className="text-sm text-gray-700">{m?.name || uid}</span>
                    </div>
                    {m?.phone && (
                      <a href={`tel:${m.phone}`} className="p-1.5 bg-green-100 rounded-full">
                        <Phone size={14} className="text-green-600" />
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="space-y-2">
          {task.status === 'open' || (task.status === 'help_requested') || (task.status === 'claimed' && task.claimedCount < task.peopleNeeded) ? (
            !isClaimer && (
              <button
                onClick={() => claimMutation.mutate()}
                disabled={claimMutation.isPending}
                className="btn-primary w-full"
              >
                {claimMutation.isPending ? 'Claiming...' : "I'll take this task"}
              </button>
            )
          ) : null}

          {isClaimer && (task.status === 'claimed' || task.status === 'help_requested') && (
            <>
              <button
                onClick={() => releaseMutation.mutate()}
                className="w-full border border-red-200 text-red-600 rounded-xl py-3 font-medium hover:bg-red-50"
              >
                I can't do this — free up my spot
              </button>
              <button
                onClick={() => setShowProof(true)}
                className="btn-primary w-full"
              >
                Mark as done
              </button>
              <button
                onClick={() => setShowExpenseForm(!showExpenseForm)}
                className="w-full border border-gray-200 text-gray-600 rounded-xl py-3 font-medium flex items-center justify-center gap-2"
              >
                <DollarSign size={16} /> Need money for this task
              </button>
            </>
          )}

          {isPoster && task.status === 'done' && (
            <div className="space-y-2">
              <p className="text-sm text-gray-600 text-center font-medium">Review this task</p>
              <div className="flex gap-2">
                <button
                  onClick={() => reviewMutation.mutate('approved')}
                  className="flex-1 bg-green-600 text-white rounded-xl py-3 font-medium flex items-center justify-center gap-2"
                >
                  <CheckCircle size={16} /> Looks good 👍
                </button>
                <button
                  onClick={() => reviewMutation.mutate('needs_fixing')}
                  className="flex-1 bg-red-600 text-white rounded-xl py-3 font-medium flex items-center justify-center gap-2"
                >
                  <XCircle size={16} /> Needs fixing
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Proof submission */}
        {showProof && (
          <div className="bg-white rounded-xl p-4">
            <h3 className="text-sm font-semibold mb-3">Add proof (optional)</h3>
            <textarea
              className="input resize-none h-20 mb-3"
              placeholder="Add a note about what you did..."
              value={proofNote}
              onChange={(e) => setProofNote(e.target.value)}
            />
            <button onClick={() => doneMutation.mutate()} className="btn-primary w-full">
              {doneMutation.isPending ? 'Submitting...' : 'Submit as done'}
            </button>
          </div>
        )}

        {/* Expense form */}
        {showExpenseForm && (
          <div className="bg-white rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-semibold">Request money</h3>
            <input
              className="input"
              type="number"
              placeholder="Amount (₹)"
              value={expenseAmount}
              onChange={(e) => setExpenseAmount(e.target.value)}
            />
            <input
              className="input"
              placeholder="Reason (e.g. flowers for the stage)"
              value={expenseReason}
              onChange={(e) => setExpenseReason(e.target.value)}
            />
            <button onClick={() => expenseMutation.mutate()} className="btn-primary w-full">
              Send request
            </button>
          </div>
        )}

        {/* Proof display */}
        {task.proof && (task.status === 'done' || task.status === 'approved') && (
          <div className="bg-white rounded-xl p-4">
            <h3 className="text-sm font-semibold mb-2">Completion proof</h3>
            {task.proof.note && <p className="text-sm text-gray-700">{task.proof.note}</p>}
            {task.photoFlagged && !isPoster && (
              <p className="text-xs text-orange-600 mt-1">Photo pending admin review</p>
            )}
            {task.proof.photoUrl && (isPoster || !task.photoFlagged) && (
              <img src={task.proof.photoUrl} className="mt-2 rounded-lg w-full object-cover max-h-48" alt="proof" />
            )}
          </div>
        )}

        {/* Expenses summary */}
        {expenses.length > 0 && (
          <div className="bg-white rounded-xl p-4">
            <h3 className="text-sm font-semibold mb-2">Expenses</h3>
            {expenses.map((exp) => (
              <div key={exp.expenseId} className="flex items-center justify-between py-2 border-b last:border-0">
                <div>
                  <p className="text-sm">{exp.reason}</p>
                  <p className="text-xs text-gray-500">Requested: ₹{exp.amount}</p>
                </div>
                <span className={`text-xs px-2 py-0.5 rounded-full ${
                  exp.status === 'settled' ? 'bg-green-100 text-green-700' :
                  exp.status === 'approved' || exp.status === 'approved_different' ? 'bg-blue-100 text-blue-700' :
                  exp.status === 'declined' ? 'bg-red-100 text-red-700' :
                  'bg-yellow-100 text-yellow-700'
                }`}>
                  {exp.status}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Edit history */}
        {task.editHistory && task.editHistory.length > 0 && (
          <div className="bg-white rounded-xl p-4">
            <button className="flex items-center justify-between w-full" onClick={() => setShowHistory(!showHistory)}>
              <span className="text-sm font-semibold">Edit history ({task.editHistory.length})</span>
              {showHistory ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {showHistory && (
              <div className="mt-3 space-y-2">
                {task.editHistory.map((h, i) => (
                  <div key={i} className="text-xs text-gray-500 border-l-2 border-gray-200 pl-2">
                    <p className="font-medium">{memberMap[h.editedBy]?.name || h.editedBy}</p>
                    <p>{format(new Date(h.editedAt), 'dd MMM, h:mm a')}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Comments */}
        <div className="bg-white rounded-xl p-4">
          <h3 className="text-sm font-semibold mb-3 flex items-center gap-2">
            <MessageCircle size={16} /> Comments ({comments.length})
          </h3>
          <div className="space-y-3 mb-4">
            {comments.map((c) => (
              <div key={c.commentId} className="flex gap-2">
                <div className="w-7 h-7 bg-indigo-100 rounded-full flex items-center justify-center text-xs font-medium text-indigo-600 flex-shrink-0">
                  {c.userName?.[0] || '?'}
                </div>
                <div>
                  <p className="text-xs font-medium text-gray-700">{c.userName} <span className="text-gray-400 font-normal">· {formatDistanceToNow(new Date(c.createdAt), { addSuffix: true })}</span></p>
                  <p className="text-sm text-gray-700 mt-0.5">{c.text}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              className="input flex-1"
              placeholder="Add a comment..."
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && comment.trim()) commentMutation.mutate(); }}
            />
            <button
              onClick={() => comment.trim() && commentMutation.mutate()}
              className="bg-indigo-600 text-white px-4 rounded-xl"
            >
              Post
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
