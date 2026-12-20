import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { api } from '../lib/api';
import type { Event } from '../lib/types';

/** Creator-only: delete the event for everyone, confirmed by typing its name.
 *  An extra option next to "End event" — ending keeps the record and sends
 *  thank-you notes; deleting removes everything. */
export function DeleteEventDialog({ event, onClose }: { event: Event; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [confirmName, setConfirmName] = useState('');
  const nameMatches = confirmName.trim().toLowerCase() === (event.name || '').trim().toLowerCase();

  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/events/${event.eventId}`, { confirmName }),
    onSuccess: () => {
      toast.success(`"${event.name}" was deleted`);
      qc.invalidateQueries({ queryKey: ['events'] });
      navigate('/');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl p-6 w-full max-w-sm space-y-4">
        <h2 className="text-lg font-bold text-gray-900">Delete event?</h2>
        <p className="text-sm text-gray-600">
          This removes <strong data-notranslate>{event.name}</strong> for everyone, with all its tasks, comments, announcements, money records and files. Members are told it was deleted.
        </p>
        {event.status !== 'ended' && (
          <p className="text-xs bg-amber-50 text-amber-700 rounded-lg px-3 py-2">
            To finish the event and keep its record (with thank-you notes for everyone), use End event instead.
          </p>
        )}
        <div className="space-y-1.5">
          <label className="text-xs text-gray-600 block">Type <span data-notranslate className="font-semibold">{event.name}</span> to confirm</label>
          <input className="input" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder={event.name} autoFocus />
        </div>
        <p className="text-xs text-gray-400">This cannot be undone.</p>
        <div className="flex gap-3">
          <button onClick={onClose} className="flex-1 border border-gray-200 text-gray-600 rounded-xl py-3 text-sm">
            Cancel
          </button>
          <button
            onClick={() => deleteMutation.mutate()}
            disabled={!nameMatches || deleteMutation.isPending}
            className="flex-1 bg-red-600 text-white rounded-xl py-3 text-sm font-medium disabled:opacity-50"
          >
            {deleteMutation.isPending ? 'Deleting…' : 'Delete for everyone'}
          </button>
        </div>
      </div>
    </div>
  );
}
