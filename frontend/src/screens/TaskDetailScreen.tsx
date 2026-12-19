import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Phone, CheckCircle, XCircle, MessageCircle, DollarSign, ChevronDown, ChevronUp, Pencil, Image as ImageIcon, Paperclip, Mic2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { Task, Member, Comment, Expense, Priority, ProofType } from '../lib/types';
import { PriorityBadge } from '../components/PriorityBadge';
import { StatusBadge } from '../components/StatusBadge';
import toast from 'react-hot-toast';
import { formatDistanceToNow, format } from 'date-fns';
import { uploadAttachment, processMedia } from '../lib/uploads';
import { toLocalInputValue, fromLocalInputValue } from '../lib/datetime';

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
  const [showEdit, setShowEdit] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [uploadingKind, setUploadingKind] = useState<string | null>(null);
  const [proofPhoto, setProofPhoto] = useState<{ url: string; key: string } | null>(null);
  const [proofFileUrl, setProofFileUrl] = useState<string | null>(null);
  const [proofVoiceUrl, setProofVoiceUrl] = useState<string | null>(null);
  // Editable fields (kept in sync when the task loads/changes)
  const [eTitle, setETitle] = useState('');
  const [eDescription, setEDescription] = useState('');
  const [ePriority, setEPriority] = useState<Priority>('medium');
  const [eDeadline, setEDeadline] = useState('');
  const [eLocation, setELocation] = useState('');
  const [ePeople, setEPeople] = useState(1);
  const [eProofType, setEProofType] = useState<ProofType>('none');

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
  const myMember = members.find((m) => m.userId === myId);
  const isApprover = isPoster || myMember?.role === 'creator' || myMember?.role === 'admin';
  const canEditTask = isApprover;
  const taskEditable = task && !['done', 'approved', 'cancelled'].includes(task.status);

  const syncEditFields = (t: Task) => {
    setETitle(t.title);
    setEDescription(t.description || '');
    setEPriority(t.priority);
    setEDeadline(toLocalInputValue(t.deadline));
    setELocation(t.location || '');
    setEPeople(t.peopleNeeded);
    setEProofType(t.proofType);
  };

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
    mutationFn: () => api.post(`/tasks/${taskId}/done`, {
      note: proofNote,
      photoUrl: proofPhoto?.url,
      fileUrl: proofFileUrl || undefined,
      voiceNoteUrl: proofVoiceUrl || undefined,
    }),
    onSuccess: () => { toast.success('Marked as done!'); setShowProof(false); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const editMutation = useMutation({
    mutationFn: () => api.put(`/tasks/${taskId}`, {
      title: eTitle,
      description: eDescription,
      priority: ePriority,
      deadline: eDeadline ? fromLocalInputValue(eDeadline) : undefined,
      location: eLocation,
      peopleNeeded: ePeople,
      proofType: eProofType,
    }),
    onSuccess: () => { toast.success('Task updated — people on it were notified'); setShowEdit(false); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const attachPhoto = async (file: File) => {
    if (!task) return;
    setUploadingKind('photo');
    try {
      const up = await uploadAttachment(file, file.name, 'proof', task.eventId, task.taskId);
      const proc = await processMedia(up.key, task.taskId);
      if (proc.flagged) toast('Faces detected — the photo will be visible to the poster and admins until cleared.', { icon: '⚠️' });
      setProofPhoto({ url: up.fileUrl, key: up.key });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Photo upload failed');
    } finally {
      setUploadingKind(null);
    }
  };

  const attachFile = async (file: File) => {
    if (!task) return;
    setUploadingKind('file');
    try {
      const up = await uploadAttachment(file, file.name, 'file', task.eventId, task.taskId);
      setProofFileUrl(up.fileUrl);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'File upload failed');
    } finally {
      setUploadingKind(null);
    }
  };

  const attachVoiceNote = async (file: File) => {
    if (!task) return;
    setUploadingKind('voice');
    try {
      const up = await uploadAttachment(file, file.name, 'voice', task.eventId, task.taskId);
      setProofVoiceUrl(up.fileUrl);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Voice note upload failed');
    } finally {
      setUploadingKind(null);
    }
  };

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

  const commentEditMutation = useMutation({
    mutationFn: ({ commentId, text }: { commentId: string; text: string }) =>
      api.put(`/tasks/${taskId}/comments/${commentId}`, { text }),
    onSuccess: () => { setEditingCommentId(null); setEditText(''); refetchComments(); toast.success('Comment updated'); },
    onError: (e: Error) => toast.error(e.message),
  });

  const commentDeleteMutation = useMutation({
    mutationFn: (commentId: string) => api.delete(`/tasks/${taskId}/comments/${commentId}`),
    onSuccess: () => { refetchComments(); toast.success('Comment deleted'); },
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

          {isApprover && task.status === 'done' && (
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

        {/* Edit task */}
        {canEditTask && taskEditable && (
          <button
            onClick={() => { syncEditFields(task); setShowEdit(!showEdit); }}
            className="w-full border border-indigo-200 text-indigo-700 rounded-xl py-3 font-medium flex items-center justify-center gap-2"
          >
            <Pencil size={16} /> {showEdit ? 'Close editor' : 'Edit task details'}
          </button>
        )}

        {showEdit && (
          <div className="bg-white rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-semibold">Edit task</h3>
            <input className="input" placeholder="Title" value={eTitle} onChange={(e) => setETitle(e.target.value)} />
            <textarea className="input resize-none h-16" placeholder="Description" value={eDescription} onChange={(e) => setEDescription(e.target.value)} />
            <div className="grid grid-cols-2 gap-3">
              <select className="input" value={ePriority} onChange={(e) => setEPriority(e.target.value as Priority)}>
                <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
              </select>
              <input className="input" type="number" min={1} value={ePeople} onChange={(e) => setEPeople(Number(e.target.value))} placeholder="People needed" />
            </div>
            <input className="input" type="datetime-local" value={eDeadline} onChange={(e) => setEDeadline(e.target.value)} />
            <input className="input" placeholder="Location" value={eLocation} onChange={(e) => setELocation(e.target.value)} />
            <select className="input" value={eProofType} onChange={(e) => setEProofType(e.target.value as ProofType)}>
              <option value="none">No proof required</option><option value="note">Note</option>
              <option value="voice">Voice note</option><option value="photo">Photo</option>
            </select>
            <button onClick={() => editMutation.mutate()} disabled={editMutation.isPending || !eTitle.trim()} className="btn-primary w-full">
              {editMutation.isPending ? 'Saving…' : 'Save task'}
            </button>
          </div>
        )}

        {/* Proof submission */}
        {showProof && (
          <div className="bg-white rounded-xl p-4">
            <h3 className="text-sm font-semibold mb-3">Add proof</h3>
            <textarea
              className="input resize-none h-20 mb-3"
              placeholder="Add a note about what you did..."
              value={proofNote}
              onChange={(e) => setProofNote(e.target.value)}
            />

            <div className="grid grid-cols-3 gap-2 mb-3">
              <label className="flex flex-col items-center justify-center border border-indigo-200 text-indigo-700 rounded-xl py-3 text-xs cursor-pointer">
                <ImageIcon size={18} className="mb-1" />
                {uploadingKind === 'photo' ? 'Uploading…' : proofPhoto ? 'Photo ✓' : 'Photo'}
                <input type="file" accept="image/*" className="hidden"
                  onChange={(e) => e.target.files?.[0] && attachPhoto(e.target.files[0])} />
              </label>
              <label className="flex flex-col items-center justify-center border border-indigo-200 text-indigo-700 rounded-xl py-3 text-xs cursor-pointer">
                <Mic2 size={18} className="mb-1" />
                {uploadingKind === 'voice' ? 'Uploading…' : proofVoiceUrl ? 'Voice ✓' : 'Voice note'}
                <input type="file" accept="audio/*" className="hidden"
                  onChange={(e) => e.target.files?.[0] && attachVoiceNote(e.target.files[0])} />
              </label>
              <label className="flex flex-col items-center justify-center border border-indigo-200 text-indigo-700 rounded-xl py-3 text-xs cursor-pointer">
                <Paperclip size={18} className="mb-1" />
                {uploadingKind === 'file' ? 'Uploading…' : proofFileUrl ? 'File ✓' : 'File'}
                <input type="file" className="hidden"
                  onChange={(e) => e.target.files?.[0] && attachFile(e.target.files[0])} />
              </label>
            </div>

            <button onClick={() => doneMutation.mutate()} disabled={doneMutation.isPending} className="btn-primary w-full">
              {doneMutation.isPending ? 'Submitting…' : 'Submit as done'}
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
            {task.proof.voiceNoteUrl && (
              <audio controls src={task.proof.voiceNoteUrl} className="mt-2 w-full" />
            )}
            {task.proof.fileUrl && (
              <a href={task.proof.fileUrl} target="_blank" rel="noreferrer" className="text-sm text-indigo-600 underline mt-2 inline-block">
                Attached file
              </a>
            )}
            {task.photoFlagged && !isApprover && (
              <p className="text-xs text-orange-600 mt-1">Photo pending admin review</p>
            )}
            {task.proof.photoUrl && (isApprover || !task.photoFlagged) && (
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
            {comments.map((c) => {
              const mine = c.userId === myId;
              const canModerate = mine || isApprover;
              const editing = editingCommentId === c.commentId;
              return (
                <div key={c.commentId} className="flex gap-2">
                  <div className="w-7 h-7 bg-indigo-100 rounded-full flex items-center justify-center text-xs font-medium text-indigo-600 flex-shrink-0">
                    {c.userName?.[0] || '?'}
                  </div>
                  <div className="flex-1">
                    <p className="text-xs font-medium text-gray-700">
                      {c.userName} <span className="text-gray-400 font-normal">· {formatDistanceToNow(new Date(c.createdAt), { addSuffix: true })}</span>
                      {c.editedAt && <span className="text-gray-400 font-normal"> · edited</span>}
                    </p>
                    {editing ? (
                      <div className="mt-1 space-y-2">
                        <textarea
                          className="input resize-none h-16"
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                        />
                        <div className="flex gap-2">
                          <button
                            onClick={() => commentEditMutation.mutate({ commentId: c.commentId, text: editText })}
                            disabled={commentEditMutation.isPending || !editText.trim()}
                            className="bg-indigo-600 text-white text-xs px-3 py-1.5 rounded-lg"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => { setEditingCommentId(null); setEditText(''); }}
                            className="border border-gray-200 text-gray-600 text-xs px-3 py-1.5 rounded-lg"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="text-sm text-gray-700 mt-0.5">{c.text}</p>
                        {canModerate && (
                          <div className="flex gap-3 mt-1">
                            {mine && (
                              <button
                                onClick={() => { setEditingCommentId(c.commentId); setEditText(c.text); }}
                                className="text-xs text-indigo-600"
                              >
                                Edit
                              </button>
                            )}
                            <button
                              onClick={() => commentDeleteMutation.mutate(c.commentId)}
                              className="text-xs text-red-500"
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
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
