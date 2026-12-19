const { v4: uuidv4 } = require('uuid');
const { db, ok, err, getUserId, storeNotification, sendEmail, getEventLanguages, translateForLanguages } = require('/opt/nodejs/utils');

const ROLES = { CREATOR: 'creator', ADMIN: 'admin', MEMBER: 'member' };

const getRole = async (eventId, userId) => {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
  return m.Item?.role || null;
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
    // POST /events — create event
    if (method === 'POST' && path === '/events') {
      const body = JSON.parse(event.body || '{}');
      const { name, date, place, description } = body;
      if (!name || !date) return err('name and date are required');

      const eventId = uuidv4();
      const inviteCode = Math.random().toString(36).substring(2, 8).toUpperCase();

      const newEvent = {
        eventId, name, date, place: place || '', description: description || '',
        inviteCode, status: 'active', createdBy: userId,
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
      return ok({ eventId: ev.eventId, name: ev.name, date: ev.date, place: ev.place });
    }

    const eventId = params.eventId;
    if (!eventId) return err('eventId required');

    // GET /events/:eventId
    if (method === 'GET' && path === `/events/${eventId}`) {
      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (!ev.Item) return err('Event not found', 404);
      const membership = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
      if (!membership.Item) return err('Not a member', 403);
      return ok({ ...ev.Item, role: membership.Item.role });
    }

    // PUT /events/:eventId — update event
    if (method === 'PUT') {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const body = JSON.parse(event.body || '{}');
      const allowed = ['name', 'date', 'place', 'description'];
      const updates = {};
      for (const k of allowed) if (body[k] !== undefined) updates[k] = body[k];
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

    // POST /events/:eventId/end
    if (method === 'POST' && path === `/events/${eventId}/end`) {
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN);
      const endDate = new Date().toISOString();
      const ttlSeconds = Math.floor(Date.now() / 1000) + 180 * 24 * 3600;

      await db.update(
        process.env.EVENTS_TABLE, { eventId },
        'SET #status = :s, #endedAt = :e',
        { ':s': 'ended', ':e': endDate },
        { '#status': 'status', '#endedAt': 'endedAt' }
      );

      // Notify all members
      const members = await db.query({
        TableName: process.env.MEMBERS_TABLE,
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': eventId },
      });
      for (const m of members.Items || []) {
        await storeNotification(m.userId, eventId, 'EVENT_ENDED',
          'The event has ended. Check your summary!',
          { eventId, eventEndDate: endDate, ttl: ttlSeconds });
      }
      return ok({ message: 'Event ended', endedAt: endDate });
    }

    // POST /events/:eventId/join
    if (method === 'POST' && path === `/events/${eventId}/join`) {
      const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
      if (!ev.Item) return err('Event not found', 404);

      const existing = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
      if (existing.Item) {
        if (existing.Item.status === 'approved') return ok({ message: 'Already a member', role: existing.Item.role });
        return ok({ message: 'Pending approval', status: 'pending' });
      }

      await db.put(process.env.MEMBERS_TABLE, {
        eventId, userId, role: ROLES.MEMBER, status: 'pending',
        requestedAt: new Date().toISOString(),
      });

      // Notify admins/creator
      const allMembers = await db.query({
        TableName: process.env.MEMBERS_TABLE,
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': eventId },
      });
      const user = await db.get(process.env.USERS_TABLE, { userId });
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
      await assertRole(eventId, userId, ROLES.CREATOR, ROLES.ADMIN, ROLES.MEMBER);
      const myRole = await getRole(eventId, userId);
      const members = await db.query({
        TableName: process.env.MEMBERS_TABLE,
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': eventId },
      });

      const enriched = await Promise.all(
        (members.Items || []).map(async (m) => {
          const u = await db.get(process.env.USERS_TABLE, { userId: m.userId });
          const user = u.Item || {};
          const showPhone = [ROLES.CREATOR, ROLES.ADMIN].includes(myRole) ||
            user.phoneVisibility === 'all';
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
