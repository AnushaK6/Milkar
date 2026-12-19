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

const PEOPLE_HINTS = [
  { re: /\b(\d+)\s*(?:loge|people|volunteers|person|kursi(?:yan)?|chairs|helpers)\b/i, mult: 1 },
  { re: /\b(?:people|volunteers)\s*(\d+)\b/i, mult: 1 },
  { re: /\b(\d+)\s*vyakti\b/i, mult: 1 },
];
const SIZE_HINTS = [
  { re: /\b(small|chota|thoda|ek aadmi|solo)\b/i, n: 1 },
  { re: /\b(medium|madhyam|do teen|couple)\b/i, n: 3 },
  { re: /\b(large|bada|badi|bahut|team|sab)\b/i, n: 6 },
];
const PRIORITY_HINTS = [
  { re: /\b(urgent|turant|abhi|jaldi|asap|high|critical|zaroori)\b/i, p: 'high' },
  { re: /\b(kabhi bhi|whenever|low|optional|agar|if possible)\b/i, p: 'low' },
];
const LOC_HINTS = /\b(hall|stage|mandap|gate|kitchen|parking|gate no|room|lobby|pandals?|tent|counter|desk)\b/i;
const PHOTO_HINTS = /\b(photo|pic|foto|tasveer|proof|pramaan)\b/i;
const TIME_PATTERNS = [
  /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i,
  /\b(\d{1,2})(?::(\d{2}))?\s*baje\b/i,
  /\b(\d{1,2})\s*वाजे\b/i,
];

const parseTaskFallback = (rawText) => {
  const text = (rawText || '').trim();
  const words = text.split(/\s+/);

  // peopleNeeded
  let peopleNeeded = 1;
  for (const h of PEOPLE_HINTS) {
    const m = text.match(h.re);
    if (m) { peopleNeeded = Math.max(1, parseInt(m[1], 10)); break; }
  }
  if (peopleNeeded === 1) {
    for (const h of SIZE_HINTS) {
      if (h.re.test(text)) { peopleNeeded = h.n; break; }
    }
  }

  // priority
  let priority = 'medium';
  for (const h of PRIORITY_HINTS) {
    if (h.re.test(text)) { priority = h.p; break; }
  }

  // deadline — combine today's date with a spoken/typed clock time
  let deadline = null;
  for (const re of TIME_PATTERNS) {
    const m = text.match(re);
    if (m) {
      let hour = parseInt(m[1], 10);
      const minute = m[2] ? parseInt(m[2], 10) : 0;
      const isPm = /pm|baje|वाजे|shaam|evening/i.test(text) && hour < 12;
      if (isPm) hour += 12;
      if (hour >= 0 && hour <= 23) {
        const d = new Date();
        d.setHours(hour, minute, 0, 0);
        if (d.getTime() > Date.now()) deadline = d.toISOString();
      }
      break;
    }
  }

  const locMatch = text.match(LOC_HINTS);
  const location = locMatch ? locMatch[0].replace(/\b\w/g, (c) => c.toUpperCase()) : null;

  const title = words.slice(0, 8).join(' ').replace(/[.,!?;:]+$/, '') || 'Volunteer task';

  return {
    title,
    description: text,
    priority,
    deadline,
    location,
    peopleNeeded,
    proofType: PHOTO_HINTS.test(text) ? 'photo' : 'none',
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

      const system = `You are a task assistant for a volunteer event management app.
Extract structured task details from raw text. Always respond with valid JSON only.`;

      const prompt = `Extract task details from this text: "${rawText}"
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

      return ok({ suggestion: parseTaskFallback(rawText), rawText });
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
