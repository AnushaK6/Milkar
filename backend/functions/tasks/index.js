const { v4: uuidv4 } = require('uuid');
const { db, ok, err, getUserId, storeNotification, getEventLanguages, translateForLanguages } = require('/opt/nodejs/utils');
const { SFNClient, StartExecutionCommand } = require('@aws-sdk/client-sfn');

const sfn = new SFNClient({ region: process.env.REGION });

const ROLES = { CREATOR: 'creator', ADMIN: 'admin', MEMBER: 'member' };
const PRIORITY = { HIGH: 'high', MEDIUM: 'medium', LOW: 'low' };
const STATUS = { OPEN: 'open', CLAIMED: 'claimed', DONE: 'done', APPROVED: 'approved', HELP_REQUESTED: 'help_requested', CANCELLED: 'cancelled' };

const getRole = async (eventId, userId) => {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
  return m.Item?.role || null;
};

// Mutations are only for members whose join request has been approved.
const requireApproved = async (eventId, userId) => {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
  if (!m.Item) throw new Error('Forbidden');
  if (m.Item.status !== 'approved') throw new Error('Waiting for approval');
  return m.Item;
};

const startLifecycle = async (taskId, eventId, deadlineISO) => {
  if (!process.env.STATE_MACHINE_ARN) return;
  const deadline = new Date(deadlineISO).getTime();
  const now = Date.now();
  const reminderBuffer = 2 * 3600 * 1000; // 2 hours before deadline
  const waitMs = Math.max(deadline - now - reminderBuffer, 60000);
  const waitSeconds = Math.floor(waitMs / 1000);

  await sfn.send(new StartExecutionCommand({
    stateMachineArn: process.env.STATE_MACHINE_ARN,
    name: `task-${taskId}-${Date.now()}`,
    input: JSON.stringify({ taskId, eventId, waitSeconds }),
  })).catch((e) => console.warn('Step Functions start failed:', e.message));
};

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const params = event.pathParameters || {};

  try {
    // POST /events/:eventId/tasks — create task
    const createMatch = path.match(/^\/events\/([^/]+)\/tasks$/);
    if (method === 'POST' && createMatch) {
      const eventId = createMatch[1];
      await requireApproved(eventId, userId);

      const body = JSON.parse(event.body || '{}');
      const { title, description, priority, deadline, location, peopleNeeded, proofType, translations } = body;
      if (!title) return err('title is required');

      const taskId = uuidv4();
      const now = new Date().toISOString();
      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      const eventEndDate = ev.Item?.date;
      const ttl = eventEndDate
        ? Math.floor(new Date(eventEndDate).getTime() / 1000) + 180 * 24 * 3600
        : Math.floor(Date.now() / 1000) + 365 * 24 * 3600;

      // Auto-translate for all event languages
      const languages = await getEventLanguages(eventId);
      const textsToTranslate = { title, description: description || '' };
      const cached = translations || await translateForLanguages(textsToTranslate, languages);

      const task = {
        taskId, eventId, title,
        description: description || '',
        priority: priority || PRIORITY.MEDIUM,
        deadline: deadline || null,
        location: location || '',
        peopleNeeded: peopleNeeded || 1,
        proofType: proofType || 'none',
        status: STATUS.OPEN,
        claimedCount: 0,
        claimedBy: [],
        createdBy: userId,
        createdAt: now,
        updatedAt: now,
        translations: cached,
        editHistory: [],
        ttl,
      };

      await db.put(process.env.TASKS_TABLE, task);

      // Start lifecycle watcher if deadline set
      if (deadline) await startLifecycle(taskId, eventId, deadline);

      return ok(task, 201);
    }

    // GET /events/:eventId/tasks
    const listMatch = path.match(/^\/events\/([^/]+)\/tasks$/);
    if (method === 'GET' && listMatch) {
      const eventId = listMatch[1];
      const role = await getRole(eventId, userId);
      if (!role) return err('Forbidden', 403);

      const result = await db.query({
        TableName: process.env.TASKS_TABLE,
        IndexName: 'eventId-index',
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': eventId },
      });

      const user = await db.get(process.env.USERS_TABLE, { userId });
      const lang = user.Item?.preferredLanguage || 'en';

      const tasks = (result.Items || [])
        .filter((t) => t.status !== STATUS.CANCELLED)
        .map((t) => ({
          ...t,
          displayTitle: t.translations?.[lang]?.title || t.title,
          displayDescription: t.translations?.[lang]?.description || t.description,
        }));

      return ok(tasks);
    }

    const taskId = params.taskId;
    if (!taskId) return err('taskId required');

    const taskRes = await db.get(process.env.TASKS_TABLE, { taskId });
    if (!taskRes.Item) return err('Task not found', 404);
    const task = taskRes.Item;
    const eventId = task.eventId;
    const role = await getRole(eventId, userId);
    if (!role) return err('Forbidden', 403);

    // GET /tasks/:taskId
    if (method === 'GET' && path === `/tasks/${taskId}`) {
      const user = await db.get(process.env.USERS_TABLE, { userId });
      const lang = user.Item?.preferredLanguage || 'en';
      return ok({
        ...task,
        displayTitle: task.translations?.[lang]?.title || task.title,
        displayDescription: task.translations?.[lang]?.description || task.description,
      });
    }

    // PUT /tasks/:taskId — edit task
    if (method === 'PUT' && path === `/tasks/${taskId}`) {
      await requireApproved(eventId, userId);
      const canEdit = [ROLES.CREATOR, ROLES.ADMIN].includes(role) || task.createdBy === userId;
      if (!canEdit) return err('Forbidden', 403);

      const body = JSON.parse(event.body || '{}');
      const editable = ['title', 'description', 'priority', 'deadline', 'location', 'peopleNeeded', 'proofType'];
      const updates = {};
      for (const k of editable) if (body[k] !== undefined) updates[k] = body[k];
      updates.updatedAt = new Date().toISOString();

      // Log edit history
      const historyEntry = { editedBy: userId, editedAt: updates.updatedAt, changes: updates };
      const setExpr = Object.keys(updates).map((k) => `#${k} = :${k}`).join(', ');
      await db.update(
        process.env.TASKS_TABLE, { taskId },
        `SET ${setExpr}, editHistory = list_append(if_not_exists(editHistory, :empty), :entry)`,
        {
          ...Object.fromEntries(Object.entries(updates).map(([k, v]) => [`:${k}`, v])),
          ':empty': [],
          ':entry': [historyEntry],
        },
        Object.fromEntries(Object.keys(updates).map((k) => [`#${k}`, k]))
      );

      // Re-translate if title/description changed
      if (updates.title || updates.description) {
        const languages = await getEventLanguages(eventId);
        const newTranslations = await translateForLanguages({
          title: updates.title || task.title,
          description: updates.description || task.description,
        }, languages);
        await db.update(process.env.TASKS_TABLE, { taskId },
          'SET #trans = :t',
          { ':t': newTranslations },
          { '#trans': 'translations' }
        );
      }

      // Notify claimers of edit
      for (const claimerId of task.claimedBy || []) {
        await storeNotification(claimerId, eventId, 'TASK_EDITED',
          `Task "${task.title}" was updated`, { taskId });
      }

      return ok({ message: 'Task updated' });
    }

    // DELETE /tasks/:taskId — cancel task
    if (method === 'DELETE' && path === `/tasks/${taskId}`) {
      await requireApproved(eventId, userId);
      const canDelete = [ROLES.CREATOR, ROLES.ADMIN].includes(role) || task.createdBy === userId;
      if (!canDelete) return err('Forbidden', 403);

      await db.update(process.env.TASKS_TABLE, { taskId },
        'SET #status = :s',
        { ':s': STATUS.CANCELLED },
        { '#status': 'status' }
      );

      for (const claimerId of task.claimedBy || []) {
        await storeNotification(claimerId, eventId, 'TASK_CANCELLED',
          `Task "${task.title}" was cancelled`, { taskId });
      }
      return ok({ message: 'Task cancelled' });
    }

    // POST /tasks/:taskId/claim — atomic claim with conditional write
    if (method === 'POST' && path === `/tasks/${taskId}/claim`) {
      await requireApproved(eventId, userId);
      if (task.claimedBy?.includes(userId)) return err('You already claimed this task');
      if (task.status === STATUS.DONE || task.status === STATUS.APPROVED) return err('Task is already done');

      try {
        await db.update(
          process.env.TASKS_TABLE,
          { taskId },
          'SET claimedCount = claimedCount + :one, claimedBy = list_append(if_not_exists(claimedBy, :empty), :uid), #status = :s, updatedAt = :now',
          {
            ':one': 1,
            ':empty': [],
            ':uid': [userId],
            ':max': task.peopleNeeded,
            ':s': STATUS.CLAIMED,
            ':now': new Date().toISOString(),
          },
          { '#status': 'status' },
          'claimedCount < :max' // atomic lock — only succeeds while spots remain
        );
      } catch (e) {
        if (e.name === 'ConditionalCheckFailedException') {
          return err('No spots left — just taken', 409);
        }
        throw e;
      }

      // Notify task poster
      const user = await db.get(process.env.USERS_TABLE, { userId });
      await storeNotification(task.createdBy, eventId, 'TASK_CLAIMED',
        `${user.Item?.name || 'Someone'} is on "${task.title}"`, { taskId, claimerId: userId });

      return ok({ message: 'Task claimed successfully' });
    }

    // POST /tasks/:taskId/release
    if (method === 'POST' && path === `/tasks/${taskId}/release`) {
      await requireApproved(eventId, userId);
      if (!task.claimedBy?.includes(userId)) return err('You have not claimed this task');

      const newClaimedBy = (task.claimedBy || []).filter((id) => id !== userId);
      const newCount = Math.max(0, (task.claimedCount || 1) - 1);
      const newStatus = newCount === 0 ? STATUS.OPEN : STATUS.CLAIMED;

      await db.update(process.env.TASKS_TABLE, { taskId },
        'SET claimedBy = :cb, claimedCount = :cc, #status = :s, updatedAt = :now',
        { ':cb': newClaimedBy, ':cc': newCount, ':s': newStatus, ':now': new Date().toISOString() },
        { '#status': 'status' }
      );

      await storeNotification(task.createdBy, eventId, 'TASK_RELEASED',
        `A spot opened on "${task.title}"`, { taskId });

      return ok({ message: 'You have been removed from this task. The spot is now open.' });
    }

    // POST /tasks/:taskId/request-help
    if (method === 'POST' && path === `/tasks/${taskId}/request-help`) {
      await requireApproved(eventId, userId);
      if (!task.claimedBy?.includes(userId)) return err('Only people on this task can request help');
      const body = JSON.parse(event.body || '{}');
      const { additionalPeople, reason } = body;

      const newPeopleNeeded = task.peopleNeeded + (additionalPeople || 1);
      await db.update(process.env.TASKS_TABLE, { taskId },
        'SET peopleNeeded = :pn, #status = :s, helpRequest = :hr, updatedAt = :now',
        {
          ':pn': newPeopleNeeded,
          ':s': STATUS.HELP_REQUESTED,
          ':hr': { requestedBy: userId, reason: reason || '', additionalPeople: additionalPeople || 1, requestedAt: new Date().toISOString() },
          ':now': new Date().toISOString(),
        },
        { '#status': 'status' }
      );

      await storeNotification(task.createdBy, eventId, 'HELP_REQUESTED',
        `Help needed on "${task.title}": ${reason || 'more people needed'}`, { taskId });

      return ok({ message: 'Help requested. Task is back in Needs People.' });
    }

    // POST /tasks/:taskId/done — mark task done
    if (method === 'POST' && path === `/tasks/${taskId}/done`) {
      await requireApproved(eventId, userId);
      if (!task.claimedBy?.includes(userId)) return err('Only people on this task can mark it done');
      const body = JSON.parse(event.body || '{}');
      const { note, voiceNoteUrl, photoUrl, fileUrl } = body;

      await db.update(process.env.TASKS_TABLE, { taskId },
        'SET #status = :s, proof = :p, doneAt = :da, doneBy = :db, updatedAt = :now',
        {
          ':s': STATUS.DONE,
          ':p': {
            note: note || '',
            voiceNoteUrl: voiceNoteUrl || null,
            photoUrl: photoUrl || null,
            fileUrl: fileUrl || null,
          },
          ':da': new Date().toISOString(),
          ':db': userId,
          ':now': new Date().toISOString(),
        },
        { '#status': 'status' }
      );

      await storeNotification(task.createdBy, eventId, 'TASK_DONE',
        `"${task.title}" has been marked done — please review`, { taskId, doneBy: userId });

      return ok({ message: 'Task marked as done. Waiting for review.' });
    }

    // POST /tasks/:taskId/comments
    const commentPostMatch = path.match(/^\/tasks\/([^/]+)\/comments$/);
    if (method === 'POST' && commentPostMatch) {
      await requireApproved(eventId, userId);
      const body = JSON.parse(event.body || '{}');
      const { text } = body;
      if (!text) return err('text is required');

      const user = await db.get(process.env.USERS_TABLE, { userId });
      const comment = {
        commentId: uuidv4(),
        userId, userName: user.Item?.name || 'Unknown',
        text, createdAt: new Date().toISOString(),
      };

      await db.update(process.env.TASKS_TABLE, { taskId },
        'SET comments = list_append(if_not_exists(comments, :empty), :c)',
        { ':empty': [], ':c': [comment] },
        {}
      );

      // Notify poster, everyone on the task, and prior commenters (minus the author)
      const participants = new Set([task.createdBy, ...(task.claimedBy || [])]);
      (task.comments || []).forEach((c) => { if (c.userId) participants.add(c.userId); });
      participants.delete(userId);
      for (const uid of participants) {
        await storeNotification(uid, eventId, 'TASK_COMMENT',
          `${comment.userName}: "${text.slice(0, 60)}"`, { taskId });
      }

      return ok(comment, 201);
    }

    // PUT /tasks/:taskId/comments/:commentId — edit your own comment (admins too)
    const commentEditMatch = path.match(/^\/tasks\/([^/]+)\/comments\/([^/]+)$/);
    if (method === 'PUT' && commentEditMatch) {
      await requireApproved(eventId, userId);
      const commentId = commentEditMatch[2];
      const body = JSON.parse(event.body || '{}');
      const { text: newText } = body;
      if (!newText) return err('text is required');

      const comments = (task.comments || []).map((c) => {
        const mine = c.userId === userId;
        const privileged = [ROLES.CREATOR, ROLES.ADMIN].includes(role);
        if (c.commentId === commentId && (mine || privileged)) {
          return {
            ...c, text: newText,
            editedAt: new Date().toISOString(),
            editedBy: userId,
          };
        }
        return c;
      });
      const target = (task.comments || []).find((c) => c.commentId === commentId);
      if (!target) return err('Comment not found', 404);
      const allowed = target.userId === userId || [ROLES.CREATOR, ROLES.ADMIN].includes(role);
      if (!allowed) return err('Forbidden', 403);

      await db.update(process.env.TASKS_TABLE, { taskId },
        'SET comments = :c, updatedAt = :now',
        { ':c': comments, ':now': new Date().toISOString() }, {}
      );
      return ok({ message: 'Comment updated' });
    }

    // DELETE /tasks/:taskId/comments/:commentId — own comment (admins too)
    if (method === 'DELETE' && commentEditMatch) {
      await requireApproved(eventId, userId);
      const commentId = commentEditMatch[2];
      const target = (task.comments || []).find((c) => c.commentId === commentId);
      if (!target) return err('Comment not found', 404);
      const allowed = target.userId === userId || [ROLES.CREATOR, ROLES.ADMIN].includes(role);
      if (!allowed) return err('Forbidden', 403);

      const comments = (task.comments || []).filter((c) => c.commentId !== commentId);
      await db.update(process.env.TASKS_TABLE, { taskId },
        'SET comments = :c, updatedAt = :now',
        { ':c': comments, ':now': new Date().toISOString() }, {}
      );
      return ok({ message: 'Comment deleted' });
    }

    // GET /tasks/:taskId/comments
    const commentGetMatch = path.match(/^\/tasks\/([^/]+)\/comments$/);
    if (method === 'GET' && commentGetMatch) {
      return ok(task.comments || []);
    }

    return err('Not found', 404);
  } catch (e) {
    if (e.message === 'Forbidden') return err('Forbidden', 403);
    if (e.message === 'Waiting for approval') return err('Waiting for approval', 403);
    console.error(e);
    return err('Internal server error', 500);
  }
};
