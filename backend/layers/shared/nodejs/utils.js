const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, DeleteCommand, QueryCommand, ScanCommand } = require('@aws-sdk/lib-dynamodb');
const { TranslateClient, TranslateTextCommand } = require('@aws-sdk/client-translate');
const { SNSClient, PublishCommand } = require('@aws-sdk/client-sns');
const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');

const region = process.env.REGION || 'ap-southeast-2';

const ddbClient = new DynamoDBClient({ region });
const ddb = DynamoDBDocumentClient.from(ddbClient);
const translate = new TranslateClient({ region });
const sns = new SNSClient({ region });
const ses = new SESClient({ region });
let bedrockClients = null; // lazily created for the Translate→Bedrock fallback

// ─── DynamoDB helpers ──────────────────────────────────────────────────────
// DynamoDB rejects empty ExpressionAttributeNames / Values maps, and many call
// sites legitimately have none — drop them here instead of at each call site.
const pruneEmpty = (obj) => (obj && Object.keys(obj).length ? obj : undefined);

// Drop undefined-valued entries from UpdateExpression value maps — the DynamoDB
// document client rejects `undefined` anywhere in a marshalled attribute map.
const pruneValues = (obj) => {
  if (!obj) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return Object.keys(out).length ? out : undefined;
};

const db = {
  get: (TableName, Key) => ddb.send(new GetCommand({ TableName, Key })),
  put: (TableName, Item) => ddb.send(new PutCommand({ TableName, Item })),
  update: (TableName, Key, UpdateExpression, ExpressionAttributeValues, ExpressionAttributeNames, ConditionExpression) =>
    ddb.send(new UpdateCommand({
      TableName, Key, UpdateExpression,
      ExpressionAttributeValues: pruneValues(pruneEmpty(ExpressionAttributeValues)),
      ExpressionAttributeNames: pruneEmpty(ExpressionAttributeNames),
      ConditionExpression,
      ReturnValues: 'ALL_NEW'
    })),
  delete: (TableName, Key) => ddb.send(new DeleteCommand({ TableName, Key })),
  query: (params) => ddb.send(new QueryCommand(params)),
  scan: (params) => ddb.send(new ScanCommand(params)),
};

// ─── HTTP response helpers ────────────────────────────────────────────────
const ok = (body, statusCode = 200) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  body: JSON.stringify(body),
});

const err = (message, statusCode = 400) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  body: JSON.stringify({ error: message }),
});

// ─── Extract caller user ID from JWT claims ────────────────────────────────
const getUserId = (event) => {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  return claims?.sub || null;
};

// ─── Translation ──────────────────────────────────────────────────────────
// Chain: DynamoDB cache → Amazon Translate → Bedrock (Nova Lite) → MyMemory
// (free public MT API, no key needed) → original text. Each text is translated
// once per target language and cached, so the external engine is only hit for
// new content. On the AWS Free plan Translate is SCP-denied and Bedrock needs a
// verified account; the chain remembers a denial for the life of the Lambda
// container so we don't pay a failing round-trip on every string.
const crypto = require('crypto');
// engine → epoch ms it's disabled until (AWS denials: for the container's
// life; MyMemory quota/outage: 30 min). Texts that failed on every engine are
// not retried for 10 min, so list polling never stalls on a dead translator.
const disabledUntil = new Map();
const recentFailures = new Map();
const FOREVER = Number.MAX_SAFE_INTEGER;

const SCRIPT_LANGS = [
  [/[\u0900-\u097F]/, 'hi'], [/[\u0980-\u09FF]/, 'bn'], [/[\u0A80-\u0AFF]/, 'gu'],
  [/[\u0B80-\u0BFF]/, 'ta'], [/[\u0C00-\u0C7F]/, 'te'], [/[\u0C80-\u0CFF]/, 'kn'],
  [/[\u0D00-\u0D7F]/, 'ml'], [/[\u0600-\u06FF]/, 'ar'], [/[\u4E00-\u9FFF]/, 'zh'],
];
const DEVANAGARI_LANGS = new Set(['hi', 'mr']);
const LATIN_LANGS = new Set(['en', 'fr', 'de', 'es']);

// Best-effort source language from the script, refined by the author's
// preferred language (e.g. Devanagari from a Marathi speaker is 'mr').
const detectLanguage = (text, hint) => {
  for (const [re, lang] of SCRIPT_LANGS) {
    if (re.test(text)) {
      if (lang === 'hi' && hint && DEVANAGARI_LANGS.has(hint)) return hint;
      return lang;
    }
  }
  return hint && LATIN_LANGS.has(hint) ? hint : 'en';
};

const cacheKeyFor = (text, targetLang) =>
  `${crypto.createHash('sha256').update(text).digest('hex').slice(0, 40)}_${targetLang}`;

const viaAmazonTranslate = async (text, source, target) => {
  const r = await translate.send(new TranslateTextCommand({ Text: text, SourceLanguageCode: source, TargetLanguageCode: target }));
  return r.TranslatedText;
};

const viaBedrock = async (text, source, target) => {
  const { BedrockRuntimeClient, InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');
  if (!bedrockClients) {
    const regions = [...new Set([region, 'us-east-1'])];
    bedrockClients = regions.map((r) => new BedrockRuntimeClient({ region: r }));
  }
  const prompt = `Translate the following text from language code "${source}" to "${target}". Reply with ONLY the translation, no quotes, no explanation.\n\n${text}`;
  let lastErr;
  for (const client of bedrockClients) {
    try {
      const res = await client.send(new InvokeModelCommand({
        modelId: 'amazon.nova-lite-v1:0', contentType: 'application/json', accept: 'application/json',
        body: JSON.stringify({ messages: [{ role: 'user', content: [{ text: prompt }] }], inferenceConfig: { maxTokens: 600, temperature: 0.1 } }),
      }));
      const out = (JSON.parse(new TextDecoder().decode(res.body)).output?.message?.content?.[0]?.text || '').trim();
      if (out) return out;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Bedrock returned nothing');
};

// MyMemory accepts ≤500 bytes per request: split on sentence boundaries.
const chunkText = (text, max = 400) => {
  const parts = text.split(/(?<=[.!?।\n])\s+/);
  const chunks = [];
  let cur = '';
  for (const p of parts) {
    if (Buffer.byteLength(cur + ' ' + p) > max && cur) { chunks.push(cur); cur = p; }
    else cur = cur ? `${cur} ${p}` : p;
  }
  if (cur) chunks.push(cur);
  return chunks.flatMap((c) => (Buffer.byteLength(c) > 480 ? c.match(/[\s\S]{1,150}/g) : [c]));
};

const viaMyMemory = async (text, source, target) => {
  const out = [];
  for (const chunk of chunkText(text)) {
    const url = new URL('https://api.mymemory.translated.net/get');
    url.searchParams.set('q', chunk);
    url.searchParams.set('langpair', `${source}|${target}`);
    if (process.env.MYMEMORY_EMAIL) url.searchParams.set('de', process.env.MYMEMORY_EMAIL);
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    const data = await res.json();
    const t = data?.responseData?.translatedText;
    if (Number(data?.responseStatus) !== 200 || !t || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(t)) {
      throw new Error(`MyMemory ${data?.responseStatus}: ${data?.responseDetails || t || ''}`.slice(0, 200));
    }
    out.push(t);
  }
  return out.join(' ');
};

const ENGINES = [
  ['translate', viaAmazonTranslate, (e) => /AccessDenied|explicit deny|SubscriptionRequired|not authorized/i.test(`${e.name} ${e.message}`)],
  ['bedrock', viaBedrock, (e) => /AccessDenied|Operation not allowed|not authorized|ValidationException/i.test(`${e.name} ${e.message}`)],
  ['mymemory', viaMyMemory, (e) => /quota|WARNING|ALL AVAILABLE|429|403/i.test(e.message || '')],
];

// Never throws: returns the original text when every engine fails, so the
// caller can still show content (with the original kept underneath).
const translateText = async (text, targetLang, sourceLang = 'auto', hintLang) => {
  if (!text || !targetLang) return text;
  const source = sourceLang && sourceLang !== 'auto' ? sourceLang : detectLanguage(text, hintLang);
  if (source === targetLang) return text;

  const cacheKey = cacheKeyFor(text, targetLang);
  if ((recentFailures.get(cacheKey) || 0) > Date.now()) return text;
  try {
    const cached = await db.get(process.env.TRANSLATIONS_TABLE, { cacheKey });
    if (cached.Item?.translatedText) return cached.Item.translatedText;
  } catch (_) {}

  for (const [name, fn, isPermanent] of ENGINES) {
    if ((disabledUntil.get(name) || 0) > Date.now()) continue;
    try {
      const out = (await fn(text, source, targetLang) || '').trim();
      if (!out) continue;
      if (out !== text) {
        await db.put(process.env.TRANSLATIONS_TABLE, {
          cacheKey, translatedText: out, originalText: text, sourceLang: source, targetLang,
          engine: name, createdAt: Date.now(),
          ttl: Math.floor(Date.now() / 1000) + 180 * 24 * 3600,
        }).catch(() => {});
      }
      return out;
    } catch (e) {
      if (isPermanent(e)) disabledUntil.set(name, name === 'mymemory' ? Date.now() + 30 * 60 * 1000 : FOREVER);
      console.warn(`translate[${name}] ${source}->${targetLang} failed:`, e.message || e.name);
    }
  }
  recentFailures.set(cacheKey, Date.now() + 10 * 60 * 1000);
  return text;
};

// ─── Translate an object's text fields into multiple languages ─────────────
const translateForLanguages = async (texts, languages, hintLang) => {
  const results = {};
  await Promise.all((languages || ['en']).map(async (lang) => {
    results[lang] = {};
    for (const [key, value] of Object.entries(texts)) {
      results[lang][key] = value ? await translateText(value, lang, 'auto', hintLang) : value || '';
    }
  }));
  return results;
};

// Run async jobs with bounded concurrency and an overall time budget, so a
// first visit in a new language can't blow API Gateway's 30s limit — anything
// left over is translated on the next fetch.
const runBudgeted = async (jobs, { concurrency = 6, budgetMs = 9000 } = {}) => {
  const deadline = Date.now() + budgetMs;
  let i = 0;
  const worker = async () => {
    while (i < jobs.length && Date.now() < deadline) {
      const job = jobs[i++];
      try { await job(); } catch (e) { console.warn('budgeted job failed:', e.message); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
};

// ─── Send SNS notification ──────────────────────────────────────────────────
const sendSNS = async (message, subject) => {
  if (!process.env.NOTIFICATIONS_TOPIC_ARN) return;
  await sns.send(new PublishCommand({
    TopicArn: process.env.NOTIFICATIONS_TOPIC_ARN,
    Message: message,
    Subject: subject,
  }));
};

    // ─── Send SES email; reports delivery instead of swallowing failures ────
const sendEmail = async (toEmail, subject, body) => {
  try {
    await ses.send(new SendEmailCommand({
      Source: process.env.SES_FROM_EMAIL || 'noreply@example.com',
      Destination: { ToAddresses: [toEmail] },
      Message: {
        Subject: { Data: subject },
        Body: { Html: { Data: body }, Text: { Data: body.replace(/<[^>]+>/g, '') } },
      },
    }));
    return { delivered: true };
  } catch (e) {
    console.warn('SES send failed:', e.message);
    return { delivered: false, reason: e.message };
  }
};

// ─── Store an in-app notification ────────────────────────────────────────────
// Pass metadata.actorId (the user who caused the notification) and the actor
// never gets notified about their own action.
const storeNotification = async (userId, eventId, type, message, metadata = {}) => {
  if (!userId) return;
  if (metadata.actorId && metadata.actorId === userId) return;
  const { v4: uuidv4 } = require('uuid');
  const updateId = uuidv4();
  const eventTtl = metadata.eventEndDate
    ? Math.floor(new Date(metadata.eventEndDate).getTime() / 1000) + 7 * 24 * 3600
    : Math.floor(Date.now() / 1000) + 90 * 24 * 3600;

  await db.put(process.env.UPDATES_TABLE, {
    updateId, userId, eventId, type, message, metadata,
    read: false, createdAt: new Date().toISOString(), ttl: eventTtl,
  });
};

// ─── Get event members' languages ────────────────────────────────────────────
// Member rows don't carry a language; it lives on the user profile.
const getEventLanguages = async (eventId) => {
  const result = await db.query({
    TableName: process.env.MEMBERS_TABLE,
    KeyConditionExpression: 'eventId = :eid',
    ExpressionAttributeValues: { ':eid': eventId },
  });
  const langs = new Set(['en']);
  await Promise.all((result.Items || []).map(async (m) => {
    if (m.preferredLanguage) { langs.add(m.preferredLanguage); return; }
    const u = await db.get(process.env.USERS_TABLE, { userId: m.userId }).catch(() => ({}));
    if (u.Item?.preferredLanguage) langs.add(u.Item.preferredLanguage);
  }));
  return [...langs];
};

const getUserLanguage = async (userId) => {
  const u = await db.get(process.env.USERS_TABLE, { userId }).catch(() => ({}));
  return u.Item?.preferredLanguage || 'en';
};

// ── Attachments / voice notes ────────────────────────────────────────────────
const GENDERS = new Set(['male', 'female']);

/** Whitelist attachment fields from a request body (voiceGender is the
 *  speaker's pitch class measured in the browser when the note was recorded). */
const cleanAttachments = (list) => (Array.isArray(list) ? list : [])
  .filter((a) => a && typeof a.fileUrl === 'string').slice(0, 5)
  .map((a) => ({
    fileUrl: a.fileUrl, fileName: a.fileName || '', kind: a.kind || 'file',
    ...(a.transcript ? { transcript: String(a.transcript).slice(0, 2000) } : {}),
    ...(GENDERS.has(a.voiceGender) ? { voiceGender: a.voiceGender } : {}),
  }));

const voiceGenderOf = (attachments) => (attachments || []).find((a) => GENDERS.has(a.voiceGender))?.voiceGender;

/** Remember the speaker's voice so read-aloud of their other posts matches it. */
const rememberVoice = async (userId, gender) => {
  if (!userId || !GENDERS.has(gender)) return;
  await db.update(process.env.USERS_TABLE, { userId }, 'SET voiceGender = :g', { ':g': gender }).catch(() => {});
};

/** Translate voice-note transcripts for a viewer; returns { attachments, changed }. */
const localizeAttachments = async (attachments, lang, hint) => {
  let changed = false;
  const out = await Promise.all((attachments || []).map(async (a) => {
    if (!a.transcript) return a;
    let tr = a.translations?.[lang];
    if (!tr) {
      tr = await translateText(a.transcript, lang, 'auto', hint);
      if (tr && tr !== a.transcript) {
        a.translations = { ...(a.translations || {}), [lang]: tr };
        changed = true;
      }
    }
    return { ...a, displayTranscript: tr || a.transcript };
  }));
  return { attachments: out, changed };
};

module.exports = {
  cleanAttachments, voiceGenderOf, rememberVoice, localizeAttachments,
  db, ok, err, getUserId,
  translateText, translateForLanguages, detectLanguage, runBudgeted,
  sendSNS, sendEmail, storeNotification, getEventLanguages, getUserLanguage,
  ddb, translate, sns, ses,
};
