// Steps of the milkar-task-lifecycle workflow. The state machine calls
// CHECK_STATUS, then whichever action (or WAIT) it returns, then checks again.
// See backend/layers/shared/nodejs/lifecycle.js for the timeline.
const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { db, ddb, storeNotification } = require('/opt/nodejs/utils');
const { nextStep } = require('/opt/nodejs/lifecycle');

// Strongly consistent, so a milestone flag set a moment ago is always seen
const readTask = async (taskId) =>
  (await ddb.send(new GetCommand({ TableName: process.env.TASKS_TABLE, Key: { taskId }, ConsistentRead: true }))).Item;

const approvedMembers = async (eventId) => {
  const r = await db.query({
    TableName: process.env.MEMBERS_TABLE,
    KeyConditionExpression: 'eventId = :eid',
    ExpressionAttributeValues: { ':eid': eventId },
  });
  return (r.Items || []).filter((m) => m.status === 'approved');
};

// Set a milestone flag exactly once; false if another run already did.
const markOnce = async (taskId, flag, extra = '', values = {}, names = {}) => {
  try {
    await db.update(process.env.TASKS_TABLE, { taskId },
      `SET ${flag} = :t${extra}`, { ':t': true, ':f': false, ...values }, names,
      `attribute_not_exists(${flag}) OR ${flag} = :f`);
    return true;
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
};

const ACTIVE = new Set(['open', 'claimed', 'help_requested', 'escalated']);

exports.handler = async (input) => {
  // New runs pass the execution input whole; runs started before it was added
  // pass { action, taskId, eventId }.
  const { action, taskId, runId } = { ...input, ...(input.execInput || {}) };
  const task = await readTask(taskId);
  const step = nextStep(task, Date.now(), runId);
  if (action === 'CHECK_STATUS') return step;

  // Only act if the task still calls for this action (it may have changed
  // between the check and now).
  if (step.status !== action) return { status: 'SKIPPED', now: step.status };
  const eventId = task.eventId;
  const claimers = task.claimedBy || [];

  if (action === 'SEND_APPROACHING') {
    if (!await markOnce(taskId, 'approachingSent')) return { status: 'SKIPPED' };
    for (const m of await approvedMembers(eventId)) {
      await storeNotification(m.userId, eventId, 'TASK_APPROACHING',
        `⏰ "${task.title}" needs someone — deadline in under 6 hours. Can you take it?`, { taskId });
    }
    return { status: 'APPROACHING_SENT' };
  }

  if (action === 'SEND_REMINDER') {
    if (!await markOnce(taskId, 'reminderSent')) return { status: 'SKIPPED' };
    const stillOpen = claimers.length === 0 || task.status === 'open';
    if (stillOpen) {
      for (const m of await approvedMembers(eventId)) {
        await storeNotification(m.userId, eventId, 'TASK_UNCLAIMED_REMINDER',
          `⏰ "${task.title}" is due very soon and still needs someone!`, { taskId });
      }
    } else {
      for (const uid of claimers) {
        await storeNotification(uid, eventId, 'TASK_DEADLINE_REMINDER',
          `Reminder: "${task.title}" is due soon`, { taskId });
      }
      if (!claimers.includes(task.createdBy)) {
        await storeNotification(task.createdBy, eventId, 'TASK_DEADLINE_REMINDER',
          `Your task "${task.title}" is due soon — the people on it have been reminded`, { taskId });
      }
    }
    return { status: 'REMINDER_SENT' };
  }

  // At the deadline: flag the task late, tell the poster and the people on it
  if (action === 'ESCALATE') {
    const flagLate = ACTIVE.has(task.status);
    const ok = await markOnce(taskId, 'escalatedToPoster',
      flagLate ? ', #status = :s, escalatedAt = :at' : '',
      flagLate ? { ':s': 'escalated', ':at': new Date().toISOString() } : {},
      flagLate ? { '#status': 'status' } : {});
    if (!ok) return { status: 'SKIPPED' };
    await storeNotification(task.createdBy, eventId, 'TASK_OVERDUE',
      claimers.length
        ? `"${task.title}" is past its deadline and isn't done yet`
        : `"${task.title}" is past its deadline and nobody took it`, { taskId });
    for (const uid of claimers.filter((u) => u !== task.createdBy)) {
      await storeNotification(uid, eventId, 'TASK_OVERDUE',
        `"${task.title}" is past its deadline — mark it done, or tell the poster what's holding it up`, { taskId });
    }
    return { status: 'ESCALATED' };
  }

  // An hour later and still not done: the organisers
  if (action === 'ESCALATE_ADMINS') {
    if (!await markOnce(taskId, 'escalatedToAdmins')) return { status: 'SKIPPED' };
    const organisers = (await approvedMembers(eventId))
      .filter((m) => ['creator', 'admin'].includes(m.role) && m.userId !== task.createdBy);
    for (const m of organisers) {
      await storeNotification(m.userId, eventId, 'TASK_ESCALATED',
        `Overdue task flagged: "${task.title}" is more than an hour late`, { taskId });
    }
    return { status: 'ESCALATED_TO_ADMINS' };
  }

  return { status: 'DONE' };
};
