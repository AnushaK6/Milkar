const { TranscribeClient, StartTranscriptionJobCommand, GetTranscriptionJobCommand } = require('@aws-sdk/client-transcribe');
const { PollyClient, SynthesizeSpeechCommand } = require('@aws-sdk/client-polly');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { ok, err, getUserId, db } = require('/opt/nodejs/utils');

const transcribe = new TranscribeClient({ region: process.env.REGION });
const polly = new PollyClient({ region: process.env.REGION });
const s3 = new S3Client({ region: process.env.REGION });
const BUCKET = process.env.MEDIA_BUCKET;

// Polly voices per app language, one female and one male where Polly has both.
// Indian voices: Kajal (female, neural) and Arjun (male, generative) both speak
// Hindi and Indian English. Languages Polly can't speak (Tamil, Telugu, …)
// return fallback:'browser' and the phone's own TTS reads them.
const VOICES = {
  hi: { female: ['Kajal', 'neural', 'hi-IN'], male: ['Arjun', 'generative', 'hi-IN'] },
  en: { female: ['Kajal', 'neural', 'en-IN'], male: ['Arjun', 'generative', 'en-IN'] },
  fr: { female: ['Lea', 'neural', 'fr-FR'], male: ['Remi', 'neural', 'fr-FR'] },
  de: { female: ['Vicki', 'neural', 'de-DE'], male: ['Daniel', 'neural', 'de-DE'] },
  es: { female: ['Lucia', 'neural', 'es-ES'], male: ['Sergio', 'neural', 'es-ES'] },
  ar: { female: ['Hala', 'neural', 'ar-AE'], male: ['Zayd', 'neural', 'ar-AE'] },
  zh: { female: ['Zhiyu', 'neural', 'cmn-CN'], male: ['Zhiyu', 'neural', 'cmn-CN'] },
};
VOICES['en-IN'] = VOICES.en;

const crypto = require('crypto');
const { HeadObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');

// The script decides the voice language: a Hindi viewer whose translation
// failed still has English text, which a Hindi voice would mangle.
const scriptLang = (text, requested) => {
  if (/[\u0900-\u097F]/.test(text)) return requested === 'mr' ? 'mr' : 'hi'; // Marathi → phone voice
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh';
  if (/[\u0B80-\u0BFF\u0C00-\u0C7F\u0D00-\u0D7F\u0C80-\u0CFF\u0980-\u09FF\u0A80-\u0AFF]/.test(text)) return requested; // no Polly voice → browser
  return ['fr', 'de', 'es'].includes(requested) ? requested : 'en';
};

const synthesize = async (text, voice) => {
  const [VoiceId, Engine, LanguageCode] = voice;
  const r = await polly.send(new SynthesizeSpeechCommand({ Text: text, OutputFormat: 'mp3', VoiceId, Engine, LanguageCode }));
  return r.AudioStream.transformToByteArray();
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

  // POST /voice/synthesize — Polly read-aloud matched to the speaker's voice
  // body: { text, language, gender?: 'male'|'female', speakerId? }
  if (method === 'POST' && path === '/voice/synthesize') {
    const body = JSON.parse(event.body || '{}');
    const text = String(body.text || '').trim().slice(0, 2500);
    if (!text) return err('text is required');

    const lang = scriptLang(text, body.language || 'en');
    const voices = VOICES[lang];
    // Other languages use the phone's built-in speech synthesis instead
    if (!voices) return ok({ audioUrl: null, fallback: 'browser', language: lang });

    let gender = ['male', 'female'].includes(body.gender) ? body.gender : null;
    if (!gender && body.speakerId) {
      const u = await db.get(process.env.USERS_TABLE, { userId: String(body.speakerId) }).catch(() => null);
      if (['male', 'female'].includes(u?.Item?.voiceGender)) gender = u.Item.voiceGender;
    }
    gender = gender || 'female';

    // Same text + voice → same file, so repeated listens don't re-bill Polly
    const tryVoices = [voices[gender], voices.female].filter((v, i, a) => a.indexOf(v) === i);
    for (const voice of tryVoices) {
      const key = `events/tts/${crypto.createHash('sha256').update(`${voice.join('|')}|${text}`).digest('hex').slice(0, 32)}.mp3`;
      const url = () => getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 3600 });
      try {
        await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
        return ok({ audioUrl: await url(), voice: voice[0], gender, language: lang, cached: true });
      } catch (_) { /* not cached yet */ }
      try {
        const bytes = await synthesize(text, voice);
        await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: bytes, ContentType: 'audio/mpeg' }));
        return ok({ audioUrl: await url(), voice: voice[0], gender, language: lang });
      } catch (e) {
        // e.g. the generative engine is unavailable — fall back to the neural female voice
        console.warn('Polly failed for', voice[0], e.name, e.message);
      }
    }
    return ok({ audioUrl: null, fallback: 'browser', language: lang, gender });
  }

  return err('Not found', 404);
};
