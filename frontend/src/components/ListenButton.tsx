import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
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
  /** Same text in English (e.g. the original of a translated note): used with
   *  Polly when the viewer's language has no Polly voice and no phone voice */
  fallbackText?: string;
  /** Fetch the audio as soon as the button shows, so the tap plays instantly */
  prefetch?: boolean;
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

// A tiny silent WAV, played inside the tap itself: browsers (iOS Safari
// especially) only let an <audio> element play if it was first started by a
// user gesture — and the Polly file arrives after an await, outside it.
const SILENT_WAV = (() => {
  const n = 64; const buf = new Uint8Array(44 + n); const v = new DataView(buf.buffer);
  const str = (o: number, x: string) => [...x].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  str(36, 'data'); v.setUint32(40, n, true); buf.fill(128, 44);
  return `data:audio/wav;base64,${btoa(String.fromCharCode(...buf))}`;
})();

type TtsResult = { audioUrl: string | null; gender?: Gender };

function hasDeviceVoice(locale: string) {
  if (!('speechSynthesis' in window)) return false;
  const base = locale.split('-')[0];
  return window.speechSynthesis.getVoices().some((v) => v.lang.replace('_', '-').toLowerCase().startsWith(base));
}

function deviceVoice(locale: string, gender?: Gender) {
  const all = window.speechSynthesis.getVoices();
  const base = locale.split('-')[0];
  const sameLang = all.filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(base));
  if (!gender) return sameLang.find((v) => v.lang.replace('_', '-') === locale) || sameLang[0];
  const re = gender === 'male' ? MALE_HINT : FEMALE_HINT;
  const not = gender === 'male' ? FEMALE_HINT : MALE_HINT;
  return sameLang.find((v) => re.test(v.name) && !not.test(v.name)) || sameLang[0];
}

export function ListenButton({ text, fallbackText, prefetch, gender, speakerId, tone = 'dark', iconOnly, className = '' }: Props) {
  const { lang, t } = useLanguage();
  const qc = useQueryClient();
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Polly audio is cached in S3 by the server; the link it returns lasts an
  // hour, so reuse it for 50 minutes rather than asking again on every tap.
  const tts = (body: { text: string; language: string }) => qc.fetchQuery({
    queryKey: ['tts', body.text, body.language, gender, speakerId],
    queryFn: () => api.post<TtsResult>('/voice/synthesize', { ...body, gender, speakerId }),
    staleTime: 50 * 60_000,
  });
  const warm = () => { if (text?.trim()) tts({ text, language: lang }).catch(() => {}); };

  useEffect(() => () => { audioRef.current?.pause(); }, []);
  useEffect(() => {
    if (prefetch && text?.trim()) tts({ text, language: lang }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefetch, text, lang]);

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

    // Start an <audio> inside the tap so the real file may play after the await
    const a = new Audio();
    a.src = SILENT_WAV;
    a.play().catch(() => {});
    audioRef.current = a;
    setState('loading');

    const playUrl = async (url: string) => {
      a.pause();
      a.src = url;
      a.onended = () => setState('idle');
      a.onerror = () => setState('idle');
      await a.play();
      setState('playing');
    };

    let g = gender;
    try {
      const r = await tts({ text, language: lang });
      g = g || r.gender;
      if (r.audioUrl) { await playUrl(r.audioUrl); return; }
      // No Polly voice for this language (Tamil, Telugu, …) and none on the
      // phone either: read the English original with Polly instead
      if (fallbackText?.trim() && fallbackText !== text && !hasDeviceVoice(speechLocale(lang))) {
        const r2 = await tts({ text: fallbackText, language: 'en' });
        if (r2.audioUrl) { await playUrl(r2.audioUrl); return; }
      }
    } catch { /* fall through to the device voice */ }
    if (!speakOnDevice(g)) {
      setState('idle');
      toast.error("Couldn't play this aloud on this device");
    }
  };

  const look = tone === 'dark'
    ? (state === 'playing' ? 'bg-white text-indigo-700' : 'bg-white/20 text-white hover:bg-white/30')
    : (state === 'playing' ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100');

  return (
    <button type="button" onClick={play} onPointerEnter={warm} onFocus={warm} title={t('listen')} aria-label={t('listen')}
      className={`inline-flex items-center gap-1.5 text-xs font-semibold rounded-full transition-colors ${iconOnly ? 'p-1.5' : 'px-3 py-1.5'} ${look} ${className}`}>
      {state === 'loading' ? <Loader2 size={13} className="animate-spin" /> : state === 'playing' ? <Square size={11} fill="currentColor" /> : <Volume2 size={13} />}
      {!iconOnly && t('listen')}
    </button>
  );
}
