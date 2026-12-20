const { v4: uuidv4 } = require('uuid');
const { db, ok, err, getUserId, translateText, detectLanguage, getUserLanguage, runBudgeted, cleanAttachments, voiceGenderOf, rememberVoice, localizeAttachments } = require('/opt/nodejs/utils');
const { withDeferredTranslations } = require('/opt/nodejs/utils');

// Show each text in the viewer's language (cached per language by translateText).
const localize = async (items, field, lang, outField, hintOf = () => undefined) => {
  const out = items.map((i) => ({ ...i, [outField]: i[field] }));
  await runBudgeted(out.map((i) => async () => {
    if (!i[field]) return;
    i[outField] = await translateText(i[field], lang, 'auto', hintOf(i));
  }), { budgetMs: 7000 });
  return out;
};

const handle = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const params = event.pathParameters || {};

  // GET /notifications — user's in-app notifications
  if (method === 'GET' && path === '/notifications') {
    // Newest first straight from the userId+createdAt index; if the index
    // isn't there (yet), fall back to a full scan so nothing goes missing.
    let mine;
    try {
      mine = (await db.query({
        TableName: process.env.UPDATES_TABLE,
        IndexName: 'userId-createdAt-index',
        KeyConditionExpression: 'userId = :uid',
        ExpressionAttributeValues: { ':uid': userId },
        ScanIndexForward: false,
        Limit: 120,
      })).Items || [];
    } catch (e) {
      console.warn('userId-createdAt-index unavailable, scanning', e.name);
      mine = (await db.scanAll({
        TableName: process.env.UPDATES_TABLE,
        FilterExpression: 'userId = :uid',
        ExpressionAttributeValues: { ':uid': userId },
      })).Items;
    }
    // Legacy rows addressed by targetId
    const legacy = await db.query({
      TableName: process.env.UPDATES_TABLE,
      IndexName: 'targetId-index',
      KeyConditionExpression: 'targetId = :uid',
      ExpressionAttributeValues: { ':uid': userId },
      ScanIndexForward: false,
      Limit: 50,
    }).catch(() => ({ Items: [] }));

    // Announcements also carry userId (their author) — they aren't notifications
    const all = [...mine, ...(legacy.Items || [])].filter((n) => n.type !== 'ANNOUNCEMENT');
    const unique = [...new Map(all.map((n) => [n.updateId, n])).values()];
    unique.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const lang = await getUserLanguage(userId);
    const latest = unique.slice(0, 50);
    return ok(await localize(latest, 'message', lang, 'displayMessage'));
  }

  // POST /notifications/read — { ids: [...] } mark several as read at once
  // (sent by the app for notifications that have been on screen). Only the
  // recipient's own notifications are touched.
  if (method === 'POST' && path === '/notifications/read') {
    const body = JSON.parse(event.body || '{}');
    const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(String))].slice(0, 100);
    let marked = 0;
    await runBudgeted(ids.map((updateId) => async () => {
      try {
        await db.update(process.env.UPDATES_TABLE, { updateId },
          'SET #read = :r', { ':r': true, ':u': userId }, { '#read': 'read' },
          'attribute_exists(updateId) AND (userId = :u OR targetId = :u)');
        marked += 1;
      } catch (e) {
        if (e.name !== 'ConditionalCheckFailedException') throw e;
      }
    }), { concurrency: 10, budgetMs: 8000 });
    return ok({ marked });
  }

  // POST /notifications/:updateId/read
  const readMatch = path.match(/^\/notifications\/([^/]+)\/read$/);
  if (method === 'POST' && readMatch) {
    const updateId = readMatch[1];
    await db.update(process.env.UPDATES_TABLE, { updateId },
      'SET #read = :r',
      { ':r': true },
      { '#read': 'read' }
    );
    return ok({ message: 'Marked as read' });
  }

  // PUT /notifications/preferences
  if (method === 'PUT' && path === '/notifications/preferences') {
    const body = JSON.parse(event.body || '{}');
    const { emailEnabled, reminderEnabled } = body;
    await db.update(process.env.USERS_TABLE, { userId },
      'SET notifPrefs = :p',
      { ':p': { emailEnabled: emailEnabled !== false, reminderEnabled: reminderEnabled !== false } },
      {}
    );
    return ok({ message: 'Preferences updated' });
  }

  // Announcements
  const eventId = params.eventId;

  // Ended events are read-only: no new/edited/pinned/deleted announcements
  if (eventId && method !== 'GET' && /\/announcements/.test(path)) {
    const evStatus = await db.get(process.env.EVENTS_TABLE, { eventId });
    if (evStatus.Item?.status === 'ended') return err("This event has ended — it's read-only now", 403);
  }

  // POST /events/:eventId/announcements
  const announcePath = path.match(/^\/events\/([^/]+)\/announcements$/);
  if (method === 'POST' && announcePath) {
    const member = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
    if (!member.Item || member.Item.status !== 'approved') return err('Forbidden', 403);

    const body = JSON.parse(event.body || '{}');
    const text = String(body.text || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, 2000);
    const attachments = cleanAttachments(body.attachments);
    const voiceGender = voiceGenderOf(attachments);
    if (voiceGender) await rememberVoice(userId, voiceGender);
    if (!text && !attachments.length) return err('text or an attachment is required');

    const user = await db.get(process.env.USERS_TABLE, { userId });
    const ev = await db.get(process.env.EVENTS_TABLE, { eventId });
    const ttl = ev.Item?.date
      ? Math.floor(new Date(ev.Item.date).getTime() / 1000) + 180 * 24 * 3600
      : Math.floor(Date.now() / 1000) + 90 * 24 * 3600;

    const updateId = uuidv4();
    const announcement = {
      updateId, eventId,
      type: 'ANNOUNCEMENT',
      text, userId, attachments,
      ...(voiceGender ? { voiceGender } : {}),
      lang: detectLanguage(text, user.Item?.preferredLanguage),
      userName: user.Item?.name || 'Unknown',
      pinned: false,
      createdAt: new Date().toISOString(),
      ttl,
    };
    await db.put(process.env.UPDATES_TABLE, announcement);

    // Notify all members
    const members = await db.query({
      TableName: process.env.MEMBERS_TABLE,
      KeyConditionExpression: 'eventId = :eid',
      ExpressionAttributeValues: { ':eid': eventId },
    });
    for (const m of members.Items || []) {
      if (m.userId !== userId && m.status === 'approved') {
        await db.put(process.env.UPDATES_TABLE, {
          updateId: uuidv4(),
          userId: m.userId,
          eventId,
          type: 'ANNOUNCEMENT_NOTIFY',
          message: `${user.Item?.name}: ${text ? text.slice(0, 80) : 'shared an attachment'}`,
          metadata: { announcementId: updateId },
          read: false,
          createdAt: new Date().toISOString(),
          ttl,
        });
      }
    }

    return ok(announcement, 201);
  }

  // GET /events/:eventId/announcements
  if (method === 'GET' && announcePath) {
    const member = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
    if (!member.Item || member.Item.status !== 'approved') return err('Forbidden', 403);

    const result = await db.query({
      TableName: process.env.UPDATES_TABLE,
      IndexName: 'targetId-index',
      KeyConditionExpression: 'targetId = :eid',
      ExpressionAttributeValues: { ':eid': eventId },
    });

    // Announcements by eventId: the eventId+createdAt index, else a full scan
    let scanned;
    try {
      scanned = await db.query({
        TableName: process.env.UPDATES_TABLE,
        IndexName: 'eventId-createdAt-index',
        KeyConditionExpression: 'eventId = :eid',
        FilterExpression: '#type = :t',
        ExpressionAttributeValues: { ':eid': eventId, ':t': 'ANNOUNCEMENT' },
        ExpressionAttributeNames: { '#type': 'type' },
        ScanIndexForward: false,
      });
    } catch (e) {
      console.warn('eventId-createdAt-index unavailable, scanning', e.name);
      scanned = await db.scanAll({
        TableName: process.env.UPDATES_TABLE,
        FilterExpression: 'eventId = :eid AND #type = :t',
        ExpressionAttributeValues: { ':eid': eventId, ':t': 'ANNOUNCEMENT' },
        ExpressionAttributeNames: { '#type': 'type' },
      });
    }

    const all = [...(result.Items || []), ...(scanned.Items || [])].filter(
      (a) => a.type === 'ANNOUNCEMENT'
    );
    const unique = [...new Map(all.map((a) => [a.updateId, a])).values()];
    unique.sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });

    const lang = await getUserLanguage(userId);
    const localized = await localize(unique, 'text', lang, 'displayText', (a) => a.lang);
    // Voice-note transcripts in the viewer's language (cached in the translations table)
    await runBudgeted(localized.map((a) => async () => {
      if (!(a.attachments || []).some((x) => x.transcript)) return;
      a.attachments = (await localizeAttachments(a.attachments.map((x) => ({ ...x })), lang, a.lang)).attachments;
    }), { budgetMs: 5000 });
    return ok(localized);
  }

  // PUT /events/:eventId/announcements/:updateId — edit (author or admins)
  const editMatch = path.match(/^\/events\/([^/]+)\/announcements\/([^/]+)$/);
  if (method === 'PUT' && editMatch) {
    const announcementEventId = editMatch[1];
    const updateId = editMatch[2];
    const member = await db.get(process.env.MEMBERS_TABLE, { eventId: announcementEventId, userId });
    const isAdminRole = member.Item?.status === 'approved' && ['creator', 'admin'].includes(member.Item?.role);
    if (member.Item?.status !== 'approved') return err('Forbidden', 403);
    const ann = await db.get(process.env.UPDATES_TABLE, { updateId });
    if (!ann.Item) return err('Announcement not found', 404);
    // Authors edit their own announcement; admins can pin or delete any
    if (ann.Item.userId !== userId) return err('Only the author can edit an announcement (admins can delete it)', 403);
    void isAdminRole;

    const body = JSON.parse(event.body || '{}');
    const newText = String(body.text || '').trim().slice(0, 2000);
    if (!newText) return err('text is required');
    await db.update(process.env.UPDATES_TABLE, { updateId },
      'SET #text = :t, editedAt = :e',
      { ':t': newText, ':e': new Date().toISOString() },
      { '#text': 'text' }
    );
    return ok({ message: 'Announcement updated' });
  }

  // POST /events/:eventId/announcements/:updateId/pin
  const pinMatch = path.match(/^\/events\/([^/]+)\/announcements\/([^/]+)\/pin$/);
  if (method === 'POST' && pinMatch) {
    const announcementEventId = pinMatch[1];
    const updateId = pinMatch[2];
    const member = await db.get(process.env.MEMBERS_TABLE, { eventId: announcementEventId, userId });
    if (member.Item?.status !== 'approved' || !['creator', 'admin'].includes(member.Item?.role)) return err('Forbidden', 403);

    const ann = await db.get(process.env.UPDATES_TABLE, { updateId });
    const newPinned = !ann.Item?.pinned;
    await db.update(process.env.UPDATES_TABLE, { updateId },
      'SET pinned = :p',
      { ':p': newPinned },
      {}
    );
    return ok({ message: newPinned ? 'Pinned' : 'Unpinned', pinned: newPinned });
  }

  // DELETE /events/:eventId/announcements/:updateId
  const deleteMatch = path.match(/^\/events\/([^/]+)\/announcements\/([^/]+)$/);
  if (method === 'DELETE' && deleteMatch) {
    const announcementEventId = deleteMatch[1];
    const updateId = deleteMatch[2];
    const member = await db.get(process.env.MEMBERS_TABLE, { eventId: announcementEventId, userId });
    if (member.Item?.status !== 'approved' || !['creator', 'admin'].includes(member.Item?.role)) return err('Forbidden', 403);
    await db.delete(process.env.UPDATES_TABLE, { updateId });
    return ok({ message: 'Announcement deleted' });
  }

  return err('Not found', 404);
};

// Reads answer quickly; strings not yet translated are filled in the background
exports.handler = withDeferredTranslations(handle);
