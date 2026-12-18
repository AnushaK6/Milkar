import type { TaskStatus } from '../lib/types';

const styles: Record<TaskStatus, string> = {
  open: 'bg-blue-100 text-blue-700',
  claimed: 'bg-indigo-100 text-indigo-700',
  done: 'bg-purple-100 text-purple-700',
  approved: 'bg-green-100 text-green-700',
  help_requested: 'bg-orange-100 text-orange-700',
  cancelled: 'bg-gray-100 text-gray-500',
  needs_fixing: 'bg-red-100 text-red-700',
  escalated: 'bg-red-200 text-red-800',
};

const labels: Record<TaskStatus, string> = {
  open: 'Open',
  claimed: 'In Progress',
  done: 'Done',
  approved: 'Approved ✓',
  help_requested: 'Help needed',
  cancelled: 'Cancelled',
  needs_fixing: 'Needs fixing',
  escalated: 'Escalated ⚠',
};

export function StatusBadge({ status, small }: { status: TaskStatus; small?: boolean }) {
  return (
    <span className={`rounded-full font-medium ${small ? 'text-xs px-1.5 py-0.5' : 'text-xs px-2 py-1'} ${styles[status]}`}>
      {labels[status]}
    </span>
  );
}
