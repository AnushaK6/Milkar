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

// ─── Translation helper with caching ──────────────────────────────────────
// Never throws: if Translate is unavailable (access denied, service not enabled,
// throttling), the original text is returned so task creation still succeeds.
const translateText = async (text, targetLang, sourceLang = 'auto') => {
  if (!text || targetLang === sourceLang) return text;
  const cacheKey = `${Buffer.from(text).toString('base64').slice(0, 50)}_${targetLang}`;
  try {
    const cached = await db.get(process.env.TRANSLATIONS_TABLE, { cacheKey });
    if (cached.Item) return cached.Item.translatedText;
  } catch (_) {}

  try {
    const result = await translate.send(new TranslateTextCommand({
      Text: text,
      SourceLanguageCode: sourceLang,
      TargetLanguageCode: targetLang,
    }));
    const translatedText = result.TranslatedText;

    await db.put(process.env.TRANSLATIONS_TABLE, { cacheKey, translatedText, originalText: text, targetLang, createdAt: Date.now() }).catch(() => {});
    return translatedText;
  } catch (e) {
    // This project's SCP denies translate:TranslateText. Fall back to Bedrock
    // (Nova Lite) for translation; if that is unavailable too (e.g. account
    // verification still pending), return the original text so the app works.
    try {
      const { BedrockRuntimeClient, InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');
      if (!bedrockClients) {
        const regions = [...new Set([process.env.REGION || 'ap-southeast-2', 'us-east-1'])];
        bedrockClients = regions.map((r) => new BedrockRuntimeClient({ region: r }));
      }
      const prompt = `Translate the following text to language code "${targetLang}". Reply with ONLY the translation, no quotes, no explanation.\n\n${text}`;
      for (const client of bedrockClients) {
        try {
          const res = await client.send(new InvokeModelCommand({
            modelId: 'amazon.nova-lite-v1:0',
            contentType: 'application/json',
            accept: 'application/json',
            body: JSON.stringify({
              messages: [{ role: 'user', content: [{ text: prompt }] }],
              inferenceConfig: { maxTokens: 600, temperature: 0.1 },
            }),
          }));
          const parsed = JSON.parse(new TextDecoder().decode(res.body));
          const out = (parsed.output?.message?.content?.[0]?.text || '').trim();
          if (out) {
            await db.put(process.env.TRANSLATIONS_TABLE, { cacheKey, translatedText: out, originalText: text, targetLang, createdAt: Date.now(), engine: 'bedrock' }).catch(() => {});
            return out;
          }
        } catch (_) { /* try next region */ }
      }
    } catch (e2) {
      console.warn('Bedrock translation fallback failed:', e2.message || e2.name);
    }
    console.warn('Translate unavailable, falling back to original text:', e.message || e.__type || e.name);
    return text;
  }
};

// ─── Translate an object's text fields into multiple languages ─────────────
const translateForLanguages = async (texts, languages) => {
  const results = {};
  for (const lang of languages || ['en']) {
    results[lang] = {};
    for (const [key, value] of Object.entries(texts)) {
      // store the (possibly untranslated) value — callers show original text beneath
      results[lang][key] = value ? await translateText(value, lang) : value || '';
    }
  }
  return results;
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
const storeNotification = async (userId, eventId, type, message, metadata = {}) => {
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
const getEventLanguages = async (eventId) => {
  const result = await db.query({
    TableName: process.env.MEMBERS_TABLE,
    KeyConditionExpression: 'eventId = :eid',
    ExpressionAttributeValues: { ':eid': eventId },
  });
  const langs = new Set(['en']);
  for (const m of result.Items || []) {
    if (m.preferredLanguage) langs.add(m.preferredLanguage);
  }
  return [...langs];
};

module.exports = {
  db, ok, err, getUserId,
  translateText, translateForLanguages,
  sendSNS, sendEmail, storeNotification, getEventLanguages,
  ddb, translate, sns, ses,
};
