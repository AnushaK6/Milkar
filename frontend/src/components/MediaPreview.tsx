import { useState, useEffect } from 'react';
import { Loader2, FileText, Download, ImageOff, EyeOff, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { getPresignedUrl, keyFromUrl, clearPhoto, type SignedMedia } from '../lib/uploads';

type MediaKind = 'image' | 'audio' | 'file';

interface Props {
  fileUrl: string;
  kind?: MediaKind;
  fileName?: string;
  className?: string;
  /** Local object URL for a file just picked/recorded — shown without a round-trip */
  localSrc?: string;
  /** Called after this viewer OKs a picture of people for everyone */
  onCleared?: () => void;
}

function detectKind(url: string, hint?: MediaKind): MediaKind {
  if (hint) return hint;
  const p = url.toLowerCase().split('?')[0];
  if (/\.(jpg|jpeg|png|gif|webp|bmp|heic)$/.test(p)) return 'image';
  if (/\.(mp3|wav|ogg|webm|aac|m4a)$/.test(p)) return 'audio';
  return 'file';
}

// Presigned URLs last an hour; cache them per key so lists don't re-request.
const presignCache = new Map<string, { media: SignedMedia; at: number }>();
const PRESIGN_TTL_MS = 50 * 60 * 1000;

async function resolveUrl(fileUrl: string): Promise<SignedMedia> {
  const key = keyFromUrl(fileUrl);
  if (!key) return { url: fileUrl };
  const hit = presignCache.get(key);
  if (hit && Date.now() - hit.at < PRESIGN_TTL_MS) return hit.media;
  const media = await getPresignedUrl(key);
  // A hidden picture may be OK'd any minute — don't cache that answer for long
  presignCache.set(key, { media, at: media.hidden ? Date.now() - PRESIGN_TTL_MS + 30_000 : Date.now() });
  return media;
}

export function MediaPreview({ fileUrl, kind, fileName, className = '', localSrc, onCleared }: Props) {
  const [resolved, setResolved] = useState<{ for: string; media: SignedMedia | null } | null>(null);
  const [renderFailed, setRenderFailed] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    if (localSrc) return;
    let alive = true;
    resolveUrl(fileUrl)
      .then((media) => { if (alive) setResolved({ for: fileUrl, media }); })
      .catch(() => { if (alive) setResolved({ for: fileUrl, media: null }); });
    return () => { alive = false; };
  }, [fileUrl, localSrc]);

  const media = resolved?.for === fileUrl ? resolved.media : null;
  const presigned = localSrc || media?.url || null;
  const loading = !localSrc && resolved?.for !== fileUrl;
  const error = renderFailed === fileUrl;
  const setError = () => setRenderFailed(fileUrl);

  const k = detectKind(fileUrl, kind);

  const okToShow = async () => {
    const key = keyFromUrl(fileUrl);
    if (!key) return;
    setClearing(true);
    try {
      await clearPhoto(key);
      presignCache.delete(key);
      setResolved((r) => (r && r.media ? { ...r, media: { ...r.media, flagged: false, canClear: false } } : r));
      toast.success('Photo is now visible to everyone');
      onCleared?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not update the photo');
    } finally {
      setClearing(false);
    }
  };

  if (loading) return <div className={`flex items-center justify-center bg-gray-50 rounded-lg p-3 ${className}`}><Loader2 size={18} className="animate-spin text-gray-400" /></div>;
  if (!localSrc && media?.hidden) {
    return (
      <div className={`flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-100 rounded-lg p-2.5 ${className}`}>
        <EyeOff size={14} className="flex-shrink-0" />
        <span>This photo shows people. It's hidden until the task's poster or an organiser OKs it.</span>
      </div>
    );
  }
  if (error || !presigned) {
    return (
      <div className={`flex items-center justify-center gap-1.5 text-xs text-gray-400 bg-gray-50 rounded-lg p-2 ${className}`}>
        {k === 'image' ? <ImageOff size={14} /> : <FileText size={14} />} Unavailable
      </div>
    );
  }

  if (k === 'image') {
    return (
      <div className={className}>
        <a href={presigned} target="_blank" rel="noreferrer" className="block">
          <img src={presigned} alt={fileName || 'attachment'} loading="lazy"
            className="w-full max-h-56 object-cover rounded-lg" onError={setError} />
        </a>
        {!localSrc && media?.flagged && (
          <div className="mt-1.5 flex items-center gap-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-2 py-1.5">
            <EyeOff size={12} className="flex-shrink-0" />
            <span className="flex-1">Shows people — only the uploader, the task's poster and organisers can see it.</span>
            {media.canClear && (
              <button type="button" onClick={okToShow} disabled={clearing}
                className="flex items-center gap-1 font-semibold text-emerald-700 hover:text-emerald-800 disabled:opacity-50 whitespace-nowrap">
                {clearing ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />} OK to show
              </button>
            )}
          </div>
        )}
      </div>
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
