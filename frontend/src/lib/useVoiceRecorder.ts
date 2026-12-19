import { useCallback, useEffect, useRef, useState } from 'react';

// Live voice capture: records audio with MediaRecorder (kept as a voice note)
// while the browser's built-in speech recognition transcribes it live. The
// transcript is free and on-device/browser-provided, which stands in for
// Amazon Transcribe on accounts where Transcribe isn't available.

interface RecognitionResult { isFinal: boolean; 0: { transcript: string } }
interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

const SPEECH_LOCALES: Record<string, string> = {
  en: 'en-IN', hi: 'hi-IN', ta: 'ta-IN', te: 'te-IN', ml: 'ml-IN', kn: 'kn-IN',
  mr: 'mr-IN', bn: 'bn-IN', gu: 'gu-IN', fr: 'fr-FR', de: 'de-DE', es: 'es-ES',
  ar: 'ar-SA', zh: 'zh-CN',
};
export const speechLocale = (lang?: string) => SPEECH_LOCALES[lang || 'en'] || 'en-IN';

const getRecognitionCtor = (): (new () => RecognitionLike) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
};
export const speechRecognitionSupported = () => !!getRecognitionCtor();

const pickMimeType = () => {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(c)) return c;
  }
  return '';
};

export interface Recording {
  blob: Blob;
  /** Base content type without codec params — what S3 presigning expects */
  contentType: string;
  extension: string;
  transcript: string;
  durationSec: number;
}

export type RecorderState = 'idle' | 'recording' | 'stopping';

const MAX_SECONDS = 120;

export function useVoiceRecorder(lang?: string) {
  const [state, setState] = useState<RecorderState>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [interim, setInterim] = useState('');
  const [level, setLevel] = useState(0);

  const mediaRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recRef = useRef<RecognitionLike | null>(null);
  const activeRef = useRef(false);
  const finalRef = useRef('');
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const resolveRef = useRef<((r: Recording | null) => void) | null>(null);

  const cleanup = useCallback(() => {
    activeRef.current = false;
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    timerRef.current = null; rafRef.current = null;
    try { recRef.current?.abort(); } catch { /* noop */ }
    recRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    setLevel(0);
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const startRecognition = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = speechLocale(lang);
    rec.interimResults = true;
    rec.continuous = true;
    rec.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalRef.current = `${finalRef.current} ${r[0].transcript}`.trim();
        else live += r[0].transcript;
      }
      setTranscript(finalRef.current);
      setInterim(live);
    };
    rec.onerror = (e) => {
      // 'no-speech' / 'aborted' are routine; anything else just means no live text
      if (e?.error && !['no-speech', 'aborted'].includes(e.error)) console.warn('Speech recognition:', e.error);
    };
    // Chrome ends recognition after a pause — keep it going while recording
    rec.onend = () => { if (activeRef.current) { try { rec.start(); } catch { /* noop */ } } };
    try { rec.start(); recRef.current = rec; } catch { /* recording continues without live text */ }
  }, [lang]);

  const stop = useCallback((): Promise<Recording | null> => {
    const mr = mediaRef.current;
    if (!mr || mr.state === 'inactive') return Promise.resolve(null);
    setState('stopping');
    activeRef.current = false;
    try { recRef.current?.stop(); } catch { /* noop */ }
    return new Promise((resolve) => {
      resolveRef.current = resolve;
      // give the recognizer a moment to flush its last final result
      window.setTimeout(() => mr.stop(), 350);
    });
  }, []);

  const start = useCallback(async () => {
    if (state !== 'idle') return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('Recording is not supported in this browser');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    streamRef.current = stream;
    const mimeType = pickMimeType();
    const mr = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    mediaRef.current = mr;
    chunksRef.current = [];
    finalRef.current = '';
    setTranscript(''); setInterim(''); setElapsed(0);

    mr.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data); };
    mr.onstop = () => {
      const fullType = mr.mimeType || mimeType || 'audio/webm';
      const contentType = fullType.split(';')[0];
      const blob = new Blob(chunksRef.current, { type: contentType });
      const durationSec = Math.round((Date.now() - startedAtRef.current) / 1000);
      const result: Recording = {
        blob, contentType,
        extension: contentType.includes('mp4') ? 'm4a' : contentType.includes('ogg') ? 'ogg' : 'webm',
        transcript: finalRef.current.trim(),
        durationSec,
      };
      cleanup();
      setState('idle');
      resolveRef.current?.(blob.size ? result : null);
      resolveRef.current = null;
    };

    // input level meter for visual feedback
    try {
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
        setLevel(Math.min(1, peak / 64));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch { /* meter is optional */ }

    activeRef.current = true;
    startedAtRef.current = Date.now();
    mr.start(250);
    setState('recording');
    timerRef.current = window.setInterval(() => {
      const s = Math.round((Date.now() - startedAtRef.current) / 1000);
      setElapsed(s);
      if (s >= MAX_SECONDS) void stop();
    }, 500);
    startRecognition();
  }, [state, startRecognition, stop, cleanup]);

  const cancel = useCallback(() => {
    resolveRef.current = null;
    const mr = mediaRef.current;
    if (mr && mr.state !== 'inactive') { mr.onstop = null; mr.stop(); }
    cleanup();
    setState('idle');
    setTranscript(''); setInterim('');
  }, [cleanup]);

  return { state, elapsed, transcript, interim, level, start, stop, cancel, liveTextSupported: speechRecognitionSupported() };
}

export const formatSeconds = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
