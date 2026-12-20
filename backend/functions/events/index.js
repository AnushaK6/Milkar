const { v4: uuidv4 } = require('uuid');
const { db, ok, err, getUserId, storeNotification, sendEmail, runBudgeted } = require('/opt/nodejs/utils');
const { listEventTasks, listEventMembers, listEventExpenses, buildMemberSummary } = require('/opt/nodejs/summary');

const ROLES = { CREATOR: 'creator', ADMIN: 'admin', MEMBER: 'member' };

const getRole = async (eventId, userId) => {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
  return m.Item?.role || null;
};

const getMember = async (eventId, userId) => {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
  return m.Item || null;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const effectiveEndDate = (item) => item.endDate || item.date;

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
      const { name, date, startDate, endDate, place, description } = body;
      const theme = typeof body.theme === 'string' ? body.theme.slice(0, 24) : 'celebration';
      const start = startDate || date;
      if (!name || !start) return err('name and a start date are required');

      const eventId = uuidv4();
      const inviteCode = Math.random().toString(36).substring(2, 8).toUpperCase();

      const newEvent = {
        eventId, name,
        date: endDate || start, // legacy single-date field = event end (used for expiry)
        startDate: start,
        endDate: endDate || start,
        place: place || '', description: description || '', theme,
        inviteCode, invitedEmails: [], status: 'active', createdBy: userId,
        createdAt: new Date().toISOString(),
      };
      await db.put(process.env.EVENTS_TABLE, newEvent);

      // Creator is auto-approved
      await db.put(process.env.MEMBERS_TABLE, {
        eventId, userId, role: ROLES.CREATOR, status: 'approved',
        joinedAt: new Date().toISOString(),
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
        (memberships.Items || []).map(async (m) => {
          const e = await db.get(process.env.EVENTS_TABLE, { eventId: m.eventId });
          return e.Item ? { ...e.Item, role: m.role, memberStatus: m.status } : null;
        })
      );
      return ok(events.filter(Boolean));
    }

    // GET /events/join/:inviteCode — look up event by invite code
    const joinMatch = path.match(/^\/events\/join\/([A-Z0-9]+)$/);
    if (method === 'GET' && joinMatch) {
      const inviteCode = joinMatch[1];
      const result = await db.scan({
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
      return ok({ ...ev.Item, role: membership.Item.role, memberStatus: membership.Item.status });
    }

    // PUT /events/:eventId — update event
    if (method === 'PUT') {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const body = JSON.parse(event.body || '{}');
      const allowed = ['name', 'date', 'startDate', 'endDate', 'place', 'description', 'budget', 'theme'];
      const updates = {};
      for (const k of allowed) if (body[k] !== undefined) updates[k] = body[k];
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
      return ok(result.Attributes);
    }

    // DELETE /events/:eventId — only creator
    if (method === 'DELETE' && path === `/events/${eventId}`) {
      await assertRole(eventId, userId, ROLES.CREATOR);
      await db.delete(process.env.EVENTS_TABLE, { eventId });
      return ok({ message: 'Event deleted' });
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

      const [tasks, members, expenses] = await Promise.all([
        listEventTasks(eventId), listEventMembers(eventId), listEventExpenses(eventId),
      ]);
      const event = { ...evItem, status: 'ended', endedAt };

      let notesWritten = 0;
      await runBudgeted(members.map((m) => async () => {
        const user = (await db.get(process.env.USERS_TABLE, { userId: m.userId })).Item || {};
        const summary = await buildMemberSummary({ event, member: m, user, tasks });
        await db.update(process.env.MEMBERS_TABLE, { eventId, userId: m.userId },
          'SET summary = :s', { ':s': JSON.parse(JSON.stringify(summary)) }, {});
        notesWritten += 1;

        const headline = summary.tasksCompleted
          ? `You finished ${summary.tasksCompleted} task${summary.tasksCompleted === 1 ? '' : 's'} and received ${summary.kudosReceived} kudos.`
          : 'Thanks for being part of it.';
        await storeNotification(m.userId, eventId, 'EVENT_ENDED',
          `🎉 "${evItem.name}" has ended. ${headline} Tap to read your thank-you note.`,
          { eventId, summary: true });

        if (user.email && user.notifPrefs?.emailEnabled !== false) {
          await sendEmail(user.email, `Thank you for ${evItem.name}!`,
            `<p>${summary.thankYouNote}</p>${summary.thankYouNoteOriginal ? `<p style="color:#888">${summary.thankYouNoteOriginal}</p>` : ''}<p>— Milkar</p>`);
        }
      }), { concurrency: 5, budgetMs: 20000 });

      // Unsettled money: remind whoever is owed, and the admins who pay back
      const unsettled = expenses.filter((e) => ['approved', 'approved_different', 'pending'].includes(e.status) && ((e.amountSpent || 0) > 0 || (e.advanceGiven || 0) > 0));
      if (unsettled.length) {
        const owed = {}; const holding = {};
        for (const e of unsettled) {
          const bal = (e.amountSpent || 0) - (e.advanceGiven || 0);
          if (bal > 0) owed[e.requestedBy] = (owed[e.requestedBy] || 0) + bal;
          if (bal < 0) holding[e.requestedBy] = (holding[e.requestedBy] || 0) - bal;
        }
        for (const [uid, amt] of Object.entries(owed)) {
          await storeNotification(uid, eventId, 'SETTLE_REMINDER',
            `₹${amt} you spent for "${evItem.name}" isn't paid back yet — it's tracked in the Money tab.`, { eventId });
        }
        for (const [uid, amt] of Object.entries(holding)) {
          await storeNotification(uid, eventId, 'SETTLE_REMINDER',
            `You still hold ₹${amt} of unused advance for "${evItem.name}" — please log your spend or return it.`, { eventId });
        }
        const total = Object.values(owed).reduce((a, b) => a + b, 0);
        for (const m of members.filter((x) => [ROLES.CREATOR, ROLES.ADMIN].includes(x.role))) {
          await storeNotification(m.userId, eventId, 'SETTLE_REMINDER',
            `₹${total} across ${Object.keys(owed).length} people is still to be paid back for "${evItem.name}".`, { eventId });
        }
      }

      return ok({ message: 'Event ended', endedAt, notesWritten, members: members.length });
    }

    // POST /events/:eventId/invite — invite people by email (alongside the share code)
    const inviteMatch = path.match(/^\/events\/([^/]+)\/invite$/);
    if (method === 'POST' && inviteMatch) {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (!ev.Item) return err('Event not found', 404);

      const body = JSON.parse(event.body || '{}');
      const raw = body.emails || [];
      const emails = [...new Set(
        (Array.isArray(raw) ? raw : String(raw).split(/[\s,;]+/))
          .map((e) => String(e).trim().toLowerCase())
          .filter((e) => EMAIL_RE.test(e))
      )];
      if (!emails.length) return err('Provide at least one valid email');

      const existing = new Set(ev.Item.invitedEmails || []);
      const alreadyMembers = new Set(
        (await db.query({
          TableName: process.env.MEMBERS_TABLE,
          KeyConditionExpression: 'eventId = :eid',
          ExpressionAttributeValues: { ':eid': eventId },
        }).then((r) => (r.Items || []).map((m) => m.email).filter(Boolean)))
      );

      const merged = [...new Set([...existing, ...emails])];
      await db.update(process.env.EVENTS_TABLE, { eventId },
        'SET invitedEmails = :i',
        { ':i': merged }, {}
      );

      // Users who already have accounts are added (approved) immediately.
      const usersScan = await db.scan({
        TableName: process.env.USERS_TABLE,
        FilterExpression: 'contains(:emails, email)',
        ExpressionAttributeValues: { ':emails': emails },
      }).catch(() => ({ Items: [] }));
      const knownEmails = new Set((usersScan.Items || []).map((u) => (u.email || '').toLowerCase()));

      let added = 0;
      for (const email of emails) {
        if (alreadyMembers.has(email)) continue;
        if (knownEmails.has(email)) {
          const target = (usersScan.Items || []).find((u) => (u.email || '').toLowerCase() === email);
          // Never overwrite an existing membership — auto-add must not
          // downgrade a creator/admin to member, and pending members are
          // only promoted to approved.
          const existingMember = await db.get(process.env.MEMBERS_TABLE, { eventId, userId: target.userId });
          if (!existingMember.Item) {
            await db.put(process.env.MEMBERS_TABLE, {
              eventId, userId: target.userId, email,
              role: ROLES.MEMBER, status: 'approved',
              invitedAt: new Date().toISOString(),
            });
            added += 1;
          } else if (existingMember.Item.status !== 'approved') {
            await db.update(process.env.MEMBERS_TABLE, { eventId, userId: target.userId },
              'SET #status = :s, invitedAt = :i',
              { ':s': 'approved', ':i': new Date().toISOString() },
              { '#status': 'status' }
            );
            added += 1;
          }
          await storeNotification(target.userId, eventId, 'INVITED_ADDED',
            `You were invited to "${ev.Item.name}" — you're in!`, { eventId });
        }
      }

      // Email invite for everyone else — record per-address delivery so the UI
      // can show exactly which invites went out and which bounced (sandbox etc.)
      const delivery = [];
      const joinInfo = `Join "${ev.Item.name}" with invite code ${ev.Item.inviteCode}`;
      for (const email of emails.filter((e) => !knownEmails.has(e))) {
        const res = await sendEmail(email, `You're invited: ${ev.Item.name}`,
          `<p>You've been invited to help with <strong>${ev.Item.name}</strong> on Milkar.</p>
           <p>Sign up, open the app, choose “Join Event” and enter code <strong>${ev.Item.inviteCode}</strong>.</p>`);
        delivery.push({ email, delivered: res.delivered, reason: res.reason || null });
      }

      return ok({
        invitedEmails: merged,
        addedImmediately: added,
        delivery,
        message: `${emails.length} invite(s) recorded`,
      }, 201);
    }

    // DELETE /events/:eventId/invite — revoke an email invite (removes the
    // pending invite and any member row created by that invite)
    if (method === 'DELETE' && inviteMatch) {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const body = JSON.parse(event.body || '{}');
      const email = String(body.email || '').trim().toLowerCase();
      if (!EMAIL_RE.test(email)) return err('A valid email is required');

      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (!ev.Item) return err('Event not found', 404);

      const remaining = (ev.Item.invitedEmails || []).filter((e) => String(e).toLowerCase() !== email);
      await db.update(process.env.EVENTS_TABLE, { eventId },
        'SET invitedEmails = :i',
        { ':i': remaining }, {}
      );

      // Drop a member row that this invite auto-created (not one they joined with)
      const members = await db.query({
        TableName: process.env.MEMBERS_TABLE,
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': eventId },
      });
      for (const m of members.Items || []) {
        if ((m.email || '').toLowerCase() === email && m.invitedAt && m.role === ROLES.MEMBER) {
          await db.delete(process.env.MEMBERS_TABLE, { eventId, userId: m.userId });
        }
      }

      return ok({ invitedEmails: remaining, revoked: email, message: 'Invite revoked' });
    }

    // POST /events/:eventId/join — invite-code join; pre-invited emails are auto-approved
    if (method === 'POST' && path === `/events/${eventId}/join`) {
      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (!ev.Item) return err('Event not found', 404);

      if (ev.Item.status === 'ended') return err('This event has ended');
      const existing = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
      if (existing.Item) {
        if (existing.Item.status === 'approved') return ok({ message: 'Already a member', role: existing.Item.role });
        return ok({ message: 'Pending approval', status: 'pending' });
      }

      const user = await db.get(process.env.USERS_TABLE, { userId });
      const email = (user.Item?.email || '').toLowerCase();
      const invited = (ev.Item.invitedEmails || []).map((e) => String(e).toLowerCase());

      if (email && invited.includes(email)) {
        await db.put(process.env.MEMBERS_TABLE, {
          eventId, userId, email, role: ROLES.MEMBER, status: 'approved',
          joinedAt: new Date().toISOString(),
        });
        await storeNotification(userId, eventId, 'JOIN_APPROVED',
          `You were invited to "${ev.Item.name}" — welcome!`, { eventId });
        return ok({ message: 'Invited member added', status: 'approved', role: ROLES.MEMBER });
      }

      await db.put(process.env.MEMBERS_TABLE, {
        eventId, userId, email, role: ROLES.MEMBER, status: 'pending',
        requestedAt: new Date().toISOString(),
      });

      // Notify admins/creator (reuse the user record fetched above)
      const allMembers = await db.query({
        TableName: process.env.MEMBERS_TABLE,
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': eventId },
      });
      const userName = user.Item?.name || 'Someone';

      for (const m of allMembers.Items || []) {
        if ([ROLES.CREATOR, ROLES.ADMIN].includes(m.role) && m.status === 'approved') {
          await storeNotification(m.userId, eventId, 'JOIN_REQUEST',
            `${userName} wants to join "${ev.Item.name}"`, { joinUserId: userId });
        }
      }
      return ok({ message: 'Join request sent, waiting for approval', status: 'pending' });
    }

    // POST /events/:eventId/members/:userId/approve
    const approveMatch = path.match(/^\/events\/([^/]+)\/members\/([^/]+)\/approve$/);
    if (method === 'POST' && approveMatch) {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const targetUserId = approveMatch[2];
      await db.update(
        process.env.MEMBERS_TABLE, { eventId, userId: targetUserId },
        'SET #status = :s, #approvedAt = :a, #approvedBy = :ab',
        { ':s': 'approved', ':a': new Date().toISOString(), ':ab': userId },
        { '#status': 'status', '#approvedAt': 'approvedAt', '#approvedBy': 'approvedBy' }
      );
      await storeNotification(targetUserId, eventId, 'JOIN_APPROVED', 'Your join request was approved!');
      return ok({ message: 'Member approved' });
    }

    // DELETE /events/:eventId/members/:userId — remove member
    const memberMatch = path.match(/^\/events\/([^/]+)\/members\/([^/]+)$/);
    if (method === 'DELETE' && memberMatch) {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const targetUserId = memberMatch[2];
      await db.delete(process.env.MEMBERS_TABLE, { eventId, userId: targetUserId });
      return ok({ message: 'Member removed' });
    }

    // POST /events/:eventId/members/:userId/promote
    const promoteMatch = path.match(/^\/events\/([^/]+)\/members\/([^/]+)\/promote$/);
    if (method === 'POST' && promoteMatch) {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const targetUserId = promoteMatch[2];
      await db.update(
        process.env.MEMBERS_TABLE, { eventId, userId: targetUserId },
        'SET #role = :r',
        { ':r': ROLES.ADMIN },
        { '#role': 'role' }
      );
      return ok({ message: 'Member promoted to admin' });
    }

    // POST /events/:eventId/members/:userId/demote — only creator
    const demoteMatch = path.match(/^\/events\/([^/]+)\/members\/([^/]+)\/demote$/);
    if (method === 'POST' && demoteMatch) {
      await assertRole(eventId, userId, ROLES.CREATOR);
      const targetUserId = demoteMatch[2];
      await db.update(
        process.env.MEMBERS_TABLE, { eventId, userId: targetUserId },
        'SET #role = :r',
        { ':r': ROLES.MEMBER },
        { '#role': 'role' }
      );
      return ok({ message: 'Admin demoted to member' });
    }

    // GET /events/:eventId/members
    if (method === 'GET' && path === `/events/${eventId}/members`) {
      const me = await getMember(eventId, userId);
      if (!me) return err('Forbidden', 403);
      const myRole = me.role;
      const members = await db.query({
        TableName: process.env.MEMBERS_TABLE,
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': eventId },
      });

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
          const showPhone = m.userId === userId ||
            [ROLES.CREATOR, ROLES.ADMIN].includes(myRole) ||
            user.phoneVisibility === 'all' ||
            (user.phoneVisibility !== 'none' && teammates.has(m.userId));
          return {
            userId: m.userId, name: user.name, email: user.email,
            phone: showPhone ? user.phone : undefined,
            preferredLanguage: user.preferredLanguage,
            role: m.role, status: m.status, joinedAt: m.joinedAt,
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
