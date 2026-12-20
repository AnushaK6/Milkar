const { v4: uuidv4 } = require('uuid');
const { db, ddb, ok, err, getUserId, storeNotification, sendEmail, runBudgeted, escapeHtml, emailLayout, validateEmail, cleanText, isIsoDate, APP_URL } = require('/opt/nodejs/utils');
const { BatchWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { S3Client, ListObjectsV2Command, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
const { listEventTasks, listEventMembers, listEventExpenses } = require('/opt/nodejs/summary');
const { wrapUpMember, settleReminders } = require('/opt/nodejs/wrapup');
const { pickSuccessor, transferOwnership } = require('/opt/nodejs/ownership');
const { releaseClaim } = require('/opt/nodejs/claims');
const { eventExpiry, restampExpiry } = require('/opt/nodejs/expiry');
const { SFNClient, StartExecutionCommand } = require('@aws-sdk/client-sfn');
const sfn = new SFNClient({ region: process.env.REGION });
const s3 = new S3Client({ region: process.env.REGION });

const ROLES = { CREATOR: 'creator', ADMIN: 'admin', MEMBER: 'member' };

// Membership states: approved (a real member), pending (asked to join),
// invited (an admin invited them; waiting for their yes), removed / left
// (kept so their tasks, comments and expenses still show who did them).
// Only 'approved' ever counts as a member.
const getRole = async (eventId, userId) => {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
  return m.Item?.status === 'approved' ? m.Item.role : null;
};
const INACTIVE = new Set(['removed', 'left']);

// What someone who isn't (yet) a member may see about an event
const preview = (ev, m) => ({
  eventId: ev.eventId, name: ev.name, date: ev.date, startDate: ev.startDate, endDate: ev.endDate,
  place: ev.place, description: ev.description, theme: ev.theme, status: ev.status,
  role: m?.role || null, memberStatus: m?.status || null,
  invitedBy: m?.invitedBy, invitedByName: m?.invitedByName, invitedAt: m?.invitedAt, preview: true,
});

const listMembers = async (eventId) => (await db.query({
  TableName: process.env.MEMBERS_TABLE,
  KeyConditionExpression: 'eventId = :eid',
  ExpressionAttributeValues: { ':eid': eventId },
})).Items || [];

const notifyAdmins = async (eventId, type, message, metadata = {}) => {
  for (const m of await listMembers(eventId)) {
    if (m.status === 'approved' && [ROLES.CREATOR, ROLES.ADMIN].includes(m.role)) {
      await storeNotification(m.userId, eventId, type, message, { eventId, ...metadata });
    }
  }
};

const findUserByEmail = async (email) => {
  const r = await db.scanAll({
    TableName: process.env.USERS_TABLE,
    FilterExpression: 'email = :e',
    ExpressionAttributeValues: { ':e': email },
  }).catch(() => ({ Items: [] }));
  return (r.Items || [])[0] || null;
};

const fmtDates = (ev) => {
  const f = (d) => { try { return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return d; } };
  const a = ev.startDate || ev.date; const b = ev.endDate || ev.date;
  return a && b && a !== b ? `${f(a)} – ${f(b)}` : a ? f(a) : '';
};

// Release a departing member's open claims so the spots reopen. Finished work
// (done / approved) stays credited to them.
const releaseClaims = async (eventId, leaverId, actorId) => {
  const tasks = (await db.query({
    TableName: process.env.TASKS_TABLE, IndexName: 'eventId-index',
    KeyConditionExpression: 'eventId = :eid', ExpressionAttributeValues: { ':eid': eventId },
  }).catch(() => ({ Items: [] }))).Items || [];
  let released = 0;
  for (const t of tasks) {
    if (!t.claimedBy?.includes(leaverId) || !['claimed', 'help_requested', 'escalated'].includes(t.status)) continue;
    if (!(await releaseClaim(t.taskId, leaverId, t)).released) continue;
    await storeNotification(t.createdBy, eventId, 'TASK_RELEASED',
      `A spot opened on "${t.title}" — the person who had it is no longer in the event`, { taskId: t.taskId, actorId });
    released += 1;
  }
  return released;
};

const getMember = async (eventId, userId) => {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
  return m.Item || null;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const effectiveEndDate = (item) => item.endDate || item.date;

// ─── Deleting an event ──────────────────────────────────────────────────────
// Removes everything that belongs to it: tasks (with their comments), money
// records, announcements and event notifications, member rows, the event, and
// its files in S3. Running task workflows stop by themselves (the task is gone).
const batchDelete = async (TableName, keys) => {
  for (let i = 0; i < keys.length; i += 25) {
    let RequestItems = { [TableName]: keys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } })) };
    for (let attempt = 0; attempt < 5 && RequestItems[TableName]?.length; attempt++) {
      const r = await ddb.send(new BatchWriteCommand({ RequestItems }));
      RequestItems = r.UnprocessedItems || {};
      if (RequestItems[TableName]?.length) await new Promise((res) => setTimeout(res, 200 * 2 ** attempt));
    }
  }
};

const eventUpdates = async (eventId) => {
  try {
    const Items = []; let ExclusiveStartKey;
    do {
      const r = await db.query({
        TableName: process.env.UPDATES_TABLE, IndexName: 'eventId-createdAt-index',
        KeyConditionExpression: 'eventId = :eid', ExpressionAttributeValues: { ':eid': eventId },
        ProjectionExpression: 'updateId', ExclusiveStartKey,
      });
      Items.push(...(r.Items || [])); ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return Items;
  } catch (e) {
    console.warn('eventId-createdAt-index unavailable, scanning', e.name);
    return (await db.scanAll({
      TableName: process.env.UPDATES_TABLE, FilterExpression: 'eventId = :eid',
      ExpressionAttributeValues: { ':eid': eventId }, ProjectionExpression: 'updateId',
    })).Items || [];
  }
};

const deleteEventFiles = async (eventId) => {
  let ContinuationToken; let removed = 0;
  do {
    const r = await s3.send(new ListObjectsV2Command({
      Bucket: process.env.MEDIA_BUCKET, Prefix: `events/${eventId}/`, ContinuationToken,
    }));
    const Objects = (r.Contents || []).map((o) => ({ Key: o.Key }));
    if (Objects.length) {
      await s3.send(new DeleteObjectsCommand({ Bucket: process.env.MEDIA_BUCKET, Delete: { Objects, Quiet: true } }));
      removed += Objects.length;
    }
    ContinuationToken = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (ContinuationToken);
  return removed;
};

// Every task of the event, cancelled ones included, across result pages
const allEventTaskIds = async (eventId) => {
  const Items = []; let ExclusiveStartKey;
  do {
    const r = await db.query({
      TableName: process.env.TASKS_TABLE, IndexName: 'eventId-index',
      KeyConditionExpression: 'eventId = :eid', ExpressionAttributeValues: { ':eid': eventId },
      ProjectionExpression: 'taskId', ExclusiveStartKey,
    });
    Items.push(...(r.Items || [])); ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return Items;
};

const purgeEvent = async (eventId) => {
  const [tasks, members, expenses, updates] = await Promise.all([
    allEventTaskIds(eventId), listEventMembers(eventId), listEventExpenses(eventId), eventUpdates(eventId),
  ]);
  const allMembers = await listMembers(eventId); // every row, not just approved ones
  await batchDelete(process.env.TASKS_TABLE, tasks.map((t) => ({ taskId: t.taskId })));
  await batchDelete(process.env.EXPENSES_TABLE, expenses.map((e) => ({ expenseId: e.expenseId })));
  await batchDelete(process.env.UPDATES_TABLE, updates.map((u) => ({ updateId: u.updateId })));
  await batchDelete(process.env.MEMBERS_TABLE, allMembers.map((m) => ({ eventId, userId: m.userId })));
  await db.delete(process.env.EVENTS_TABLE, { eventId });
  const files = await deleteEventFiles(eventId).catch((e) => { console.warn('S3 cleanup failed', e.message); return 0; });
  return { tasks: tasks.length, expenses: expenses.length, updates: updates.length, members: members.length, files };
};

const assertRole = async (eventId, userId, ...allowed) => {
  const role = await getRole(eventId, userId);
  if (!role || !allowed.includes(role)) throw new Error('Forbidden');
  return role;
};

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const params = event.pathParameters || {};

  try {
    // POST /events — create event (dates are metadata: a single date or a range)
    if (method === 'POST' && path === '/events') {
      const body = JSON.parse(event.body || '{}');
      const name = cleanText(body.name, 80);
      const place = cleanText(body.place, 120);
      const description = cleanText(body.description, 1000);
      const theme = typeof body.theme === 'string' ? body.theme.slice(0, 24) : 'celebration';
      const start = body.startDate || body.date;
      const endDate = body.endDate;
      if (name.length < 2) return err('Give the event a name (at least 2 characters)');
      if (!isIsoDate(start)) return err('A valid start date is required');
      if (endDate && !isIsoDate(endDate)) return err('End date is not a valid date');
      if (endDate && endDate.slice(0, 10) < start.slice(0, 10)) return err('End date cannot be before the start date');
      // Optional money budget for the whole event (₹); expenses are checked against it
      const hasBudget = body.budget !== undefined && body.budget !== null && body.budget !== '';
      if (hasBudget && !(Number(body.budget) > 0 && Number(body.budget) <= 1e8)) return err('Budget must be an amount more than 0');
      const budget = hasBudget ? Math.round(Number(body.budget)) : null;

      const eventId = uuidv4();
      const inviteCode = Math.random().toString(36).substring(2, 8).toUpperCase();

      const newEvent = {
        eventId, name,
        date: endDate || start, // legacy single-date field = event end (used for expiry)
        startDate: start,
        endDate: endDate || start,
        place: place || '', description: description || '', theme, budget,
        inviteCode, invitedEmails: [], status: 'active', createdBy: userId,
        createdAt: new Date().toISOString(),
      };
      newEvent.ttl = eventExpiry(newEvent); // expires ~6 months after the event
      await db.put(process.env.EVENTS_TABLE, newEvent);

      // Creator is auto-approved
      await db.put(process.env.MEMBERS_TABLE, {
        eventId, userId, role: ROLES.CREATOR, status: 'approved',
        joinedAt: new Date().toISOString(), ttl: newEvent.ttl,
      });

      return ok({ ...newEvent, role: ROLES.CREATOR }, 201);
    }

    // GET /events — list events the user is part of
    if (method === 'GET' && path === '/events') {
      const memberships = await db.query({
        TableName: process.env.MEMBERS_TABLE,
        IndexName: 'userId-index',
        KeyConditionExpression: 'userId = :uid',
        ExpressionAttributeValues: { ':uid': userId },
      });

      const events = await Promise.all(
        (memberships.Items || []).filter((m) => !INACTIVE.has(m.status)).map(async (m) => {
          const e = await db.get(process.env.EVENTS_TABLE, { eventId: m.eventId });
          if (!e.Item) return null;
          if (m.status !== 'approved') return preview(e.Item, m);
          return { ...e.Item, role: m.role, memberStatus: m.status };
        })
      );
      return ok(events.filter(Boolean));
    }

    // GET /events/join/:inviteCode — look up event by invite code
    const joinMatch = path.match(/^\/events\/join\/([A-Z0-9]+)$/);
    if (method === 'GET' && joinMatch) {
      const inviteCode = joinMatch[1];
      const result = await db.scanAll({
        TableName: process.env.EVENTS_TABLE,
        FilterExpression: 'inviteCode = :code',
        ExpressionAttributeValues: { ':code': inviteCode },
      });
      if (!result.Items?.length) return err('Invalid invite code', 404);
      const ev = result.Items[0];
      const mine = await db.get(process.env.MEMBERS_TABLE, { eventId: ev.eventId, userId });
      return ok({
        eventId: ev.eventId, name: ev.name, date: ev.date, place: ev.place,
        startDate: ev.startDate, endDate: ev.endDate, description: ev.description,
        status: ev.status, memberStatus: mine.Item?.status || null, role: mine.Item?.role || null,
      });
    }

    const eventId = params.eventId;
    if (!eventId) return err('eventId required');

    // Ended events are read-only, except deleting the event and ending (no-op)
    const isEndRoute = path === `/events/${eventId}/end`;
    const isDeleteEvent = method === 'DELETE' && path === `/events/${eventId}`;
    if (method !== 'GET' && !isEndRoute && !isDeleteEvent) {
      const evStatus = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (evStatus.Item?.status === 'ended') return err("This event has ended — it's read-only now", 403);
    }

    // GET /events/:eventId
    if (method === 'GET' && path === `/events/${eventId}`) {
      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (!ev.Item) return err('Event not found', 404);
      const membership = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
      if (!membership.Item) return err('Not a member', 403);
      if (INACTIVE.has(membership.Item.status)) return err("You're no longer part of this event", 403);
      // Pending requests and open invites only get the public preview —
      // no tasks, people, money or invite code until they're in.
      if (membership.Item.status !== 'approved') return ok(preview(ev.Item, membership.Item));
      return ok({ ...ev.Item, role: membership.Item.role, memberStatus: membership.Item.status });
    }

    // PUT /events/:eventId — update event
    if (method === 'PUT') {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const body = JSON.parse(event.body || '{}');
      const allowed = ['name', 'date', 'startDate', 'endDate', 'place', 'description', 'budget', 'theme'];
      const updates = {};
      for (const k of allowed) if (body[k] !== undefined) updates[k] = body[k];
      if (updates.name !== undefined) { updates.name = cleanText(updates.name, 80); if (updates.name.length < 2) return err('Give the event a name (at least 2 characters)'); }
      if (updates.place !== undefined) updates.place = cleanText(updates.place, 120);
      if (updates.description !== undefined) updates.description = cleanText(updates.description, 1000);
      for (const k of ['date', 'startDate', 'endDate']) if (updates[k] !== undefined && updates[k] !== '' && !isIsoDate(updates[k])) return err(`${k} is not a valid date`);
      if (updates.startDate || updates.endDate) {
        const cur = (await db.get(process.env.EVENTS_TABLE, { eventId })).Item || {};
        const st = (updates.startDate || cur.startDate || '').slice(0, 10); const en = (updates.endDate || cur.endDate || '').slice(0, 10);
        if (st && en && en < st) return err('End date cannot be before the start date');
      }
      if (updates.budget !== undefined && updates.budget !== '' && updates.budget !== null && !(Number(updates.budget) >= 0 && Number(updates.budget) <= 1e8)) return err('Budget must be a positive amount');
      if (updates.theme !== undefined) updates.theme = String(updates.theme).slice(0, 24);
      if (updates.budget !== undefined) updates.budget = updates.budget === '' || updates.budget === null ? null : Math.max(0, Number(updates.budget) || 0);
      // keep the legacy expiry-oriented date field aligned with the range end
      if (updates.endDate || updates.startDate) {
        updates.date = updates.endDate || updates.startDate ||
          (await db.get(process.env.EVENTS_TABLE, { eventId })).Item?.endDate || '';
      }
      updates.updatedAt = new Date().toISOString();

      const setExpr = Object.keys(updates).map((k) => `#${k} = :${k}`).join(', ');
      const result = await db.update(
        process.env.EVENTS_TABLE, { eventId },
        `SET ${setExpr}`,
        Object.fromEntries(Object.entries(updates).map(([k, v]) => [`:${k}`, v])),
        Object.fromEntries(Object.keys(updates).map((k) => [`#${k}`, k]))
      );
      // New dates move the expiry of everything in the event with them
      const ttl = eventExpiry(result.Attributes);
      if (ttl !== result.Attributes.ttl) {
        await restampExpiry(eventId, ttl);
        result.Attributes.ttl = ttl;
      }
      return ok(result.Attributes);
    }

    // DELETE /events/:eventId — only the creator. Deletes the event and all
    // of its data and files, then tells the other members.
    if (method === 'DELETE' && path === `/events/${eventId}`) {
      await assertRole(eventId, userId, ROLES.CREATOR);
      const ev = (await db.get(process.env.EVENTS_TABLE, { eventId })).Item;
      if (!ev) return err('Event not found', 404);
      const body = JSON.parse(event.body || '{}');
      if (String(body.confirmName || '').trim().toLowerCase() !== String(ev.name || '').trim().toLowerCase()) {
        return err('Type the event name to confirm');
      }
      const others = (await listMembers(eventId)).filter((m) => m.status === 'approved' && m.userId !== userId);
      const me = (await db.get(process.env.USERS_TABLE, { userId })).Item;
      const removed = await purgeEvent(eventId);
      // After the purge, so the notice isn't deleted with the event's updates
      for (const m of others) {
        await storeNotification(m.userId, eventId, 'EVENT_DELETED',
          `"${ev.name}" was deleted by ${me?.name || 'its organiser'}. Its tasks, money records and files are gone.`,
          { eventName: ev.name, actorId: userId });
      }
      return ok({ message: 'Event deleted', removed });
    }

    // POST /events/:eventId/end — creator only. Ends the event, writes each
    // member's thank-you note from their real record, and reminds anyone with
    // unsettled expenses.
    if (method === 'POST' && path === `/events/${eventId}/end`) {
      await assertRole(eventId, userId, ROLES.CREATOR);
      const evItem = (await db.get(process.env.EVENTS_TABLE, { eventId })).Item;
      if (!evItem) return err('Event not found', 404);
      if (evItem.status === 'ended') return err('Event has already ended');
      const endedAt = new Date().toISOString();

      await db.update(
        process.env.EVENTS_TABLE, { eventId },
        'SET #status = :s, #endedAt = :e, endedBy = :b',
        { ':s': 'ended', ':e': endedAt, ':b': userId },
        { '#status': 'status', '#endedAt': 'endedAt' }
      );

      const event = { ...evItem, status: 'ended', endedAt };

      // Preferred: the milkar-event-wrapup Step Functions workflow writes each
      // member's note in parallel with per-member retries, so ending a big event
      // returns at once. If it can't start, do the same work inline.
      if (process.env.WRAPUP_STATE_MACHINE_ARN) {
        try {
          await sfn.send(new StartExecutionCommand({
            stateMachineArn: process.env.WRAPUP_STATE_MACHINE_ARN,
            name: `wrapup-${eventId}-${Date.now()}`.slice(0, 80),
            input: JSON.stringify({ eventId }),
          }));
          return ok({ message: 'Event ended', endedAt, wrapUp: 'workflow' });
        } catch (e) {
          console.warn('Wrap-up workflow did not start; running inline', e.name, e.message);
        }
      }

      await restampExpiry(eventId, eventExpiry(event)).catch((e) => console.warn('expiry restamp failed', e.message));
      const [tasks, members, expenses] = await Promise.all([
        listEventTasks(eventId), listEventMembers(eventId), listEventExpenses(eventId),
      ]);
      let notesWritten = 0;
      await runBudgeted(members.map((m) => async () => {
        await wrapUpMember(eventId, m.userId, { event, tasks });
        notesWritten += 1;
      }), { concurrency: 5, budgetMs: 20000 });
      await settleReminders(eventId, { event, members, expenses });

      return ok({ message: 'Event ended', endedAt, notesWritten, members: members.length });
    }

    // POST /events/:eventId/invite/check — before sending: is this a real
    // address, and does the person already have a Milkar account?
    if (method === 'POST' && path === `/events/${eventId}/invite/check`) {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const body = JSON.parse(event.body || '{}');
      const v = await validateEmail(body.email);
      if (!v.ok) return ok({ email: v.email, valid: false, reason: v.reason, source: v.source });
      const target = await findUserByEmail(v.email);
      const m = target ? (await db.get(process.env.MEMBERS_TABLE, { eventId, userId: target.userId })).Item : null;
      return ok({
        email: v.email, valid: true, warning: v.warning, source: v.source,
        hasAccount: !!target, name: target?.name || null,
        memberStatus: m && !INACTIVE.has(m.status) ? m.status : null,
      });
    }

    // POST /events/:eventId/invite — invite people by email.
    // People with an account get an invite they can accept or decline (in the
    // app and by email) — nobody is added without saying yes. People without
    // an account get an email with the join link; signing up and joining with
    // that link lets them straight in.
    const inviteMatch = path.match(/^\/events\/([^/]+)\/invite$/);
    if (method === 'POST' && inviteMatch) {
      const myRole = await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (!ev.Item) return err('Event not found', 404);

      const body = JSON.parse(event.body || '{}');
      const raw = body.emails || body.email || [];
      const emails = [...new Set(
        (Array.isArray(raw) ? raw : String(raw).split(/[\s,;]+/))
          .map((e) => String(e).trim().toLowerCase()).filter(Boolean)
      )].slice(0, 25);
      if (!emails.length) return err('Provide at least one email');

      const inviter = (await db.get(process.env.USERS_TABLE, { userId })).Item || {};
      const inviterName = inviter.name || 'An organiser';
      const evName = escapeHtml(ev.Item.name);
      const when = fmtDates(ev.Item);
      const detail = [when, ev.Item.place].filter(Boolean).map(escapeHtml).join(' · ');
      const now = new Date().toISOString();
      const results = [];
      const newlyInvited = [];

      for (const email of emails) {
        const v = await validateEmail(email);
        if (!v.ok) { results.push({ email, status: 'invalid', reason: v.reason }); continue; }
        const target = await findUserByEmail(email);

        if (target) {
          if (target.userId === userId) { results.push({ email, status: 'self', hasAccount: true, reason: "That's you" }); continue; }
          const existing = (await db.get(process.env.MEMBERS_TABLE, { eventId, userId: target.userId })).Item;
          if (existing?.status === 'approved') { results.push({ email, status: 'already_member', hasAccount: true, name: target.name }); continue; }
          if (existing?.status === 'pending') {
            // They already asked to join — the invite is the admin's yes.
            await db.update(process.env.MEMBERS_TABLE, { eventId, userId: target.userId },
              'SET #status = :s, approvedAt = :a, approvedBy = :b, joinedAt = :a',
              { ':s': 'approved', ':a': now, ':b': userId }, { '#status': 'status' });
            await storeNotification(target.userId, eventId, 'JOIN_APPROVED',
              `You're in! Your request to join "${ev.Item.name}" was approved.`, { eventId, actorId: userId });
            results.push({ email, status: 'approved', hasAccount: true, name: target.name });
            continue;
          }
          if (existing?.status === 'invited') { results.push({ email, status: 'invited', hasAccount: true, name: target.name, repeat: true }); continue; }

          await db.put(process.env.MEMBERS_TABLE, {
            ...(existing || {}), // a removed/left row keeps its history fields
            eventId, userId: target.userId, email,
            role: ROLES.MEMBER, status: 'invited',
            invitedAt: now, invitedBy: userId, invitedByName: inviterName,
            ttl: eventExpiry(ev.Item),
          });
          await storeNotification(target.userId, eventId, 'EVENT_INVITE',
            `${inviterName} invited you to "${ev.Item.name}". Accept to join.`, { eventId, actorId: userId, invite: true });
          let mail = { delivered: false, reason: 'email notifications off' };
          if (target.notifPrefs?.emailEnabled !== false) {
            mail = await sendEmail(email, `${inviterName} invited you to ${ev.Item.name}`,
              emailLayout({
                heading: `You're invited to ${evName}`,
                lines: [
                  `Hi ${escapeHtml(target.name || 'there')},`,
                  `<strong>${escapeHtml(inviterName)}</strong> has invited you to help with <strong>${evName}</strong> on Milkar.`,
                  detail ? `📅 ${detail}` : '',
                  'Open Milkar to accept or decline — you only join if you say yes.',
                ].filter(Boolean),
                cta: { label: 'See the invite', url: `${APP_URL()}/#/` },
              }), { replyTo: inviter.email });
          }
          results.push({ email, status: 'invited', hasAccount: true, name: target.name, emailed: mail.delivered, reason: mail.reason || null });
          continue;
        }

        // No account yet — email them the join link
        newlyInvited.push(email);
        const link = `${APP_URL()}/#/join/${ev.Item.inviteCode}`;
        const mail = await sendEmail(email, `${inviterName} invited you to ${ev.Item.name} on Milkar`,
          emailLayout({
            heading: `Join ${evName} on Milkar`,
            lines: [
              `<strong>${escapeHtml(inviterName)}</strong> is organising <strong>${evName}</strong> and would love your help.`,
              detail ? `📅 ${detail}` : '',
              'Milkar is a free app for sharing out the jobs — pick a task, post updates, and keep track of who spent what.',
              `Create a free account with this email, then open the link below (or tap “Join event” and enter code <strong style="letter-spacing:2px">${escapeHtml(ev.Item.inviteCode)}</strong>).`,
            ].filter(Boolean),
            cta: { label: 'Join the event', url: link },
          }), { replyTo: inviter.email });
        results.push({ email, status: mail.delivered ? 'emailed' : 'failed', hasAccount: false, warning: v.warning || null, reason: mail.reason || null });
      }

      // Remember the addresses: whoever signs up with one of them and joins
      // with the link is let straight in.
      const merged = [...new Set([...(ev.Item.invitedEmails || []), ...newlyInvited,
        ...results.filter((r) => r.status === 'invited').map((r) => r.email)])];
      await db.update(process.env.EVENTS_TABLE, { eventId }, 'SET invitedEmails = :i', { ':i': merged }, {});

      return ok({
        results, invitedEmails: merged, role: myRole,
        // legacy shape for older clients
        delivery: results.filter((r) => r.hasAccount === false).map((r) => ({ email: r.email, delivered: r.status === 'emailed', reason: r.reason })),
        message: `${results.filter((r) => ['invited', 'emailed', 'approved'].includes(r.status)).length} invite(s) sent`,
      }, 201);
    }

    // DELETE /events/:eventId/invite — revoke / undo an invite. Removes the
    // remembered address and any invite still waiting for an answer; never
    // touches someone who has already accepted.
    if (method === 'DELETE' && inviteMatch) {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const body = JSON.parse(event.body || '{}');
      const email = String(body.email || '').trim().toLowerCase();
      if (!EMAIL_RE.test(email)) return err('A valid email is required');

      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (!ev.Item) return err('Event not found', 404);

      const remaining = (ev.Item.invitedEmails || []).filter((e) => String(e).toLowerCase() !== email);
      await db.update(process.env.EVENTS_TABLE, { eventId }, 'SET invitedEmails = :i', { ':i': remaining }, {});

      let withdrawn = 0;
      for (const m of await listMembers(eventId)) {
        if ((m.email || '').toLowerCase() === email && m.status === 'invited') {
          if (m.leftAt || m.removedAt) {
            await db.update(process.env.MEMBERS_TABLE, { eventId, userId: m.userId },
              'SET #status = :s REMOVE invitedAt, invitedBy, invitedByName',
              { ':s': m.removedAt ? 'removed' : 'left' }, { '#status': 'status' });
          } else {
            await db.delete(process.env.MEMBERS_TABLE, { eventId, userId: m.userId });
          }
          withdrawn += 1;
        }
      }
      return ok({ invitedEmails: remaining, revoked: email, withdrawn, message: 'Invite withdrawn' });
    }

    // POST /events/:eventId/invite/accept | /decline — the invited person answers
    const answerMatch = path.match(/^\/events\/([^/]+)\/invite\/(accept|decline)$/);
    if (method === 'POST' && answerMatch) {
      const mine = (await db.get(process.env.MEMBERS_TABLE, { eventId, userId })).Item;
      if (!mine || mine.status !== 'invited') return err('No open invite for this event', 404);
      const ev = (await db.get(process.env.EVENTS_TABLE, { eventId })).Item;
      if (!ev) return err('Event not found', 404);
      const me = (await db.get(process.env.USERS_TABLE, { userId })).Item || {};
      const myName = me.name || 'Someone';
      const now = new Date().toISOString();

      if (answerMatch[2] === 'accept') {
        await db.update(process.env.MEMBERS_TABLE, { eventId, userId },
          'SET #status = :s, joinedAt = :j REMOVE leftAt, removedAt, removedBy',
          { ':s': 'approved', ':j': now }, { '#status': 'status' });
        await notifyAdmins(eventId, 'INVITE_ACCEPTED', `${myName} accepted the invite to "${ev.name}"`, { actorId: userId });
        return ok({ message: 'Welcome aboard!', status: 'approved', role: mine.role });
      }

      if (mine.leftAt || mine.removedAt) {
        await db.update(process.env.MEMBERS_TABLE, { eventId, userId },
          'SET #status = :s REMOVE invitedAt, invitedBy, invitedByName',
          { ':s': mine.removedAt ? 'removed' : 'left' }, { '#status': 'status' });
      } else {
        await db.delete(process.env.MEMBERS_TABLE, { eventId, userId });
      }
      if (mine.invitedBy) {
        await storeNotification(mine.invitedBy, eventId, 'INVITE_DECLINED',
          `${myName} declined the invite to "${ev.name}"`, { eventId, actorId: userId });
      }
      return ok({ message: 'Invite declined', status: null });
    }

    // POST /events/:eventId/join — invite-code join; pre-invited emails are auto-approved
    if (method === 'POST' && path === `/events/${eventId}/join`) {
      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (!ev.Item) return err('Event not found', 404);

      if (ev.Item.status === 'ended') return err('This event has ended');
      const existing = (await db.get(process.env.MEMBERS_TABLE, { eventId, userId })).Item;
      if (existing?.status === 'approved') return ok({ message: 'Already a member', status: 'approved', role: existing.role });
      if (existing?.status === 'pending') return ok({ message: 'Pending approval', status: 'pending' });

      const user = await db.get(process.env.USERS_TABLE, { userId });
      const userName = user.Item?.name || 'Someone';
      const email = (user.Item?.email || '').toLowerCase();
      const now = new Date().toISOString();

      // Joining with the link after being invited = accepting the invite
      if (existing?.status === 'invited') {
        await db.update(process.env.MEMBERS_TABLE, { eventId, userId },
          'SET #status = :s, joinedAt = :j REMOVE leftAt, removedAt, removedBy',
          { ':s': 'approved', ':j': now }, { '#status': 'status' });
        await notifyAdmins(eventId, 'INVITE_ACCEPTED', `${userName} accepted the invite to "${ev.Item.name}"`, { actorId: userId });
        return ok({ message: 'Invite accepted', status: 'approved', role: existing.role });
      }

      const invited = (ev.Item.invitedEmails || []).map((e) => String(e).toLowerCase());
      // Someone removed by an admin always goes back through approval
      if (!existing && email && invited.includes(email)) {
        await db.put(process.env.MEMBERS_TABLE, {
          eventId, userId, email, role: ROLES.MEMBER, status: 'approved', joinedAt: now, ttl: eventExpiry(ev.Item),
        });
        await storeNotification(userId, eventId, 'JOIN_APPROVED',
          `You were invited to "${ev.Item.name}" — welcome!`, { eventId });
        await notifyAdmins(eventId, 'INVITE_ACCEPTED', `${userName} joined "${ev.Item.name}" from your email invite`, { actorId: userId });
        return ok({ message: 'Invited member added', status: 'approved', role: ROLES.MEMBER });
      }

      await db.put(process.env.MEMBERS_TABLE, {
        ...(existing || {}), // a returning member keeps their history fields
        eventId, userId, email, role: ROLES.MEMBER, status: 'pending', requestedAt: now, ttl: eventExpiry(ev.Item),
      });
      await notifyAdmins(eventId, 'JOIN_REQUEST',
        existing ? `${userName} is asking to rejoin "${ev.Item.name}"` : `${userName} wants to join "${ev.Item.name}"`,
        { joinUserId: userId });
      return ok({ message: 'Join request sent, waiting for approval', status: 'pending' });
    }

    // POST /events/:eventId/members/:userId/approve
    const approveMatch = path.match(/^\/events\/([^/]+)\/members\/([^/]+)\/approve$/);
    if (method === 'POST' && approveMatch) {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const targetUserId = approveMatch[2];
      const target = (await db.get(process.env.MEMBERS_TABLE, { eventId, userId: targetUserId })).Item;
      if (!target || target.status !== 'pending') return err('There is no pending request from this person', 404);
      const now = new Date().toISOString();
      await db.update(
        process.env.MEMBERS_TABLE, { eventId, userId: targetUserId },
        'SET #status = :s, #approvedAt = :a, #approvedBy = :ab, joinedAt = :a REMOVE leftAt, removedAt, removedBy',
        { ':s': 'approved', ':a': now, ':ab': userId },
        { '#status': 'status', '#approvedAt': 'approvedAt', '#approvedBy': 'approvedBy' }
      );
      const ev = (await db.get(process.env.EVENTS_TABLE, { eventId })).Item || {};
      await storeNotification(targetUserId, eventId, 'JOIN_APPROVED',
        `You're in! Your request to join "${ev.name || 'the event'}" was approved.`, { eventId, actorId: userId });
      return ok({ message: 'Member approved' });
    }

    // DELETE /events/:eventId/members/:userId — remove a member, decline a
    // join request, withdraw an invite, or (on yourself) leave the event.
    // Rules: nobody removes the creator; only the creator removes admins;
    // admins remove members. Removed / left people keep their history.
    const memberMatch = path.match(/^\/events\/([^/]+)\/members\/([^/]+)$/);
    if (method === 'DELETE' && memberMatch) {
      const targetUserId = memberMatch[2];
      const me = (await db.get(process.env.MEMBERS_TABLE, { eventId, userId })).Item;
      const target = (await db.get(process.env.MEMBERS_TABLE, { eventId, userId: targetUserId })).Item;
      if (!target || INACTIVE.has(target.status)) return err('This person is not in the event', 404);
      const ev = (await db.get(process.env.EVENTS_TABLE, { eventId })).Item || {};
      const people = await Promise.all([userId, targetUserId].map((id) => db.get(process.env.USERS_TABLE, { userId: id })));
      const meName = people[0].Item?.name || 'An organiser';
      const targetName = people[1].Item?.name || 'Someone';
      const now = new Date().toISOString();

      // Leaving
      if (targetUserId === userId) {
        // The owner can leave too: ownership passes to whoever they picked
        // (?transferTo=userId), else the longest-serving admin, else member.
        let newOwner = null;
        if (target.role === ROLES.CREATOR && target.status === 'approved') {
          const all = await listMembers(eventId);
          const wanted = event.queryStringParameters?.transferTo;
          const successor = wanted
            ? all.find((m) => m.userId === wanted && m.status === 'approved' && m.userId !== userId)
            : pickSuccessor(all, userId);
          if (wanted && !successor) return err('Pick a current member to hand the event to', 400);
          if (!successor) return err("You're the only member — end or delete the event instead of leaving", 400);
          await transferOwnership({ eventId, event: ev, fromId: userId, fromName: targetName, toId: successor.userId, reason: 'left' });
          newOwner = successor.userId;
        }
        if (target.status !== 'approved') {
          await db.delete(process.env.MEMBERS_TABLE, { eventId, userId });
          return ok({ message: 'Request withdrawn' });
        }
        await db.update(process.env.MEMBERS_TABLE, { eventId, userId },
          'SET #status = :s, leftAt = :t', { ':s': 'left', ':t': now }, { '#status': 'status' });
        const released = await releaseClaims(eventId, userId, userId);
        await notifyAdmins(eventId, 'MEMBER_LEFT',
          `${targetName} left "${ev.name}"${released ? ` — ${released} task spot${released === 1 ? '' : 's'} reopened` : ''}`,
          { actorId: userId, leftUserId: userId });
        return ok({ message: newOwner ? 'You left — the event has a new owner' : 'You left the event', released, newOwner });
      }

      const myRole = me?.status === 'approved' ? me.role : null;
      if (![ROLES.CREATOR, ROLES.ADMIN].includes(myRole)) return err('Forbidden', 403);

      // Declining a join request / withdrawing an invite: nothing to keep
      if (target.status === 'pending' || target.status === 'invited') {
        if (target.leftAt || target.removedAt) {
          await db.update(process.env.MEMBERS_TABLE, { eventId, userId: targetUserId },
            'SET #status = :s', { ':s': target.removedAt ? 'removed' : 'left' }, { '#status': 'status' });
        } else {
          await db.delete(process.env.MEMBERS_TABLE, { eventId, userId: targetUserId });
        }
        if (target.status === 'pending') {
          await storeNotification(targetUserId, eventId, 'JOIN_DECLINED',
            `Your request to join "${ev.name}" wasn't approved this time.`, { eventId, actorId: userId });
        }
        return ok({ message: target.status === 'pending' ? 'Request declined' : 'Invite withdrawn' });
      }

      if (target.role === ROLES.CREATOR) return err("The event creator can't be removed", 403);
      if (target.role === ROLES.ADMIN && myRole !== ROLES.CREATOR) return err('Only the creator can remove an admin — ask them, or have them demote the admin first', 403);

      await db.update(process.env.MEMBERS_TABLE, { eventId, userId: targetUserId },
        'SET #status = :s, removedAt = :t, removedBy = :b, #role = :r',
        { ':s': 'removed', ':t': now, ':b': userId, ':r': ROLES.MEMBER }, { '#status': 'status', '#role': 'role' });
      const released = await releaseClaims(eventId, targetUserId, userId);
      await storeNotification(targetUserId, eventId, 'MEMBER_REMOVED',
        `You were removed from "${ev.name}". Your past tasks and updates stay on record.`, { eventId, actorId: userId });
      await notifyAdmins(eventId, 'MEMBER_REMOVED',
        `${meName} removed ${targetName} from "${ev.name}"${released ? ` — ${released} task spot${released === 1 ? '' : 's'} reopened` : ''}`,
        { actorId: userId, removedUserId: targetUserId });
      return ok({ message: 'Member removed — their past activity is kept', released });
    }

    // POST /events/:eventId/members/:userId/transfer — owner hands the event
    // to another current member; the old owner stays on as an admin.
    const transferMatch = path.match(/^\/events\/([^/]+)\/members\/([^/]+)\/transfer$/);
    if (method === 'POST' && transferMatch) {
      await assertRole(eventId, userId, ROLES.CREATOR);
      const targetUserId = transferMatch[2];
      if (targetUserId === userId) return err("You're already the owner", 400);
      const target = (await db.get(process.env.MEMBERS_TABLE, { eventId, userId: targetUserId })).Item;
      if (target?.status !== 'approved') return err('Only current members can become the owner', 400);
      const ev = (await db.get(process.env.EVENTS_TABLE, { eventId })).Item || {};
      const me = (await db.get(process.env.USERS_TABLE, { userId })).Item || {};
      await transferOwnership({ eventId, event: ev, fromId: userId, fromName: me.name, toId: targetUserId });
      return ok({ message: 'Ownership transferred — you are now an admin' });
    }

    // POST /events/:eventId/members/:userId/promote — creator or admins
    const promoteMatch = path.match(/^\/events\/([^/]+)\/members\/([^/]+)\/promote$/);
    if (method === 'POST' && promoteMatch) {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const targetUserId = promoteMatch[2];
      const target = (await db.get(process.env.MEMBERS_TABLE, { eventId, userId: targetUserId })).Item;
      if (target?.status !== 'approved') return err('Only current members can be made admins', 400);
      if (target.role !== ROLES.MEMBER) return ok({ message: 'Already an admin' });
      await db.update(
        process.env.MEMBERS_TABLE, { eventId, userId: targetUserId },
        'SET #role = :r', { ':r': ROLES.ADMIN }, { '#role': 'role' }
      );
      const ev = (await db.get(process.env.EVENTS_TABLE, { eventId })).Item || {};
      await storeNotification(targetUserId, eventId, 'PROMOTED',
        `You're now an admin of "${ev.name}"`, { eventId, actorId: userId });
      return ok({ message: 'Member promoted to admin' });
    }

    // POST /events/:eventId/members/:userId/demote — only creator
    const demoteMatch = path.match(/^\/events\/([^/]+)\/members\/([^/]+)\/demote$/);
    if (method === 'POST' && demoteMatch) {
      await assertRole(eventId, userId, ROLES.CREATOR);
      const targetUserId = demoteMatch[2];
      const target = (await db.get(process.env.MEMBERS_TABLE, { eventId, userId: targetUserId })).Item;
      if (target?.role !== ROLES.ADMIN) return err('This person is not an admin', 400);
      await db.update(
        process.env.MEMBERS_TABLE, { eventId, userId: targetUserId },
        'SET #role = :r', { ':r': ROLES.MEMBER }, { '#role': 'role' }
      );
      return ok({ message: 'Admin demoted to member' });
    }

    // GET /events/:eventId/members
    if (method === 'GET' && path === `/events/${eventId}/members`) {
      const me = await getMember(eventId, userId);
      if (!me || me.status !== 'approved') return err('Forbidden', 403);
      const myRole = me.role;
      const isAdminViewer = [ROLES.CREATOR, ROLES.ADMIN].includes(myRole);
      // Removed / left people stay listed (flagged) so their past work keeps a
      // name; join requests and open invites are only for admins to see.
      const members = { Items: (await listMembers(eventId))
        .filter((m) => isAdminViewer || !['pending', 'invited'].includes(m.status)) };

      // Spec: phone is visible to admins and to people on the same task
      const tasksRes = await db.query({
        TableName: process.env.TASKS_TABLE,
        IndexName: 'eventId-index',
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': eventId },
      }).catch(() => ({ Items: [] }));
      const teammates = new Set();
      for (const t of tasksRes.Items || []) {
        const people = new Set([...(t.claimedBy || []), t.createdBy]);
        if (people.has(userId)) people.forEach((p) => teammates.add(p));
      }

      const enriched = await Promise.all(
        (members.Items || []).map(async (m) => {
          const u = await db.get(process.env.USERS_TABLE, { userId: m.userId });
          const user = u.Item || {};
          const gone = INACTIVE.has(m.status);
          // Phone visibility ('admins' is the stored name of the default):
          //  default → organisers + anyone on a task with them (so a poster
          //            can reach whoever took their task, and vice versa)
          //  all     → everyone in the event · none → organisers only
          const showPhone = !gone && (m.userId === userId ||
            [ROLES.CREATOR, ROLES.ADMIN].includes(myRole) ||
            user.phoneVisibility === 'all' ||
            (user.phoneVisibility !== 'none' && teammates.has(m.userId)));
          const deleted = !!m.accountDeleted || (!u.Item && gone);
          return {
            userId: m.userId, name: user.name || m.formerName || (m.status === 'invited' ? m.email : undefined),
            accountDeleted: deleted || undefined,
            email: gone ? undefined : (user.email || m.email),
            phone: showPhone ? user.phone : undefined,
            preferredLanguage: user.preferredLanguage,
            role: m.role, status: m.status, joinedAt: m.joinedAt,
            requestedAt: m.requestedAt, invitedAt: m.invitedAt, invitedByName: m.invitedByName,
            leftAt: m.leftAt || m.removedAt,
          };
        })
      );
      return ok(enriched);
    }

    return err('Not found', 404);
  } catch (e) {
    if (e.message === 'Forbidden') return err('Forbidden', 403);
    console.error(e);
    return err('Internal server error', 500);
  }
};
