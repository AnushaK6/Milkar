import { useRef, useState } from 'react';
import { Image, Mic, Paperclip, X, Loader2 } from 'lucide-react';
import { uploadAttachment } from '../lib/uploads';
import { MediaPreview } from './MediaPreview';
import toast from 'react-hot-toast';

export interface Attachment {
  fileUrl: string;
  s3Uri: string;
  key: string;
  kind: 'voice' | 'proof' | 'file';
  fileName: string;
}

interface Props {
  eventId?: string;
  taskId?: string;
  value: Attachment[];
  onChange: (a: Attachment[]) => void;
  compact?: boolean;
}

export function AttachmentPicker({ eventId, taskId, value, onChange, compact }: Props) {
  const [uploading, setUploading] = useState<string | null>(null);
  const imgRef = useRef<HTMLInputElement>(null);
  const audRef = useRef<HTMLInputElement>(null);
  const filRef = useRef<HTMLInputElement>(null);

  const upload = async (file: File, kind: 'proof' | 'voice' | 'file') => {
    setUploading(kind);
    try {
      const r = await uploadAttachment(file, file.name, kind, eventId, taskId);
      onChange([...value, { ...r, kind, fileName: file.name }]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(null);
    }
  };

  return (
    <div className="space-y-2">
      {/* Thumbnails of already-picked files */}
      {value.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {value.map((a) => (
            <div key={a.key} className="relative group w-20">
              <div className="w-20 h-20 rounded-xl overflow-hidden border border-gray-200 bg-gray-50">
                <MediaPreview
                  fileUrl={a.fileUrl}
                  kind={a.kind === 'voice' ? 'audio' : a.kind === 'proof' ? 'image' : 'file'}
                  fileName={a.fileName}
                  className="w-20 h-20 object-cover"
                />
              </div>
              <button
                type="button"
                onClick={() => onChange(value.filter((x) => x.key !== a.key))}
                className="absolute -top-1.5 -right-1.5 bg-red-500 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
              ><X size={11} /></button>
              <p className="text-xs text-gray-400 mt-0.5 truncate">{a.fileName}</p>
            </div>
          ))}
        </div>
      )}

      {/* Picker buttons */}
      <div className="flex items-center gap-2 flex-wrap">
        <input ref={imgRef} type="file" accept="image/*" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f, 'proof'); e.target.value = ''; }} />
        <input ref={audRef} type="file" accept="audio/*" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f, 'voice'); e.target.value = ''; }} />
        <input ref={filRef} type="file" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f, 'file'); e.target.value = ''; }} />

        {uploading ? (
          <span className="flex items-center gap-1 text-xs text-gray-400">
            <Loader2 size={13} className="animate-spin" /> Uploading {uploading}…
          </span>
        ) : (
          <>
            <button type="button" onClick={() => imgRef.current?.click()}
              className="flex items-center gap-1 text-xs text-gray-500 border border-gray-200 rounded-full px-2.5 py-1 hover:bg-gray-50">
              <Image size={13} />{!compact && ' Photo'}
            </button>
            <button type="button" onClick={() => audRef.current?.click()}
              className="flex items-center gap-1 text-xs text-gray-500 border border-gray-200 rounded-full px-2.5 py-1 hover:bg-gray-50">
              <Mic size={13} />{!compact && ' Voice'}
            </button>
            <button type="button" onClick={() => filRef.current?.click()}
              className="flex items-center gap-1 text-xs text-gray-500 border border-gray-200 rounded-full px-2.5 py-1 hover:bg-gray-50">
              <Paperclip size={13} />{!compact && ' File'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
