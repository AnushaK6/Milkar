import { useEffect, useRef } from 'react';
import { Mic, Square, X, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useVoiceRecorder, formatSeconds, type Recording } from '../lib/useVoiceRecorder';
import { useLanguage } from '../contexts/LanguageContext';

interface Props {
  /** Called with the finished recording (audio + live transcript). */
  onDone: (r: Recording) => void;
  onCancel: () => void;
  /** Start recording as soon as the panel mounts (default true). */
  autoStart?: boolean;
  hint?: string;
  size?: 'sm' | 'lg';
  /** Language being spoken (defaults to the app language) */
  speakLang?: string;
}

// Inline "recording…" panel: pulsing mic, level meter, timer and the live
// transcript as you speak. Stop hands back the audio and the text.
export function VoiceRecorder({ onDone, onCancel, autoStart = true, hint, size = 'sm', speakLang }: Props) {
  const { lang, t } = useLanguage();
  const rec = useVoiceRecorder(speakLang || lang);
  const started = useRef(false);

  useEffect(() => {
    if (!autoStart || started.current) return;
    started.current = true;
    rec.start().catch((e: Error) => {
      toast.error(e.name === 'NotAllowedError' ? 'Microphone permission denied' : e.message || 'Could not start recording');
      onCancel();
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = async () => {
    const r = await rec.stop();
    if (r) onDone(r); else onCancel();
  };

  const recording = rec.state === 'recording';
  const big = size === 'lg';
  const bars = 5;

  return (
    <div className={`rounded-2xl border border-rose-100 bg-gradient-to-br from-rose-50 to-orange-50 ${big ? 'p-6' : 'p-3'}`}>
      <div className={`flex items-center ${big ? 'flex-col gap-4' : 'gap-3'}`}>
        <div className="relative flex-shrink-0">
          {recording && <span className="absolute inset-0 rounded-full bg-rose-400/40 animate-ping" />}
          <div className={`relative rounded-full bg-rose-500 text-white flex items-center justify-center shadow-lg shadow-rose-200 ${big ? 'w-20 h-20' : 'w-11 h-11'}`}>
            {rec.state === 'stopping' ? <Loader2 size={big ? 30 : 18} className="animate-spin" /> : <Mic size={big ? 30 : 18} />}
          </div>
        </div>

        <div className={`flex-1 min-w-0 ${big ? 'w-full text-center' : ''}`}>
          <div className={`flex items-center gap-2 ${big ? 'justify-center' : ''}`}>
            <span className="text-sm font-semibold text-rose-700 tabular-nums">
              {rec.state === 'stopping' ? 'Finishing…' : `● ${formatSeconds(rec.elapsed)}`}
            </span>
            <div className="flex items-end gap-0.5 h-4" aria-hidden>
              {Array.from({ length: bars }).map((_, i) => (
                <span key={i} className="w-1 rounded-full bg-rose-400 transition-all duration-75"
                  style={{ height: `${Math.max(15, Math.min(100, rec.level * 100 * (0.6 + ((i * 37) % 5) / 6)))}%` }} />
              ))}
            </div>
          </div>
          <p className={`text-gray-700 mt-1 ${big ? 'text-base min-h-[3rem]' : 'text-xs min-h-[1rem] line-clamp-2'}`}>
            {rec.transcript || rec.interim
              ? <>{rec.transcript} <span className="text-gray-400">{rec.interim}</span></>
              : <span className="text-gray-400">{hint || (rec.liveTextSupported ? 'Start speaking…' : 'Recording… (live text not supported in this browser)')}</span>}
          </p>
        </div>

        <div className={`flex gap-2 ${big ? 'w-full' : ''}`}>
          <button type="button" onClick={() => { rec.cancel(); onCancel(); }}
            className={`rounded-full border border-gray-200 bg-white text-gray-500 flex items-center justify-center hover:bg-gray-50 ${big ? 'flex-1 py-3 gap-2 text-sm' : 'w-9 h-9'}`}
            title="Discard">
            <X size={16} />{big && 'Discard'}
          </button>
          <button type="button" onClick={finish} disabled={!recording}
            className={`rounded-full bg-gray-900 text-white flex items-center justify-center hover:bg-black disabled:opacity-50 ${big ? 'flex-[2] py-3 gap-2 text-sm font-medium' : 'h-9 px-3 gap-1.5 text-xs font-medium'}`}>
            <Square size={12} fill="currentColor" />{t('stop')}
          </button>
        </div>
      </div>
    </div>
  );
}
