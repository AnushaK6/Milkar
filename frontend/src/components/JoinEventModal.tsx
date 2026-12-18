import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api } from '../lib/api';
import toast from 'react-hot-toast';

interface Props { onClose: () => void; onJoined: () => void; }

interface EventPreview { eventId: string; name: string; date: string; place: string; }

export function JoinEventModal({ onClose, onJoined }: Props) {
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<EventPreview | null>(null);

  const lookupMutation = useMutation({
    mutationFn: () => api.get<EventPreview>(`/events/join/${code.toUpperCase().trim()}`),
    onSuccess: (data) => setPreview(data),
    onError: () => toast.error('Invalid invite code'),
  });

  const joinMutation = useMutation({
    mutationFn: () => api.post<{ message: string; status?: string }>(`/events/${preview!.eventId}/join`),
    onSuccess: (data: { message: string; status?: string }) => {
      if (data.status === 'pending') {
        toast.success('Join request sent! Waiting for admin approval.');
      } else {
        toast.success('Joined!');
      }
      onJoined();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-end">
      <div className="bg-white w-full rounded-t-2xl">
        <div className="px-4 py-4 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Join Event</h2>
          <button onClick={onClose}><X size={20} /></button>
        </div>

        <div className="p-4 space-y-4">
          {!preview ? (
            <>
              <input
                className="input text-center text-2xl tracking-widest uppercase font-bold"
                placeholder="ENTER CODE"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                maxLength={6}
              />
              <button
                onClick={() => code.length >= 4 && lookupMutation.mutate()}
                disabled={code.length < 4 || lookupMutation.isPending}
                className="btn-primary w-full"
              >
                {lookupMutation.isPending ? 'Looking up...' : 'Look up event'}
              </button>
            </>
          ) : (
            <>
              <div className="bg-indigo-50 rounded-xl p-4">
                <h3 className="font-semibold text-indigo-700">{preview.name}</h3>
                <p className="text-sm text-indigo-600">{preview.date} · {preview.place}</p>
              </div>
              <p className="text-sm text-gray-500 text-center">An admin will approve your request</p>
              <button onClick={() => joinMutation.mutate()} disabled={joinMutation.isPending} className="btn-primary w-full">
                {joinMutation.isPending ? 'Sending request...' : 'Request to join'}
              </button>
              <button onClick={() => setPreview(null)} className="w-full text-sm text-gray-400 text-center">Try a different code</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
