import { themeStyle, themeOf, useOccasion } from '../lib/themes';
import { OccasionDecor } from '../components/OccasionDecor';
import { VoiceTranscript } from '../components/VoiceTranscript';
import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle, XCircle, MessageCircle, DollarSign, ChevronDown, ChevronUp, Pencil, Users, Minus, Plus, Send, HandHelping, Sparkles } from 'lucide-react';
import { formatDistanceToNow, format } from 'date-fns';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import type { Task, Member, Comment, Expense, Priority, ProofType, Event } from '../lib/types';
import { PersonName, Avatar } from '../components/PersonSheet';
import { ContactButtons } from '../components/ContactButtons';
import { confetti } from '../lib/confetti';
import { PriorityBadge } from '../components/PriorityBadge';
import { StatusBadge } from '../components/StatusBadge';
import { MediaPreview } from '../components/MediaPreview';
import { AttachmentPicker, type Attachment } from '../components/AttachmentPicker';
import { processMedia, toApiAttachments } from '../lib/uploads';
import { ListenButton } from '../components/ListenButton';
import { ExpenseCard } from '../components/ExpenseCard';
import { Translated } from '../components/Translated';
import { toLocalInputValue, fromLocalInputValue } from '../lib/datetime';
import toast from 'react-hot-toast';
import { taskError, amountError } from '../lib/validate';

export function TaskDetailScreen() {
  const { taskId } = useParams<{ taskId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { displayField, originalField, t } = useLanguage();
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

  // request-more-help state
  const [showHelp, setShowHelp] = useState(false);
  const [helpCount, setHelpCount] = useState(1);
  const [helpReason, setHelpReason] = useState('');

  // review state
  const [kudosNote, setKudosNote] = useState('');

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
  const { data: comments = [], refetch: refetchComments } = useQuery({ queryKey: ['comments', taskId], queryFn: () => api.get<Comment[]>(`/tasks/${taskId}/comments`), refetchInterval: 20000 });
  const { data: expenses = [], refetch: refetchExpenses } = useQuery({ queryKey: ['expenses', taskId], queryFn: () => api.get<Expense[]>(`/tasks/${taskId}/expenses`), enabled: !!task });
  const { data: event } = useQuery({ queryKey: ['event', task?.eventId], queryFn: () => api.get<Event>(`/events/${task!.eventId}`), enabled: !!task?.eventId });
  const { data: members = [] } = useQuery({ queryKey: ['members', task?.eventId], queryFn: () => api.get<Member[]>(`/events/${task!.eventId}/members`), enabled: !!task?.eventId });
  // The task page wears its event's occasion too
  useOccasion(event ? event.theme || 'celebration' : undefined);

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

  // Crisp points for a long description, in the viewer's language
  const [summary, setSummary] = useState<string[] | null>(null);
  const summarizeM = useMutation({
    mutationFn: () => api.post<{ bullets: string[] }>('/ai/summarize', { text: task ? displayField(task, 'description') : '' }),
    onSuccess: (r) => setSummary(r.bullets?.length ? r.bullets : null),
    onError: (e: Error) => toast.error(e.message),
  });

  // ── Mutations ──────────────────────────────────────────────────────────────
  const claimM = useMutation({ mutationFn: () => api.post(`/tasks/${taskId}/claim`), onSuccess: () => { toast.success("You're on it! 🙌"); confetti({ count: 60 }); refetch(); }, onError: (e: Error) => toast.error(e.message) });
  const helpM = useMutation({
    mutationFn: () => api.post(`/tasks/${taskId}/request-help`, { additionalPeople: helpCount, reason: helpReason.trim() }),
    onSuccess: () => { toast.success(`Asked for ${helpCount} more — the task is back in Needs people`); setShowHelp(false); setHelpReason(''); setHelpCount(1); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const releaseM = useMutation({ mutationFn: () => api.post(`/tasks/${taskId}/release`), onSuccess: () => { toast.success('Spot freed up'); refetch(); }, onError: (e: Error) => toast.error(e.message) });

  // The proof the poster asked for must be there before it can be marked done
  const proofMissing = !task ? null
    : task.proofType === 'photo' && !proofAttachments.some((a) => a.kind === 'proof') ? 'This task needs a photo as proof — add one above.'
    : task.proofType === 'voice' && !proofAttachments.some((a) => a.kind === 'voice') ? 'This task needs a voice note as proof — record one above.'
    : task.proofType === 'note' && !proofNote.trim() ? 'This task needs a short note about what you did.'
    : null;

  const doneM = useMutation({
    mutationFn: async () => {
      const photo = proofAttachments.find((a) => a.kind === 'proof');
      const voice = proofAttachments.find((a) => a.kind === 'voice');
      const file  = proofAttachments.find((a) => a.kind === 'file');
      return api.post(`/tasks/${taskId}/done`, { note: proofNote, photoUrl: photo?.fileUrl, voiceNoteUrl: voice?.fileUrl, fileUrl: file?.fileUrl, transcript: voice?.transcript, voiceGender: voice?.voiceGender });
    },
    onSuccess: async () => {
      const photo = proofAttachments.find((a) => a.kind === 'proof');
      if (photo?.key && task?.taskId) {
        try { const r = await processMedia(photo.key, task.taskId); if (r.flagged) toast('Faces detected — photo visible to poster/admins only.', { icon: '⚠️' }); } catch { /* non-fatal */ }
      }
      toast.success('Marked as done! 🎉'); confetti(); setShowProof(false); setProofAttachments([]); refetch();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const editM = useMutation({
    mutationFn: () => {
      const bad = taskError({ title: eTitle, peopleNeeded: Number(ePeople), deadline: eDeadline ? fromLocalInputValue(eDeadline) : undefined, originalDeadline: task?.deadline ? fromLocalInputValue(toLocalInputValue(task.deadline)) : undefined });
      if (bad) return Promise.reject(new Error(bad));
      return api.put(`/tasks/${taskId}`, { title: eTitle, description: eDesc, priority: ePriority, deadline: eDeadline ? fromLocalInputValue(eDeadline) : undefined, location: eLocation, peopleNeeded: ePeople, proofType: eProofType });
    },
    onSuccess: () => { toast.success('Task updated'); setShowEdit(false); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const reviewM = useMutation({
    mutationFn: (p: { verdict: 'approved' | 'needs_fixing'; reason?: string; kudosNote?: string; followUpTitle?: string; followUpDescription?: string; followUpDeadline?: string; followUpPeopleNeeded?: number; followUpPriority?: Priority }) => api.post(`/tasks/${taskId}/review`, p),
    onSuccess: (_d, p) => { toast.success(p.verdict === 'approved' ? 'Approved with kudos! 🎉' : 'Follow-up task created'); if (p.verdict === 'approved') confetti({ count: 120 }); setShowFixForm(false); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const commentM = useMutation({
    mutationFn: () => api.post(`/tasks/${taskId}/comments`, { text: comment.trim(), attachments: toApiAttachments(commentAttachments) }),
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
  const cancelM = useMutation({
    mutationFn: () => api.delete(`/tasks/${taskId}`),
    onSuccess: () => { toast.success('Task cancelled — everyone on it was told'); refetch(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const expenseM = useMutation({
    mutationFn: () => {
      const bad = amountError(expenseAmount) || (expenseReason.trim().length < 3 ? 'Say what the money is for' : null);
      if (bad) return Promise.reject(new Error(bad));
      return api.post<{ overBudgetIfApproved?: boolean }>(`/tasks/${taskId}/expenses`, { amount: Number(expenseAmount), reason: expenseReason.trim() });
    },
    onSuccess: (r) => {
      toast.success('Request sent to the poster and admins');
      // Heads-up when it's more than what's left of the event budget
      if (r?.overBudgetIfApproved) toast('This is more than what\'s left in the event budget, so the approver will see a warning.', { icon: '⚠️', duration: 6000 });
      setShowExpenseForm(false); setExpenseAmount(''); setExpenseReason(''); refetchExpenses();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!task) return <div className="flex items-center justify-center h-screen text-gray-400">Loading...</div>;

  const isLate = task.deadline && new Date(task.deadline) < new Date() && !['done', 'approved'].includes(task.status);
  // Once the event has ended everything except money is read-only
  const ended = event?.status === 'ended';
  const taskEditable = !ended && !['done', 'approved', 'cancelled'].includes(task.status);
  const canAct = !ended && (event?.memberStatus ?? 'approved') === 'approved';

  return (
    <div className="min-h-screen pb-10">
      <div className="festive-header px-4 pt-10 pb-7" style={isLate ? { backgroundImage: 'linear-gradient(125deg,#be123c,#dc2626)' } : themeStyle(event?.theme)}>
        {event && <OccasionDecor theme={event.theme} watermark={false} />}
        <div className="flex items-center gap-3 mb-3 max-w-3xl mx-auto">
          <button onClick={() => navigate(-1)} className="p-2 glass-chip"><ArrowLeft size={18} /></button>
          <div className="flex-1 min-w-0">
            {event && (
              <button onClick={() => navigate(`/events/${task.eventId}`)} className="text-xs text-white/80 hover:text-white hover:underline truncate block">
                {themeOf(event.theme).emoji} {event.name} · board
              </button>
            )}
            <h1 className="text-lg font-bold leading-tight">{displayField(task, 'title')}</h1>
            {originalField(task, 'title') && <p className="text-xs text-white/70 mt-0.5">{t('original')}: <span data-notranslate>{originalField(task, 'title')}</span></p>}
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap max-w-3xl mx-auto">
          <PriorityBadge priority={task.priority} />
          <StatusBadge status={task.status} />
          {isLate && <span className="text-xs bg-red-500 px-2 py-0.5 rounded-full">LATE</span>}
          {task.isFollowUp && <span className="text-xs bg-orange-400 px-2 py-0.5 rounded-full">Follow-up</span>}
          <span className="flex-1" />
          <ListenButton text={[displayField(task, 'title'), displayField(task, 'description')].filter(Boolean).join('. ')} speakerId={task.createdBy} />
        </div>
      </div>

      <div className="px-4 py-5 space-y-4 max-w-3xl mx-auto">
        {ended && (
          <p className="text-sm bg-purple-50 border border-purple-200 text-purple-800 rounded-xl px-3 py-2">🏁 This event has ended — the task is kept for the record and can't be changed. Money can still be settled.</p>
        )}
        {/* Core details */}
        <div className="card p-4 space-y-3">
          {task.description && <p className="text-gray-700 whitespace-pre-line">{displayField(task, 'description')}</p>}
          {task.description && displayField(task, 'description').length > 140 && (
            summary ? (
              <div className="bg-violet-50/70 border border-violet-100 rounded-xl px-3 py-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-violet-700 mb-1 flex items-center gap-1"><Sparkles size={12} /> In short</p>
                <ul className="list-disc pl-4 space-y-0.5 text-sm text-gray-800" data-notranslate>
                  {summary.map((b, i) => <li key={i}>{b}</li>)}
                </ul>
              </div>
            ) : (
              <button type="button" onClick={() => summarizeM.mutate()} disabled={summarizeM.isPending}
                className="text-xs font-semibold text-violet-700 bg-violet-50 hover:bg-violet-100 rounded-full px-3 py-1.5 flex items-center gap-1 disabled:opacity-60">
                <Sparkles size={12} /> {summarizeM.isPending ? 'Summarising…' : 'Summarise'}
              </button>
            )
          )}
          {originalField(task, 'description') && (
            <p className="text-xs text-gray-400 border-l-2 border-gray-200 pl-2"><span className="uppercase tracking-wide text-[10px] font-semibold mr-1">{t('original')}:</span><span data-notranslate>{originalField(task, 'description')}</span></p>
          )}
          <div className="grid grid-cols-2 gap-3 text-sm">
            {task.deadline && <div><p className="text-xs text-gray-500">{t('deadline')}</p><p className={`font-medium ${isLate ? 'text-red-600' : 'text-gray-900'}`}>{format(new Date(task.deadline), 'dd MMM, h:mm a')}</p></div>}
            {task.location && <div><p className="text-xs text-gray-500">{t('location')}</p><p className="font-medium text-gray-900">{task.location}</p></div>}
            <div>
              <p className="text-xs text-gray-500">{t('peopleNeeded')}</p>
              <p className="font-medium text-gray-900">{task.claimedCount} / {task.peopleNeeded} {t('filled')}</p>
              <div className="mt-1 h-1.5 rounded-full bg-gray-100 overflow-hidden"><div className={`h-full rounded-full ${task.claimedCount >= task.peopleNeeded ? 'bg-green-500' : 'bg-orange-400'}`} style={{ width: `${Math.min(100, (task.claimedCount / Math.max(1, task.peopleNeeded)) * 100)}%` }} /></div>
            </div>
            <div><p className="text-xs text-gray-500">{t('proofRequired')}</p><p className="font-medium text-gray-900 capitalize">{task.proofType}</p></div>
          </div>
          {task.helpRequest && !task.helpRequest.fulfilledAt && (
            <div className="bg-orange-50 border border-orange-200 rounded-lg p-3 flex gap-2.5">
              <HandHelping size={18} className="text-orange-500 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-orange-700">{t('helpRequested')} · +{task.helpRequest.additionalPeople}</p>
                <p className="text-xs text-orange-600">
                  <PersonName userId={task.helpRequest.requestedBy} name={memberMap[task.helpRequest.requestedBy]?.name} eventId={task.eventId} />{task.helpRequest.requestedAt ? ` · ${formatDistanceToNow(new Date(task.helpRequest.requestedAt), { addSuffix: true })}` : ''}
                  {task.helpRequest.reason ? ` — “${task.helpRequest.reason}”` : ''}
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 px-1 -mt-1">
          <p className="text-xs text-gray-500 flex-1">
            Posted by <PersonName userId={task.createdBy} name={task.createdBy === myId ? 'you' : memberMap[task.createdBy]?.name} eventId={task.eventId} className="text-gray-700" />
            {task.createdAt && <> · {formatDistanceToNow(new Date(task.createdAt), { addSuffix: true })}</>}
          </p>
          {/* Helpers can reach the poster */}
          {task.createdBy !== myId && <ContactButtons phone={memberMap[task.createdBy]?.phone} name={memberMap[task.createdBy]?.name} />}
        </div>

        {/* People */}
        {task.claimedBy && task.claimedBy.length > 0 && (
          <div className="card p-4">
            <h3 className="text-sm font-semibold text-gray-700 mb-3">{t('peopleOnTask')}</h3>
            <div className="space-y-2">
              {task.claimedBy.map((uid) => { const m = memberMap[uid]; return (
                <div key={uid} className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Avatar userId={uid} name={m?.name} size={32} />
                    <PersonName userId={uid} name={m?.name || 'Member'} eventId={task.eventId} className="text-sm text-gray-700" />
                  </div>
                  {/* The poster (and organisers) can reach whoever took the task */}
                  {uid !== myId && <ContactButtons phone={m?.phone} email={m?.email} name={m?.name} />}
                </div>
              ); })}
            </div>
          </div>
        )}

        {/* Actions (hidden once the event has ended) */}
        {canAct && <div className="space-y-2">
          {(task.status === 'open' || task.status === 'help_requested' || (task.status === 'claimed' && task.claimedCount < task.peopleNeeded)) && !isClaimer && (
            <button onClick={() => claimM.mutate()} disabled={claimM.isPending} className="btn-primary w-full">{claimM.isPending ? '…' : t('takeTask')}</button>
          )}
          {isClaimer && ['claimed', 'help_requested', 'escalated'].includes(task.status) && (<>
            <button onClick={() => setShowProof(true)} className="btn-primary w-full">{t('markDone')}</button>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setShowHelp((v) => !v)} className={`rounded-xl py-3 font-medium flex items-center justify-center gap-2 text-sm border transition-colors ${showHelp ? 'bg-orange-500 text-white border-orange-500' : 'border-orange-200 text-orange-600 bg-white hover:bg-orange-50'}`}><Users size={16} /> {t('requestHelp')}</button>
              <button onClick={() => setShowExpenseForm(!showExpenseForm)} className="rounded-xl py-3 font-medium flex items-center justify-center gap-2 text-sm border border-gray-200 text-gray-600 bg-white hover:bg-gray-50"><DollarSign size={16} /> {t('needMoney')}</button>
            </div>
            {showHelp && (
              <div className="bg-white border border-orange-200 rounded-xl p-4 space-y-3 shadow-sm">
                <p className="text-xs text-gray-500">{t('requestHelpHint')}</p>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-gray-700">{t('howManyMore')}</span>
                  <div className="flex items-center gap-3">
                    <button type="button" onClick={() => setHelpCount((n) => Math.max(1, n - 1))} className="w-9 h-9 rounded-full border border-gray-200 flex items-center justify-center text-gray-600 hover:bg-gray-50"><Minus size={14} /></button>
                    <span className="text-xl font-bold w-6 text-center tabular-nums">{helpCount}</span>
                    <button type="button" onClick={() => setHelpCount((n) => Math.min(20, n + 1))} className="w-9 h-9 rounded-full border border-gray-200 flex items-center justify-center text-gray-600 hover:bg-gray-50"><Plus size={14} /></button>
                  </div>
                </div>
                <p className="text-xs text-gray-400 -mt-1">{task.peopleNeeded} → {task.peopleNeeded + helpCount} people</p>
                <textarea className="input resize-none h-16" placeholder={t('whyHelp')} value={helpReason} onChange={(e) => setHelpReason(e.target.value)} />
                <button onClick={() => helpM.mutate()} disabled={helpM.isPending} className="w-full bg-orange-500 hover:bg-orange-600 text-white rounded-xl py-3 font-medium disabled:opacity-50">{helpM.isPending ? '…' : `${t('sendHelpRequest')} (+${helpCount})`}</button>
              </div>
            )}
            <button onClick={() => releaseM.mutate()} className="w-full text-red-500 text-sm py-2 hover:underline">{t('cantDo')}</button>
          </>)}

          {/* Review — with editable follow-up form */}
          {isApprover && task.status === 'done' && (
            <div className="space-y-2">
              <p className="text-sm text-gray-600 text-center font-medium">{t('reviewTask')}</p>
              <input className="input" placeholder={t('kudosNote')} value={kudosNote} onChange={(e) => setKudosNote(e.target.value)} maxLength={280} />
              <div className="flex gap-2">
                <button onClick={() => reviewM.mutate({ verdict: 'approved', kudosNote: kudosNote.trim() || undefined })} disabled={reviewM.isPending} className="flex-1 bg-green-600 text-white rounded-xl py-3 font-medium flex items-center justify-center gap-2"><CheckCircle size={16} /> {t('looksGood')} 👍</button>
                <button onClick={openFixForm} className="flex-1 bg-red-600 text-white rounded-xl py-3 font-medium flex items-center justify-center gap-2"><XCircle size={16} /> {t('needsFixing')}</button>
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
        </div>}

        {/* Edit task */}
        {isApprover && taskEditable && (
          <button onClick={openEditForm} className="w-full border border-indigo-200 text-indigo-700 rounded-xl py-3 font-medium flex items-center justify-center gap-2"><Pencil size={16} /> Edit task details</button>
        )}
        {isApprover && taskEditable && (
          <button onClick={() => { if (confirm('Cancel this task? People on it will be notified.')) cancelM.mutate(); }} disabled={cancelM.isPending}
            className="w-full text-sm text-gray-500 hover:text-red-600 py-1">Cancel this task</button>
        )}
        {showEdit && taskEditable && (
          <div className="card p-4 space-y-3">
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
        {showProof && canAct && (
          <div className="card p-4 space-y-3">
            <h3 className="text-sm font-semibold">Add proof</h3>
            <textarea className="input resize-none h-20" placeholder="Add a note about what you did..." value={proofNote} onChange={(e) => setProofNote(e.target.value)} />
            <AttachmentPicker eventId={task.eventId} taskId={task.taskId} value={proofAttachments} onChange={setProofAttachments}
              onTranscript={(tx) => setProofNote((n) => (n ? `${n} ${tx}` : tx))} />
            {proofMissing && <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-2.5 py-1.5">{proofMissing}</p>}
            <button onClick={() => doneM.mutate()} disabled={doneM.isPending || !!proofMissing} className="btn-primary w-full">{doneM.isPending ? 'Submitting…' : 'Submit as done'}</button>
          </div>
        )}

        {/* Expense form */}
        {showExpenseForm && canAct && (
          <div className="card p-4 space-y-3">
            <h3 className="text-sm font-semibold">Request money</h3>
            <input className="input" type="number" inputMode="decimal" min={1} max={1000000} placeholder="Amount (₹)" value={expenseAmount} onChange={(e) => setExpenseAmount(e.target.value)} />
            {expenseAmount !== '' && amountError(expenseAmount) && <p className="text-xs text-red-600 -mt-1">{amountError(expenseAmount)}</p>}
            <input className="input" placeholder="Reason" maxLength={300} value={expenseReason} onChange={(e) => setExpenseReason(e.target.value)} />
            <button onClick={() => expenseM.mutate()} disabled={expenseM.isPending || !(Number(expenseAmount) > 0) || !expenseReason.trim()} className="btn-primary w-full">Send request</button>
          </div>
        )}

        {/* Proof display */}
        {task.proof && (task.status === 'done' || task.status === 'approved') && (
          <div className="card p-4 space-y-2">
            <h3 className="text-sm font-semibold">Completion proof</h3>
            {task.status === 'approved' && task.kudos && (
              <p className="text-sm bg-green-50 text-green-700 rounded-lg px-3 py-2">🎉 Kudos{task.kudosNote ? ` — “${task.kudosNote}”` : ''}</p>
            )}
            {task.proof.note && (
              <div className="flex items-start gap-2">
                <p className="text-sm text-gray-700 flex-1"><Translated original={task.proof.note} translated={task.proof.displayNote} /></p>
                <ListenButton tone="light" iconOnly text={task.proof.displayNote || task.proof.note} gender={task.proof.voiceGender} speakerId={task.claimedBy?.[0]} />
              </div>
            )}
            {/* Pictures of people are hidden or shown by the server; the poster/organisers get "OK to show" */}
            {task.proof.photoUrl && <MediaPreview fileUrl={task.proof.photoUrl} kind="image" fileName="Proof photo" className="mt-1" onCleared={() => refetch()} />}
            {task.proof.voiceNoteUrl && <MediaPreview fileUrl={task.proof.voiceNoteUrl} kind="audio" fileName="Voice note" className="mt-1" />}
            {task.proof.transcript && task.proof.transcript !== task.proof.note && (
              <VoiceTranscript original={task.proof.transcript} translated={task.proof.displayTranscript} gender={task.proof.voiceGender} />
            )}
            {task.proof.fileUrl && <MediaPreview fileUrl={task.proof.fileUrl} kind="file" fileName="Attachment" className="mt-1" />}
          </div>
        )}

        {/* Expenses */}
        {expenses.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-gray-700 px-1">Money</h3>
            {expenses.map((exp) => (
              <ExpenseCard key={exp.expenseId} expense={exp} myUserId={myId} canApprove={isApprover}
                nameOf={(id) => (id === myId ? 'You' : memberMap[id]?.name || 'Member')} onChanged={refetchExpenses} />
            ))}
          </div>
        )}

        {/* Edit history */}
        {task.editHistory && task.editHistory.length > 0 && (
          <div className="card p-4">
            <button className="flex items-center justify-between w-full" onClick={() => setShowHistory(!showHistory)}>
              <span className="text-sm font-semibold">Edit history ({task.editHistory.length})</span>
              {showHistory ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {showHistory && <div className="mt-3 space-y-2">{task.editHistory.map((h, i) => (
              <div key={i} className="text-xs text-gray-500 border-l-2 border-gray-200 pl-2">
                <PersonName userId={h.editedBy} name={memberMap[h.editedBy]?.name || 'Member'} eventId={task.eventId} className="font-medium" />
                <p>{format(new Date(h.editedAt), 'dd MMM, h:mm a')}</p>
              </div>
            ))}</div>}
          </div>
        )}

        {/* Comments */}
        <div className="card p-4">
          <h3 className="text-sm font-semibold mb-3 flex items-center gap-2"><MessageCircle size={16} /> {t('comments')} ({comments.length})</h3>
          <div className="space-y-3 mb-4">
            {comments.map((c) => {
              const mine = c.userId === myId;
              const editing = editingCommentId === c.commentId;
              return (
                <div key={c.commentId} className="flex gap-2">
                  <Avatar userId={c.userId} name={c.userName} size={28} ring={false} />
                  <div className="flex-1">
                    <p className="text-xs font-medium text-gray-700"><PersonName userId={c.userId} name={c.userName} eventId={task.eventId} /> <span className="text-gray-400 font-normal">· {formatDistanceToNow(new Date(c.createdAt), { addSuffix: true })}</span>{c.editedAt && <span className="text-gray-400"> · edited</span>}</p>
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
                        {c.text && (
                          <div className="flex items-start gap-2 mt-0.5">
                            <p className="text-sm text-gray-700 flex-1"><Translated original={c.text} translated={c.displayText} /></p>
                            <ListenButton tone="light" iconOnly text={c.displayText || c.text} gender={c.voiceGender} speakerId={c.userId} />
                          </div>
                        )}
                        {(c.attachments || []).map((a, i) => (
                          <div key={i} className={`mt-2 ${a.kind === 'voice' ? 'max-w-xs' : a.kind === 'proof' ? 'w-40' : ''}`}>
                            <MediaPreview fileUrl={a.fileUrl} kind={a.kind === 'voice' ? 'audio' : a.kind === 'proof' ? 'image' : 'file'} fileName={a.fileName} />
                            {a.kind === 'voice' && a.transcript && a.transcript !== c.text && (
                              <VoiceTranscript original={a.transcript} translated={a.displayTranscript} gender={a.voiceGender} speakerId={c.userId} />
                            )}
                          </div>
                        ))}
                        {(mine || isApprover) && !ended && (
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
          {ended ? (
            <p className="text-xs text-gray-400 text-center">Comments are closed — the event has ended.</p>
          ) : (<>
          <div className="flex gap-2">
            <input className="input flex-1" placeholder={t('addComment')} value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (comment.trim() || commentAttachments.length) && !commentM.isPending) commentM.mutate(); }} />
            <button onClick={() => (comment.trim() || commentAttachments.length) && commentM.mutate()} disabled={commentM.isPending || (!comment.trim() && !commentAttachments.length)}
              className="bg-indigo-600 text-white px-4 rounded-xl disabled:opacity-40 flex items-center gap-1.5 text-sm font-medium"><Send size={14} />{t('post')}</button>
          </div>
          <div className="mt-2">
            <AttachmentPicker compact eventId={task.eventId} taskId={taskId} value={commentAttachments} onChange={setCommentAttachments}
              onTranscript={(tx) => setComment((c) => (c ? `${c} ${tx}` : tx))} />
          </div>
          </>)}
        </div>
      </div>
    </div>
  );
}
