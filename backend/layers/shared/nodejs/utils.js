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
  // Every page of a scan (a single Scan call stops at 1 MB / its Limit)
  scanAll: async (params) => {
    const Items = []; let ExclusiveStartKey;
    do {
      const r = await ddb.send(new ScanCommand({ ...params, ExclusiveStartKey }));
      Items.push(...(r.Items || [])); ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return { Items };
  },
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

  // Past this request's translation budget: answer with the original now and
  // let milkar-translations fill the cache in the background (see below)
  if (softDeadline && Date.now() > softDeadline) {
    deferred.push({ text, targetLang, sourceLang: source, hintLang });
    return text;
  }

  for (const [name, fn, isPermanent] of ENGINES) {
    if ((disabledUntil.get(name) || 0) > Date.now()) continue;
    try {
      // Under a read's budget, a slow engine call is cut off at the deadline
      // (+0.5 s) and finished by the background translator instead
      let call = fn(text, source, targetLang);
      if (softDeadline) {
        const left = softDeadline + 500 - Date.now();
        let t;
        call = Promise.race([call, new Promise((_, rej) => { t = setTimeout(() => rej(DEFER), Math.max(0, left)); })])
          .finally(() => clearTimeout(t));
      }
      const out = (await call || '').trim();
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
      if (e === DEFER) { deferred.push({ text, targetLang, sourceLang: source, hintLang }); return text; }
      if (isPermanent(e)) disabledUntil.set(name, name === 'mymemory' ? Date.now() + 30 * 60 * 1000 : FOREVER);
      console.warn(`translate[${name}] ${source}->${targetLang} failed:`, e.message || e.name);
    }
  }
  recentFailures.set(cacheKey, Date.now() + 10 * 60 * 1000);
  return text;
};

// ─── Fast reads, background translation ──────────────────────────────────────
// Free-plan translation runs through a slow external fallback (Amazon Translate
// is blocked by the plan's SCP), so a read can't wait for every new string.
// withDeferredTranslations() gives a GET a short budget: cache hits are always
// used, misses after the budget are handed to the milkar-translations Lambda
// with an *asynchronous* invoke, which writes them into the DynamoDB cache.
// The response carries X-Translations-Pending so the app refetches shortly.
let softDeadline = 0;
const deferred = [];
const DEFER = new Error('deferred to background translation');
let lambdaClient;
const flushDeferredTranslations = async () => {
  softDeadline = 0;
  if (!deferred.length) return 0;
  const items = deferred.splice(0, deferred.length);
  const unique = [...new Map(items.map((i) => [`${i.targetLang}|${i.text}`, i])).values()].slice(0, 200);
  try {
    const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
    lambdaClient = lambdaClient || new LambdaClient({ region });
    await lambdaClient.send(new InvokeCommand({
      FunctionName: process.env.TRANSLATIONS_FN || 'milkar-translations',
      InvocationType: 'Event',
      Payload: JSON.stringify({ warm: unique }),
    }));
  } catch (e) {
    console.warn('background translation not started:', e.name, e.message);
  }
  return unique.length;
};

const withDeferredTranslations = (handler, { budgetMs = 2500, methods = ['GET'] } = {}) => async (event, ctx) => {
  const method = event?.requestContext?.http?.method;
  if (!methods.includes(method)) return handler(event, ctx);
  softDeadline = Date.now() + budgetMs;
  deferred.length = 0;
  let res;
  try {
    res = await handler(event, ctx);
  } finally {
    const pending = await flushDeferredTranslations();
    if (pending && res && res.headers) {
      res.headers = { ...res.headers, 'X-Translations-Pending': String(pending), 'Access-Control-Expose-Headers': 'X-Translations-Pending' };
    }
  }
  return res;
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
// opts.text: plain-text part (otherwise derived from the HTML)
// opts.replyTo: reply address (e.g. the inviting admin)
const sendEmail = async (toEmail, subject, body, opts = {}) => {
  try {
    const text = opts.text || body.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n')
      .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    await ses.send(new SendEmailCommand({
      Source: process.env.SES_FROM_EMAIL ? `Milkar <${process.env.SES_FROM_EMAIL}>` : 'noreply@example.com',
      Destination: { ToAddresses: [toEmail] },
      ReplyToAddresses: opts.replyTo && EMAIL_SHAPE.test(opts.replyTo) ? [opts.replyTo] : undefined,
      Message: {
        Subject: { Data: subject, Charset: 'UTF-8' },
        Body: { Html: { Data: body, Charset: 'UTF-8' }, Text: { Data: text, Charset: 'UTF-8' } },
      },
    }));
    return { delivered: true };
  } catch (e) {
    console.warn('SES send failed:', e.message);
    return { delivered: false, reason: e.message };
  }
};

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const APP_URL = () => (process.env.APP_URL || 'https://main.d4dnlouhizx2x.amplifyapp.com').replace(/\/$/, '');

// A simple, table-free branded email (renders in Gmail/Outlook/phones).
// lines are already-escaped HTML paragraphs; cta = { label, url }.
const emailLayout = ({ heading, lines = [], cta, footer }) => `<!DOCTYPE html><html><body style="margin:0;background:#f5f3ff;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<div style="max-width:520px;margin:0 auto;padding:24px 16px">
  <div style="background:linear-gradient(135deg,#6d28d9,#db2777);border-radius:16px 16px 0 0;padding:20px 24px;color:#fff">
    <div style="font-size:13px;opacity:.85;letter-spacing:.04em">MILKAR</div>
    <div style="font-size:20px;font-weight:bold;margin-top:4px">${heading}</div>
  </div>
  <div style="background:#fff;border-radius:0 0 16px 16px;padding:20px 24px;line-height:1.55;font-size:15px">
    ${lines.map((l) => `<p style="margin:0 0 12px">${l}</p>`).join('')}
    ${cta ? `<p style="margin:20px 0 8px"><a href="${cta.url}" style="background:#6d28d9;color:#fff;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:bold;display:inline-block">${cta.label}</a></p>
    <p style="margin:0;font-size:12px;color:#6b7280">Or open: ${cta.url}</p>` : ''}
  </div>
  <p style="font-size:12px;color:#9ca3af;text-align:center;margin-top:12px">${footer || 'You got this because someone invited you on Milkar.'}</p>
</div></body></html>`;

// ─── Email checks: SES email-validation insights → DNS MX lookup → shape ────
// ok:false only on a confident "this can't receive mail" (bad syntax / domain
// with no mail servers). Disposable or role addresses only warn. Gmail and
// most big providers never confirm mailboxes, so MailboxExists is ignored.
const EMAIL_SHAPE = /^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,}$/i;
let sesv2 = null;
const validateEmail = async (raw) => {
  const email = String(raw || '').trim().toLowerCase();
  if (!EMAIL_SHAPE.test(email) || email.length > 254) return { ok: false, email, reason: "That doesn't look like an email address", source: 'format' };
  try {
    if (!sesv2) {
      const { SESv2Client } = require('@aws-sdk/client-sesv2');
      sesv2 = new SESv2Client({ region });
    }
    const { GetEmailAddressInsightsCommand } = require('@aws-sdk/client-sesv2');
    const r = await sesv2.send(new GetEmailAddressInsightsCommand({ EmailAddress: email }));
    const ev = r.MailboxValidation?.Evaluations || {};
    const v = (k) => ev[k]?.ConfidenceVerdict;
    if (v('HasValidSyntax') === 'LOW') return { ok: false, email, reason: "That doesn't look like a valid email address", source: 'ses' };
    if (v('HasValidDnsRecords') === 'LOW') return { ok: false, email, reason: `${email.split('@')[1]} doesn't accept email — check the spelling`, source: 'ses' };
    const warning = v('IsDisposable') === 'HIGH' ? 'This looks like a throwaway inbox'
      : v('IsRandomInput') === 'HIGH' ? 'This address looks randomly typed — double-check it'
      : v('IsRoleAddress') === 'HIGH' ? 'This is a shared/role inbox (like info@), not a person' : null;
    return { ok: true, email, warning, source: 'ses' };
  } catch (e) {
    console.warn('SES email insights unavailable, using DNS:', e.name || e.message);
  }
  try {
    const dns = require('dns').promises;
    const domain = email.split('@')[1];
    const mx = await Promise.race([
      dns.resolveMx(domain),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2500)),
    ]);
    if (!mx?.length) return { ok: false, email, reason: `${domain} doesn't accept email — check the spelling`, source: 'dns' };
    return { ok: true, email, warning: null, source: 'dns' };
  } catch (e) {
    if (e.code === 'ENOTFOUND' || e.code === 'ENODATA') {
      return { ok: false, email, reason: `${email.split('@')[1]} doesn't accept email — check the spelling`, source: 'dns' };
    }
    return { ok: true, email, warning: null, source: 'format' };
  }
};

// ─── Plain text input checks shared by every function ───────────────────────
// Trims, strips control chars, caps length. Returns '' for non-strings.
const cleanText = (v, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v))
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
const isIsoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v));

// ─── Email copies of notifications ──────────────────────────────────────────
// Notifications that ask something of you, or that you'd miss with the app
// closed, are also emailed (in your language, original below) unless you
// turned email off in Profile. Invites and thank-you notes send their own.
const EMAIL_SUBJECTS = {
  JOIN_REQUEST: 'Someone is asking to join',
  JOIN_APPROVED: "You're in",
  TASK_DONE: 'A task is ready for your review',
  NEEDS_FIXING: 'A task needs fixing',
  EXPENSE_REQUEST: 'A money request is waiting for you',
  EXPENSE_DECISION: 'Your money request was answered',
  TASK_DEADLINE_REMINDER: 'Reminder: a task is due soon',
  TASK_UNCLAIMED_REMINDER: 'A task still needs someone',
  TASK_OVERDUE: 'A task is overdue',
  TASK_ESCALATED: 'Overdue task flagged',
  SETTLE_REMINDER: 'Money still to settle',
  BUDGET_EXCEEDED: 'The event budget has been exceeded',
  OWNERSHIP_TRANSFERRED: 'You now own an event',
  EVENT_DELETED: 'An event was deleted',
};

const notificationLink = (eventId, type, metadata = {}) => {
  const path = type === 'EVENT_DELETED' || !eventId ? '/'
    : metadata.taskId ? `/tasks/${metadata.taskId}`
    : /EXPENSE|SETTLE|BUDGET/.test(type) ? `/events/${eventId}/money`
    : /JOIN_REQUEST/.test(type) ? `/events/${eventId}/people`
    : `/events/${eventId}`;
  return `${APP_URL()}/#${path}`;
};

const emailNotification = async (userId, eventId, type, message, metadata = {}) => {
  const user = (await db.get(process.env.USERS_TABLE, { userId })).Item;
  if (!user?.email || user.notifPrefs?.emailEnabled === false) return;
  const ev = eventId && type !== 'EVENT_DELETED'
    ? (await db.get(process.env.EVENTS_TABLE, { eventId }).catch(() => ({}))).Item : null;
  const eventName = ev?.name || metadata.eventName || '';
  const lang = user.preferredLanguage || 'en';
  const heading = EMAIL_SUBJECTS[type];
  const [text, title] = lang === 'en' ? [message, heading] : await Promise.all([
    translateText(message, lang, 'en').catch(() => message),
    translateText(heading, lang, 'en').catch(() => heading),
  ]);
  const lines = [escapeHtml(text)];
  if (text !== message) lines.push(`<span style="color:#6b7280;font-size:13px">${escapeHtml(message)}</span>`);
  await sendEmail(user.email, eventName ? `${title} · ${eventName}` : title, emailLayout({
    heading: escapeHtml(title), lines,
    cta: { label: 'Open Milkar', url: notificationLink(eventId, type, metadata) },
    footer: 'You can turn these emails off in Milkar → Profile → Email.',
  }));
};

// ─── Store an in-app notification ────────────────────────────────────────────
// Pass metadata.actorId (the user who caused the notification) and the actor
// never gets notified about their own action. Types in EMAIL_SUBJECTS are also
// emailed; pass metadata.noEmail to skip that.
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
  if (EMAIL_SUBJECTS[type] && !metadata.noEmail) {
    await emailNotification(userId, eventId, type, message, metadata)
      .catch((e) => console.warn('notification email failed:', e.message));
  }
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
  translateText, translateForLanguages, detectLanguage, runBudgeted, withDeferredTranslations,
  sendSNS, sendEmail, storeNotification, getEventLanguages, getUserLanguage,
  escapeHtml, emailLayout, validateEmail, cleanText, isIsoDate, APP_URL,
  ddb, translate, sns, ses,
};
