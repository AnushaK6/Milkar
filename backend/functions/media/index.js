const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { RekognitionClient, DetectFacesCommand, DetectModerationLabelsCommand } = require('@aws-sdk/client-rekognition');
const { ok, err, getUserId, db } = require('/opt/nodejs/utils');

const s3 = new S3Client({ region: process.env.REGION });
const rekognition = new RekognitionClient({ region: process.env.REGION });
const BUCKET = process.env.MEDIA_BUCKET;

// Uploads we accept: pictures, voice notes, PDFs and plain documents
const ALLOWED_TYPES = /^(image\/(jpeg|png|webp|gif|heic|heif)|audio\/[\w.+-]+|video\/webm|application\/pdf|text\/plain|application\/(msword|vnd\.openxmlformats-officedocument\.[\w.]+)|application\/octet-stream)$/i;

// Rekognition content moderation: unsafe pictures are deleted before anyone
// sees them. If Rekognition can't be reached, the upload is allowed (free path).
const BLOCKED = ['Explicit Nudity', 'Explicit', 'Non-Explicit Nudity of Intimate parts and Kissing', 'Violence', 'Visually Disturbing', 'Hate Symbols', 'Graphic Violence'];
const moderate = async (key) => {
  try {
    const r = await rekognition.send(new DetectModerationLabelsCommand({
      Image: { S3Object: { Bucket: BUCKET, Name: key } }, MinConfidence: 80,
    }));
    const hit = (r.ModerationLabels || []).find((l) => BLOCKED.includes(l.ParentName || l.Name) || BLOCKED.includes(l.Name));
    if (hit) {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key })).catch(() => {});
      return { safe: false, label: hit.ParentName || hit.Name, checked: true };
    }
    return { safe: true, checked: true };
  } catch (e) {
    console.warn('Moderation unavailable:', e.name || e.message);
    return { safe: true, checked: false };
  }
};

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const qs = event.queryStringParameters || {};

  // GET /media/presign?key=... — presigned read URL for a private S3 object
  // Used by the frontend MediaPreview component to display images/audio stored
  // in the private S3 bucket without exposing permanent credentials.
  if (method === 'GET' && path === '/media/presign') {
    const key = qs.key ? decodeURIComponent(qs.key) : null;
    if (!key) return err('key query parameter is required');
    // Only event media, and only for members of that event
    const m = key.match(/^events\/([^/]+)\//);
    if (!m) return err('Forbidden', 403);
    if (m[1] !== 'draft') {
      const member = await db.get(process.env.MEMBERS_TABLE, { eventId: m[1], userId });
      if (!member.Item || member.Item.status !== 'approved') return err('Forbidden', 403);
    }
    const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 3600 });
    return ok({ url, expiresIn: 3600 });
  }

  // POST /media/presign — presigned upload URL for any attachment kind
  if (method === 'POST' && path === '/media/presign') {
    const body = JSON.parse(event.body || '{}');
    const { fileName, contentType, taskId, eventId, kind } = body;
    if (!fileName || !contentType) return err('fileName and contentType are required');
    if (!ALLOWED_TYPES.test(String(contentType).split(';')[0].trim())) return err('That file type is not supported — use a photo, voice note, PDF or document');
    if (eventId) {
      const member = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
      if (member.Item?.status !== 'approved') return err('Forbidden', 403);
    }

    const safeName = String(fileName).replace(/[^\w.\-]+/g, '_').slice(-80);
    const k = ['voice', 'proof', 'receipt', 'file'].includes(kind) ? kind : 'file';
    const key = k === 'voice'
      ? `events/${eventId || 'draft'}/voice/${Date.now()}-${userId.slice(0, 8)}-${safeName}`
      : `events/${eventId || 'draft'}/tasks/${taskId || 'draft'}/${k}/${Date.now()}-${safeName}`;

    const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType }), { expiresIn: 900 });
    return ok({
      uploadUrl,
      fileUrl: `https://${BUCKET}.s3.${process.env.REGION}.amazonaws.com/${encodeURIComponent(key)}`,
      s3Uri: `s3://${BUCKET}/${key}`,
      key, kind: k,
    });
  }

  // POST /media/check — moderate an uploaded picture { key }
  if (method === 'POST' && path === '/media/check') {
    const body = JSON.parse(event.body || '{}');
    const key = String(body.key || '');
    const m = key.match(/^events\/([^/]+)\//);
    if (!m) return err('Forbidden', 403);
    if (m[1] !== 'draft') {
      const member = await db.get(process.env.MEMBERS_TABLE, { eventId: m[1], userId });
      if (member.Item?.status !== 'approved') return err('Forbidden', 403);
    }
    const res = await moderate(key);
    return ok(res.safe ? res : { ...res, reason: `This picture was blocked (${res.label}). Please choose another.` });
  }

  // POST /media/process — Rekognition face detection after a proof photo upload
  if (method === 'POST' && path === '/media/process') {
    const body = JSON.parse(event.body || '{}');
    const { key, taskId } = body;
    if (!key || !taskId) return err('key and taskId are required');

    const mod = await moderate(key);
    if (!mod.safe) return ok({ hasFaces: false, flagged: false, blocked: true, reason: `This picture was blocked (${mod.label}). Please choose another.` });

    let hasFaces = false;
    try {
      const result = await rekognition.send(new DetectFacesCommand({
        Image: { S3Object: { Bucket: BUCKET, Name: key } },
      }));
      hasFaces = (result.FaceDetails || []).length > 0;
    } catch (e) {
      console.warn('Rekognition error:', e.message);
    }

    if (hasFaces) {
      await db.update(process.env.TASKS_TABLE, { taskId }, 'SET photoFlagged = :f, flaggedKey = :k', { ':f': true, ':k': key }, {});
    }

    const previewUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 3600 }).catch(() => null);
    return ok({ hasFaces, flagged: hasFaces, previewUrl });
  }

  return err('Not found', 404);
};
