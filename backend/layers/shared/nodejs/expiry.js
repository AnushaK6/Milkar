// Event data expires about six months after the event (DynamoDB TTL on the
// `ttl` attribute; S3 files have their own 180-day lifecycle rule). Profiles
// (milkar-users) never expire — people delete those themselves.
const { db } = require('./utils');

const DAY = 24 * 3600;
const KEEP_DAYS = 180;

/** Epoch seconds when an event's data should go: 180 days after it ends (or
 *  after it was ended, if that's later). No dates → a year from now. */
const eventExpiry = (ev) => {
  const times = [ev?.endDate, ev?.date, ev?.startDate, ev?.endedAt]
    .map((d) => (d ? Date.parse(d) : NaN)).filter((t) => !Number.isNaN(t));
  if (!times.length) return Math.floor(Date.now() / 1000) + 365 * DAY;
  return Math.floor(Math.max(...times) / 1000) + DAY + KEEP_DAYS * DAY; // +1 day: the end of the last day
};

const pages = async (params) => {
  const Items = []; let ExclusiveStartKey;
  do {
    const r = await db.query({ ...params, ExclusiveStartKey });
    Items.push(...(r.Items || [])); ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return Items;
};

const inChunks = async (items, fn, size = 10) => {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
};

/** Move every record of an event to one expiry time (after its dates change or it ends). */
const restampExpiry = async (eventId, ttl) => {
  const setTtl = (TableName, Key) => db.update(TableName, Key, 'SET #ttl = :t', { ':t': ttl }, { '#ttl': 'ttl' })
    .catch((e) => console.warn('ttl update failed', TableName, e.message));
  const [members, tasks, expenses, announcements] = await Promise.all([
    pages({ TableName: process.env.MEMBERS_TABLE, KeyConditionExpression: 'eventId = :e', ExpressionAttributeValues: { ':e': eventId }, ProjectionExpression: 'userId' }),
    pages({ TableName: process.env.TASKS_TABLE, IndexName: 'eventId-index', KeyConditionExpression: 'eventId = :e', ExpressionAttributeValues: { ':e': eventId }, ProjectionExpression: 'taskId' }),
    db.scanAll({ TableName: process.env.EXPENSES_TABLE, FilterExpression: 'eventId = :e', ExpressionAttributeValues: { ':e': eventId }, ProjectionExpression: 'expenseId' }).then((r) => r.Items || []).catch(() => []),
    pages({ TableName: process.env.UPDATES_TABLE, IndexName: 'eventId-createdAt-index', KeyConditionExpression: 'eventId = :e', FilterExpression: '#type = :a', ExpressionAttributeNames: { '#type': 'type' }, ExpressionAttributeValues: { ':e': eventId, ':a': 'ANNOUNCEMENT' }, ProjectionExpression: 'updateId' }).catch(() => []),
  ]);
  await setTtl(process.env.EVENTS_TABLE, { eventId });
  await inChunks(members, (m) => setTtl(process.env.MEMBERS_TABLE, { eventId, userId: m.userId }));
  await inChunks(tasks, (t) => setTtl(process.env.TASKS_TABLE, { taskId: t.taskId }));
  await inChunks(expenses, (x) => setTtl(process.env.EXPENSES_TABLE, { expenseId: x.expenseId }));
  await inChunks(announcements, (a) => setTtl(process.env.UPDATES_TABLE, { updateId: a.updateId }));
  return { members: members.length, tasks: tasks.length, expenses: expenses.length, announcements: announcements.length };
};

module.exports = { eventExpiry, restampExpiry, KEEP_DAYS };
