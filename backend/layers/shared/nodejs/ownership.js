// Handing an event to a new owner (the "creator" role), used when the owner
// transfers it on purpose, leaves, or deletes their account.
const { db, storeNotification } = require('./utils');

const byJoined = (a, b) => String(a.joinedAt || '').localeCompare(String(b.joinedAt || ''));

/** Best successor: the longest-serving admin, else the longest-serving member. */
const pickSuccessor = (members, excludeId) => {
  const others = members.filter((m) => m.status === 'approved' && m.userId !== excludeId);
  return others.filter((m) => m.role === 'admin').sort(byJoined)[0] || others.sort(byJoined)[0] || null;
};

/**
 * Make `toId` the owner of the event. The previous owner becomes an admin
 * (or keeps whatever status leaving/deleting gives them afterwards).
 */
const transferOwnership = async ({ eventId, event, fromId, fromName, toId, reason = 'transfer' }) => {
  const now = new Date().toISOString();
  await db.update(process.env.MEMBERS_TABLE, { eventId, userId: toId },
    'SET #role = :r, ownerSince = :t', { ':r': 'creator', ':t': now }, { '#role': 'role' });
  if (fromId) {
    await db.update(process.env.MEMBERS_TABLE, { eventId, userId: fromId },
      'SET #role = :r', { ':r': 'admin' }, { '#role': 'role' });
  }
  await db.update(process.env.EVENTS_TABLE, { eventId },
    'SET createdBy = :to, ownerChangedAt = :t, previousOwners = list_append(if_not_exists(previousOwners, :empty), :prev)',
    { ':to': toId, ':t': now, ':empty': [], ':prev': fromId ? [fromId] : [] });

  const why = reason === 'left' ? `${fromName || 'The owner'} left, so`
    : reason === 'deleted' ? `${fromName || 'The owner'} deleted their account, so`
    : `${fromName || 'The owner'} handed it over —`;
  await storeNotification(toId, eventId, 'OWNERSHIP_TRANSFERRED',
    `${why} you're now the owner of "${event?.name || 'the event'}". You can end it, edit it and manage admins.`,
    { eventId, actorId: fromId || undefined });

  // Let the other organisers know who's in charge now
  const toUser = (await db.get(process.env.USERS_TABLE, { userId: toId })).Item || {};
  const members = (await db.query({
    TableName: process.env.MEMBERS_TABLE,
    KeyConditionExpression: 'eventId = :e', ExpressionAttributeValues: { ':e': eventId },
  })).Items || [];
  for (const m of members) {
    if (m.status !== 'approved' || m.role !== 'admin' || m.userId === toId || m.userId === fromId) continue;
    await storeNotification(m.userId, eventId, 'OWNERSHIP_TRANSFERRED',
      `${toUser.name || 'A member'} is now the owner of "${event?.name || 'the event'}".`, { eventId });
  }
};

module.exports = { pickSuccessor, transferOwnership };
