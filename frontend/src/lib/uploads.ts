import { api } from './api';

export interface UploadedMedia {
  fileUrl: string;
  s3Uri: string;
  key: string;
}

export async function uploadAttachment(
  blob: Blob,
  fileName: string,
  kind: 'voice' | 'proof' | 'receipt' | 'file',
  eventId?: string,
  taskId?: string,
): Promise<UploadedMedia> {
  const contentType = blob.type || 'application/octet-stream';
  const meta = await api.post<{ uploadUrl: string; fileUrl: string; s3Uri: string; key: string }>(
    '/media/presign', { fileName, contentType, kind, eventId, taskId },
  );
  const put = await fetch(meta.uploadUrl, {
    method: 'PUT', headers: { 'Content-Type': contentType }, body: blob,
  });
  if (!put.ok) throw new Error(`Upload failed (${put.status})`);
  return meta;
}

/** Rekognition content moderation for an uploaded picture. */
export async function checkImage(key: string) {
  return api.post<{ safe: boolean; checked?: boolean; reason?: string }>('/media/check', { key });
}

export async function processMedia(key: string, taskId: string) {
  return api.post<{ hasFaces: boolean; flagged: boolean; previewUrl?: string }>('/media/process', { key, taskId });
}

// Get a presigned GET URL for displaying a private S3 file in the browser.
// The backend extracts the object key from the URL and presigns it.
export async function getPresignedUrl(key: string): Promise<string> {
  const r = await api.get<{ url: string }>(`/media/presign?key=${encodeURIComponent(key)}`);
  return r.url;
}

// Extract the S3 object key from a full HTTPS S3 URL.
// URL format: https://<bucket>.s3.<region>.amazonaws.com/<encoded-key>
export function keyFromUrl(fileUrl: string): string | null {
  try {
    const u = new URL(fileUrl);
    if (!u.hostname.includes('.s3.') && !u.hostname.includes('amazonaws.com')) return null;
    return decodeURIComponent(u.pathname.slice(1)) || null;
  } catch {
    return null;
  }
}

export function transcribeLanguageCode(lang?: string): string {
  const map: Record<string, string> = {
    hi: 'hi-IN', en: 'en-IN', 'en-IN': 'en-IN',
    bn: 'bn-IN', ta: 'ta-IN', te: 'te-IN', mr: 'mr-IN',
    gu: 'gu-IN', kn: 'kn-IN', ml: 'ml-IN',
  };
  return map[lang || 'en'] || 'en-IN';
}

/** Strip client-only fields (local previews) before sending attachments to the API. */
export const toApiAttachments = (list: Array<{ fileUrl: string; fileName: string; kind: string; transcript?: string; voiceGender?: string }>) =>
  list.map(({ fileUrl, fileName, kind, transcript, voiceGender }) => ({ fileUrl, fileName, kind, transcript, voiceGender }));
