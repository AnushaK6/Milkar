import { useEffect, useRef, useState } from 'react';
import { Camera, Mic, Paperclip, X, Loader2 } from 'lucide-react';
import { uploadAttachment, checkImage } from '../lib/uploads';
import { MediaPreview } from './MediaPreview';
import { VoiceRecorder } from './VoiceRecorder';
import { useLanguage } from '../contexts/LanguageContext';
import type { Recording } from '../lib/useVoiceRecorder';
import toast from 'react-hot-toast';
import { detectVoiceGender, type VoiceGender } from '../lib/voiceGender';

export interface Attachment {
  fileUrl: string;
  s3Uri: string;
  key: string;
  kind: 'voice' | 'proof' | 'file';
  fileName: string;
  /** Live transcript of a recorded voice note */
  transcript?: string;
  /** Pitch class of the speaker, so translated read-aloud can use a similar Polly voice */
  voiceGender?: VoiceGender;
  /** Object URL for an instant local preview (never sent to the server) */
  localUrl?: string;
}

interface Props {
  eventId?: string;
  taskId?: string;
  value: Attachment[];
  onChange: (a: Attachment[]) => void;
  compact?: boolean;
  /** Receives the transcript of a recorded voice note (e.g. to fill a text box). */
  onTranscript?: (text: string) => void;
  /** Which buttons to show (default all). */
  kinds?: Array<'photo' | 'voice' | 'file'>;
}

const previewKind = (k: Attachment['kind']) => (k === 'voice' ? 'audio' : k === 'proof' ? 'image' : 'file');

export function AttachmentPicker({ eventId, taskId, value, onChange, compact, onTranscript, kinds = ['photo', 'voice', 'file'] }: Props) {
  const { t } = useLanguage();
  const [uploading, setUploading] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const imgRef = useRef<HTMLInputElement>(null);
  const filRef = useRef<HTMLInputElement>(null);
  const latest = useRef(value);
  useEffect(() => { latest.current = value; }, [value]);

  // release object URLs when unmounting
  useEffect(() => () => { latest.current.forEach((a) => a.localUrl && URL.revokeObjectURL(a.localUrl)); }, []);

  const upload = async (blob: Blob, fileName: string, kind: Attachment['kind'], extra: Partial<Attachment> = {}) => {
    setUploading(kind === 'proof' ? 'photo' : kind);
    try {
      // 15 MB is plenty for a phone photo, voice note or PDF
      if (blob.size > 15 * 1024 * 1024) throw new Error('That file is over 15 MB — please pick a smaller one');
      const r = await uploadAttachment(blob, fileName, kind, eventId, taskId);
      // Pictures go through Rekognition moderation; unsafe ones are deleted
      if ((blob.type || '').startsWith('image/')) {
        const check = await checkImage(r.key).catch(() => ({ safe: true } as { safe: boolean; reason?: string; faces?: boolean }));
        if (!check.safe) throw new Error(check.reason || 'This picture was blocked. Please choose another.');
        if (check.faces) toast('This photo shows people, so only the task\'s poster and organisers will see it until they OK it.', { icon: '👥', duration: 6000 });
      }
      onChange([...latest.current, { ...r, kind, fileName, localUrl: URL.createObjectURL(blob), ...extra }]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(null);
    }
  };

  const onRecorded = async (r: Recording) => {
    setRecording(false);
    if (r.durationSec < 1) { toast('Recording too short', { icon: '🎙️' }); return; }
    const voiceGender = await detectVoiceGender(r.blob);
    await upload(r.blob, `voice-note-${Date.now()}.${r.extension}`, 'voice', { transcript: r.transcript || undefined, voiceGender });
    if (r.transcript && onTranscript) onTranscript(r.transcript);
  };

  const remove = (a: Attachment) => {
    if (a.localUrl) URL.revokeObjectURL(a.localUrl);
    onChange(value.filter((x) => x.key !== a.key));
  };

  const chip = 'flex items-center gap-1.5 text-xs font-medium text-gray-600 bg-white border border-gray-200 rounded-full px-3 py-1.5 hover:bg-gray-50 hover:border-gray-300 transition-colors';

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {value.map((a) => (
            <div key={a.key} className={`relative ${a.kind === 'voice' ? 'w-full sm:w-64' : 'w-20'}`}>
              <div className={`rounded-xl overflow-hidden border border-gray-200 bg-gray-50 ${a.kind === 'voice' ? 'p-2' : 'w-20 h-20'}`}>
                <MediaPreview fileUrl={a.fileUrl} localSrc={a.localUrl} kind={previewKind(a.kind)} fileName={a.fileName}
                  className={a.kind === 'voice' ? '' : 'w-20 h-20 object-cover'} />
                {a.kind === 'voice' && a.transcript && <p className="text-xs text-gray-500 mt-1 line-clamp-2">“{a.transcript}”</p>}
              </div>
              <button type="button" onClick={() => remove(a)} aria-label="Remove attachment"
                className="absolute -top-1.5 -right-1.5 bg-gray-800 text-white rounded-full p-0.5 shadow"><X size={11} /></button>
              {a.kind !== 'voice' && <p className="text-[10px] text-gray-400 mt-0.5 truncate">{a.fileName}</p>}
            </div>
          ))}
        </div>
      )}

      {recording ? (
        <VoiceRecorder onDone={onRecorded} onCancel={() => setRecording(false)} />
      ) : (
        <div className="flex items-center gap-2 flex-wrap">
          <input ref={imgRef} type="file" accept="image/*" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f, f.name, 'proof'); e.target.value = ''; }} />
          <input ref={filRef} type="file" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f, f.name, f.type.startsWith('image/') ? 'proof' : 'file'); e.target.value = ''; }} />

          {uploading ? (
            <span className="flex items-center gap-1.5 text-xs text-gray-500 px-1 py-1.5">
              <Loader2 size={13} className="animate-spin" /> Uploading {uploading}…
            </span>
          ) : (
            <>
              {kinds.includes('photo') && (
                <button type="button" onClick={() => imgRef.current?.click()} className={chip} title={t('photo')}>
                  <Camera size={14} />{!compact && t('photo')}
                </button>
              )}
              {kinds.includes('voice') && (
                <button type="button" onClick={() => setRecording(true)} className={`${chip} text-rose-600 border-rose-200 hover:bg-rose-50 hover:border-rose-300`} title={t('recordVoice')}>
                  <Mic size={14} />{!compact && t('recordVoice')}
                </button>
              )}
              {kinds.includes('file') && (
                <button type="button" onClick={() => filRef.current?.click()} className={chip} title={t('file')}>
                  <Paperclip size={14} />{!compact && t('file')}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
