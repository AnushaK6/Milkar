import { useState, useEffect } from 'react';
import { Loader2, FileText, Download, ImageOff } from 'lucide-react';
import { getPresignedUrl, keyFromUrl } from '../lib/uploads';

type MediaKind = 'image' | 'audio' | 'file';

interface Props {
  fileUrl: string;
  kind?: MediaKind;
  fileName?: string;
  className?: string;
  /** Local object URL for a file just picked/recorded — shown without a round-trip */
  localSrc?: string;
}

function detectKind(url: string, hint?: MediaKind): MediaKind {
  if (hint) return hint;
  const p = url.toLowerCase().split('?')[0];
  if (/\.(jpg|jpeg|png|gif|webp|bmp|heic)$/.test(p)) return 'image';
  if (/\.(mp3|wav|ogg|webm|aac|m4a)$/.test(p)) return 'audio';
  return 'file';
}

// Presigned URLs last an hour; cache them per key so lists don't re-request.
const presignCache = new Map<string, { url: string; at: number }>();
const PRESIGN_TTL_MS = 50 * 60 * 1000;

async function resolveUrl(fileUrl: string): Promise<string> {
  const key = keyFromUrl(fileUrl);
  if (!key) return fileUrl;
  const hit = presignCache.get(key);
  if (hit && Date.now() - hit.at < PRESIGN_TTL_MS) return hit.url;
  const url = await getPresignedUrl(key);
  presignCache.set(key, { url, at: Date.now() });
  return url;
}

export function MediaPreview({ fileUrl, kind, fileName, className = '', localSrc }: Props) {
  const [resolved, setResolved] = useState<{ for: string; url: string | null } | null>(null);
  const [renderFailed, setRenderFailed] = useState<string | null>(null);

  useEffect(() => {
    if (localSrc) return;
    let alive = true;
    resolveUrl(fileUrl)
      .then((url) => { if (alive) setResolved({ for: fileUrl, url }); })
      .catch(() => { if (alive) setResolved({ for: fileUrl, url: null }); });
    return () => { alive = false; };
  }, [fileUrl, localSrc]);

  const presigned = localSrc || (resolved?.for === fileUrl ? resolved.url : null);
  const loading = !localSrc && resolved?.for !== fileUrl;
  const error = renderFailed === fileUrl;
  const setError = () => setRenderFailed(fileUrl);

  const k = detectKind(fileUrl, kind);

  if (loading) return <div className={`flex items-center justify-center bg-gray-50 rounded-lg p-3 ${className}`}><Loader2 size={18} className="animate-spin text-gray-400" /></div>;
  if (error || !presigned) {
    return (
      <div className={`flex items-center justify-center gap-1.5 text-xs text-gray-400 bg-gray-50 rounded-lg p-2 ${className}`}>
        {k === 'image' ? <ImageOff size={14} /> : <FileText size={14} />} Unavailable
      </div>
    );
  }

  if (k === 'image') {
    return (
      <a href={presigned} target="_blank" rel="noreferrer" className="block">
        <img src={presigned} alt={fileName || 'attachment'} loading="lazy"
          className={`w-full max-h-56 object-cover rounded-lg ${className}`} onError={setError} />
      </a>
    );
  }
  if (k === 'audio') return <audio controls preload="metadata" src={presigned} className={`w-full h-10 ${className}`} />;
  return (
    <a href={presigned} target="_blank" rel="noreferrer"
      className={`flex items-center gap-1.5 text-sm text-indigo-600 hover:underline break-all ${className}`}>
      <Download size={14} className="flex-shrink-0" />{fileName || 'Download'}
    </a>
  );
}
