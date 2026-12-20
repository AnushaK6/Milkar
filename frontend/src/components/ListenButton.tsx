import { useEffect, useRef, useState } from 'react';
import { Volume2, Loader2, Square } from 'lucide-react';
import { api } from '../lib/api';
import { useLanguage } from '../contexts/LanguageContext';
import { speechLocale } from '../lib/useVoiceRecorder';

// Read-aloud everywhere: Amazon Polly (Hindi, Indian English, French, German,
// Spanish, Arabic, Chinese), with a male or female voice matched to whoever
// wrote/recorded the content. Languages Polly can't speak (Tamil, Telugu, …)
// use the phone's built-in voice, also gender-matched where the phone has one.

type Gender = 'male' | 'female';
interface Props {
  text: string;
  /** Measured from the speaker's voice note, if there was one */
  gender?: Gender;
  /** Author — the server looks up their remembered voice if no gender given */
  speakerId?: string;
  tone?: 'dark' | 'light';
  iconOnly?: boolean;
  className?: string;
}

// Only one thing talks at a time across the whole page
let stopCurrent: (() => void) | null = null;

const MALE_HINT = /male|man|guy|arjun|rishi|hemant|prabhat|ravi|daniel|thomas|david|alex|fred|google .*\bm\b/i;
const FEMALE_HINT = /female|woman|kajal|aditi|raveena|veena|lekha|heera|kalpana|samantha|karen|zira|victoria|google .*\bf\b/i;

function deviceVoice(locale: string, gender?: Gender) {
  const all = window.speechSynthesis.getVoices();
  const base = locale.split('-')[0];
  const sameLang = all.filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(base));
  if (!gender) return sameLang.find((v) => v.lang.replace('_', '-') === locale) || sameLang[0];
  const re = gender === 'male' ? MALE_HINT : FEMALE_HINT;
  const not = gender === 'male' ? FEMALE_HINT : MALE_HINT;
  return sameLang.find((v) => re.test(v.name) && !not.test(v.name)) || sameLang[0];
}

export function ListenButton({ text, gender, speakerId, tone = 'dark', iconOnly, className = '' }: Props) {
  const { lang, t } = useLanguage();
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => { audioRef.current?.pause(); }, []);

  const stop = () => {
    audioRef.current?.pause();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setState('idle');
  };

  const speakOnDevice = (g?: Gender) => {
    if (!('speechSynthesis' in window)) return false;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = speechLocale(lang);
    const v = deviceVoice(u.lang, g);
    if (v) u.voice = v;
    // No matching voice on the phone: nudge the pitch so it at least sounds closer
    if (g && (!v || !(g === 'male' ? MALE_HINT : FEMALE_HINT).test(v.name))) u.pitch = g === 'male' ? 0.75 : 1.15;
    u.onend = () => setState('idle');
    u.onerror = () => setState('idle');
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    setState('playing');
    return true;
  };

  const play = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (state !== 'idle') return stop();
    if (!text?.trim()) return;
    stopCurrent?.();
    stopCurrent = stop;
    setState('loading');
    let g = gender;
    try {
      const r = await api.post<{ audioUrl: string | null; gender?: Gender }>('/voice/synthesize', { text, language: lang, gender, speakerId });
      g = g || r.gender;
      if (r.audioUrl) {
        const a = new Audio(r.audioUrl);
        a.onended = () => setState('idle');
        audioRef.current = a;
        await a.play();
        setState('playing');
        return;
      }
    } catch { /* fall through to the device voice */ }
    if (!speakOnDevice(g)) setState('idle');
  };

  const look = tone === 'dark'
    ? (state === 'playing' ? 'bg-white text-indigo-700' : 'bg-white/20 text-white hover:bg-white/30')
    : (state === 'playing' ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100');

  return (
    <button type="button" onClick={play} title={t('listen')} aria-label={t('listen')}
      className={`inline-flex items-center gap-1.5 text-xs font-semibold rounded-full transition-colors ${iconOnly ? 'p-1.5' : 'px-3 py-1.5'} ${look} ${className}`}>
      {state === 'loading' ? <Loader2 size={13} className="animate-spin" /> : state === 'playing' ? <Square size={11} fill="currentColor" /> : <Volume2 size={13} />}
      {!iconOnly && t('listen')}
    </button>
  );
}
