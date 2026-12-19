const { BedrockRuntimeClient, InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');
const { ok, err, getUserId, db } = require('/opt/nodejs/utils');

const bedrock = new BedrockRuntimeClient({ region: 'us-east-1' }); // Bedrock Nova available in us-east-1

const invokeNova = async (systemPrompt, userMessage, maxTokens = 500) => {
  const body = JSON.stringify({
    messages: [{ role: 'user', content: [{ text: userMessage }] }],
    system: [{ text: systemPrompt }],
    inferenceConfig: { maxTokens, temperature: 0.3 },
  });

  const result = await bedrock.send(new InvokeModelCommand({
    modelId: 'amazon.nova-lite-v1:0',
    contentType: 'application/json',
    accept: 'application/json',
    body,
  }));

  const parsed = JSON.parse(new TextDecoder().decode(result.body));
  return parsed.output?.message?.content?.[0]?.text || '';
};

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;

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
  "confidence": "high|medium|low"
}`;

    try {
      const response = await invokeNova(system, prompt, 300);
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return err('AI could not parse the task', 422);
      const suggestion = JSON.parse(jsonMatch[0]);
      return ok({ suggestion, rawText });
    } catch (e) {
      console.error('Bedrock error:', e);
      return err('AI suggestion failed', 500);
    }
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
      const bullets = jsonMatch ? JSON.parse(jsonMatch[0]) : [text];
      return ok({ bullets });
    } catch (e) {
      console.error('Bedrock error:', e);
      return err('Summarization failed', 500);
    }
  }

  // POST /ai/chat — event chatbot
  if (method === 'POST' && path === '/ai/chat') {
    const body = JSON.parse(event.body || '{}');
    const { message, eventId, conversationHistory } = body;
    if (!message || !eventId) return err('message and eventId are required');

    // Fetch event context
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

    const eventContext = `
Event: ${ev.Item?.name} on ${ev.Item?.date} at ${ev.Item?.place || 'TBD'}
Total tasks: ${tasks.length}
Needs people: ${openTasks.length} (${openTasks.map((t) => `"${t.title}"`).join(', ')})
In progress: ${inProgressTasks.length}
Done/Approved: ${doneTasks.length}
`;

    const history = (conversationHistory || []).slice(-6).map((h) => ({
      role: h.role,
      content: [{ text: h.content }],
    }));

    const allMessages = [
      ...history,
      { role: 'user', content: [{ text: message }] },
    ];

    const system = `You are a helpful event assistant for "${ev.Item?.name}". 
You can answer questions about tasks, progress, and what's happening at the event.
Be concise and friendly. Here is the current event status:
${eventContext}`;

    try {
      const bedrockBody = JSON.stringify({
        messages: allMessages,
        system: [{ text: system }],
        inferenceConfig: { maxTokens: 400, temperature: 0.5 },
      });

      const result = await bedrock.send(new InvokeModelCommand({
        modelId: 'amazon.nova-lite-v1:0',
        contentType: 'application/json',
        accept: 'application/json',
        body: bedrockBody,
      }));

      const parsed = JSON.parse(new TextDecoder().decode(result.body));
      const reply = parsed.output?.message?.content?.[0]?.text || 'Sorry, I could not get a response.';
      return ok({ reply });
    } catch (e) {
      console.error('Bedrock error:', e);
      return err('Chatbot failed', 500);
    }
  }

  return err('Not found', 404);
};
