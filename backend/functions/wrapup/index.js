// Steps of the milkar-event-wrapup Step Functions workflow.
//   { action: 'prepare', eventId }          → { eventId, memberIds }
//   { action: 'member',  eventId, userId }  → write that member's note + notify
//   { action: 'settle',  eventId }          → unpaid-money reminders
const { listEventMembers } = require('/opt/nodejs/summary');
const { wrapUpMember, settleReminders } = require('/opt/nodejs/wrapup');

exports.handler = async (input) => {
  const { action, eventId } = input || {};
  if (!eventId) throw new Error('eventId is required');
  if (action === 'prepare') {
    const members = await listEventMembers(eventId);
    return { eventId, memberIds: members.map((m) => m.userId) };
  }
  if (action === 'member') return wrapUpMember(eventId, input.userId);
  if (action === 'settle') return settleReminders(eventId);
  throw new Error(`Unknown action ${action}`);
};
