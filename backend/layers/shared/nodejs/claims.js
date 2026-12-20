// Releasing a spot on a task, shared by "I can't do this" (tasks) and a member
// leaving or being removed (events).
//
// Atomic: removes exactly this person's entry from claimedBy and decrements
// the count read with it. If someone claimed or left in between, it reads the
// task again and retries, so the claim lock's count never drifts.
const { db } = require('./utils');

const releaseClaim = async (taskId, userId, task) => {
  let cur = task || (await db.get(process.env.TASKS_TABLE, { taskId })).Item;
  for (let attempt = 0; ; attempt++) {
    if (!cur) return { released: false, reason: 'gone' };
    const idx = (cur.claimedBy || []).indexOf(userId);
    if (idx < 0) return { released: false, reason: 'not on it' };
    const count = cur.claimedCount || 0;
    const newCount = Math.max(0, count - 1);
    const status = cur.status === 'help_requested' ? 'help_requested' : newCount === 0 ? 'open' : 'claimed';
    try {
      await db.update(process.env.TASKS_TABLE, { taskId },
        `REMOVE claimedBy[${idx}] SET claimedCount = :cc, #status = :s, updatedAt = :now`,
        { ':cc': newCount, ':s': status, ':now': new Date().toISOString(), ':uid': userId, ':count': count },
        { '#status': 'status' },
        `claimedBy[${idx}] = :uid AND claimedCount = :count`);
      return { released: true, status, claimedCount: newCount };
    } catch (e) {
      if (e.name !== 'ConditionalCheckFailedException' || attempt >= 4) throw e;
      cur = (await db.get(process.env.TASKS_TABLE, { taskId })).Item;
    }
  }
};

module.exports = { releaseClaim };
