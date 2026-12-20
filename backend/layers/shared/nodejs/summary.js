// Event summaries and thank-you notes, built from the real task record.
// The note is written by Bedrock when it's available; otherwise (Free plan,
// account verification pending) a template assembles the same facts into
// natural prose. Either way it is then translated into the member's language.
const { db, translateText } = require('./utils');

let bedrockDisabled = false;

const listEventTasks = async (eventId) => {
  const res = await db.query({
    TableName: process.env.TASKS_TABLE,
    IndexName: 'eventId-index',
    KeyConditionExpression: 'eventId = :eid',
    ExpressionAttributeValues: { ':eid': eventId },
  });
  return (res.Items || []).filter((t) => t.status !== 'cancelled');
};

const listEventMembers = async (eventId) => {
  const res = await db.query({
    TableName: process.env.MEMBERS_TABLE,
    KeyConditionExpression: 'eventId = :eid',
    ExpressionAttributeValues: { ':eid': eventId },
  });
  return (res.Items || []).filter((m) => m.status === 'approved');
};

const listEventExpenses = async (eventId) => {
  const res = await db.scanAll({
    TableName: process.env.EXPENSES_TABLE,
    FilterExpression: 'eventId = :eid',
    ExpressionAttributeValues: { ':eid': eventId },
  }).catch(() => ({ Items: [] }));
  return res.Items || [];
};

const DONE = new Set(['done', 'approved']);

// A member's record for one event: what they finished, posted and earned.
const memberStats = (userId, tasks) => {
  const finished = tasks.filter((t) => DONE.has(t.status) && (t.claimedBy || []).includes(userId));
  const approved = finished.filter((t) => t.status === 'approved');
  // kudosTo is written at approval; older approvals only set kudos=true
  const kudosTasks = approved.filter((t) => (t.kudosTo || t.claimedBy || []).includes(userId));
  const posted = tasks.filter((t) => t.createdBy === userId);
  return {
    tasksCompleted: finished.length,
    tasksApproved: approved.length,
    kudosReceived: kudosTasks.length,
    kudosNotes: kudosTasks.map((t) => t.kudosNote).filter(Boolean).slice(0, 2),
    tasksPosted: posted.length,
    postedCompleted: posted.filter((t) => DONE.has(t.status)).length,
    helpAnswered: finished.filter((t) => t.helpRequest && t.helpRequest.requestedBy !== userId).length,
    finishedTitles: finished.map((t) => t.title).slice(0, 3),
  };
};

const quoteList = (titles) => {
  const q = titles.map((t) => `"${t}"`);
  if (q.length <= 1) return q[0] || '';
  return `${q.slice(0, -1).join(', ')} and ${q[q.length - 1]}`;
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const templateNote = (name, eventName, role, s) => {
  const parts = [`Dear ${name}, thank you for being part of ${eventName}!`];
  if (s.tasksCompleted > 0) {
    parts.push(`You finished ${plural(s.tasksCompleted, 'task', 'tasks')}${s.finishedTitles.length ? ` — including ${quoteList(s.finishedTitles.slice(0, 2))}` : ''}${s.kudosReceived ? `, and received ${plural(s.kudosReceived, 'kudos', 'kudos')} along the way` : ''}.`);
  } else if (s.tasksPosted === 0) {
    parts.push('Being there, ready to pick up whatever came up, is what lets a volunteer group move quickly.');
  }
  if (s.kudosNotes.length) parts.push(`One reviewer wrote: "${s.kudosNotes[0]}".`);
  if (s.helpAnswered > 0) parts.push(`You also stepped in on ${plural(s.helpAnswered, 'task', 'tasks')} where someone had asked for more hands.`);
  if (role === 'creator') {
    parts.push(`As the organiser, you got ${plural(s.tasksPosted, 'task', 'tasks')} onto the board and saw ${s.postedCompleted} of them through to done.`);
  } else if (s.tasksPosted > 0) {
    parts.push(`The ${plural(s.tasksPosted, 'task', 'tasks')} you posted helped keep everyone organised.`);
  }
  parts.push(role === 'creator'
    ? 'None of this would have happened without you bringing everyone together.'
    : 'Events like this only come together because people like you show up. Hope to see you at the next one!');
  return parts.join(' ');
};

const bedrockNote = async (name, eventName, role, s) => {
  if (bedrockDisabled) return null;
  try {
    const { BedrockRuntimeClient, InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');
    const client = new BedrockRuntimeClient({ region: process.env.REGION || 'ap-southeast-2' });
    const facts = JSON.stringify({ name, eventName, role, ...s });
    const res = await client.send(new InvokeModelCommand({
      modelId: 'amazon.nova-lite-v1:0', contentType: 'application/json', accept: 'application/json',
      body: JSON.stringify({
        messages: [{ role: 'user', content: [{ text: `Write a warm, specific thank-you note (3-4 sentences, plain text, no greeting line breaks) for a community-event volunteer. Use ONLY these facts and do not invent any: ${facts}` }] }],
        inferenceConfig: { maxTokens: 220, temperature: 0.6 },
      }),
    }));
    return (JSON.parse(new TextDecoder().decode(res.body)).output?.message?.content?.[0]?.text || '').trim() || null;
  } catch (e) {
    bedrockDisabled = true; // don't retry for every member in this invocation
    console.warn('Bedrock thank-you note unavailable, using template:', e.message || e.name);
    return null;
  }
};

// Build (but don't store) one member's summary + thank-you note.
const buildMemberSummary = async ({ event, member, user, tasks }) => {
  const name = user?.name || 'friend';
  const stats = memberStats(member.userId, tasks);
  const englishNote = (await bedrockNote(name, event.name, member.role, stats)) || templateNote(name, event.name, member.role, stats);
  const lang = user?.preferredLanguage || 'en';
  const thankYouNote = lang === 'en' ? englishNote : await translateText(englishNote, lang, 'en');
  return {
    userId: member.userId, userName: name, role: member.role, ...stats,
    thankYouNote, thankYouNoteOriginal: thankYouNote !== englishNote ? englishNote : undefined,
    language: lang, generatedAt: new Date().toISOString(),
  };
};

// Event-wide numbers everyone can see: totals and a helpers leaderboard.
const buildEventStats = (tasks, members, usersById) => {
  const leaderboard = members.map((m) => {
    const s = memberStats(m.userId, tasks);
    return { userId: m.userId, name: usersById[m.userId]?.name || 'Member', role: m.role, tasksCompleted: s.tasksCompleted, kudosReceived: s.kudosReceived, tasksPosted: s.tasksPosted };
  }).sort((a, b) => b.tasksCompleted - a.tasksCompleted || b.kudosReceived - a.kudosReceived);
  return {
    totalTasks: tasks.length,
    completedTasks: tasks.filter((t) => DONE.has(t.status)).length,
    approvedTasks: tasks.filter((t) => t.status === 'approved').length,
    openTasks: tasks.filter((t) => ['open', 'help_requested', 'claimed', 'escalated', 'needs_fixing'].includes(t.status)).length,
    lateTasks: tasks.filter((t) => t.status === 'escalated' || (t.deadline && !DONE.has(t.status) && new Date(t.deadline) < new Date())).length,
    totalKudos: leaderboard.reduce((n, l) => n + l.kudosReceived, 0),
    memberCount: members.length,
    leaderboard,
  };
};

// Who is owed what: per person, spent − advance on unsettled expenses.
// Positive → the organisers owe them; negative → they hold unused advance cash.
const buildMoneyStats = (expenses, usersById) => {
  const byUser = {};
  for (const e of expenses) {
    if (e.status === 'declined') continue;
    const u = (byUser[e.requestedBy] ||= { userId: e.requestedBy, name: usersById[e.requestedBy]?.name || 'Member', approved: 0, spent: 0, advance: 0, owed: 0, holding: 0 });
    if (e.status !== 'pending') u.approved += e.approvedAmount ?? e.amount ?? 0;
    u.spent += e.amountSpent || 0;
    u.advance += e.advanceGiven || 0;
    if (e.status !== 'settled') {
      const bal = (e.amountSpent || 0) - (e.advanceGiven || 0);
      if (e.amountSpent != null && bal > 0) u.owed += bal;
      if (bal < 0) u.holding += -bal;
    }
  }
  const people = Object.values(byUser).filter((u) => u.approved || u.spent || u.advance);
  return {
    totalApproved: people.reduce((n, u) => n + u.approved, 0),
    totalSpent: people.reduce((n, u) => n + u.spent, 0),
    totalOwed: people.reduce((n, u) => n + u.owed, 0),
    totalHolding: people.reduce((n, u) => n + u.holding, 0),
    people: people.sort((a, b) => b.owed - a.owed || b.holding - a.holding),
  };
};

module.exports = {
  listEventTasks, listEventMembers, listEventExpenses,
  memberStats, buildMemberSummary, buildEventStats, buildMoneyStats,
};
