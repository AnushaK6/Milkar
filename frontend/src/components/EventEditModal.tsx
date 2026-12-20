import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api } from '../lib/api';
import toast from 'react-hot-toast';
import { eventError } from '../lib/validate';
import type { Event } from '../lib/types';
import { THEMES } from '../lib/themes';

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
  const [theme, setTheme] = useState(event.theme || 'celebration');
  const [budget, setBudget] = useState(event.budget != null ? String(event.budget) : '');

  const saveMutation = useMutation({
    mutationFn: () => api.put(`/events/${event.eventId}`, {
      name, startDate, endDate: endDate || startDate, place, description, theme,
      budget: budget === '' ? null : Number(budget),
    }),
    onSuccess: () => { toast.success('Event updated'); onSaved(); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="sheet-backdrop">
      <div className="sheet">
        <div className="sheet-handle" />
        <div className="sticky top-0 bg-white px-4 py-3 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Edit event</h2>
          <button onClick={onClose}><X size={20} /></button>
        </div>
        <div className="p-4 space-y-4">
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Occasion &amp; look</label>
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
              {THEMES.map((t) => (
                <button key={t.key} type="button" onClick={() => setTheme(t.key)} title={t.label}
                  className={`flex-shrink-0 flex flex-col items-center gap-1 w-[4.5rem] py-1.5 rounded-2xl border-2 transition ${theme === t.key ? 'border-indigo-500 bg-indigo-50' : 'border-transparent bg-gray-50'}`}>
                  <span className="w-9 h-9 rounded-xl flex items-center justify-center text-lg" style={{ backgroundImage: t.gradient }}>{t.emoji}</span>
                  <span className="text-[10px] font-semibold text-gray-600">{t.label}</span>
                </button>
              ))}
            </div>
          </div>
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
              <input className="input" type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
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
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Budget (₹, optional)</label>
            <input className="input" type="number" inputMode="numeric" min={1} placeholder="No budget" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </div>
          <div className="flex gap-3 pt-1">
            <button onClick={onClose} className="flex-1 border border-gray-200 text-gray-600 rounded-xl py-3">Cancel</button>
            <button
              onClick={() => { const bad = eventError({ name, startDate, endDate, budget }); if (bad) { toast.error(bad); return; } saveMutation.mutate(); }}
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
