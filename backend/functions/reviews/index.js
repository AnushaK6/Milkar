const { v4: uuidv4 } = require('uuid');
const { db, ok, err, getUserId, storeNotification, getEventLanguages, translateForLanguages } = require('/opt/nodejs/utils');
const { startLifecycle } = require('/opt/nodejs/lifecycle');

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const params = event.pathParameters || {};
  const taskId = params.taskId;
  if (!taskId) return err('taskId required');

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;

  const taskRes = await db.get(process.env.TASKS_TABLE, { taskId });
  if (!taskRes.Item) return err('Task not found', 404);
  const task = taskRes.Item;
  const eventId = task.eventId;

  // Helper: check reviewer permission
  const checkReviewer = async () => {
    if (task.createdBy === userId) return;
    const member = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
    if (member.Item?.status !== 'approved' || !['creator', 'admin'].includes(member.Item?.role)) throw { code: 403, msg: 'Only the task poster or admins can review' };
  };

  try {
    // POST /tasks/:taskId/review — approve or needs_fixing with editable follow-up details
    if (method === 'POST') {
      const evStatus = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (evStatus.Item?.status === 'ended') return err("This event has ended — it's read-only now", 403);
      if (task.status !== 'done') return err('Task is not marked done yet');
      await checkReviewer();

      const body = JSON.parse(event.body || '{}');
      const {
        verdict,
        reason,
        followUpTitle,
        followUpDescription,
        followUpDeadline,
        followUpPeopleNeeded,
        followUpPriority,
        kudosNote,
      } = body;

      if (!['approved', 'needs_fixing'].includes(verdict))
        return err('verdict must be approved or needs_fixing');

      if (verdict === 'approved') {
        await db.update(process.env.TASKS_TABLE, { taskId },
          'SET #status = :s, reviewedBy = :rb, reviewedAt = :ra, kudos = :k, kudosTo = :kt, kudosNote = :kn',
          { ':s': 'approved', ':rb': userId, ':ra': new Date().toISOString(), ':k': true,
            ':kt': task.claimedBy || [], ':kn': String(kudosNote || '').slice(0, 280) },
          { '#status': 'status' }
        );
        for (const claimerId of task.claimedBy || []) {
          await storeNotification(claimerId, eventId, 'TASK_APPROVED',
            `"${task.title}" was approved! You earned kudos 🎉${kudosNote ? ` — "${String(kudosNote).slice(0, 80)}"` : ''}`,
            { taskId, actorId: userId });
          await db.update(process.env.USERS_TABLE, { userId: claimerId },
            'SET kudosCount = if_not_exists(kudosCount, :zero) + :one',
            { ':zero': 0, ':one': 1 }, {}
          );
        }
        return ok({ message: 'Task approved with kudos!' });
      }

      // needs_fixing — create follow-up with poster-edited details
      const fuId = uuidv4();
      const fuTitle = followUpTitle || `Follow-up: ${task.title}`;
      const fuDesc  = followUpDescription || reason || 'Please check and redo this task.';
      const fuDeadline = followUpDeadline || task.deadline;
      const fuPeople = followUpPeopleNeeded || task.peopleNeeded;
      const fuPriority = followUpPriority || task.priority;

      const languages = await getEventLanguages(eventId);
      const translations = await translateForLanguages({ title: fuTitle, description: fuDesc }, languages, task.sourceLanguage);

      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      const ttl = ev.Item?.date
        ? Math.floor(new Date(ev.Item.date).getTime() / 1000) + 180 * 24 * 3600
        : Math.floor(Date.now() / 1000) + 365 * 24 * 3600;

      await db.put(process.env.TASKS_TABLE, {
        taskId: fuId, eventId,
        title: fuTitle, description: fuDesc,
        priority: fuPriority,
        deadline: fuDeadline || null,
        location: task.location,
        peopleNeeded: fuPeople,
        proofType: task.proofType,
        status: 'open', claimedCount: 0, claimedBy: [],
        createdBy: userId, parentTaskId: taskId, isFollowUp: true,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        translations, sourceLanguage: task.sourceLanguage, editHistory: [], ttl,
      });
      // Follow-ups get the same reminders and escalation as any task
      if (fuDeadline) await startLifecycle({ taskId: fuId, eventId, deadline: fuDeadline });

      await db.update(process.env.TASKS_TABLE, { taskId },
        'SET #status = :s, reviewedBy = :rb, reviewedAt = :ra, followUpTaskId = :fu, reviewReason = :rr',
        { ':s': 'needs_fixing', ':rb': userId, ':ra': new Date().toISOString(),
          ':fu': fuId, ':rr': reason || '' },
        { '#status': 'status' }
      );

      for (const claimerId of task.claimedBy || []) {
        await storeNotification(claimerId, eventId, 'NEEDS_FIXING',
          `"${task.title}" needs fixing: ${reason || 'please check'}`,
          { taskId, followUpTaskId: fuId, actorId: userId });
      }
      return ok({ message: 'Follow-up task created', followUpTaskId: fuId });
    }

    return err('Not found', 404);
  } catch (e) {
    if (e && e.code === 403) return err(e.msg, 403);
    console.error(e);
    return err('Internal server error', 500);
  }
};
