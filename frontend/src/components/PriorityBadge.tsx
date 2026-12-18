import type { Priority } from '../lib/types';

const styles: Record<Priority, string> = {
  high: 'bg-red-100 text-red-700',
  medium: 'bg-yellow-100 text-yellow-700',
  low: 'bg-green-100 text-green-700',
};

export function PriorityBadge({ priority, small }: { priority: Priority; small?: boolean }) {
  return (
    <span className={`capitalize rounded-full font-medium ${small ? 'text-xs px-1.5 py-0.5' : 'text-xs px-2 py-1'} ${styles[priority]}`}>
      {priority}
    </span>
  );
}
