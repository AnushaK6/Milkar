const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { RekognitionClient, DetectFacesCommand } = require('@aws-sdk/client-rekognition');
const { ok, err, getUserId, db } = require('/opt/nodejs/utils');

const s3 = new S3Client({ region: process.env.REGION });
const rekognition = new RekognitionClient({ region: process.env.REGION });
const BUCKET = process.env.MEDIA_BUCKET;

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;

  // POST /media/presign — presigned upload URL for any attachment kind.
  // kinds: voice | proof | receipt | file. taskId is optional because voice notes
  // (task drafting by speech) can be uploaded before a task exists.
  if (method === 'POST' && path === '/media/presign') {
    const body = JSON.parse(event.body || '{}');
    const { fileName, contentType, taskId, eventId, kind } = body;
    if (!fileName || !contentType) return err('fileName and contentType are required');

    const safeName = String(fileName).replace(/[^\w.\-]+/g, '_').slice(-80);
    const k = ['voice', 'proof', 'receipt', 'file'].includes(kind) ? kind : 'file';

    const key = (k === 'voice')
      ? `events/${eventId || 'draft'}/voice/${Date.now()}-${userId.slice(0, 8)}-${safeName}`
      : `events/${eventId || 'draft'}/tasks/${taskId || 'draft'}/${k}/${Date.now()}-${safeName}`;

    const command = new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType });
    const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 900 });

    return ok({
      uploadUrl,
      fileUrl: `https://${BUCKET}.s3.${process.env.REGION}.amazonaws.com/${encodeURIComponent(key)}`,
      s3Uri: `s3://${BUCKET}/${key}`,
      key,
      kind: k,
    });
  }

  // POST /media/process — Rekognition face detection after a proof/receipt upload
  if (method === 'POST' && path === '/media/process') {
    const body = JSON.parse(event.body || '{}');
    const { key, taskId } = body;
    if (!key || !taskId) return err('key and taskId are required');

    let hasFaces = false;
    try {
      const result = await rekognition.send(new DetectFacesCommand({
        Image: { S3Object: { Bucket: BUCKET, Name: key } },
      }));
      hasFaces = (result.FaceDetails || []).length > 0;
    } catch (e) {
      console.error('Rekognition error:', e.message);
    }

    if (hasFaces) {
      // Faces found — restrict visibility to poster + admins until cleared
      await db.update(process.env.TASKS_TABLE, { taskId },
        'SET photoFlagged = :f, flaggedKey = :k',
        { ':f': true, ':k': key }, {}
      );
    }

    // Signed read URL so the uploader can preview what landed in S3
    let previewUrl = null;
    try {
      previewUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 3600 });
    } catch (e) {
      console.error('presign read failed:', e.message);
    }

    return ok({ hasFaces, flagged: hasFaces, previewUrl });
  }

  return err('Not found', 404);
};
