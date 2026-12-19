const { v4: uuidv4 } = require('uuid');
const { db, ok, err, getUserId, storeNotification, getEventLanguages, translateForLanguages } = require('/opt/nodejs/utils');

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const params = event.pathParameters || {};
  const taskId = params.taskId;
  if (!taskId) return err('taskId required');

  const taskRes = await db.get(process.env.TASKS_TABLE, { taskId });
  if (!taskRes.Item) return err('Task not found', 404);
  const task = taskRes.Item;
  const eventId = task.eventId;

  if (task.status !== 'done') return err('Task is not marked done yet');
  if (task.createdBy !== userId) {
    // Allow admins/creator of event to review
    const member = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
    const role = member.Item?.role;
    if (!['creator', 'admin'].includes(role)) return err('Only the task poster or admins can review', 403);
  }

  const body = JSON.parse(event.body || '{}');
  const { verdict, reason } = body; // 'approved' | 'needs_fixing'
  if (!['approved', 'needs_fixing'].includes(verdict)) return err('verdict must be approved or needs_fixing');

  if (verdict === 'approved') {
    await db.update(process.env.TASKS_TABLE, { taskId },
      'SET #status = :s, reviewedBy = :rb, reviewedAt = :ra, kudos = :k',
      {
        ':s': 'approved',
        ':rb': userId,
        ':ra': new Date().toISOString(),
        ':k': true,
      },
      { '#status': 'status' }
    );

    // Give kudos to everyone on the task
    for (const claimerId of task.claimedBy || []) {
      await storeNotification(claimerId, eventId, 'TASK_APPROVED',
        `"${task.title}" was approved! You earned kudos 🎉`, { taskId });

      // Increment kudosCount on user record
      await db.update(process.env.USERS_TABLE, { userId: claimerId },
        'SET kudosCount = if_not_exists(kudosCount, :zero) + :one',
        { ':zero': 0, ':one': 1 },
        {}
      );
    }

    return ok({ message: 'Task approved with kudos!' });
  }

  // needs_fixing — create a follow-up task
  const followUpId = uuidv4();
  const languages = await getEventLanguages(eventId);
  const followUpTitle = `Follow-up: ${task.title}`;
  const followUpDescription = reason || 'Please check and redo this task.';
  const translations = await translateForLanguages(
    { title: followUpTitle, description: followUpDescription },
    languages
  );

  const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
  const eventEndDate = ev.Item?.date;
  const ttl = eventEndDate
    ? Math.floor(new Date(eventEndDate).getTime() / 1000) + 180 * 24 * 3600
    : Math.floor(Date.now() / 1000) + 365 * 24 * 3600;

  const followUp = {
    taskId: followUpId,
    eventId,
    title: followUpTitle,
    description: followUpDescription,
    priority: task.priority,
    deadline: task.deadline,
    location: task.location,
    peopleNeeded: task.peopleNeeded,
    proofType: task.proofType,
    status: 'open',
    claimedCount: 0,
    claimedBy: [],
    createdBy: userId,
    parentTaskId: taskId,
    isFollowUp: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    translations,
    editHistory: [],
    ttl,
  };

  await db.put(process.env.TASKS_TABLE, followUp);

  await db.update(process.env.TASKS_TABLE, { taskId },
    'SET #status = :s, reviewedBy = :rb, reviewedAt = :ra, followUpTaskId = :fu, reviewReason = :rr',
    {
      ':s': 'needs_fixing',
      ':rb': userId,
      ':ra': new Date().toISOString(),
      ':fu': followUpId,
      ':rr': reason || '',
    },
    { '#status': 'status' }
  );

  // Notify all claimers
  for (const claimerId of task.claimedBy || []) {
    await storeNotification(claimerId, eventId, 'NEEDS_FIXING',
      `"${task.title}" needs fixing: ${reason || 'please check'}`, { taskId, followUpTaskId: followUpId });
  }

  return ok({ message: 'Follow-up task created', followUpTaskId: followUpId });
};
