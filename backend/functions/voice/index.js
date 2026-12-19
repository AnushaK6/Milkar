const { TranscribeClient, StartTranscriptionJobCommand, GetTranscriptionJobCommand } = require('@aws-sdk/client-transcribe');
const { PollyClient, SynthesizeSpeechCommand } = require('@aws-sdk/client-polly');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { ok, err, getUserId } = require('/opt/nodejs/utils');

const transcribe = new TranscribeClient({ region: process.env.REGION });
const polly = new PollyClient({ region: process.env.REGION });
const s3 = new S3Client({ region: process.env.REGION });
const BUCKET = process.env.MEDIA_BUCKET;

// Polly only supports Hindi and Indian English for Indian languages
// (Kajal is bilingual and neural; Raveena is standard-engine only.)
const POLLY_SUPPORTED = {
  'hi': { VoiceId: 'Kajal', LanguageCode: 'hi-IN' },
  'en': { VoiceId: 'Kajal', LanguageCode: 'en-IN' },
  'en-IN': { VoiceId: 'Kajal', LanguageCode: 'en-IN' },
};

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const params = event.pathParameters || {};

  // POST /voice/transcribe — start a transcription job
  if (method === 'POST' && path === '/voice/transcribe') {
    const body = JSON.parse(event.body || '{}');
    const { audioUrl, languageCode } = body;
    if (!audioUrl) return err('audioUrl is required');

    const jobName = `milkar-${userId.slice(0, 8)}-${Date.now()}`;
    try {
      await transcribe.send(new StartTranscriptionJobCommand({
        TranscriptionJobName: jobName,
        Media: { MediaFileUri: audioUrl },
        MediaFormat: 'webm',
        LanguageCode: languageCode || 'en-IN',
        OutputBucketName: BUCKET,
        OutputKey: `transcripts/${jobName}.json`,
      }));
    } catch (e) {
      // Surface the real Transcribe error so the UI toast explains the failure
      console.error('StartTranscriptionJob failed:', e);
      return err(`Transcription could not start: ${e.message || e.name}`, 500);
    }

    return ok({ jobName, status: 'IN_PROGRESS' });
  }

  // GET /voice/transcribe/:jobName — poll transcription result
  if (method === 'GET' && params.jobName) {
    const result = await transcribe.send(new GetTranscriptionJobCommand({
      TranscriptionJobName: params.jobName,
    }));

    const job = result.TranscriptionJob;
    const status = job.TranscriptionJobStatus;

    if (status === 'COMPLETED') {
      // Fetch the transcript text from S3
      const { S3Client: S3, GetObjectCommand: GetObj } = require('@aws-sdk/client-s3');
      const s3Client = new S3({ region: process.env.REGION });
      const key = `transcripts/${params.jobName}.json`;
      try {
        const obj = await s3Client.send(new GetObj({ Bucket: BUCKET, Key: key }));
        const bodyStr = await obj.Body.transformToString();
        const parsed = JSON.parse(bodyStr);
        const transcript = parsed.results?.transcripts?.[0]?.transcript || '';
        return ok({ status, transcript });
      } catch (e) {
        return ok({ status, transcript: '' });
      }
    }

    if (status === 'FAILED') return err('Transcription failed', 500);
    return ok({ status, transcript: null });
  }

  // POST /voice/synthesize — text to speech (Hindi and English only via Polly)
  if (method === 'POST' && path === '/voice/synthesize') {
    const body = JSON.parse(event.body || '{}');
    const { text, language } = body;
    if (!text) return err('text is required');

    const voice = POLLY_SUPPORTED[language];
    // Other languages use the phone's built-in speech synthesis instead
    if (!voice) return ok({ audioUrl: null, fallback: 'browser' });

    const result = await polly.send(new SynthesizeSpeechCommand({
      Text: String(text).slice(0, 2500),
      OutputFormat: 'mp3',
      VoiceId: voice.VoiceId,
      LanguageCode: voice.LanguageCode,
      Engine: 'neural',
    }));

    // Save audio to S3 and return presigned URL
    const key = `events/tts/${userId}-${Date.now()}.mp3`; // under events/ so lifecycle expiry applies
    const audioBytes = await result.AudioStream.transformToByteArray();
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: audioBytes,
      ContentType: 'audio/mpeg',
    }));

    const { GetObjectCommand } = require('@aws-sdk/client-s3');
    const audioUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 3600 });

    return ok({ audioUrl });
  }

  return err('Not found', 404);
};
