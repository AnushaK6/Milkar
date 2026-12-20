const { db, ok, err, getUserId, cleanText } = require('/opt/nodejs/utils');
const { listEventTasks, listEventMembers, listEventExpenses, buildMemberSummary, buildEventStats, buildMoneyStats } = require('/opt/nodejs/summary');
const { pickSuccessor, transferOwnership } = require('/opt/nodejs/ownership');
const { CognitoIdentityProviderClient, AdminDeleteUserCommand } = require('@aws-sdk/client-cognito-identity-provider');

const cognito = new CognitoIdentityProviderClient({ region: process.env.REGION });

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;

  // GET /profile
  if (method === 'GET' && path === '/profile') {
    const user = await db.get(process.env.USERS_TABLE, { userId });
    if (user.Item) return ok(user.Item);
    // No profile yet (e.g. first Google sign-in where no sign-up trigger ran):
    // create it from the verified token claims.
    const claims = event.requestContext?.authorizer?.jwt?.claims || {};
    if (!claims.email) return err('User not found', 404);
    const fresh = {
      userId, email: String(claims.email).toLowerCase(),
      name: cleanText(claims.name || String(claims.email).split('@')[0], 60),
      phone: null, preferredLanguage: 'en', phoneVisibility: 'admins',
      createdAt: new Date().toISOString(),
    };
    await db.put(process.env.USERS_TABLE, fresh);
    return ok(fresh);
  }

  // PUT /profile
  if (method === 'PUT' && path === '/profile') {
    const body = JSON.parse(event.body || '{}');
    const { name, phone, preferredLanguage, phoneVisibility } = body;

    const updates = {};
    if (name !== undefined) {
      updates.name = cleanText(name, 60);
      if (updates.name.length < 2) return err('Name must be at least 2 characters');
    }
    if (phone !== undefined) {
      // Allow +, spaces, dashes and brackets; need 7–15 digits (E.164 length)
      const p = cleanText(phone, 24);
      const digits = p.replace(/\D/g, '');
      if (p && (!/^\+?[\d\s\-()]+$/.test(p) || digits.length < 7 || digits.length > 15)) return err('Enter a valid phone number, e.g. +91 98765 43210');
      updates.phone = p;
    }
    if (preferredLanguage) updates.preferredLanguage = cleanText(preferredLanguage, 10);
    if (phoneVisibility) {
      if (!['all', 'admins', 'team', 'none'].includes(phoneVisibility)) return err('Unknown phone visibility');
      updates.phoneVisibility = phoneVisibility;
    }
    updates.updatedAt = new Date().toISOString();

    const setExpressions = Object.keys(updates).map((k) => `#${k} = :${k}`);
    const result = await db.update(
      process.env.USERS_TABLE,
      { userId },
      `SET ${setExpressions.join(', ')}`,
      Object.fromEntries(Object.entries(updates).map(([k, v]) => [`:${k}`, v])),
      Object.fromEntries(Object.keys(updates).map((k) => [`#${k}`, k]))
    );
    return ok(result.Attributes);
  }

  // DELETE /profile — delete account
  if (method === 'DELETE' && path === '/profile') {
    const user = await db.get(process.env.USERS_TABLE, { userId });
    if (!user.Item) return err('User not found', 404);

    // Running events they own pass to the longest-serving admin (else member).
    // Only an event with nobody else in it blocks deletion — end it first.
    const mine = await db.query({
      TableName: process.env.MEMBERS_TABLE, IndexName: 'userId-index',
      KeyConditionExpression: 'userId = :u', ExpressionAttributeValues: { ':u': userId },
    }).catch(() => ({ Items: [] }));
    const handovers = [];
    for (const m of mine.Items || []) {
      if (m.role !== 'creator' || m.status !== 'approved') continue;
      const ev = (await db.get(process.env.EVENTS_TABLE, { eventId: m.eventId })).Item;
      if (!ev || ev.status === 'ended') continue;
      const all = (await db.query({
        TableName: process.env.MEMBERS_TABLE,
        KeyConditionExpression: 'eventId = :e', ExpressionAttributeValues: { ':e': m.eventId },
      })).Items || [];
      const successor = pickSuccessor(all, userId);
      if (!successor) return err(`You're the only member of "${ev.name}", which is still running. End or delete it before deleting your account.`, 409);
      handovers.push({ eventId: m.eventId, event: ev, toId: successor.userId });
    }
    for (const h of handovers) {
      await transferOwnership({ ...h, fromId: userId, fromName: user.Item.name, reason: 'deleted' });
    }

    // Delete from Cognito
    await cognito.send(new AdminDeleteUserCommand({
      UserPoolId: process.env.USER_POOL_ID,
      // Google sign-ups have a username like "google_123…", not their email
      Username: event.requestContext?.authorizer?.jwt?.claims?.['cognito:username'] || user.Item.email,
    }));

    // Keep their place in event history: memberships become 'left' with the
    // name kept on the row, so past tasks and comments still say who did them.
    const memberships = await db.query({
      TableName: process.env.MEMBERS_TABLE, IndexName: 'userId-index',
      KeyConditionExpression: 'userId = :u', ExpressionAttributeValues: { ':u': userId },
    }).catch(() => ({ Items: [] }));
    const now = new Date().toISOString();
    for (const m of memberships.Items || []) {
      if (m.status === 'pending' || m.status === 'invited') {
        await db.delete(process.env.MEMBERS_TABLE, { eventId: m.eventId, userId });
        continue;
      }
      await db.update(process.env.MEMBERS_TABLE, { eventId: m.eventId, userId },
        'SET #status = :s, accountDeleted = :t, formerName = :n, leftAt = if_not_exists(leftAt, :now) REMOVE email',
        { ':s': m.status === 'removed' ? 'removed' : 'left', ':t': true, ':n': user.Item.name || 'Former member', ':now': now },
        { '#status': 'status' });
    }

    // Delete from DynamoDB
    await db.delete(process.env.USERS_TABLE, { userId });

    return ok({ message: 'Account deleted' });
  }

  // GET /events/{eventId}/summary — event wrap-up: your thank-you note (written
  // when the creator ends the event, or generated now as a preview), event-wide
  // stats and a helpers leaderboard, and money still to settle.
  const summaryMatch = path.match(/^\/events\/([^/]+)\/summary$/);
  if (method === 'GET' && summaryMatch) {
    const eventId = summaryMatch[1];
    const member = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
    if (!member.Item || member.Item.status !== 'approved') return err('Not a member', 403);
    const ev = (await db.get(process.env.EVENTS_TABLE, { eventId })).Item;
    if (!ev) return err('Event not found', 404);

    const [tasks, members, expenses] = await Promise.all([
      listEventTasks(eventId), listEventMembers(eventId), listEventExpenses(eventId),
    ]);
    const users = await Promise.all(members.map((m) => db.get(process.env.USERS_TABLE, { userId: m.userId }).then((r) => r.Item).catch(() => null)));
    const usersById = Object.fromEntries(users.filter(Boolean).map((u) => [u.userId, u]));
    const me = usersById[userId] || (await db.get(process.env.USERS_TABLE, { userId })).Item || {};

    // Reuse the stored note unless the viewer has since changed language
    let personal = member.Item.summary;
    if (!personal || personal.language !== (me.preferredLanguage || 'en')) {
      personal = await buildMemberSummary({ event: ev, member: member.Item, user: me, tasks });
      if (ev.status === 'ended') {
        await db.update(process.env.MEMBERS_TABLE, { eventId, userId }, 'SET summary = :s',
          { ':s': JSON.parse(JSON.stringify(personal)) }, {}).catch(() => {});
      }
    }
    // The thank-you note is written when the event ends — while it's still
    // running, show progress numbers only.
    if (ev.status !== 'ended') personal = { ...personal, thankYouNote: null, thankYouNoteOriginal: undefined };

    const isAdmin = ['creator', 'admin'].includes(member.Item.role);
    const money = buildMoneyStats(expenses, usersById);
    return ok({
      event: { eventId, name: ev.name, place: ev.place, startDate: ev.startDate, endDate: ev.endDate, status: ev.status, endedAt: ev.endedAt, theme: ev.theme },
      isFinal: ev.status === 'ended',
      personal,
      stats: buildEventStats(tasks, members, usersById),
      // Members see only totals; poster/admin detail stays with admins
      money: isAdmin ? money : { totalApproved: money.totalApproved, totalSpent: money.totalSpent, totalOwed: money.totalOwed, people: money.people.filter((p) => p.userId === userId) },
      // legacy flat fields
      userId, userName: personal.userName, tasksCompleted: personal.tasksCompleted,
      tasksPosted: personal.tasksPosted, kudosReceived: personal.kudosReceived, thankYouNote: personal.thankYouNote,
    });
  }

  return err('Not found', 404);
};
