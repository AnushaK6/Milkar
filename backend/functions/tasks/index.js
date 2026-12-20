const { v4: uuidv4 } = require('uuid');
const { db, ok, err, getUserId, storeNotification, getEventLanguages, translateForLanguages, translateText, detectLanguage, runBudgeted, cleanText, cleanAttachments, voiceGenderOf, rememberVoice, localizeAttachments } = require('/opt/nodejs/utils');
const { withDeferredTranslations } = require('/opt/nodejs/utils');
const { startLifecycle } = require('/opt/nodejs/lifecycle');
const { releaseClaim } = require('/opt/nodejs/claims');

const ROLES = { CREATOR: 'creator', ADMIN: 'admin', MEMBER: 'member' };
const PRIORITY = { HIGH: 'high', MEDIUM: 'medium', LOW: 'low' };
const STATUS = { OPEN: 'open', CLAIMED: 'claimed', DONE: 'done', APPROVED: 'approved', HELP_REQUESTED: 'help_requested', CANCELLED: 'cancelled' };

// Only approved members can see or touch an event's tasks — pending join
// requests, open invites and removed/left members are outsiders.
const getRole = async (eventId, userId) => {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
  return m.Item?.status === 'approved' ? m.Item.role : null;
};

// Mutations are only for members whose join request has been approved.
const requireApproved = async (eventId, userId) => {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
  if (!m.Item) throw new Error('Forbidden');
  if (m.Item.status !== 'approved') throw new Error('Waiting for approval');
  return m.Item;
};

// ─── Per-viewer translation ─────────────────────────────────────────────────
// Every text is translated once per language and cached on the item. A
// translation equal to the original in a different language means an earlier
// attempt failed (all engines down), so it's retried on a later read.
const needsTranslation = (orig, translated, lang, hint) =>
  !!orig && (!translated || (translated === orig && detectLanguage(orig, hint) !== lang));

const localizeTasks = async (tasks, lang) => {
  const jobs = [];
  for (const t of tasks) {
    const cur = t.translations?.[lang] || {};
    const hint = t.sourceLanguage;
    if (!needsTranslation(t.title, cur.title, lang, hint) && !needsTranslation(t.description, cur.description, lang, hint)) continue;
    const hadMap = !!t.translations && typeof t.translations === 'object';
    jobs.push(async () => {
      const next = {
        title: needsTranslation(t.title, cur.title, lang, hint) ? await translateText(t.title, lang, 'auto', hint) : cur.title,
        description: needsTranslation(t.description, cur.description, lang, hint) ? await translateText(t.description, lang, 'auto', hint) : (cur.description || ''),
      };
      t.translations = { ...(t.translations || {}), [lang]: next };
      if (next.title === t.title && next.description === (t.description || '')) return; // nothing new to cache
      await (hadMap
        ? db.update(process.env.TASKS_TABLE, { taskId: t.taskId }, 'SET #tr.#l = :v', { ':v': next }, { '#tr': 'translations', '#l': lang })
        : db.update(process.env.TASKS_TABLE, { taskId: t.taskId }, 'SET #tr = :m', { ':m': t.translations }, { '#tr': 'translations' }));
    });
  }
  await runBudgeted(jobs);
  return tasks.map((t) => ({
    ...t,
    displayTitle: t.translations?.[lang]?.title || t.title,
    displayDescription: t.translations?.[lang]?.description || t.description,
  }));
};

const localizeComments = async (task, lang) => {
  const comments = task.comments || [];
  let changed = false;
  const shown = new Map();
  const jobs = comments.map((c) => async () => {
    // Voice-note transcripts are translated for the viewer too
    if ((c.attachments || []).some((a) => a.transcript)) {
      const r = await localizeAttachments(c.attachments, lang, c.lang);
      shown.set(c.commentId, r.attachments);
      if (r.changed) changed = true;
    }
    const cur = c.translations?.[lang];
    if (!needsTranslation(c.text, cur, lang, c.lang)) return;
    const out = await translateText(c.text, lang, 'auto', c.lang);
    c.translations = { ...(c.translations || {}), [lang]: out };
    if (out !== c.text) changed = true;
  });
  await runBudgeted(jobs, { budgetMs: 6000 });
  if (changed) {
    // Guard against clobbering a comment posted meanwhile
    await db.update(process.env.TASKS_TABLE, { taskId: task.taskId },
      'SET comments = :c', { ':c': comments, ':n': comments.length }, {}, 'size(comments) = :n',
    ).catch(() => {});
  }
  return comments.map((c) => ({ ...c, attachments: shown.get(c.commentId) || c.attachments, displayText: c.translations?.[lang] || c.text }));
};

// Basic input checks shared by create and edit. Returns an error message, or
// null and normalises the fields in place. partial = only check what's given.
const PROOFS = ['none', 'note', 'voice', 'photo'];
const checkTaskFields = (f, { partial = false, existingDeadline } = {}) => {
  if (!partial || f.title !== undefined) {
    f.title = cleanText(f.title, 120);
    if (f.title.length < 3) return 'Give the task a title (at least 3 characters)';
  }
  if (f.description !== undefined) f.description = cleanText(f.description, 2000);
  if (f.location !== undefined) f.location = cleanText(f.location, 120);
  if (f.priority !== undefined && !Object.values(PRIORITY).includes(f.priority)) return 'Priority must be high, medium or low';
  if (f.proofType !== undefined && !PROOFS.includes(f.proofType)) return 'Unknown proof type';
  if (f.peopleNeeded !== undefined) {
    const n = Number(f.peopleNeeded);
    if (!Number.isInteger(n) || n < 1 || n > 50) return 'People needed must be a whole number from 1 to 50';
    f.peopleNeeded = n;
  }
  if (f.deadline !== undefined && f.deadline !== null && f.deadline !== '') {
    const t = Date.parse(f.deadline);
    if (Number.isNaN(t)) return 'Deadline is not a valid date/time';
    // Allow a little clock skew; an unchanged deadline on edit is always fine
    const unchanged = existingDeadline && Math.abs(Date.parse(existingDeadline) - t) < 60 * 1000;
    if (!unchanged && t < Date.now() - 10 * 60 * 1000) return 'Deadline is already in the past';
  }
  return null;
};

const handle = async (event) => {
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
      const bad = checkTaskFields(body);
      if (bad) return err(bad);
      const { title, description, priority, deadline, location, peopleNeeded, proofType, translations } = body;

      const taskId = uuidv4();
      const now = new Date().toISOString();
      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (ev.Item?.status === 'ended') return err('This event has ended');
      const eventEndDate = ev.Item?.date;
      const ttl = eventEndDate
        ? Math.floor(new Date(eventEndDate).getTime() / 1000) + 180 * 24 * 3600
        : Math.floor(Date.now() / 1000) + 365 * 24 * 3600;

      // Remember the poster's voice (measured from their voice description) for read-aloud
      if (body.voiceGender) await rememberVoice(userId, body.voiceGender);

      // Auto-translate for all event languages
      const poster = await db.get(process.env.USERS_TABLE, { userId });
      const sourceLanguage = detectLanguage(`${title} ${description || ''}`, poster.Item?.preferredLanguage);
      const languages = await getEventLanguages(eventId);
      const textsToTranslate = { title, description: description || '' };
      const cached = translations || await translateForLanguages(textsToTranslate, languages, sourceLanguage);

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
        sourceLanguage,
        editHistory: [],
        ttl,
      };

      await db.put(process.env.TASKS_TABLE, task);

      // Start lifecycle watcher if deadline set
      if (deadline) await startLifecycle(task);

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

      const tasks = await localizeTasks(
        (result.Items || []).filter((t) => t.status !== STATUS.CANCELLED), lang);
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

    // Ended events are read-only (money is handled by the expenses service)
    if (method !== 'GET') {
      const evStatus = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (evStatus.Item?.status === 'ended') return err("This event has ended — it's read-only now", 403);
    }

    // GET /tasks/:taskId
    if (method === 'GET' && path === `/tasks/${taskId}`) {
      const user = await db.get(process.env.USERS_TABLE, { userId });
      const lang = user.Item?.preferredLanguage || 'en';
      const [localized] = await localizeTasks([task], lang);
      // Proof note / voice transcript in the viewer's language (not stored; translation is cached)
      if (localized.proof?.note) {
        localized.proof = { ...localized.proof, displayNote: await translateText(localized.proof.note, lang, 'auto', task.sourceLanguage).catch(() => localized.proof.note) };
      }
      if (localized.proof?.transcript) {
        localized.proof = { ...localized.proof, displayTranscript: await translateText(localized.proof.transcript, lang, 'auto', task.sourceLanguage).catch(() => localized.proof.transcript) };
      }
      return ok({ ...localized, comments: await localizeComments(task, lang), viewerLanguage: lang });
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
      const bad = checkTaskFields(updates, { partial: true, existingDeadline: task.deadline });
      if (bad) return err(bad);
      if (updates.peopleNeeded !== undefined && updates.peopleNeeded < (task.claimedCount || 0)) {
        return err(`${task.claimedCount} people are already on this task — can't need fewer than that`);
      }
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
        }, languages, task.sourceLanguage);
        await db.update(process.env.TASKS_TABLE, { taskId },
          'SET #trans = :t',
          { ':t': newTranslations },
          { '#trans': 'translations' }
        );
      }

      // Notify everyone affected (people on it + the poster), never the editor.
      // Deadline/headcount changes are called out since they change commitments.
      const changed = Object.keys(updates).filter((k) => k !== 'updatedAt' && JSON.stringify(updates[k]) !== JSON.stringify(task[k]));
      const what = changed.includes('deadline') ? ' (deadline changed)'
        : changed.includes('peopleNeeded') ? ' (headcount changed)' : '';
      for (const uid of new Set([task.createdBy, ...(task.claimedBy || [])])) {
        await storeNotification(uid, eventId, 'TASK_EDITED',
          `Task "${updates.title || task.title}" was updated${what}`, { taskId, actorId: userId });
      }

      // A moved deadline re-arms every reminder, and a late task that has time
      // again is no longer flagged late.
      if (changed.includes('deadline') && updates.deadline) {
        if (task.status === 'escalated' && Date.parse(updates.deadline) > Date.now()) {
          const back = task.helpRequest && !task.helpRequest.fulfilledAt ? STATUS.HELP_REQUESTED
            : (task.claimedCount || 0) > 0 ? STATUS.CLAIMED : STATUS.OPEN;
          await db.update(process.env.TASKS_TABLE, { taskId }, 'SET #status = :s REMOVE escalatedAt',
            { ':s': back }, { '#status': 'status' });
        }
        await startLifecycle({ taskId, eventId, deadline: updates.deadline }, { reset: true });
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
          `Task "${task.title}" was cancelled`, { taskId, actorId: userId });
      }
      return ok({ message: 'Task cancelled' });
    }

    // POST /tasks/:taskId/claim — atomic claim with conditional write
    if (method === 'POST' && path === `/tasks/${taskId}/claim`) {
      await requireApproved(eventId, userId);
      if (task.claimedBy?.includes(userId)) return err('You already claimed this task');
      if (task.status === STATUS.CANCELLED) return err('This task was cancelled');
      if ([STATUS.DONE, STATUS.APPROVED, 'needs_fixing'].includes(task.status)) return err('Task is already done');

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
            // an open help request stays visible until every new spot is filled
            ':s': task.status === STATUS.HELP_REQUESTED && (task.claimedCount || 0) + 1 < task.peopleNeeded
              ? STATUS.HELP_REQUESTED : STATUS.CLAIMED,
            ':now': new Date().toISOString(),
            ':o1': STATUS.OPEN, ':o2': STATUS.CLAIMED, ':o3': STATUS.HELP_REQUESTED, ':o4': 'escalated',
          },
          { '#status': 'status' },
          // atomic lock — only succeeds while spots remain and the task is still live
          'claimedCount < :max AND #status IN (:o1, :o2, :o3, :o4)'
        );
      } catch (e) {
        if (e.name === 'ConditionalCheckFailedException') {
          return err('No spots left — just taken', 409);
        }
        throw e;
      }

      // Filling the last spot resolves an open help request
      if (task.status === STATUS.HELP_REQUESTED && (task.claimedCount || 0) + 1 >= task.peopleNeeded) {
        await db.update(process.env.TASKS_TABLE, { taskId }, 'SET helpRequest.fulfilledAt = :f',
          { ':f': new Date().toISOString() }, {}).catch(() => {});
      }

      // Notify task poster
      const user = await db.get(process.env.USERS_TABLE, { userId });
      await storeNotification(task.createdBy, eventId, 'TASK_CLAIMED',
        `${user.Item?.name || 'Someone'} is on "${task.title}"`, { taskId, claimerId: userId, actorId: userId });

      return ok({ message: 'Task claimed successfully' });
    }

    // POST /tasks/:taskId/release
    if (method === 'POST' && path === `/tasks/${taskId}/release`) {
      await requireApproved(eventId, userId);
      if (!task.claimedBy?.includes(userId)) return err('You have not claimed this task');
      if (task.status === STATUS.CANCELLED) return err('This task was cancelled');
      if ([STATUS.DONE, STATUS.APPROVED, 'needs_fixing'].includes(task.status)) return err('This task is already finished');

      const r = await releaseClaim(taskId, userId, task);
      if (!r.released) return err(r.reason === 'gone' ? 'Task not found' : 'You have not claimed this task', r.reason === 'gone' ? 404 : 400);

      await storeNotification(task.createdBy, eventId, 'TASK_RELEASED',
        `A spot opened on "${task.title}"`, { taskId, actorId: userId });

      return ok({ message: 'You have been removed from this task. The spot is now open.' });
    }

    // POST /tasks/:taskId/request-help
    if (method === 'POST' && path === `/tasks/${taskId}/request-help`) {
      await requireApproved(eventId, userId);
      if (!task.claimedBy?.includes(userId)) return err('Only people on this task can request help');
      const body = JSON.parse(event.body || '{}');
      const { reason } = body;
      const additionalPeople = Math.min(20, Math.max(1, parseInt(body.additionalPeople, 10) || 1));
      if (![STATUS.CLAIMED, STATUS.HELP_REQUESTED, 'escalated'].includes(task.status)) return err('Help can only be requested on a task in progress');

      const newPeopleNeeded = task.peopleNeeded + additionalPeople;
      await db.update(process.env.TASKS_TABLE, { taskId },
        'SET peopleNeeded = :pn, #status = :s, helpRequest = :hr, updatedAt = :now',
        {
          ':pn': newPeopleNeeded,
          ':s': STATUS.HELP_REQUESTED,
          ':hr': { requestedBy: userId, reason: reason || '', additionalPeople, requestedAt: new Date().toISOString() },
          ':now': new Date().toISOString(),
        },
        { '#status': 'status' }
      );

      const requester = await db.get(process.env.USERS_TABLE, { userId });
      await storeNotification(task.createdBy, eventId, 'HELP_REQUESTED',
        `${requester.Item?.name || 'Someone'} needs ${additionalPeople} more on "${task.title}"${reason ? `: ${reason}` : ''}`,
        { taskId, actorId: userId });

      return ok({ message: 'Help requested. Task is back in Needs People.', peopleNeeded: newPeopleNeeded });
    }

    // POST /tasks/:taskId/done — mark task done
    if (method === 'POST' && path === `/tasks/${taskId}/done`) {
      await requireApproved(eventId, userId);
      if (!task.claimedBy?.includes(userId)) return err('Only people on this task can mark it done');
      if (task.status === STATUS.CANCELLED) return err('This task was cancelled');
      if ([STATUS.APPROVED, 'needs_fixing'].includes(task.status)) return err('This task has already been reviewed');
      const body = JSON.parse(event.body || '{}');
      const { note, voiceNoteUrl, photoUrl, fileUrl } = body;
      // The proof the poster asked for
      if (task.proofType === 'photo' && !photoUrl) return err('This task needs a photo as proof');
      if (task.proofType === 'voice' && !voiceNoteUrl) return err('This task needs a voice note as proof');
      if (task.proofType === 'note' && !String(note || '').trim() && !String(body.transcript || '').trim()) return err('This task needs a short note about what you did');
      const voiceGender = ['male', 'female'].includes(body.voiceGender) ? body.voiceGender : null;
      const transcript = body.transcript ? String(body.transcript).slice(0, 2000) : null;
      if (voiceGender) await rememberVoice(userId, voiceGender);

      await db.update(process.env.TASKS_TABLE, { taskId },
        // A new proof photo is face-checked afresh (media service), so clear an old flag
        'SET #status = :s, proof = :p, doneAt = :da, doneBy = :db, updatedAt = :now, photoFlagged = :pf REMOVE flaggedKey',
        {
          ':s': STATUS.DONE,
          ':p': {
            note: note || '',
            voiceNoteUrl: voiceNoteUrl || null,
            photoUrl: photoUrl || null,
            fileUrl: fileUrl || null,
            transcript,
            voiceGender,
          },
          ':da': new Date().toISOString(),
          ':db': userId,
          ':pf': false,
          ':now': new Date().toISOString(),
        },
        { '#status': 'status' }
      );

      await storeNotification(task.createdBy, eventId, 'TASK_DONE',
        `"${task.title}" has been marked done — please review`, { taskId, doneBy: userId, actorId: userId });

      return ok({ message: 'Task marked as done. Waiting for review.' });
    }

    // POST /tasks/:taskId/comments
    const commentPostMatch = path.match(/^\/tasks\/([^/]+)\/comments$/);
    if (method === 'POST' && commentPostMatch) {
      await requireApproved(eventId, userId);
      const body = JSON.parse(event.body || '{}');
      const text = cleanText(body.text, 2000);
      const attachments = cleanAttachments(body.attachments);
      const voiceGender = voiceGenderOf(attachments);
      if (voiceGender) await rememberVoice(userId, voiceGender);
      if (!text && !attachments.length) return err('text or an attachment is required');

      const user = await db.get(process.env.USERS_TABLE, { userId });
      const comment = {
        commentId: uuidv4(),
        userId, userName: user.Item?.name || 'Unknown',
        text, attachments, lang: detectLanguage(text, user.Item?.preferredLanguage),
        ...(voiceGender ? { voiceGender } : {}),
        createdAt: new Date().toISOString(),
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
          `${comment.userName} on "${task.title}": ${text ? `"${text.slice(0, 60)}"` : 'shared an attachment'}`, { taskId, actorId: userId });
      }

      return ok(comment, 201);
    }

    // PUT /tasks/:taskId/comments/:commentId — edit your own comment (admins too)
    const commentEditMatch = path.match(/^\/tasks\/([^/]+)\/comments\/([^/]+)$/);
    if (method === 'PUT' && commentEditMatch) {
      await requireApproved(eventId, userId);
      const commentId = commentEditMatch[2];
      const body = JSON.parse(event.body || '{}');
      const newText = cleanText(body.text, 2000);
      if (!newText) return err('text is required');

      const comments = (task.comments || []).map((c) => {
        // Only the author rewrites their words; admins can delete, not edit
        if (c.commentId === commentId && c.userId === userId) {
          return {
            ...c, text: newText, translations: {},
            editedAt: new Date().toISOString(),
            editedBy: userId,
          };
        }
        return c;
      });
      const target = (task.comments || []).find((c) => c.commentId === commentId);
      if (!target) return err('Comment not found', 404);
      if (target.userId !== userId) return err('Only the author can edit a comment (admins can delete it)', 403);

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
      const user = await db.get(process.env.USERS_TABLE, { userId });
      return ok(await localizeComments(task, user.Item?.preferredLanguage || 'en'));
    }

    return err('Not found', 404);
  } catch (e) {
    if (e.message === 'Forbidden') return err('Forbidden', 403);
    if (e.message === 'Waiting for approval') return err('Waiting for approval', 403);
    console.error(e);
    return err('Internal server error', 500);
  }
};

// Reads answer quickly; strings not yet translated are filled in the background
exports.handler = withDeferredTranslations(handle);
