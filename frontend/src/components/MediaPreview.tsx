import { useState, useEffect } from 'react';
import { Loader2, FileText, Download } from 'lucide-react';
import { getPresignedUrl, keyFromUrl } from '../lib/uploads';

type MediaKind = 'image' | 'audio' | 'file';

interface Props {
  fileUrl: string;
  kind?: MediaKind;
  fileName?: string;
  className?: string;
}

function detectKind(url: string, hint?: MediaKind): MediaKind {
  if (hint) return hint;
  const p = url.toLowerCase().split('?')[0];
  if (/\.(jpg|jpeg|png|gif|webp|bmp)$/.test(p)) return 'image';
  if (/\.(mp3|wav|ogg|webm|aac|m4a)$/.test(p)) return 'audio';
  return 'file';
}

export function MediaPreview({ fileUrl, kind, fileName, className = '' }: Props) {
  const [presigned, setPresigned] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true); setError(false);
      try {
        const key = keyFromUrl(fileUrl);
        const url = key ? await getPresignedUrl(key) : fileUrl;
        if (alive) setPresigned(url);
      } catch { if (alive) setError(true); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [fileUrl]);

  if (loading) return <div className={`flex items-center justify-center bg-gray-50 rounded-lg p-3 ${className}`}><Loader2 size={18} className="animate-spin text-gray-400" /></div>;
  if (error || !presigned) return <div className="flex items-center gap-1 text-xs text-red-500"><FileText size={14} /> Could not load</div>;

  const k = detectKind(fileUrl, kind);
  if (k === 'image') return <img src={presigned} alt={fileName || 'attachment'} className={`w-full max-h-48 object-cover rounded-lg ${className}`} onError={() => setError(true)} />;
  if (k === 'audio') return <audio controls src={presigned} className={`w-full mt-1 ${className}`} />;
  return <a href={presigned} target="_blank" rel="noreferrer" className={`flex items-center gap-1.5 text-sm text-indigo-600 underline ${className}`}><Download size={14} />{fileName || 'Download'}</a>;
}
