import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api } from '../lib/api';
import toast from 'react-hot-toast';
import type { Event } from '../lib/types';

interface Props {
  event: Event;
  onClose: () => void;
  onSaved: () => void;
}

// Edit event metadata — dates are a range and purely informational.
export function EventEditModal({ event, onClose, onSaved }: Props) {
  const [name, setName] = useState(event.name);
  const [startDate, setStartDate] = useState((event.startDate || event.date || '').slice(0, 10));
  const [endDate, setEndDate] = useState((event.endDate || event.date || '').slice(0, 10));
  const [place, setPlace] = useState(event.place || '');
  const [description, setDescription] = useState(event.description || '');

  const saveMutation = useMutation({
    mutationFn: () => api.put(`/events/${event.eventId}`, {
      name, startDate, endDate: endDate || startDate, place, description,
    }),
    onSuccess: () => { toast.success('Event updated'); onSaved(); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-end">
      <div className="bg-white w-full rounded-t-2xl max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white px-4 py-4 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Edit event</h2>
          <button onClick={onClose}><X size={20} /></button>
        </div>
        <div className="p-4 space-y-4">
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Name</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">From</label>
              <input className="input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">To</label>
              <input className="input" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Place</label>
            <input className="input" value={place} onChange={(e) => setPlace(e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Description</label>
            <textarea className="input resize-none h-20" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="flex gap-3 pt-1">
            <button onClick={onClose} className="flex-1 border border-gray-200 text-gray-600 rounded-xl py-3">Cancel</button>
            <button
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending || !name.trim()}
              className="flex-1 btn-primary"
            >
              {saveMutation.isPending ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
