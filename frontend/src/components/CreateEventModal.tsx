import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { X, ArrowRight, Calendar, MapPin, IndianRupee } from 'lucide-react';
import { api } from '../lib/api';
import toast from 'react-hot-toast';
import { eventError } from '../lib/validate';
import type { Event } from '../lib/types';
import { THEMES, themeOf, themeStyle } from '../lib/themes';
import { InvitePanel } from './InviteModal';
import { confetti } from '../lib/confetti';

interface Props { onClose: () => void; onCreated: (ev?: Event) => void; initialTheme?: string; }

// Two steps: details (with an occasion theme and a live preview), then the same
// invite panel used inside the event — email invites, WhatsApp, link and code.
export function CreateEventModal({ onClose, onCreated, initialTheme }: Props) {
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [place, setPlace] = useState('');
  const [description, setDescription] = useState('');
  const [budget, setBudget] = useState('');
  const [theme, setTheme] = useState(initialTheme || 'celebration');
  const [created, setCreated] = useState<Event | null>(null);

  const createMutation = useMutation({
    mutationFn: () => api.post<Event>('/events', {
      name, startDate, endDate: endDate || startDate, place, description, theme,
      budget: budget === '' ? null : Number(budget),
    }),
    onSuccess: (ev) => { setCreated({ ...ev, theme: ev.theme || theme }); confetti({ count: 90 }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const th = themeOf(created?.theme || theme);
  const finish = () => (created ? onCreated(created) : onClose());

  return (
    <div className="sheet-backdrop" onClick={finish}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        {/* Live preview header in the chosen theme */}
        <div className="relative px-5 pt-5 pb-6 text-white rounded-t-3xl" style={themeStyle(created?.theme || theme)}>
          <button onClick={finish} className="absolute right-4 top-4 p-1.5 glass-chip"><X size={18} /></button>
          <p className="text-xs font-semibold uppercase tracking-widest text-white/75">{created ? 'Step 2 of 2 · Invite people' : 'New event'}</p>
          <div className="flex items-center gap-3 mt-2">
            <span className="text-4xl drop-shadow">{th.emoji}</span>
            <div className="min-w-0">
              <h2 className="text-xl font-extrabold truncate">{(created?.name || name) || 'Your event'}</h2>
              <p className="text-xs text-white/80 flex items-center gap-3 mt-0.5">
                {(created?.startDate || startDate) && <span className="flex items-center gap-1"><Calendar size={11} /> {(created?.startDate || startDate).slice(0, 10)}</span>}
                {(created?.place || place) && <span className="flex items-center gap-1 truncate"><MapPin size={11} /> {created?.place || place}</span>}
              </p>
            </div>
          </div>
        </div>

        {!created ? (
          <div className="p-5 space-y-4">
            <div>
              <p className="section-title mb-2">What's the occasion?</p>
              <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 pb-1 sm:grid sm:grid-cols-5 sm:overflow-visible">
                {THEMES.map((t) => (
                  <button key={t.key} type="button" onClick={() => setTheme(t.key)}
                    className={`flex-shrink-0 flex flex-col items-center gap-1 w-20 sm:w-auto py-2 rounded-2xl border-2 transition ${theme === t.key ? 'border-indigo-500 bg-indigo-50' : 'border-transparent bg-gray-50 hover:bg-gray-100'}`}>
                    <span className="w-10 h-10 rounded-xl flex items-center justify-center text-xl shadow-sm" style={{ backgroundImage: t.gradient }}>{t.emoji}</span>
                    <span className="text-[11px] font-semibold text-gray-700 leading-tight text-center">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <input className="input" placeholder="Event name *  e.g. Riya's 30th, Society New Year party" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-gray-500 mb-1 block">From *</label>
                <input className="input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 mb-1 block">To</label>
                <input className="input" type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
              </div>
            </div>
            <input className="input" placeholder="Place" maxLength={120} value={place} onChange={(e) => setPlace(e.target.value)} />
            <textarea className="input resize-none h-16" placeholder="Description (optional)" maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
            <div>
              <div className="relative">
                <IndianRupee size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                <input className="input !pl-9" type="number" inputMode="numeric" min={1} placeholder="Budget for the event (optional)" value={budget} onChange={(e) => setBudget(e.target.value)} />
              </div>
              <p className="text-[11px] text-gray-400 mt-1 px-1">Money requests are checked against it: approvers are warned before going over, and it's flagged if they do.</p>
            </div>
            <button onClick={() => { const bad = eventError({ name, startDate, endDate, budget }); if (bad) { toast.error(bad); return; } createMutation.mutate(); }} disabled={!name.trim() || !startDate || createMutation.isPending} className="btn-primary w-full">
              {createMutation.isPending ? 'Creating…' : <>Create &amp; invite people <ArrowRight size={16} /></>}
            </button>
          </div>
        ) : (
          <>
            <InvitePanel event={created} />
            <div className="px-5 pb-5 -mt-1">
              <button onClick={finish} className="btn-primary w-full">Go to event <ArrowRight size={16} /></button>
              <p className="text-xs text-gray-400 text-center mt-2">You can invite more anytime from the Share button.</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
