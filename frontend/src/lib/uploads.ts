import { api } from './api';

export interface UploadedMedia {
  fileUrl: string;
  s3Uri: string;
  key: string;
  previewUrl?: string | null;
}

// Upload any attachment (voice note, proof photo, receipt, generic file) through
// the presigned-S3 flow. Returns the public URL plus the s3:// URI (needed by
// Transcribe) and the object key (needed by Rekognition flagging).
export async function uploadAttachment(
  blob: Blob,
  fileName: string,
  kind: 'voice' | 'proof' | 'receipt' | 'file',
  eventId?: string,
  taskId?: string,
): Promise<UploadedMedia> {
  const contentType = blob.type || 'application/octet-stream';
  const meta = await api.post<{ uploadUrl: string; fileUrl: string; s3Uri: string; key: string }>(
    '/media/presign',
    { fileName, contentType, kind, eventId, taskId },
  );
  const put = await fetch(meta.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: blob,
  });
  if (!put.ok) throw new Error('Upload failed');
  return meta;
}

// Run Rekognition on an uploaded proof photo — flags tasks whose photo contains faces.
export async function processMedia(key: string, taskId: string): Promise<UploadedMedia & { hasFaces: boolean; flagged: boolean }> {
  return api.post<UploadedMedia & { hasFaces: boolean; flagged: boolean }>('/media/process', { key, taskId });
}

// Transcribe language hint from the user's preferred language.
export function transcribeLanguageCode(lang?: string): string {
  const map: Record<string, string> = {
    hi: 'hi-IN', en: 'en-IN', 'en-IN': 'en-IN',
    bn: 'bn-IN', ta: 'ta-IN', te: 'te-IN', mr: 'mr-IN', gu: 'gu-IN', kn: 'kn-IN', ml: 'ml-IN',
  };
  return map[lang || 'en'] || 'en-IN';
}
