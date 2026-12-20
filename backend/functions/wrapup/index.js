// Steps of the milkar-event-wrapup Step Functions workflow.
//   { action: 'prepare', eventId }          → { eventId, memberIds } (and resets expiry)
//   { action: 'member',  eventId, userId }  → write that member's note + notify
//   { action: 'settle',  eventId, round }   → unpaid-money reminders; says
//                                             whether (and when) to remind again
const { listEventMembers } = require('/opt/nodejs/summary');
const { wrapUpMember, settleReminders, getEvent } = require('/opt/nodejs/wrapup');
const { eventExpiry, restampExpiry } = require('/opt/nodejs/expiry');

// Days to wait before each repeat reminder (after the one sent at the end)
const REPEAT_AFTER_DAYS = [3, 7, 14];

exports.handler = async (input) => {
  const { action, eventId } = input || {};
  if (!eventId) throw new Error('eventId is required');
  if (action === 'prepare') {
    // The event's data now expires ~6 months after it ended
    const ev = await getEvent(eventId);
    if (ev) await restampExpiry(eventId, eventExpiry(ev)).catch((e) => console.warn('expiry restamp failed', e.message));
    const members = await listEventMembers(eventId);
    return { eventId, memberIds: members.map((m) => m.userId) };
  }
  if (action === 'member') return wrapUpMember(eventId, input.userId);
  if (action === 'settle') {
    const round = Number(input.round) || 0;
    const r = await settleReminders(eventId);
    const days = REPEAT_AFTER_DAYS[round];
    const again = (r.reminders || 0) > 0 && days !== undefined;
    return { ...r, round, again, nextRound: round + 1, waitSeconds: again ? days * 24 * 3600 : 0 };
  }
  throw new Error(`Unknown action ${action}`);
};
