// End-of-event wrap-up, shared by two callers:
//  • the milkar-event-wrapup Step Functions workflow (one Lambda call per
//    member, retried on its own, run in parallel by a Map state), and
//  • the events Lambda itself, inline, when the workflow can't be started.
const { db, storeNotification, sendEmail } = require('./utils');
const { listEventTasks, listEventMembers, listEventExpenses, buildMemberSummary } = require('./summary');

const getEvent = async (eventId) => (await db.get(process.env.EVENTS_TABLE, { eventId })).Item;

/** Write one member's thank-you note, notify them and email them. Idempotent. */
const wrapUpMember = async (eventId, memberId, { event, tasks } = {}) => {
  event = event || await getEvent(eventId);
  if (!event) return { skipped: 'no event' };
  const m = (await db.get(process.env.MEMBERS_TABLE, { eventId, userId: memberId })).Item;
  if (!m || m.status !== 'approved') return { skipped: 'not a member' };
  if (m.summary?.wrappedUp) return { skipped: 'already done' };
  tasks = tasks || await listEventTasks(eventId);

  const user = (await db.get(process.env.USERS_TABLE, { userId: memberId })).Item || {};
  const summary = await buildMemberSummary({ event, member: m, user, tasks });
  await db.update(process.env.MEMBERS_TABLE, { eventId, userId: memberId },
    'SET summary = :s', { ':s': JSON.parse(JSON.stringify({ ...summary, wrappedUp: true })) }, {});

  const headline = summary.tasksCompleted
    ? `You finished ${summary.tasksCompleted} task${summary.tasksCompleted === 1 ? '' : 's'} and received ${summary.kudosReceived} kudos.`
    : 'Thanks for being part of it.';
  await storeNotification(memberId, eventId, 'EVENT_ENDED',
    `🎉 "${event.name}" has ended. ${headline} Tap to read your thank-you note.`,
    { eventId, summary: true });

  if (user.email && user.notifPrefs?.emailEnabled !== false) {
    await sendEmail(user.email, `Thank you for ${event.name}!`,
      `<p>${summary.thankYouNote}</p>${summary.thankYouNoteOriginal ? `<p style="color:#888">${summary.thankYouNoteOriginal}</p>` : ''}<p>— Milkar</p>`)
      .catch((e) => console.warn('wrap-up email failed', e.message));
  }
  return { done: memberId };
};

/** Remind whoever is owed money, and the organisers who pay it back. */
const settleReminders = async (eventId, { event, members, expenses } = {}) => {
  event = event || await getEvent(eventId);
  if (!event) return { skipped: 'no event' };
  members = members || await listEventMembers(eventId);
  expenses = expenses || await listEventExpenses(eventId);
  const unsettled = expenses.filter((e) => ['approved', 'approved_different', 'pending'].includes(e.status) && ((e.amountSpent || 0) > 0 || (e.advanceGiven || 0) > 0));
  if (!unsettled.length) return { reminders: 0 };
  const owed = {}; const holding = {};
  for (const e of unsettled) {
    const bal = (e.amountSpent || 0) - (e.advanceGiven || 0);
    if (bal > 0) owed[e.requestedBy] = (owed[e.requestedBy] || 0) + bal;
    if (bal < 0) holding[e.requestedBy] = (holding[e.requestedBy] || 0) - bal;
  }
  for (const [uid, amt] of Object.entries(owed)) {
    await storeNotification(uid, eventId, 'SETTLE_REMINDER',
      `₹${amt} you spent for "${event.name}" isn't paid back yet — it's tracked in the Money tab.`, { eventId });
  }
  for (const [uid, amt] of Object.entries(holding)) {
    await storeNotification(uid, eventId, 'SETTLE_REMINDER',
      `You still hold ₹${amt} of unused advance for "${event.name}" — please log your spend or return it.`, { eventId });
  }
  const total = Object.values(owed).reduce((a, b) => a + b, 0);
  if (total > 0) {
    for (const m of members.filter((x) => ['creator', 'admin'].includes(x.role))) {
      await storeNotification(m.userId, eventId, 'SETTLE_REMINDER',
        `₹${total} across ${Object.keys(owed).length} people is still to be paid back for "${event.name}".`, { eventId });
    }
  }
  return { reminders: Object.keys(owed).length + Object.keys(holding).length };
};

module.exports = { wrapUpMember, settleReminders, getEvent };
