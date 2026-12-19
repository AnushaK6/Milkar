import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { X, Copy } from 'lucide-react';
import { api } from '../lib/api';
import toast from 'react-hot-toast';
import type { Event } from '../lib/types';

interface Props { onClose: () => void; onCreated: () => void; }

export function CreateEventModal({ onClose, onCreated }: Props) {
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [place, setPlace] = useState('');
  const [description, setDescription] = useState('');
  const [created, setCreated] = useState<Event | null>(null);

  const createMutation = useMutation({
    mutationFn: () => api.post<Event>('/events', {
      name,
      startDate,
      endDate: endDate || startDate,
      place, description,
    }),
    onSuccess: (ev) => setCreated(ev),
    onError: (e: Error) => toast.error(e.message),
  });

  const inviteLink = created ? `${window.location.origin}/#/join/${created.inviteCode}` : '';

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-end">
      <div className="bg-white w-full rounded-t-2xl">
        <div className="px-4 py-4 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{created ? 'Event Created!' : 'Create Event'}</h2>
          <button onClick={created ? onCreated : onClose}><X size={20} /></button>
        </div>

        <div className="p-4">
          {!created ? (
            <div className="space-y-4">
              <input className="input" placeholder="Event name *" value={name} onChange={(e) => setName(e.target.value)} />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">From *</label>
                  <input className="input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">To</label>
                  <input className="input" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                </div>
              </div>
              <input className="input" placeholder="Location" value={place} onChange={(e) => setPlace(e.target.value)} />
              <textarea className="input resize-none h-16" placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
              <button
                onClick={() => createMutation.mutate()}
                disabled={!name || !startDate || createMutation.isPending}
                className="btn-primary w-full"
              >
                {createMutation.isPending ? 'Creating...' : 'Create event'}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="bg-green-50 rounded-xl p-4 text-center">
                <div className="text-3xl mb-2">🎉</div>
                <p className="font-semibold text-green-700">{created.name} is ready!</p>
              </div>

              <div>
                <p className="text-sm text-gray-500 mb-2">Share this link or code</p>
                <div className="bg-gray-50 rounded-xl p-3 flex items-center justify-between">
                  <div>
                    <p className="text-xs text-gray-500">Invite code</p>
                    <p className="text-2xl font-bold tracking-widest text-indigo-600">{created.inviteCode}</p>
                  </div>
                  <button
                    onClick={() => { navigator.clipboard.writeText(inviteLink); toast.success('Link copied!'); }}
                    className="bg-indigo-600 text-white p-2 rounded-lg"
                  >
                    <Copy size={16} />
                  </button>
                </div>
              </div>

              <button onClick={onCreated} className="btn-primary w-full">Go to event</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
