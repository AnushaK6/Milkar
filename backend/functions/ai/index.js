const { BedrockRuntimeClient, InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');
const { ok, err, getUserId, db, translateText, detectLanguage } = require('/opt/nodejs/utils');

// Try the project region first; fall back to us-east-1 (historically where Nova
// model access was enabled). Whichever answers first is cached.
const REGION = process.env.REGION || 'ap-southeast-2';
const bedrockClients = [REGION, 'us-east-1']
  .filter((r, i, a) => a.indexOf(r) === i)
  .map((r) => ({ region: r, client: new BedrockRuntimeClient({ region: r }) }));

const LANGUAGE_NAMES = {
  en: 'English', hi: 'Hindi', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam', kn: 'Kannada', mr: 'Marathi',
  bn: 'Bengali', gu: 'Gujarati', fr: 'French', de: 'German', es: 'Spanish', ar: 'Arabic', zh: 'Chinese',
};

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

const parseDeadline = (text, offsetMin, eventStart) => {
  const t = text.toLowerCase();
  const nowLocal = toLocal(new Date(), offsetMin);
  let dayShift = null;
  if (/\b(day after tomorrow|parso|parson)\b|परसों/.test(t)) dayShift = 2;
  else if (/\b(tomorrow|kal|tmrw)\b|कल/.test(t)) dayShift = 1; // "kal" means tomorrow when planning work
  else if (/\b(today|aaj|tonight|aaj raat)\b|आज/.test(t)) dayShift = 0;
  const wd = WEEKDAYS.findIndex((w) => t.includes(w));
  if (dayShift === null && wd >= 0) dayShift = ((wd - nowLocal.getUTCDay() + 7) % 7) || 7;
  // Context: planning before the event → a bare time ("5 baje") means on the event's first day
  if (dayShift === null && eventStart && /^\d{4}-\d{2}-\d{2}/.test(eventStart)) {
    const [y, mo, d] = eventStart.slice(0, 10).split('-').map(Number);
    const days = Math.round((Date.UTC(y, mo - 1, d) - Date.UTC(nowLocal.getUTCFullYear(), nowLocal.getUTCMonth(), nowLocal.getUTCDate())) / 86400000);
    if (days > 0) dayShift = days;
  }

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
// Spoken time phrases that belong in the deadline field, not the title
const TITLE_NOISE = [
  /\s*(?:aaj|kal|parso|आज|कल|परसों)(?=\s|$)(?:\s+(?:subah|shaam|sham|dopahar|raat|सुबह|शाम|दोपहर|रात)(?=\s|$))?/gi,
  /\s*(?:subah|shaam|sham|dopahar|raat|सुबह|शाम|दोपहर|रात)(?=\s)/gi,
  /\s*\d{1,2}(?:[:.]\d{2})?\s*(?:baje|bje|बजे)(?:\s*(?:tak|तक))?/gi,
  /\s*\b(?:at|by|before|around)?\s*\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)\b/gi,
  /\s*\b(?:at|by|before)\s+\d{1,2}(?:[:.]\d{2})?(?=\s|$)/gi,
  /\s*\b(?:today|tonight|tomorrow|day after tomorrow)(?:\s+(?:morning|evening|night|afternoon))?\b/gi,
];
const TIME_TAIL = /\s+(?:(?:by\s+)?(?:today|tonight|tomorrow|day after tomorrow)(?:\s+(?:morning|evening|night|afternoon))?|this (?:morning|evening)|kal|aaj|parso)\s*$/i;
const makeTitle = (text) => {
  let first = text.split(/[,.;!?।\n]| by \d| tak\b| until /i)[0].trim().replace(FILLER, '').replace(FILLER, '');
  for (const re of TITLE_NOISE) first = first.replace(re, ' ');
  first = first.replace(/\s+/g, ' ').trim();
  first = first.replace(TIME_TAIL, '').trim();
  if (first.length < 4) first = text.trim();
  const words = first.split(/\s+/).slice(0, 12).join(' ');
  const title = words.length > 70 ? `${words.slice(0, 67)}…` : words;
  return title.charAt(0).toUpperCase() + title.slice(1);
};

const parseTaskFallback = (rawText, offsetMin = -330, eventStart) => {
  // "5 p.m." → "5 pm" so the dots don't end the title early
  const text = normalizeDigits((rawText || '').trim()).replace(/\b([ap])\.m\.(?=\s+[A-Z])/g, '$1m.').replace(/\b([ap])\.m\.?/gi, '$1m');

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
    deadline: parseDeadline(text, offsetMin, eventStart),
    location,
    peopleNeeded,
    proofType,
    confidence: 'medium',
    engine: 'fallback',
  };
};

// Languages the rules understand directly (English, Hindi, Hinglish). Anything
// else (Tamil, Telugu, Bengali, French...) is translated to English only to read
// the structure (numbers, times, places, urgency, proof); the title is put back
// into the speaker's language and the description keeps their own words.
const NATIVE_RULES = new Set(['en', 'hi']);
const parseAnyLanguage = async (rawText, offsetMin, { language, eventStart } = {}) => {
  const source = detectLanguage(rawText, language);
  if (NATIVE_RULES.has(source)) return { ...parseTaskFallback(rawText, offsetMin, eventStart), sourceLanguage: source };

  let english = rawText;
  try { english = await translateText(rawText, 'en', source); } catch (_) { /* keep raw */ }
  const direct = parseTaskFallback(rawText, offsetMin, eventStart);
  const pivoted = english && english !== rawText;
  if (!pivoted) return { ...direct, sourceLanguage: source };

  const fromEn = parseTaskFallback(english, offsetMin, eventStart);
  const back = async (t) => { try { return await translateText(t, source, 'en'); } catch (_) { return t; } };
  const [title, location] = await Promise.all([
    back(fromEn.title),
    fromEn.location ? back(fromEn.location) : Promise.resolve(direct.location),
  ]);
  // Short place names translate back unreliably; keep the native word only if
  // it is actually what was said, otherwise the (still readable) English one.
  const said = (w) => !!w && rawText.includes(w.trim().slice(0, Math.max(2, Math.min(4, w.trim().length - 1))));
  const place = said(location) ? location : (direct.location || fromEn.location);
  return {
    ...fromEn, title: title || fromEn.title, location: place || null,
    description: rawText, sourceLanguage: source, engine: 'fallback+translate', parsedFrom: english,
  };
};

// Crisp points without AI: sentences first; a long run-on sentence is split
// at its clauses ("…, then …", ";", " - "). Each point is cut at a word.
const clip = (s, n = 90) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, '')}…`);
const summarizeFallback = (text) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  let parts = clean.split(/(?<=[.!?।])\s+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2 && clean.length > 90) {
    parts = clean.split(/\s*(?:;|,\s*(?:and\s+)?then\s+|\s+-\s+|,\s+(?:and|also|plus)\s+|\s+and (?:then|also)\s+|,\s+(?=[A-Za-z\u0900-\u097F]{3,}))\s*/i)
      .map((s) => s.trim()).filter((s) => s.length > 2);
  }
  const bullets = parts.slice(0, 4).map((s) => clip(s.replace(/[.।]$/, '')))
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1));
  return bullets.length ? bullets : [clip(clean)];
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
      const language = typeof body.language === 'string' ? body.language : undefined;
      const eventStart = typeof body.eventStart === 'string' ? body.eventStart : undefined;
      if (!rawText) return err('rawText is required');
      // Browser's Date#getTimezoneOffset (IST = -330); default to India
      const tzOffset = Number.isFinite(Number(body.tzOffset)) ? Number(body.tzOffset) : -330;
      const localNow = new Date(Date.now() - tzOffset * 60000).toISOString().replace('Z', '');
      const sign = tzOffset <= 0 ? '+' : '-';
      const abs = Math.abs(tzOffset);
      const tz = `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;

      const system = `You are a task assistant for a volunteer event management app.
Extract structured task details from raw text. Always respond with valid JSON only.`;

      const prompt = `Extract task details from this text. It may be in any language or a mix (English, Hindi, Hinglish, Tamil, Telugu, Bengali, Marathi, ...); the speaker's app language is "${language || 'unknown'}": "${rawText}"
Write "title" and "description" in the SAME language and script as the text. Keep numbers, times and place names accurate.
${eventStart ? `The event starts on ${eventStart}; if only a time is given and the event has not started yet, use the event's first day.` : ''}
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
          suggestion.sourceLanguage = detectLanguage(rawText, language);
          return ok({ suggestion, rawText });
        }
      } catch (e) {
        console.warn('Bedrock unavailable, using deterministic parser:', e.message);
      }

      return ok({ suggestion: await parseAnyLanguage(rawText, tzOffset, { language, eventStart }), rawText });
    }

    // POST /ai/summarize — crisp bullet points from task description
    if (method === 'POST' && path === '/ai/summarize') {
      const body = JSON.parse(event.body || '{}');
      const { text } = body;
      if (!text) return err('text is required');

      const system = `You are a concise summarizer for volunteer tasks. Create clear, actionable bullet points.`;
      const prompt = `Summarize this task description into 2-4 crisp bullet points (each max 15 words), written in the same language as the description:

"${text}"

Respond with only a JSON array of strings: ["point 1", "point 2", ...]`;

      try {
        const response = await invokeNova(system, prompt, 300);
        const jsonMatch = response.match(/\[[\s\S]*\]/);
        const bullets = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
        if (Array.isArray(bullets)) {
          const clean = bullets.filter((b) => typeof b === 'string' && b.trim())
            .map((b) => b.replace(/^[\s•\-*\d.)]+/, '').trim()).slice(0, 4);
          if (clean.length) return ok({ bullets: clean, engine: 'bedrock' });
        }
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
      if (!member.Item || member.Item.status !== 'approved') return err('Forbidden', 403);

      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      const tasksRes = await db.query({
        TableName: process.env.TASKS_TABLE,
        IndexName: 'eventId-index',
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': eventId },
      });

      const tasks = (tasksRes.Items || []).filter((t) => t.status !== 'cancelled');
      const now = Date.now();
      const due = (t) => (t.deadline ? Date.parse(t.deadline) : NaN);
      const FINISHED = new Set(['done', 'approved', 'needs_fixing']);
      const openTasks = tasks.filter((t) => t.status === 'open' || t.status === 'help_requested'
        || (t.status === 'escalated' && (t.claimedCount || 0) < (t.peopleNeeded || 1)));
      const doneTasks = tasks.filter((t) => t.status === 'approved');
      const reviewTasks = tasks.filter((t) => t.status === 'done');
      const inProgressTasks = tasks.filter((t) => ['claimed', 'help_requested', 'escalated'].includes(t.status) && (t.claimedCount || 0) > 0);
      const lateTasks = tasks.filter((t) => !FINISHED.has(t.status) && due(t) < now);
      const soonTasks = tasks.filter((t) => !FINISHED.has(t.status) && due(t) >= now && due(t) < now + 24 * 3600 * 1000)
        .sort((a, b) => due(a) - due(b));
      const imOn = tasks.filter((t) => t.claimedBy?.includes(userId) && !FINISHED.has(t.status));
      const iPosted = tasks.filter((t) => t.createdBy === userId && !['approved', 'needs_fixing'].includes(t.status));
      const myTasks = tasks.filter((t) => t.claimedBy?.includes(userId) || t.createdBy === userId);

      // Latest announcements (pinned first) — the "what's happening" part
      let announcements = [];
      try {
        const r = await db.query({
          TableName: process.env.UPDATES_TABLE, IndexName: 'eventId-createdAt-index',
          KeyConditionExpression: 'eventId = :eid', FilterExpression: '#type = :t',
          ExpressionAttributeValues: { ':eid': eventId, ':t': 'ANNOUNCEMENT' },
          ExpressionAttributeNames: { '#type': 'type' }, ScanIndexForward: false, Limit: 50,
        });
        announcements = (r.Items || []).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)).slice(0, 3);
      } catch (e) { console.warn('announcements unavailable for chat:', e.name); }

      const listTitles = (arr) => arr.slice(0, 5).map((t) => `"${t.title}"`).join(', ') || 'none';
      // Times in the asker's timezone (the app sends its UTC offset; IST by default)
      const tz = Number.isFinite(Number(body.tzOffset)) ? Number(body.tzOffset) : -330;
      const when = (t) => { try { return new Date(due(t) - tz * 60000).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }); } catch { return ''; } };
      const evDates = [ev.Item?.startDate || ev.Item?.date, ev.Item?.endDate].filter(Boolean);
      const dateText = evDates.length === 2 && evDates[0] !== evDates[1] ? `${evDates[0]} to ${evDates[1]}` : evDates[0] || 'a date to be confirmed';

      const eventContext = `Event: ${ev.Item?.name} on ${dateText} at ${ev.Item?.place || 'TBD'}
Total tasks: ${tasks.length}
Needs people (${openTasks.length}): ${listTitles(openTasks)}
In progress (${inProgressTasks.length}): ${listTitles(inProgressTasks)}
Late (${lateTasks.length}): ${listTitles(lateTasks)}
Due in the next 24 hours (${soonTasks.length}): ${listTitles(soonTasks)}
Waiting for review: ${reviewTasks.length}
Done/approved: ${doneTasks.length}
The user is on (${imOn.length}): ${listTitles(imOn)}
The user posted (${iPosted.length}): ${listTitles(iPosted)}
Latest announcements: ${announcements.map((a) => `"${String(a.text || '').slice(0, 120)}"${a.pinned ? ' (pinned)' : ''}`).join('; ') || 'none'}`;

      // Questions in other languages are matched in English
      const viewer = (await db.get(process.env.USERS_TABLE, { userId })).Item;
      const asked = await translateText(String(message).slice(0, 500), 'en', 'auto', viewer?.preferredLanguage).catch(() => message);

      const fallbackReply = () => {
        const q = `${asked} ${message}`.toLowerCase();
        if (/late|overdue|behind|missed|delay/.test(q))
          return lateTasks.length
            ? `${lateTasks.length} task(s) are past their deadline: ${listTitles(lateTasks)}.`
            : 'Nothing is late right now. 👍';
        if (/today|soon|next|upcoming|due|deadline|urgent/.test(q))
          return soonTasks.length
            ? `Due in the next 24 hours: ${soonTasks.slice(0, 5).map((t) => `"${t.title}" (${when(t)})`).join(', ')}.`
            : 'Nothing is due in the next 24 hours.';
        if (/\bmy\b|mine|\bme\b|i'm on|am i|should i|i posted/.test(q))
          return `You're on ${imOn.length} task(s): ${listTitles(imOn)}. You posted ${iPosted.length} still open: ${listTitles(iPosted)}.${reviewTasks.some((t) => t.createdBy === userId) ? ' Some of yours are waiting for your review.' : ''}`;
        if (/review|check|waiting|approve/.test(q))
          return `${reviewTasks.length} task(s) are marked done and waiting for review: ${listTitles(reviewTasks)}.`;
        if (/needs people|need people|open|unclaimed|help|spot|free|volunteer|take/.test(q))
          return openTasks.length
            ? `${openTasks.length} task(s) still need people: ${listTitles(openTasks)}. Open one to take it.`
            : 'Every task has its people right now. 🎉';
        if (/progress|claimed|ongoing|working/.test(q))
          return `${inProgressTasks.length} task(s) are in progress: ${listTitles(inProgressTasks)}.`;
        if (/done|complete|finished|approved/.test(q))
          return `${doneTasks.length} task(s) are done and approved so far, and ${reviewTasks.length} are waiting for review.`;
        if (/announce|news|pinned|update|happening|notice/.test(q))
          return announcements.length
            ? `Latest announcements: ${announcements.map((a) => `"${String(a.text || '').slice(0, 100)}"${a.pinned ? ' 📌' : ''}`).join(' · ')}`
            : 'No announcements yet.';
        if (/when|where|date|place|venue|event/.test(q))
          return `"${ev.Item?.name}" is on ${dateText} at ${ev.Item?.place || 'a place to be confirmed'}. So far: ${tasks.length} tasks, ${openTasks.length} needing people, ${doneTasks.length} approved.`;
        return `Here's where things stand: ${tasks.length} tasks — ${openTasks.length} need people, ${inProgressTasks.length} in progress, ${lateTasks.length} late, ${doneTasks.length} approved. Try "what's late?", "what am I on?" or "what needs people?".`;
      };

      try {
        // Earlier turns of this chat, oldest first, as "user: …" / "assistant: …" lines
        const history = (Array.isArray(conversationHistory) ? conversationHistory : []).slice(-6)
          .filter((h) => h && ['user', 'assistant'].includes(h.role) && typeof h.content === 'string')
          .map((h) => `${h.role}: ${h.content.slice(0, 1000)}`);
        const replyLang = LANGUAGE_NAMES[viewer?.preferredLanguage] || 'English';
        const nowText = new Date(now - tz * 60000).toLocaleString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });

        const result = await invokeNova(
          `You are a helpful event assistant for "${ev.Item?.name}".
You answer questions about tasks, progress, and what's happening at the event, using only the status below.
If the answer isn't in it, say so briefly. Be concise and friendly.
Reply in ${replyLang}, in plain text: no markdown, no asterisks, no headings.
It is now ${nowText} for the user.
Here is the current event status:
${eventContext}`,
          [...history, `user: ${message}`].join('\n'),
          400
        );
        if (result && result.trim()) return ok({ reply: result.replace(/\*\*(.+?)\*\*/g, '$1').trim(), engine: 'bedrock' });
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

exports._test = { parseTaskFallback, parseAnyLanguage };
