import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useLanguage } from '../contexts/LanguageContext';
import { LANGUAGES } from '../lib/i18n';
import { detectVoiceGender } from '../lib/voiceGender';
import type { Event } from '../lib/types';
import { Mic, Sparkles, X, Loader2 } from 'lucide-react';
import { VoiceRecorder } from './VoiceRecorder';
import type { Recording } from '../lib/useVoiceRecorder';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../lib/api';
import toast from 'react-hot-toast';
import { taskError } from '../lib/validate';
import type { AISuggestion, Priority, ProofType } from '../lib/types';
import { uploadAttachment, transcribeLanguageCode } from '../lib/uploads';
import { toLocalInputValue, fromLocalInputValue } from '../lib/datetime';

interface Props {
  eventId: string;
  onClose: () => void;
  onCreated: () => void;
}

type Mode = 'choice' | 'text' | 'voice' | 'confirm';


export function TaskCreationModal({ eventId, onClose, onCreated }: Props) {
  const { user } = useAuth();
  const [mode, setMode] = useState<Mode>('choice');
  const [rawText, setRawText] = useState('');
  const [transcribing, setTranscribing] = useState(false);
  const [suggestion, setSuggestion] = useState<AISuggestion | null>(null);
  const { lang } = useLanguage();
  // People often speak a different language than their app language
  const [speakLang, setSpeakLang] = useState(lang);
  const [voiceGender, setVoiceGender] = useState<'male' | 'female' | undefined>();
  const { data: event } = useQuery({ queryKey: ['event', eventId], queryFn: () => api.get<Event>(`/events/${eventId}`) });

  // Task form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [deadline, setDeadline] = useState('');
  const [location, setLocation] = useState('');
  const [peopleNeeded, setPeopleNeeded] = useState(1);
  const [proofType, setProofType] = useState<ProofType>('none');

  // ── Voice → live transcript → parser ─────────────────────────────────────
  // The browser transcribes live while recording (free; Amazon Transcribe is
  // blocked on the Free plan). If the browser produced no text, the audio is
  // sent to Transcribe as a fallback — that path works once the account allows it.
  const feedToAi = (text: string) => {
    setRawText(text);
    aiSuggestMutation.mutate(text);
  };

  const transcribeViaAws = async (r: Recording): Promise<string> => {
    const uploaded = await uploadAttachment(r.blob, `task-${Date.now()}.${r.extension}`, 'voice', eventId);
    const started = await api.post<{ jobName: string }>('/voice/transcribe', {
      audioUrl: uploaded.s3Uri,
      languageCode: transcribeLanguageCode(speakLang || user?.preferredLanguage),
    });
    for (let i = 0; i < 40; i++) {
      await new Promise((res) => setTimeout(res, 3000));
      const res = await api.get<{ status: string; transcript: string | null }>(`/voice/transcribe/${encodeURIComponent(started.jobName)}`);
      if (res.status === 'COMPLETED') return res.transcript || '';
      if (res.status === 'FAILED') break;
    }
    return '';
  };

  const onVoiceDone = async (r: Recording) => {
    detectVoiceGender(r.blob).then(setVoiceGender).catch(() => {});
    if (r.transcript) { feedToAi(r.transcript); return; }
    setTranscribing(true);
    try {
      const text = await transcribeViaAws(r);
      if (text) { feedToAi(text); return; }
      throw new Error('empty');
    } catch {
      toast("Couldn't catch that — type it instead and we'll fill the form.", { icon: '🎙️' });
      setMode('text');
    } finally {
      setTranscribing(false);
    }
  };

  const aiSuggestMutation = useMutation({
    mutationFn: (text: string) => api.post<{ suggestion: AISuggestion }>('/ai/suggest-task', {
      rawText: text, tzOffset: new Date().getTimezoneOffset(), language: speakLang,
      eventStart: (event?.startDate || event?.date || '').slice(0, 10) || undefined,
      eventContext: event ? `${event.name}${event.place ? ` at ${event.place}` : ''}` : undefined,
    }),
    onSuccess: (data) => {
      const s = data.suggestion;
      setSuggestion(s);
      setTitle(s.title || '');
      setDescription(s.description || '');
      setPriority(s.priority || 'medium');
      setDeadline(s.deadline ? toLocalInputValue(s.deadline) : '');
      setLocation(s.location || '');
      setPeopleNeeded(s.peopleNeeded || 1);
      setProofType(s.proofType || 'none');
      setMode('confirm');
    },
    onError: () => {
      setMode('confirm');
      toast('AI could not auto-fill. Please fill in manually.', { icon: 'ℹ️' });
    },
  });

  const createMutation = useMutation({
    mutationFn: () => api.post(`/events/${eventId}/tasks`, {
      title, description, priority,
      deadline: deadline ? fromLocalInputValue(deadline) : undefined,
      location, peopleNeeded, proofType, voiceGender,
    }),
    onSuccess: () => { toast.success('Task created!'); onCreated(); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="sheet-backdrop">
      <div className="sheet">
        <div className="sticky top-0 bg-white px-4 py-4 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-lg font-semibold">New Task</h2>
          <button onClick={onClose} className="p-1"><X size={20} /></button>
        </div>

        <div className="p-4">
          {mode === 'choice' && (
            <div className="space-y-3">
              <button
                onClick={() => setMode('voice')}
                className="w-full flex items-center gap-4 bg-indigo-50 border border-indigo-200 rounded-xl p-4 hover:bg-indigo-100"
              >
                <div className="bg-indigo-600 p-3 rounded-full text-white"><Mic size={20} /></div>
                <div className="text-left">
                  <p className="font-medium text-indigo-700">Describe by voice</p>
                  <p className="text-sm text-indigo-500">Speak in any language — AI fills the form</p>
                </div>
              </button>
              <button
                onClick={() => setMode('text')}
                className="w-full flex items-center gap-4 bg-gray-50 border border-gray-200 rounded-xl p-4 hover:bg-gray-100"
              >
                <div className="bg-gray-600 p-3 rounded-full text-white"><Sparkles size={20} /></div>
                <div className="text-left">
                  <p className="font-medium text-gray-700">Describe by text</p>
                  <p className="text-sm text-gray-500">Type a description — AI fills the form</p>
                </div>
              </button>
            </div>
          )}

          {mode === 'voice' && (
            <div className="space-y-4 py-2">
              {transcribing || aiSuggestMutation.isPending ? (
                <div className="text-center py-10 space-y-3">
                  <Loader2 size={36} className="mx-auto text-indigo-500 animate-spin" />
                  <p className="text-sm text-gray-600">{transcribing ? 'Transcribing…' : 'Filling in the task details…'}</p>
                  {rawText && <p className="text-sm text-gray-500 italic px-4">“{rawText}”</p>}
                </div>
              ) : (
                <>
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
                  <span className="text-xs text-gray-500 flex-shrink-0">Speaking in</span>
                  {LANGUAGES.map((l) => (
                    <button key={l.code} type="button" translate="no" onClick={() => setSpeakLang(l.code)}
                      className={`flex-shrink-0 text-xs px-2.5 py-1 rounded-full border transition ${speakLang === l.code ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-600 border-gray-200 hover:border-indigo-300'}`}>
                      {l.label}
                    </button>
                  ))}
                </div>
                <VoiceRecorder key={speakLang} speakLang={speakLang} size="lg" onDone={onVoiceDone} onCancel={() => setMode('choice')}
                  hint="Speak naturally in any language, e.g. “Hall mein 40 kursiyan lagani hain, shaam 5 baje tak, teen log chahiye”" />
                </>
              )}
              <button onClick={() => setMode('text')} className="block mx-auto text-sm text-gray-400 hover:text-gray-600">
                Type instead
              </button>
            </div>
          )}

          {mode === 'text' && (
            <div className="space-y-4">
              <textarea
                className="input resize-none h-28"
                placeholder="Describe the task in any language... e.g. 'Hall mein 40 kursiyan lagani hain, shaam 5 baje tak'"
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
              />
              <button
                onClick={() => rawText.trim() && aiSuggestMutation.mutate(rawText)}
                disabled={aiSuggestMutation.isPending || !rawText.trim()}
                className="btn-primary w-full flex items-center justify-center gap-2"
              >
                <Sparkles size={16} />
                {aiSuggestMutation.isPending ? 'AI is filling the form...' : 'Fill form with AI'}
              </button>
              <button onClick={() => setMode('confirm')} className="w-full text-sm text-gray-500 text-center">
                Skip — fill manually
              </button>
            </div>
          )}

          {mode === 'confirm' && (
            <div className="space-y-4">
              {suggestion && (
                <div className="bg-indigo-50 rounded-xl p-3 text-sm text-indigo-700 flex items-center gap-2">
                  <Sparkles size={14} />
                  AI filled this form — please review and correct anything
                </div>
              )}

              <div>
                <label className="text-xs text-gray-500 mb-1 block">Title *</label>
                <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Task title" />
              </div>

              <div>
                <label className="text-xs text-gray-500 mb-1 block">Description</label>
                <textarea className="input resize-none h-16" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Details..." />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Priority</label>
                  <select className="input" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">People needed</label>
                  <input className="input" type="number" min={1} max={50} value={peopleNeeded} onChange={(e) => setPeopleNeeded(Math.min(50, Math.max(1, Math.round(Number(e.target.value)) || 1)))} />
                </div>
              </div>
              <div className="flex gap-2 -mt-1">
                {[{ l: 'Small · 1', n: 1 }, { l: 'Medium · 2–3', n: 3 }, { l: 'Large · 5+', n: 5 }].map((o) => (
                  <button key={o.n} type="button" onClick={() => setPeopleNeeded(o.n)}
                    className={`flex-1 text-xs rounded-full py-1.5 border transition-colors ${peopleNeeded === o.n ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-600 border-gray-200 hover:border-indigo-300'}`}>
                    {o.l}
                  </button>
                ))}
              </div>

              <div>
                <label className="text-xs text-gray-500 mb-1 block">Deadline</label>
                <input className="input" type="datetime-local" value={deadline} min={toLocalInputValue(new Date().toISOString())} onChange={(e) => setDeadline(e.target.value)} />
              </div>

              <div>
                <label className="text-xs text-gray-500 mb-1 block">Location</label>
                <input className="input" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Where?" />
              </div>

              <div>
                <label className="text-xs text-gray-500 mb-1 block">Proof type</label>
                <select className="input" value={proofType} onChange={(e) => setProofType(e.target.value as ProofType)}>
                  <option value="none">None required</option>
                  <option value="note">Note</option>
                  <option value="voice">Voice note</option>
                  <option value="photo">Photo</option>
                </select>
              </div>

              <div className="flex gap-3 pt-2">
                <button onClick={() => setMode('choice')} className="flex-1 border border-gray-200 text-gray-600 rounded-xl py-3">
                  Back
                </button>
                <button
                  onClick={() => {
                    const bad = taskError({ title, peopleNeeded, deadline: deadline ? fromLocalInputValue(deadline) : undefined });
                    if (bad) { toast.error(bad); return; }
                    createMutation.mutate();
                  }}
                  disabled={createMutation.isPending || !title.trim()}
                  className="flex-1 btn-primary"
                >
                  {createMutation.isPending ? 'Posting...' : 'Post task'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
