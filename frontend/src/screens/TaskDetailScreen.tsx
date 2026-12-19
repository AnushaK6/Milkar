import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Phone, CheckCircle, XCircle, MessageCircle, DollarSign, ChevronDown, ChevronUp, Pencil } from 'lucide-react';
import { formatDistanceToNow, format } from 'date-fns';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import type { Task, Member, Comment, Expense, Priority, ProofType } from '../lib/types';
import { PriorityBadge } from '../components/PriorityBadge';
import { StatusBadge } from '../components/StatusBadge';
import { MediaPreview } from '../components/MediaPreview';
import { AttachmentPicker, type Attachment } from '../components/AttachmentPicker';
import { processMedia } from '../lib/uploads';
import { toLocalInputValue, fromLocalInputValue } from '../lib/datetime';
import toast from 'react-hot-toast';

export function TaskDetailScreen() {
  const { taskId } = useParams<{ taskId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { displayField } = useLanguage();
  const queryClient = useQueryClient(); void queryClient;

  // comment state
  const [comment, setComment] = useState('');
  const [commentAttachments, setCommentAttachments] = useState<Attachment[]>([]);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  // proof / done state
  const [showProof, setShowProof] = useState(false);
  const [proofNote, setProofNote] = useState('');
  const [proofAttachments, setProofAttachments] = useState<Attachment[]>([]);

  // expense state
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseReason, setExpenseReason] = useState('');

  // task edit state
  const [showEdit, setShowEdit] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [eTitle, setETitle] = useState('');
  const [eDesc, setEDesc] = useState('');
  const [ePriority, setEPriority] = useState<Priority>('medium');
  const [eDeadline, setEDeadline] = useState('');
  const [eLocation, setELocation] = useState('');
  const [ePeople, setEPeople] = useState(1);
  const [eProofType, setEProofType] = useState<ProofType>('none');

  // follow-up / needs-fixing state
  const [showFixForm, setShowFixForm] = useState(false);
  const [fixReason, setFixReason] = useState('');
  const [fixTitle, setFixTitle] = useState('');
  const [fixDesc, setFixDesc] = useState('');
  const [fixDeadline, setFixDeadline] = useState('');
  const [fixPeople, setFixPeople] = useState(1);
  const [fixPriority, setFixPriority] = useState<Priority>('medium');

  const { data: task, refetch } = useQuery({ queryKey: ['task', taskId], queryFn: () => api.get<Task>(`/tasks/${taskId}`) });
  const { data: comments = [], refetch: refetchComments } = useQuery({ queryKey: ['comments', taskId], queryFn: () => api.get<Comment[]>(`/tasks/${taskId}/comments`) });
  const { data: expenses = [] } = useQuery({ queryKey: ['expenses', taskId], queryFn: () => api.get<Expense[]>(`/tasks/${taskId}/expenses`), enabled: !!task });
  const { data: members = [] } = useQuery({ queryKey: ['members', task?.eventId], queryFn: () => api.get<Member[]>(`/events/${task!.eventId}/members`), enabled: !!task?.eventId });

  const myId = user?.userId;
  const isClaimer = task?.claimedBy?.includes(myId || '') || false;
  const isPoster = task?.createdBy === myId;
  const myMember = members.find((m) => m.userId === myId);
  const isApprover = isPoster || myMember?.role === 'creator' || myMember?.role === 'admin';
  const memberMap = Object.fromEntries(members.map((m) => [m.userId, m]));

  const openEditForm = () => {
    if (!task) return;
    setETitle(task.title); setEDesc(task.description || '');
    setEPriority(task.priority); setEDeadline(toLocalInputValue(task.deadline));
    setELocation(task.location || ''); setEPeople(task.peopleNeeded); setEProofType(task.proofType);
    setShowEdit(true);
  };

  const openFixForm = () => {
    if (!task) return;
    setFixTitle(`Follow-up: ${task.title}`); setFixDesc(task.description || '');
    setFixDeadline(toLocalInputValue(task.deadline)); setFixPeople(task.peopleNeeded);
    setFixPriority(task.priority); setShowFixForm(true);
  };

  // ── Mutations ──────────────────────────────────────────────────────────────
  const claimM = useMutation({ mutationFn: () => api.post(`/tasks/${taskId}/claim`), onSuccess: () => { toast.success("You're on it!"); refetch(); }, onError: (e: Error) => toast.error(e.message) });
  const releaseM = useMutation({ mutationFn: () => api.post(`/tasks/${taskId}/release`), onSuccess: () => { toast.success('Spot freed up'); refetch(); }, onError: (e: Error) => toast.error(e.message) });

  const doneM = useMutation({
    mutationFn: async () => {
      const photo = proofAttachments.find((a) => a.kind === 'proof');
      const voice = proofAttachments.find((a) => a.kind === 'voice');
      const file  = proofAttachments.find((a) => a.kind === 'file');
      return api.post(`/tasks/${taskId}/done`, { note: proofNote, photoUrl: photo?.fileUrl, voiceNoteUrl: voice?.fileUrl, fileUrl: file?.fileUrl });
    },
    onSuccess: async () => {
      const photo = proofAttachments.find((a) => a.kind === 'proof');
      if (photo?.key && task?.taskId) {
        try { const r = await processMedia(photo.key, task.taskId); if (r.flagged) toast('Faces detected — photo visible to poster/admins only.', { icon: '⚠️' }); } catch { /* non-fatal */ }
      }
      toast.success('Marked as done!'); setShowProof(false); setProofAttachments([]); refetch();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const editM = useMutation({
    mutationFn: () => api.put(`/tasks/${taskId}`, { title: eTitle, description: eDesc, priority: ePriority, deadline: eDeadline ? fromLocalInputValue(eDeadline) : undefined, location: eLocation, peopleNeeded: ePeople, proofType: eProofType }),
    onSuccess: () => { toast.success('Task updated'); setShowEdit(false); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const reviewM = useMutation({
    mutationFn: (p: { verdict: 'approved' | 'needs_fixing'; reason?: string; followUpTitle?: string; followUpDescription?: string; followUpDeadline?: string; followUpPeopleNeeded?: number; followUpPriority?: Priority }) => api.post(`/tasks/${taskId}/review`, p),
    onSuccess: (_d, p) => { toast.success(p.verdict === 'approved' ? 'Approved with kudos! 🎉' : 'Follow-up task created'); setShowFixForm(false); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const commentM = useMutation({
    mutationFn: () => api.post(`/tasks/${taskId}/comments`, { text: comment, attachments: commentAttachments.map((a) => ({ fileUrl: a.fileUrl, fileName: a.fileName, kind: a.kind })) }),
    onSuccess: () => { setComment(''); setCommentAttachments([]); refetchComments(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const commentEditM = useMutation({
    mutationFn: ({ commentId, text }: { commentId: string; text: string }) => api.put(`/tasks/${taskId}/comments/${commentId}`, { text }),
    onSuccess: () => { setEditingCommentId(null); setEditText(''); refetchComments(); toast.success('Updated'); },
    onError: (e: Error) => toast.error(e.message),
  });
  const commentDelM = useMutation({
    mutationFn: (cid: string) => api.delete(`/tasks/${taskId}/comments/${cid}`),
    onSuccess: () => { refetchComments(); toast.success('Deleted'); },
    onError: (e: Error) => toast.error(e.message),
  });
  const expenseM = useMutation({
    mutationFn: () => api.post(`/tasks/${taskId}/expenses`, { amount: Number(expenseAmount), reason: expenseReason }),
    onSuccess: () => { toast.success('Expense requested'); setShowExpenseForm(false); setExpenseAmount(''); setExpenseReason(''); },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!task) return <div className="flex items-center justify-center h-screen text-gray-400">Loading...</div>;

  const isLate = task.deadline && new Date(task.deadline) < new Date() && !['done', 'approved'].includes(task.status);
  const taskEditable = !['done', 'approved', 'cancelled'].includes(task.status);

  return (
    <div className="min-h-screen bg-gray-50 pb-10">
      <div className={`text-white px-4 pt-12 pb-4 ${isLate ? 'bg-red-600' : 'bg-indigo-600'}`}>
        <div className="flex items-center gap-3 mb-3">
          <button onClick={() => navigate(-1)} className="p-1"><ArrowLeft size={20} /></button>
          <h1 className="text-lg font-bold flex-1 leading-tight">{displayField(task, 'title')}</h1>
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
          {task.displayDescription && <p className="text-gray-700">{displayField(task, 'description')}</p>}
          {task.description && task.description !== task.displayDescription && (
            <p className="text-xs text-gray-400 italic">{task.description}</p>
          )}
          <div className="grid grid-cols-2 gap-3 text-sm">
            {task.deadline && <div><p className="text-xs text-gray-500">Deadline</p><p className={`font-medium ${isLate ? 'text-red-600' : 'text-gray-900'}`}>{format(new Date(task.deadline), 'dd MMM, h:mm a')}</p></div>}
            {task.location && <div><p className="text-xs text-gray-500">Location</p><p className="font-medium text-gray-900">{task.location}</p></div>}
            <div><p className="text-xs text-gray-500">People needed</p><p className="font-medium text-gray-900">{task.claimedCount} of {task.peopleNeeded} filled</p></div>
            <div><p className="text-xs text-gray-500">Proof required</p><p className="font-medium text-gray-900 capitalize">{task.proofType}</p></div>
          </div>
          {task.helpRequest && <div className="bg-orange-50 border border-orange-200 rounded-lg p-3"><p className="text-sm font-medium text-orange-700">Help requested</p><p className="text-xs text-orange-600">{task.helpRequest.reason}</p></div>}
        </div>

        {/* People */}
        {task.claimedBy && task.claimedBy.length > 0 && (
          <div className="bg-white rounded-xl p-4">
            <h3 className="text-sm font-semibold text-gray-700 mb-3">People on this task</h3>
            <div className="space-y-2">
              {task.claimedBy.map((uid) => { const m = memberMap[uid]; return (
                <div key={uid} className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 bg-indigo-100 rounded-full flex items-center justify-center text-sm font-medium text-indigo-600">{m?.name?.[0] || '?'}</div>
                    <span className="text-sm text-gray-700">{m?.name || uid}</span>
                  </div>
                  {m?.phone && <a href={`tel:${m.phone}`} className="p-1.5 bg-green-100 rounded-full"><Phone size={14} className="text-green-600" /></a>}
                </div>
              ); })}
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="space-y-2">
          {(task.status === 'open' || task.status === 'help_requested' || (task.status === 'claimed' && task.claimedCount < task.peopleNeeded)) && !isClaimer && (
            <button onClick={() => claimM.mutate()} disabled={claimM.isPending} className="btn-primary w-full">{claimM.isPending ? 'Claiming...' : "I'll take this task"}</button>
          )}
          {isClaimer && (task.status === 'claimed' || task.status === 'help_requested') && (<>
            <button onClick={() => releaseM.mutate()} className="w-full border border-red-200 text-red-600 rounded-xl py-3 font-medium hover:bg-red-50">I can't do this — free up my spot</button>
            <button onClick={() => setShowProof(true)} className="btn-primary w-full">Mark as done</button>
            <button onClick={() => setShowExpenseForm(!showExpenseForm)} className="w-full border border-gray-200 text-gray-600 rounded-xl py-3 font-medium flex items-center justify-center gap-2"><DollarSign size={16} /> Need money for this task</button>
          </>)}

          {/* Review — with editable follow-up form */}
          {isApprover && task.status === 'done' && (
            <div className="space-y-2">
              <p className="text-sm text-gray-600 text-center font-medium">Review this task</p>
              <div className="flex gap-2">
                <button onClick={() => reviewM.mutate({ verdict: 'approved' })} disabled={reviewM.isPending} className="flex-1 bg-green-600 text-white rounded-xl py-3 font-medium flex items-center justify-center gap-2"><CheckCircle size={16} /> Looks good 👍</button>
                <button onClick={openFixForm} className="flex-1 bg-red-600 text-white rounded-xl py-3 font-medium flex items-center justify-center gap-2"><XCircle size={16} /> Needs fixing</button>
              </div>
              {showFixForm && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-3">
                  <p className="text-sm font-semibold text-red-700">Create follow-up task</p>
                  <p className="text-xs text-gray-500">Edit the details before posting — it'll be open for anyone to claim.</p>
                  <textarea className="input resize-none h-16" placeholder="What needs to be fixed?" value={fixReason} onChange={(e) => setFixReason(e.target.value)} />
                  <input className="input" placeholder="Follow-up title" value={fixTitle} onChange={(e) => setFixTitle(e.target.value)} />
                  <textarea className="input resize-none h-16" placeholder="Description" value={fixDesc} onChange={(e) => setFixDesc(e.target.value)} />
                  <div className="grid grid-cols-2 gap-2">
                    <div><label className="text-xs text-gray-500 mb-1 block">Deadline</label><input className="input" type="datetime-local" value={fixDeadline} onChange={(e) => setFixDeadline(e.target.value)} /></div>
                    <div><label className="text-xs text-gray-500 mb-1 block">People needed</label><input className="input" type="number" min={1} value={fixPeople} onChange={(e) => setFixPeople(Number(e.target.value))} /></div>
                  </div>
                  <select className="input" value={fixPriority} onChange={(e) => setFixPriority(e.target.value as Priority)}>
                    <option value="high">High priority</option><option value="medium">Medium priority</option><option value="low">Low priority</option>
                  </select>
                  <div className="flex gap-2">
                    <button onClick={() => setShowFixForm(false)} className="flex-1 border border-gray-200 text-gray-600 rounded-xl py-2.5 text-sm">Cancel</button>
                    <button onClick={() => reviewM.mutate({ verdict: 'needs_fixing', reason: fixReason, followUpTitle: fixTitle, followUpDescription: fixDesc, followUpDeadline: fixDeadline ? fromLocalInputValue(fixDeadline) : undefined, followUpPeopleNeeded: fixPeople, followUpPriority: fixPriority })} disabled={reviewM.isPending || !fixTitle.trim()} className="flex-1 bg-red-600 text-white rounded-xl py-2.5 text-sm font-medium">{reviewM.isPending ? 'Posting…' : 'Post follow-up'}</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Edit task */}
        {isApprover && taskEditable && (
          <button onClick={openEditForm} className="w-full border border-indigo-200 text-indigo-700 rounded-xl py-3 font-medium flex items-center justify-center gap-2"><Pencil size={16} /> Edit task details</button>
        )}
        {showEdit && (
          <div className="bg-white rounded-xl p-4 space-y-3">
            <input className="input" placeholder="Title" value={eTitle} onChange={(e) => setETitle(e.target.value)} />
            <textarea className="input resize-none h-16" placeholder="Description" value={eDesc} onChange={(e) => setEDesc(e.target.value)} />
            <div className="grid grid-cols-2 gap-3">
              <select className="input" value={ePriority} onChange={(e) => setEPriority(e.target.value as Priority)}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
              <input className="input" type="number" min={1} value={ePeople} onChange={(e) => setEPeople(Number(e.target.value))} />
            </div>
            <input className="input" type="datetime-local" value={eDeadline} onChange={(e) => setEDeadline(e.target.value)} />
            <input className="input" placeholder="Location" value={eLocation} onChange={(e) => setELocation(e.target.value)} />
            <select className="input" value={eProofType} onChange={(e) => setEProofType(e.target.value as ProofType)}><option value="none">No proof</option><option value="note">Note</option><option value="voice">Voice note</option><option value="photo">Photo</option></select>
            <div className="flex gap-2">
              <button onClick={() => setShowEdit(false)} className="flex-1 border border-gray-200 text-gray-600 rounded-xl py-2.5 text-sm">Cancel</button>
              <button onClick={() => editM.mutate()} disabled={editM.isPending || !eTitle.trim()} className="flex-1 btn-primary">{editM.isPending ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        )}

        {/* Proof submission */}
        {showProof && (
          <div className="bg-white rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-semibold">Add proof</h3>
            <textarea className="input resize-none h-20" placeholder="Add a note about what you did..." value={proofNote} onChange={(e) => setProofNote(e.target.value)} />
            <AttachmentPicker eventId={task.eventId} taskId={task.taskId} value={proofAttachments} onChange={setProofAttachments} />
            <button onClick={() => doneM.mutate()} disabled={doneM.isPending} className="btn-primary w-full">{doneM.isPending ? 'Submitting…' : 'Submit as done'}</button>
          </div>
        )}

        {/* Expense form */}
        {showExpenseForm && (
          <div className="bg-white rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-semibold">Request money</h3>
            <input className="input" type="number" placeholder="Amount (₹)" value={expenseAmount} onChange={(e) => setExpenseAmount(e.target.value)} />
            <input className="input" placeholder="Reason" value={expenseReason} onChange={(e) => setExpenseReason(e.target.value)} />
            <button onClick={() => expenseM.mutate()} className="btn-primary w-full">Send request</button>
          </div>
        )}

        {/* Proof display */}
        {task.proof && (task.status === 'done' || task.status === 'approved') && (
          <div className="bg-white rounded-xl p-4 space-y-2">
            <h3 className="text-sm font-semibold">Completion proof</h3>
            {task.proof.note && <p className="text-sm text-gray-700">{task.proof.note}</p>}
            {task.proof.photoUrl && (isApprover || !task.photoFlagged) && <MediaPreview fileUrl={task.proof.photoUrl} kind="image" fileName="Proof photo" className="mt-1" />}
            {task.photoFlagged && !isApprover && <p className="text-xs text-orange-600">Photo pending admin review</p>}
            {task.proof.voiceNoteUrl && <MediaPreview fileUrl={task.proof.voiceNoteUrl} kind="audio" fileName="Voice note" className="mt-1" />}
            {task.proof.fileUrl && <MediaPreview fileUrl={task.proof.fileUrl} kind="file" fileName="Attachment" className="mt-1" />}
          </div>
        )}

        {/* Expenses */}
        {expenses.length > 0 && (
          <div className="bg-white rounded-xl p-4">
            <h3 className="text-sm font-semibold mb-2">Expenses</h3>
            {expenses.map((exp) => (
              <div key={exp.expenseId} className="flex items-center justify-between py-2 border-b last:border-0">
                <div><p className="text-sm">{exp.reason}</p><p className="text-xs text-gray-500">₹{exp.amount}</p></div>
                <span className={`text-xs px-2 py-0.5 rounded-full ${exp.status === 'settled' ? 'bg-green-100 text-green-700' : exp.status === 'approved' || exp.status === 'approved_different' ? 'bg-blue-100 text-blue-700' : exp.status === 'declined' ? 'bg-red-100 text-red-700' : 'bg-yellow-100 text-yellow-700'}`}>{exp.status}</span>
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
            {showHistory && <div className="mt-3 space-y-2">{task.editHistory.map((h, i) => (
              <div key={i} className="text-xs text-gray-500 border-l-2 border-gray-200 pl-2">
                <p className="font-medium">{memberMap[h.editedBy]?.name || h.editedBy}</p>
                <p>{format(new Date(h.editedAt), 'dd MMM, h:mm a')}</p>
              </div>
            ))}</div>}
          </div>
        )}

        {/* Comments */}
        <div className="bg-white rounded-xl p-4">
          <h3 className="text-sm font-semibold mb-3 flex items-center gap-2"><MessageCircle size={16} /> Comments ({comments.length})</h3>
          <div className="space-y-3 mb-4">
            {comments.map((c) => {
              const mine = c.userId === myId;
              const editing = editingCommentId === c.commentId;
              return (
                <div key={c.commentId} className="flex gap-2">
                  <div className="w-7 h-7 bg-indigo-100 rounded-full flex items-center justify-center text-xs font-medium text-indigo-600 flex-shrink-0">{c.userName?.[0] || '?'}</div>
                  <div className="flex-1">
                    <p className="text-xs font-medium text-gray-700">{c.userName} <span className="text-gray-400 font-normal">· {formatDistanceToNow(new Date(c.createdAt), { addSuffix: true })}</span>{c.editedAt && <span className="text-gray-400"> · edited</span>}</p>
                    {editing ? (
                      <div className="mt-1 space-y-2">
                        <textarea className="input resize-none h-16" value={editText} onChange={(e) => setEditText(e.target.value)} />
                        <div className="flex gap-2">
                          <button onClick={() => commentEditM.mutate({ commentId: c.commentId, text: editText })} disabled={commentEditM.isPending || !editText.trim()} className="bg-indigo-600 text-white text-xs px-3 py-1.5 rounded-lg">Save</button>
                          <button onClick={() => { setEditingCommentId(null); setEditText(''); }} className="border border-gray-200 text-gray-600 text-xs px-3 py-1.5 rounded-lg">Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="text-sm text-gray-700 mt-0.5">{c.text}</p>
                        {(c.attachments || []).map((a, i) => (
                          <div key={i} className="mt-2 w-32"><MediaPreview fileUrl={a.fileUrl} kind={a.kind === 'voice' ? 'audio' : a.kind === 'proof' ? 'image' : 'file'} fileName={a.fileName} /></div>
                        ))}
                        {(mine || isApprover) && (
                          <div className="flex gap-3 mt-1">
                            {mine && <button onClick={() => { setEditingCommentId(c.commentId); setEditText(c.text); }} className="text-xs text-indigo-600">Edit</button>}
                            <button onClick={() => commentDelM.mutate(c.commentId)} className="text-xs text-red-500">Delete</button>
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
            <input className="input flex-1" placeholder="Add a comment..." value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && comment.trim()) commentM.mutate(); }} />
            <button onClick={() => comment.trim() && commentM.mutate()} className="bg-indigo-600 text-white px-4 rounded-xl">Post</button>
          </div>
          <div className="mt-2">
            <AttachmentPicker compact eventId={task.eventId} taskId={taskId} value={commentAttachments} onChange={setCommentAttachments} />
          </div>
        </div>
      </div>
    </div>
  );
}
