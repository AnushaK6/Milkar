const { BedrockRuntimeClient, InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');
const { ok, err, getUserId, db } = require('/opt/nodejs/utils');

// Try the project region first; fall back to us-east-1 (historically where Nova
// model access was enabled). Whichever answers first is cached.
const REGION = process.env.REGION || 'ap-southeast-2';
const bedrockClients = [REGION, 'us-east-1']
  .filter((r, i, a) => a.indexOf(r) === i)
  .map((r) => ({ region: r, client: new BedrockRuntimeClient({ region: r }) }));

const invokeNova = async (systemPrompt, userMessage, maxTokens = 500) => {
  const body = JSON.stringify({
    messages: [{ role: 'user', content: [{ text: userMessage }] }],
    system: [{ text: systemPrompt }],
    inferenceConfig: { maxTokens, temperature: 0.3 },
  });

  let lastError;
  for (const { client } of bedrockClients) {
    try {
      const result = await client.send(new InvokeModelCommand({
        modelId: 'amazon.nova-lite-v1:0',
        contentType: 'application/json',
        accept: 'application/json',
        body,
      }));
      const parsed = JSON.parse(new TextDecoder().decode(result.body));
      return parsed.output?.message?.content?.[0]?.text || '';
    } catch (e) {
      lastError = e;
      // AccessDenied / verification pending / model not enabled in this region → try next
      continue;
    }
  }
  throw lastError || new Error('Bedrock unavailable');
};

// ─── Deterministic fallbacks (no AI needed) ─────────────────────────────────
// Used when Bedrock is unavailable (e.g. account verification pending) so the
// product still works end to end during a demo.

// Rule-based parser for English, Hindi and Hinglish task descriptions. It runs
// whenever Bedrock is unavailable. Times are resolved in the *user's* timezone
// (the client sends its UTC offset), because Lambda runs in UTC.
const NUM_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10,
  gyarah: 11, barah: 12, pandrah: 15, bees: 20, tees: 30, chalis: 40, pachas: 50, sau: 100,
  'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10, 'बीस': 20, 'चालीस': 40, 'पचास': 50,
};
const DEVANAGARI_DIGITS = '०१२३४५६७८९';
const normalizeDigits = (t) => t.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
const numberAt = (tok) => (tok == null ? null : /^\d+$/.test(tok) ? parseInt(tok, 10) : NUM_WORDS[tok.toLowerCase()] ?? null);
const NUM = String.raw`(\d+|${Object.keys(NUM_WORDS).join('|')})`;

// "need 3 people", "3 volunteers", "teen log chahiye", "do aadmi", "3 लोग"
const PEOPLE_RES = [
  new RegExp(String.raw`(?:need|needs|chahiye|want)\s+${NUM}\s*(?:more\s+)?(?:people|persons?|volunteers?|helpers?|hands|log|logon|aadmi|bande|लोग|लोगों)`, 'i'),
  new RegExp(String.raw`(?:^|[\s,])${NUM}\s*(?:people|persons?|volunteers?|helpers?|hands|log|logon|aadmi|bande|vyakti|लोगों|लोग|व्यक्ति)(?![A-Za-z])`, 'i'),
];
const SIZE_HINTS = [
  { re: /\b(small|chota|chhota|akela|solo|one person|ek aadmi)\b/i, n: 1 },
  { re: /\b(medium|madhyam|couple|do[- ]teen|2-3|2 to 3)\b/i, n: 3 },
  { re: /\b(large|bada|badi|big team|bahut log|many people|lots of people)\b/i, n: 5 },
];
const PRIORITY_HINTS = [
  { re: /\b(urgent|urgently|asap|immediately|right now|critical|turant|abhi|jaldi|fauran|zaroori|bahut zaroori|high priority)\b|तुरंत|जल्दी|ज़रूरी|जरूरी/i, p: 'high' },
  { re: /\b(whenever|no rush|low priority|optional|if possible|kabhi bhi|agar ho sake|aaram se)\b/i, p: 'low' },
];
const PROOF_HINTS = [
  { re: /\b(photo|pic|picture|foto|tasveer|selfie|image)\b|फोटो|तस्वीर/i, p: 'photo' },
  { re: /\b(voice note|audio|record)\b/i, p: 'voice' },
  { re: /\b(note|report|likh(?:kar|ke)?|update)\b/i, p: 'note' },
];
const PLACE_WORDS = 'hall|stage|mandap|pandal|gate|kitchen|parking|room|lobby|tent|counter|desk|entrance|ground|terrace|office|store ?room|backstage|reception|canteen|community hall|temple|mandir|school|park|garden|हॉल|मंच|रसोई|गेट';
const LOC_RES = [
  new RegExp(String.raw`\b(?:at|in|near|outside|inside|to)\s+(?:the\s+)?((?:main\s+|back\s+|front\s+|side\s+)?(?:[A-Z][\w-]*\s+){0,2}(?:${PLACE_WORDS})(?:\s*(?:no\.?|number)?\s*\d+)?)`, 'i'),
  new RegExp(String.raw`(?:^|\s)((?:[A-Za-z]+\s+){0,1}(?:${PLACE_WORDS})(?:\s*(?:no\.?|number)?\s*\d+)?)\s+(?:mein|me|par|pe|ke paas|में|पर)(?![A-Za-z])`, 'i'),
  new RegExp(String.raw`(?:^|\s)(${PLACE_WORDS})(?:\s*(?:no\.?|number)?\s*\d+)?(?![A-Za-z])`, 'i'),
];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// Wall-clock helpers in the user's timezone (offsetMin = Date#getTimezoneOffset)
const toLocal = (d, offsetMin) => new Date(d.getTime() - offsetMin * 60000);
const fromLocal = (d, offsetMin) => new Date(d.getTime() + offsetMin * 60000);

const parseDeadline = (text, offsetMin) => {
  const t = text.toLowerCase();
  const nowLocal = toLocal(new Date(), offsetMin);
  let dayShift = null;
  if (/\b(day after tomorrow|parso|parson)\b|परसों/.test(t)) dayShift = 2;
  else if (/\b(tomorrow|kal|tmrw)\b|कल/.test(t)) dayShift = 1; // "kal" means tomorrow when planning work
  else if (/\b(today|aaj|tonight|aaj raat)\b|आज/.test(t)) dayShift = 0;
  const wd = WEEKDAYS.findIndex((w) => t.includes(w));
  if (dayShift === null && wd >= 0) dayShift = ((wd - nowLocal.getUTCDay() + 7) % 7) || 7;

  let hour = null; let minute = 0;
  const m = t.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|baje|bje|o'?clock|बजे)/i)
    || t.match(/\bby\s+(\d{1,2})(?:[:.](\d{2}))?\b/);
  if (m) { hour = parseInt(m[1], 10); minute = m[2] ? parseInt(m[2], 10) : 0; }
  const isPm = /\bpm\b|p\.m\.|\b(shaam|sham|evening|raat|night|dopahar|afternoon)\b|शाम|रात|दोपहर/.test(t);
  const isAm = /\bam\b|a\.m\.|\b(subah|morning)\b|सुबह/.test(t);
  if (hour !== null) {
    if (isPm && hour < 12) hour += 12;
    if (isAm && hour === 12) hour = 0;
    // "5 baje" with no am/pm: volunteer work is daytime, so 1–7 means pm
    if (!isPm && !isAm && hour >= 1 && hour <= 7) hour += 12;
  } else if (/\bnoon\b|dopahar|दोपहर/.test(t)) hour = 13;
  else if (/\b(shaam|sham|evening)\b|शाम/.test(t)) hour = 18;
  else if (/\b(subah|morning)\b|सुबह/.test(t)) hour = 9;
  else if (/\b(raat|night|tonight)\b|रात/.test(t)) hour = 21;
  else if (/\bend of (?:the )?day\b|\bEOD\b/i.test(t)) hour = 20;

  if (hour === null && dayShift === null) return null;
  if (hour === null) hour = 18; // a day without a time → that evening
  if (hour > 23 || minute > 59) return null;

  const target = new Date(Date.UTC(nowLocal.getUTCFullYear(), nowLocal.getUTCMonth(), nowLocal.getUTCDate() + (dayShift || 0), hour, minute));
  // time already passed today and no day given → tomorrow
  if (dayShift === null && target <= nowLocal) target.setUTCDate(target.getUTCDate() + 1);
  return fromLocal(target, offsetMin).toISOString();
};

const FILLER = /^(?:(?:urgent|important|asap|zaroori)\s*[:!-]?\s*|(?:please|pls|kindly|hey|hi|we need to|need to|we need|someone (?:should|needs to|to)|can someone|koi|kripya)\s+)/i;
const TIME_TAIL = /\s+(?:(?:by\s+)?(?:today|tonight|tomorrow|day after tomorrow)(?:\s+(?:morning|evening|night|afternoon))?|this (?:morning|evening)|kal|aaj|parso)\s*$/i;
const makeTitle = (text) => {
  let first = text.split(/[,.;!?।\n]| by \d| tak\b| until /i)[0].trim().replace(FILLER, '').replace(FILLER, '');
  first = first.replace(TIME_TAIL, '').trim();
  if (first.length < 4) first = text.trim();
  const words = first.split(/\s+/).slice(0, 9).join(' ');
  const title = words.length > 60 ? `${words.slice(0, 57)}…` : words;
  return title.charAt(0).toUpperCase() + title.slice(1);
};

const parseTaskFallback = (rawText, offsetMin = -330) => {
  const text = normalizeDigits((rawText || '').trim());

  let peopleNeeded = null;
  for (const re of PEOPLE_RES) {
    const m = text.match(re);
    const n = m && numberAt(m[1]);
    if (n) { peopleNeeded = Math.min(50, n); break; }
  }
  if (!peopleNeeded) peopleNeeded = (SIZE_HINTS.find((h) => h.re.test(text)) || { n: 1 }).n;

  const priority = (PRIORITY_HINTS.find((h) => h.re.test(text)) || { p: 'medium' }).p;
  const proofType = (PROOF_HINTS.find((h) => h.re.test(text)) || { p: 'none' }).p;

  let location = null;
  for (const re of LOC_RES) {
    const m = text.match(re);
    if (m) { location = m[1].trim().replace(/\s+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()); break; }
  }

  return {
    title: makeTitle(text) || 'Volunteer task',
    description: text,
    priority,
    deadline: parseDeadline(text, offsetMin),
    location,
    peopleNeeded,
    proofType,
    confidence: 'medium',
    engine: 'fallback',
  };
};

const summarizeFallback = (text) => {
  const sentences = (text || '')
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const bullets = sentences.slice(0, 4).map((s) =>
    s.length > 90 ? s.slice(0, 87) + '…' : s.replace(/[.।]$/, '')
  );
  return bullets.length ? bullets : [String(text || '').slice(0, 90)];
};

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;

  try {
    // POST /ai/suggest-task — fill in task fields from raw text or voice transcript
    if (method === 'POST' && path === '/ai/suggest-task') {
      const body = JSON.parse(event.body || '{}');
      const { rawText, eventContext } = body;
      if (!rawText) return err('rawText is required');
      // Browser's Date#getTimezoneOffset (IST = -330); default to India
      const tzOffset = Number.isFinite(Number(body.tzOffset)) ? Number(body.tzOffset) : -330;
      const localNow = new Date(Date.now() - tzOffset * 60000).toISOString().replace('Z', '');
      const sign = tzOffset <= 0 ? '+' : '-';
      const abs = Math.abs(tzOffset);
      const tz = `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;

      const system = `You are a task assistant for a volunteer event management app.
Extract structured task details from raw text. Always respond with valid JSON only.`;

      const prompt = `Extract task details from this text (it may be English, Hindi or Hinglish): "${rawText}"
The user's current local time is ${localNow} (UTC${tz}). Resolve relative times like "kal", "tomorrow", "shaam 5 baje" against it and output the deadline in ISO 8601 with the ${tz} offset.
peopleNeeded is the number of PEOPLE, not the number of items (e.g. "40 chairs" is not 40 people).
${eventContext ? `Event context: ${eventContext}` : ''}

Respond with JSON in this exact format:
{
  "title": "short task title (max 60 chars)",
  "description": "fuller description",
  "priority": "high|medium|low",
  "deadline": "ISO 8601 datetime or null",
  "location": "location string or null",
  "peopleNeeded": number,
  "proofType": "none|note|voice|photo",
  "confidence": "high|medium|low"}`;

      try {
        const response = await invokeNova(system, prompt, 300);
        const jsonMatch = response.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const suggestion = JSON.parse(jsonMatch[0]);
          suggestion.engine = 'bedrock';
          return ok({ suggestion, rawText });
        }
      } catch (e) {
        console.warn('Bedrock unavailable, using deterministic parser:', e.message);
      }

      return ok({ suggestion: parseTaskFallback(rawText, tzOffset), rawText });
    }

    // POST /ai/summarize — crisp bullet points from task description
    if (method === 'POST' && path === '/ai/summarize') {
      const body = JSON.parse(event.body || '{}');
      const { text } = body;
      if (!text) return err('text is required');

      const system = `You are a concise summarizer for volunteer tasks. Create clear, actionable bullet points.`;
      const prompt = `Summarize this task description into 2-4 crisp bullet points (each max 15 words):

"${text}"

Respond with a JSON array of strings: ["point 1", "point 2", ...]`;

      try {
        const response = await invokeNova(system, prompt, 200);
        const jsonMatch = response.match(/\[[\s\S]*\]/);
        if (jsonMatch) return ok({ bullets: JSON.parse(jsonMatch[0]) });
      } catch (e) {
        console.warn('Bedrock unavailable, using sentence splitter:', e.message);
      }
      return ok({ bullets: summarizeFallback(text) });
    }

    // POST /ai/chat — event chatbot grounded in the real task board
    if (method === 'POST' && path === '/ai/chat') {
      const body = JSON.parse(event.body || '{}');
      const { message, eventId, conversationHistory } = body;
      if (!message || !eventId) return err('message and eventId are required');

      const member = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
      if (!member.Item) return err('Forbidden', 403);

      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      const tasksRes = await db.query({
        TableName: process.env.TASKS_TABLE,
        IndexName: 'eventId-index',
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': eventId },
      });

      const tasks = (tasksRes.Items || []).filter((t) => t.status !== 'cancelled');
      const openTasks = tasks.filter((t) => t.status === 'open' || t.status === 'help_requested');
      const doneTasks = tasks.filter((t) => t.status === 'approved');
      const inProgressTasks = tasks.filter((t) => t.status === 'claimed');
      const myTasks = tasks.filter((t) => t.claimedBy?.includes(userId) || t.createdBy === userId);

      const listTitles = (arr) => arr.slice(0, 5).map((t) => `"${t.title}"`).join(', ') || 'none';

      const eventContext = `Event: ${ev.Item?.name} on ${ev.Item?.date} at ${ev.Item?.place || 'TBD'}
Total tasks: ${tasks.length}
Needs people (${openTasks.length}): ${listTitles(openTasks)}
In progress (${inProgressTasks.length}): ${listTitles(inProgressTasks)}
Done/approved: ${doneTasks.length}
Your tasks (${myTasks.length}): ${listTitles(myTasks)}`;

      const fallbackReply = () => {
        const q = (message || '').toLowerCase();
        if (/needs people|open|unclaimed|help/.test(q))
          return `${openTasks.length} task(s) still need people: ${listTitles(openTasks)}. Tap one to claim it.`;
        if (/progress|claimed|ongoing/.test(q))
          return `${inProgressTasks.length} task(s) are in progress: ${listTitles(inProgressTasks)}.`;
        if (/done|complete|approved/.test(q))
          return `${doneTasks.length} task(s) are done and approved so far.`;
        if (/my task|mine/.test(q))
          return `You are involved in ${myTasks.length} task(s): ${listTitles(myTasks)}.`;
        if (/when|where|date|place|event/.test(q))
          return `"${ev.Item?.name}" is on ${ev.Item?.date} at ${ev.Item?.place || 'a place to be confirmed'}. So far: ${tasks.length} tasks, ${openTasks.length} needing people, ${doneTasks.length} approved.`;
        return `Here's where things stand: ${tasks.length} tasks total — ${openTasks.length} need people, ${inProgressTasks.length} in progress, ${doneTasks.length} approved. Ask me about "needs people", "progress", or "my tasks".`;
      };

      try {
        const history = (conversationHistory || []).slice(-6).map((h) => ({
          role: h.role,
          content: [{ text: h.content }],
        }));

        const result = await invokeNova(
          `You are a helpful event assistant for "${ev.Item?.name}".
You answer questions about tasks, progress, and what's happening at the event.
Be concise and friendly. Here is the current event status:
${eventContext}`,
          [...history.map((h) => `${h.role}: ${h.content[0].text}`).join('\n'), `user: ${message}`].join('\n'),
          400
        );
        if (result) return ok({ reply: result });
      } catch (e) {
        console.warn('Bedrock unavailable, using rule-based reply:', e.message);
      }
      return ok({ reply: fallbackReply(), engine: 'fallback' });
    }

    return err('Not found', 404);
  } catch (e) {
    console.error(e);
    return err('Internal server error', 500);
  }
};
