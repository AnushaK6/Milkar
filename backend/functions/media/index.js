const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand, GetObjectTaggingCommand, PutObjectTaggingCommand } = require('@aws-sdk/client-s3');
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

// ─── Photos of people ────────────────────────────────────────────────────────
// Every picture is checked once with Rekognition DetectFaces. A picture with
// faces is "flagged": only the person who uploaded it, the task's poster and
// the event's organisers can open it, until the poster or an organiser OKs it.
// The result lives in the object's S3 tags (faces = flagged | none | cleared),
// and is enforced here, where every read URL is signed — so it holds for proof
// photos, comment and announcement pictures and receipts alike, whichever
// client asks. Pictures nobody checked yet are checked on first read.
const FACE_CHECKABLE = /\.(jpe?g|png)$/i; // the formats DetectFaces reads

const readTags = async (key) => {
  const r = await s3.send(new GetObjectTaggingCommand({ Bucket: BUCKET, Key: key }));
  return Object.fromEntries((r.TagSet || []).map((t) => [t.Key, t.Value]));
};
const writeTags = (key, tags) => s3.send(new PutObjectTaggingCommand({
  Bucket: BUCKET, Key: key,
  Tagging: { TagSet: Object.entries(tags).filter(([, v]) => v != null && v !== '').map(([Key, Value]) => ({ Key, Value: String(Value) })) },
}));

const isCheckableImage = async (key) => {
  if (FACE_CHECKABLE.test(key)) return true;
  if (/\.[a-z0-9]{2,5}$/i.test(key)) return false; // some other extension
  const h = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key })).catch(() => null);
  return /^image\/(jpeg|png)/i.test(h?.ContentType || '');
};

const detectFaces = async (key) => {
  try {
    const r = await rekognition.send(new DetectFacesCommand({ Image: { S3Object: { Bucket: BUCKET, Name: key } } }));
    return (r.FaceDetails || []).length > 0;
  } catch (e) {
    console.warn('DetectFaces unavailable:', e.name || e.message);
    return null; // can't tell — try again on a later read
  }
};

// events/<eventId>/tasks/<taskId>/... → { eventId, taskId }
const parseKey = (key) => {
  const m = String(key).match(/^events\/([^/]+)\/(?:tasks\/([^/]+)\/)?/);
  return m ? { eventId: m[1], taskId: m[2] && m[2] !== 'draft' ? m[2] : null } : null;
};

const proofKeyOf = (task) => {
  const u = task?.proof?.photoUrl;
  if (!u) return null;
  try { return decodeURIComponent(new URL(u).pathname.slice(1)); } catch { return null; }
};

// Keep the task's "Check photo" chip in step with its proof photo
const syncTaskFlag = async (key, flagged, userId) => {
  const { taskId } = parseKey(key) || {};
  if (!taskId) return;
  const task = (await db.get(process.env.TASKS_TABLE, { taskId })).Item;
  if (!task || proofKeyOf(task) !== key) return;
  await db.update(process.env.TASKS_TABLE, { taskId },
    flagged ? 'SET photoFlagged = :f, flaggedKey = :k' : 'SET photoFlagged = :f, photoClearedBy = :u, photoClearedAt = :at',
    flagged ? { ':f': true, ':k': key } : { ':f': false, ':u': userId, ':at': new Date().toISOString() }, {}).catch(() => {});
};

/** Check a picture for faces once; returns { state: 'flagged'|'none'|'cleared'|null, tags }. */
const faceState = async (key, { uploader } = {}) => {
  if (!await isCheckableImage(key)) return { state: null, tags: {} };
  let tags = await readTags(key).catch(() => null);
  if (!tags) return { state: null, tags: {} };
  let dirty = false;
  if (uploader && !tags.uploader) { tags.uploader = uploader; dirty = true; }
  if (!tags.faces) {
    const has = await detectFaces(key);
    if (has !== null) {
      tags.faces = has ? 'flagged' : 'none';
      tags.checkedAt = new Date().toISOString().slice(0, 19).replace(/[^0-9T]/g, '');
      dirty = true;
      if (has) await syncTaskFlag(key, true);
    }
  }
  if (dirty) await writeTags(key, tags).catch((e) => console.warn('Could not tag', key, e.message));
  return { state: tags.faces || null, tags };
};

/** Who may see / clear a flagged picture. member = the caller's member row. */
const photoAccess = async (key, userId, member, tags) => {
  const organiser = ['creator', 'admin'].includes(member?.role);
  const { taskId } = parseKey(key) || {};
  const poster = taskId ? (await db.get(process.env.TASKS_TABLE, { taskId })).Item?.createdBy === userId : false;
  return { view: organiser || poster || tags.uploader === userId, clear: organiser || poster };
};

const approvedMember = async (eventId, userId) => {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
  return m.Item?.status === 'approved' ? m.Item : null;
};

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const qs = event.queryStringParameters || {};

  // GET /media/presign?key=... — presigned read URL for a private S3 object
  // Used by the frontend MediaPreview component to display images/audio stored
  // in the private S3 bucket without exposing permanent credentials. Pictures
  // of people stay hidden from everyone but the uploader, the task's poster and
  // the organisers until they're OK'd (see faceState above).
  if (method === 'GET' && path === '/media/presign') {
    const key = qs.key ? decodeURIComponent(qs.key) : null;
    if (!key) return err('key query parameter is required');
    // Only event media, and only for members of that event
    const m = key.match(/^events\/([^/]+)\//);
    if (!m) return err('Forbidden', 403);
    let member = null;
    if (m[1] !== 'draft') {
      member = await approvedMember(m[1], userId);
      if (!member) return err('Forbidden', 403);
    }
    let flagged = false; let canClear = false;
    if (member) {
      const { state, tags } = await faceState(key);
      if (state === 'flagged') {
        const access = await photoAccess(key, userId, member, tags);
        if (!access.view) return ok({ hidden: true, flagged: true });
        flagged = true; canClear = access.clear;
      }
    }
    const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 3600 });
    return ok({ url, expiresIn: 3600, flagged, canClear });
  }

  // POST /media/clear — { key } the poster or an organiser OKs a picture of
  // people, so every member can see it
  if (method === 'POST' && path === '/media/clear') {
    const body = JSON.parse(event.body || '{}');
    const key = String(body.key || '');
    const where = parseKey(key);
    if (!where || where.eventId === 'draft') return err('Forbidden', 403);
    const member = await approvedMember(where.eventId, userId);
    if (!member) return err('Forbidden', 403);
    const { state, tags } = await faceState(key);
    if (state !== 'flagged') return ok({ message: 'Already visible to everyone' });
    const access = await photoAccess(key, userId, member, tags);
    if (!access.clear) return err('Only the task poster or an organiser can OK this photo', 403);
    await writeTags(key, { ...tags, faces: 'cleared', clearedBy: userId });
    await syncTaskFlag(key, false, userId);
    return ok({ message: 'Photo is now visible to everyone' });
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

  // POST /media/check — moderate an uploaded picture { key }, then check it
  // for faces (the caller is recorded as its uploader, so they can still see it)
  if (method === 'POST' && path === '/media/check') {
    const body = JSON.parse(event.body || '{}');
    const key = String(body.key || '');
    const m = key.match(/^events\/([^/]+)\//);
    if (!m) return err('Forbidden', 403);
    if (m[1] !== 'draft' && !await approvedMember(m[1], userId)) return err('Forbidden', 403);
    const res = await moderate(key);
    if (!res.safe) return ok({ ...res, reason: `This picture was blocked (${res.label}). Please choose another.` });
    const { state } = m[1] !== 'draft' ? await faceState(key, { uploader: userId }) : { state: null };
    return ok({ ...res, faces: state === 'flagged' });
  }

  // POST /media/process — after a proof photo upload: moderation + face check
  if (method === 'POST' && path === '/media/process') {
    const body = JSON.parse(event.body || '{}');
    const { key, taskId } = body;
    if (!key || !taskId) return err('key and taskId are required');
    const task = (await db.get(process.env.TASKS_TABLE, { taskId })).Item;
    if (!task) return err('Task not found', 404);
    // Only members of the task's event, and only for that task's own files
    if (!await approvedMember(task.eventId, userId)) return err('Forbidden', 403);
    if (!String(key).startsWith(`events/${task.eventId}/tasks/${taskId}/`)) return err('Forbidden', 403);

    const mod = await moderate(key);
    if (!mod.safe) return ok({ hasFaces: false, flagged: false, blocked: true, reason: `This picture was blocked (${mod.label}). Please choose another.` });

    const { state } = await faceState(key, { uploader: userId });
    const hasFaces = state === 'flagged';
    if (hasFaces) await syncTaskFlag(key, true); // in case the tag was set before the proof was saved

    const previewUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 3600 }).catch(() => null);
    return ok({ hasFaces, flagged: hasFaces, previewUrl });
  }

  return err('Not found', 404);
};
