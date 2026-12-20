import { useMutation } from '@tanstack/react-query';
import { Clock, MapPin, AlertTriangle, HandHelping, Camera, Mic, StickyNote, Sparkles } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { Task, Member } from '../lib/types';
import { api } from '../lib/api';
import { StatusBadge } from './StatusBadge';
import { Avatar } from './PersonSheet';
import { confetti } from '../lib/confetti';
import toast from 'react-hot-toast';
import { useNow } from '../lib/useNow';
import { isPast, format, formatDistanceToNowStrict, isToday, isTomorrow } from 'date-fns';

interface Props {
  task: Task;
  currentUserId: string;
  memberMap: Record<string, Member>;
  onUpdate: () => void;
  onClick: () => void;
  displayTitle?: string;
  readOnly?: boolean;
  compact?: boolean;
  badge?: string;
}

const ACCENT: Record<string, string> = {
  high: 'from-rose-500 to-orange-400',
  medium: 'from-amber-400 to-yellow-300',
  low: 'from-emerald-400 to-teal-300',
};
const PROOF_ICON = { photo: Camera, voice: Mic, note: StickyNote } as const;

function deadlineLabel(d: Date) {
  if (isPast(d)) return `${formatDistanceToNowStrict(d)} late`;
  if (isToday(d)) return `Today ${format(d, 'h:mm a')}`;
  if (isTomorrow(d)) return `Tomorrow ${format(d, 'h:mm a')}`;
  return format(d, 'dd MMM, h:mm a');
}

export function TaskCard({ task, currentUserId, memberMap, onUpdate, onClick, displayTitle, readOnly, compact, badge }: Props) {
  const now = useNow();
  const isMine = task.claimedBy?.includes(currentUserId);
  const finished = task.status === 'done' || task.status === 'approved';
  const deadline = task.deadline ? new Date(task.deadline) : null;
  const isLate = !!deadline && isPast(deadline) && !finished && task.status !== 'cancelled';
  const soon = !!deadline && !isLate && deadline.getTime() - now < 3 * 3600_000 && !finished;
  const spotsLeft = Math.max(0, task.peopleNeeded - (task.claimedCount || 0));
  const fill = Math.min(100, Math.round(((task.claimedCount || 0) / Math.max(1, task.peopleNeeded)) * 100));
  const { t, originalField } = useLanguage();
  const original = originalField(task, 'title');
  const helpOpen = task.helpRequest && !task.helpRequest.fulfilledAt && spotsLeft > 0;
  const ProofIcon = task.proofType !== 'none' ? PROOF_ICON[task.proofType as keyof typeof PROOF_ICON] : null;

  const claimMutation = useMutation({
    mutationFn: () => api.post(`/tasks/${task.taskId}/claim`),
    onSuccess: () => { toast.success("You're on it! 🙌"); confetti({ count: 60 }); onUpdate(); },
    onError: (err: Error) => toast.error(err.message),
  });

  const canClaim = !readOnly && !isMine && spotsLeft > 0 && !finished && task.status !== 'cancelled';

  return (
    <div role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => { if (e.key === 'Enter') onClick(); }}
      className={`relative w-full text-left card overflow-hidden cursor-pointer hover:-translate-y-0.5 hover:shadow-lg transition ${
        isLate ? 'ring-1 ring-rose-300' : ''} ${task.status === 'approved' ? 'opacity-75' : ''} ${isMine ? 'ring-2 ring-indigo-300' : ''}`}>
      {/* priority accent bar */}
      <span className={`absolute left-0 top-0 bottom-0 w-1.5 bg-gradient-to-b ${ACCENT[task.priority] || ACCENT.medium}`} />

      <div className={`pl-4 pr-3 ${compact ? 'py-2.5' : 'py-3'}`}>
        <div className="flex items-center gap-1.5 flex-wrap mb-1">
          <StatusBadge status={task.status} small />
          {task.priority === 'high' && <span className="text-[11px] font-semibold bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded-full">🔥 Urgent</span>}
          {task.isFollowUp && <span className="text-[11px] bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded-full">Follow-up</span>}
          {helpOpen && <span className="text-[11px] bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded-full flex items-center gap-1"><HandHelping size={10} /> +{task.helpRequest!.additionalPeople} help</span>}
          {task.photoFlagged && <span className="text-[11px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full">Check photo</span>}
          {badge && <span className="text-[11px] font-semibold bg-amber-500 text-white px-1.5 py-0.5 rounded-full flex items-center gap-0.5"><Sparkles size={10} /> {badge}</span>}
        </div>

        <h3 className="font-bold text-gray-900 leading-snug">{displayTitle || task.displayTitle || task.title}</h3>
        {original && <p data-notranslate className="text-xs text-gray-400 line-clamp-1">{original}</p>}

        <div className="flex items-center gap-2 text-xs text-gray-500 flex-wrap mt-1.5">
          {deadline && (
            <span className={`flex items-center gap-1 px-1.5 py-0.5 rounded-full ${isLate ? 'bg-rose-100 text-rose-700 font-semibold' : soon ? 'bg-amber-100 text-amber-800 font-medium' : 'bg-gray-100'}`}>
              {isLate ? <AlertTriangle size={11} /> : <Clock size={11} />} {deadlineLabel(deadline)}
            </span>
          )}
          {task.location && <span className="flex items-center gap-1"><MapPin size={11} /> {task.location}</span>}
          {ProofIcon && <span className="flex items-center gap-1" title={`${task.proofType} proof`}><ProofIcon size={11} /></span>}
        </div>

        {/* people: spots bar + avatar stack */}
        <div className="flex items-center gap-2 mt-2.5">
          <div className="flex -space-x-2">
            {(task.claimedBy || []).slice(0, 4).map((uid) => (
              <Avatar key={uid} userId={uid} name={memberMap[uid]?.name} size={24} />
            ))}
            {(task.claimedBy?.length || 0) > 4 && (
              <span className="w-6 h-6 rounded-full bg-gray-100 ring-2 ring-white text-[10px] font-semibold text-gray-600 flex items-center justify-center">+{task.claimedBy.length - 4}</span>
            )}
          </div>
          <div className="flex-1">
            <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
              <div className={`h-full rounded-full ${fill >= 100 ? 'bg-emerald-500' : 'bg-gradient-to-r from-orange-400 to-pink-500'}`} style={{ width: `${fill}%` }} />
            </div>
          </div>
          <span className={`text-[11px] font-semibold ${spotsLeft > 0 ? 'text-orange-600' : 'text-emerald-600'}`}>
            {task.claimedCount || 0}/{task.peopleNeeded} {t('filled')}
          </span>
        </div>

        {canClaim && (
          <button
            onClick={(e) => { e.stopPropagation(); claimMutation.mutate(); }}
            disabled={claimMutation.isPending}
            className="mt-2.5 w-full btn-festive text-sm py-2">
            {claimMutation.isPending ? '…' : `🙋 ${t('takeTask')}`}
          </button>
        )}
        {isMine && !finished && <div className="mt-2 text-xs text-indigo-600 font-semibold">✓ {t('youreOn')}</div>}
      </div>
    </div>
  );
}
