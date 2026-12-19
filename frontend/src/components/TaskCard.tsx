import { useMutation } from '@tanstack/react-query';
import { Clock, MapPin, AlertTriangle, HandHelping } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { Task, Member } from '../lib/types';
import { api } from '../lib/api';
import { PriorityBadge } from './PriorityBadge';
import { StatusBadge } from './StatusBadge';
import toast from 'react-hot-toast';
import { isPast, format } from 'date-fns';

interface Props {
  task: Task;
  currentUserId: string;
  memberMap: Record<string, Member>;
  onUpdate: () => void;
  onClick: () => void;
  displayTitle?: string;
}

export function TaskCard({ task, currentUserId, memberMap, onUpdate, onClick, displayTitle }: Props) {
  const isMine = task.claimedBy?.includes(currentUserId);
  const isLate = task.deadline && isPast(new Date(task.deadline)) && task.status !== 'done' && task.status !== 'approved';
  const spotsLeft = task.peopleNeeded - (task.claimedCount || 0);
  const { t, originalField } = useLanguage();
  const original = originalField(task, 'title');
  const helpOpen = task.status === 'help_requested' || (task.helpRequest && !task.helpRequest.fulfilledAt && spotsLeft > 0);

  const claimMutation = useMutation({
    mutationFn: (e: React.MouseEvent) => {
      e.stopPropagation();
      return api.post(`/tasks/${task.taskId}/claim`);
    },
    onSuccess: () => { toast.success("You're on it!"); onUpdate(); },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <button
      onClick={onClick}
      className={`w-full text-left bg-white rounded-xl shadow-sm border p-4 hover:shadow-md transition-shadow ${
        isLate ? 'border-red-200' : 'border-gray-100'
      } ${task.status === 'approved' ? 'opacity-70' : ''}`}
    >
      <div className="flex items-start justify-between mb-2">
        <div className="flex-1 mr-2">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <PriorityBadge priority={task.priority} small />
            <StatusBadge status={task.status} small />
            {task.isFollowUp && <span className="text-xs bg-orange-100 text-orange-600 px-1.5 py-0.5 rounded-full">Follow-up</span>}
            {isLate && <span className="text-xs bg-red-100 text-red-600 px-1.5 py-0.5 rounded-full flex items-center gap-1"><AlertTriangle size={10} /> {t('late')}</span>}
            {helpOpen && task.helpRequest && task.status !== 'help_requested' && <span className="text-xs bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded-full flex items-center gap-1"><HandHelping size={10} /> +{task.helpRequest.additionalPeople}</span>}
          </div>
          <h3 className="font-semibold text-gray-900 leading-tight">{displayTitle || task.displayTitle || task.title}</h3>
          {original && <p className="text-xs text-gray-400 mt-0.5 line-clamp-1">{original}</p>}
        </div>
        {/* Spots indicator */}
        <div className="text-right flex-shrink-0">
          <div className={`text-xs font-medium ${spotsLeft > 0 ? 'text-orange-600' : 'text-green-600'}`}>
            {task.claimedCount}/{task.peopleNeeded}
          </div>
          <div className="text-xs text-gray-400">{t('filled')}</div>
        </div>
      </div>

      <div className="flex items-center gap-3 text-xs text-gray-500 flex-wrap">
        {task.deadline && (
          <span className={`flex items-center gap-1 ${isLate ? 'text-red-600' : ''}`}>
            <Clock size={11} />
            {format(new Date(task.deadline), 'dd MMM, h:mm a')}
          </span>
        )}
        {task.location && (
          <span className="flex items-center gap-1">
            <MapPin size={11} /> {task.location}
          </span>
        )}
      </div>

      {/* Claimers avatars */}
      {task.claimedBy && task.claimedBy.length > 0 && (
        <div className="flex items-center gap-1 mt-2">
          {task.claimedBy.slice(0, 3).map((uid) => (
            <div key={uid} className="w-6 h-6 bg-indigo-100 rounded-full flex items-center justify-center text-xs font-medium text-indigo-600 border border-white">
              {memberMap[uid]?.name?.[0] || '?'}
            </div>
          ))}
          {task.claimedBy.length > 3 && (
            <span className="text-xs text-gray-400">+{task.claimedBy.length - 3}</span>
          )}
        </div>
      )}

      {/* Quick claim button */}
      {!isMine && spotsLeft > 0 && task.status !== 'done' && task.status !== 'approved' && task.status !== 'cancelled' && (
        <button
          onClick={(e) => { e.stopPropagation(); claimMutation.mutate(e); }}
          disabled={claimMutation.isPending}
          className="mt-3 w-full bg-indigo-600 text-white text-sm py-2 rounded-lg font-medium hover:bg-indigo-700"
        >
          {claimMutation.isPending ? '…' : t('takeTask')}
        </button>
      )}

      {isMine && (
        <div className="mt-2 text-xs text-indigo-600 font-medium">✓ {t('youreOn')}</div>
      )}
    </button>
  );
}
