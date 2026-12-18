import { useState, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Mic, MicOff, Sparkles, X } from 'lucide-react';
import { api } from '../lib/api';
import toast from 'react-hot-toast';
import type { AISuggestion, Priority, ProofType } from '../lib/types';

interface Props {
  eventId: string;
  onClose: () => void;
  onCreated: () => void;
}

type Mode = 'choice' | 'text' | 'voice' | 'confirm';

export function TaskCreationModal({ eventId, onClose, onCreated }: Props) {
  const [mode, setMode] = useState<Mode>('choice');
  const [rawText, setRawText] = useState('');
  const [recording, setRecording] = useState(false);
  const [suggestion, setSuggestion] = useState<AISuggestion | null>(null);

  // Task form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [deadline, setDeadline] = useState('');
  const [location, setLocation] = useState('');
  const [peopleNeeded, setPeopleNeeded] = useState(1);
  const [proofType, setProofType] = useState<ProofType>('none');

  const mediaRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const aiSuggestMutation = useMutation({
    mutationFn: (text: string) => api.post<{ suggestion: AISuggestion }>('/ai/suggest-task', { rawText: text }),
    onSuccess: (data) => {
      const s = data.suggestion;
      setSuggestion(s);
      setTitle(s.title || '');
      setDescription(s.description || '');
      setPriority(s.priority || 'medium');
      setDeadline(s.deadline ? new Date(s.deadline).toISOString().slice(0, 16) : '');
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
      deadline: deadline ? new Date(deadline).toISOString() : undefined,
      location, peopleNeeded, proofType,
    }),
    onSuccess: () => { toast.success('Task created!'); onCreated(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      mediaRef.current = mr;
      chunksRef.current = [];
      mr.ondataavailable = (e) => chunksRef.current.push(e.data);
      mr.onstop = async () => {
        // const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        // For voice transcription: upload blob to S3, then poll /voice/transcribe
        toast('Recording saved. For voice transcription, please upload the audio via the voice API.', { icon: '🎙️' });
        setMode('text');
        stream.getTracks().forEach((t) => t.stop());
      };
      mr.start();
      setRecording(true);
    } catch {
      toast.error('Microphone access denied');
    }
  };

  const stopRecording = () => {
    mediaRef.current?.stop();
    setRecording(false);
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-end">
      <div className="bg-white w-full rounded-t-2xl max-h-[90vh] overflow-y-auto">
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
            <div className="text-center space-y-6 py-8">
              <div className={`mx-auto w-24 h-24 rounded-full flex items-center justify-center ${recording ? 'bg-red-100 animate-pulse' : 'bg-indigo-100'}`}>
                {recording ? <MicOff size={40} className="text-red-600" /> : <Mic size={40} className="text-indigo-600" />}
              </div>
              <p className="text-gray-600">{recording ? 'Recording... tap to stop' : 'Tap to start recording'}</p>
              <button
                onClick={recording ? stopRecording : startRecording}
                className={`btn-primary px-8 ${recording ? 'bg-red-600 hover:bg-red-700' : ''}`}
              >
                {recording ? 'Stop recording' : 'Start recording'}
              </button>
              <button onClick={() => setMode('text')} className="block mx-auto text-sm text-gray-400">
                Switch to text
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
                  <input className="input" type="number" min={1} value={peopleNeeded} onChange={(e) => setPeopleNeeded(Number(e.target.value))} />
                </div>
              </div>

              <div>
                <label className="text-xs text-gray-500 mb-1 block">Deadline</label>
                <input className="input" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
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
                  onClick={() => createMutation.mutate()}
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
