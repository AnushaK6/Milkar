import { useState } from 'react';
import { Volume2, Loader2, Square } from 'lucide-react';
import { api } from '../lib/api';
import { useLanguage } from '../contexts/LanguageContext';
import { speechLocale } from '../lib/useVoiceRecorder';

// Spoken playback: Amazon Polly for Hindi and English (its only Indian
// voices), the phone's built-in text-to-speech for every other language.
const POLLY_LANGS = new Set(['hi', 'en']);

export function ListenButton({ text, className = '' }: { text: string; className?: string }) {
  const { lang, t } = useLanguage();
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);

  const speakOnDevice = () => {
    if (!('speechSynthesis' in window)) return false;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = speechLocale(lang);
    u.onend = () => setState('idle');
    u.onerror = () => setState('idle');
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    setState('playing');
    return true;
  };

  const stop = () => {
    audio?.pause();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setState('idle');
  };

  const play = async () => {
    if (state === 'playing') return stop();
    if (!text) return;
    if (POLLY_LANGS.has(lang)) {
      setState('loading');
      try {
        const r = await api.post<{ audioUrl: string | null }>('/voice/synthesize', { text, language: lang });
        if (r.audioUrl) {
          const a = new Audio(r.audioUrl);
          a.onended = () => setState('idle');
          setAudio(a);
          await a.play();
          setState('playing');
          return;
        }
      } catch { /* fall through to device voice */ }
    }
    if (!speakOnDevice()) setState('idle');
  };

  return (
    <button type="button" onClick={play}
      className={`inline-flex items-center gap-1.5 text-xs font-medium rounded-full px-3 py-1.5 transition-colors ${state === 'playing' ? 'bg-white text-indigo-700' : 'bg-white/15 text-white hover:bg-white/25'} ${className}`}>
      {state === 'loading' ? <Loader2 size={13} className="animate-spin" /> : state === 'playing' ? <Square size={11} fill="currentColor" /> : <Volume2 size={13} />}
      {t('listen')}
    </button>
  );
}
