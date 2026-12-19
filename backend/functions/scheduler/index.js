const { db, storeNotification, sendEmail } = require('/opt/nodejs/utils');

exports.handler = async (event) => {
  const { action, taskId, eventId } = event;

  const taskRes = await db.get(process.env.TASKS_TABLE, { taskId });
  if (!taskRes.Item) return { status: 'DONE' };
  const task = taskRes.Item;

  if (['done', 'approved', 'cancelled'].includes(task.status)) return { status: 'DONE' };

  if (action === 'CHECK_STATUS') {
    const now = Date.now();
    const deadline = task.deadline ? new Date(task.deadline).getTime() : null;
    if (!deadline) return { status: 'DONE' };

    const sixHoursBefore = deadline - 6 * 3600 * 1000;
    const twoHoursBefore = deadline - 2 * 3600 * 1000;
    const isLate = now > deadline;
    const isAlmostDue = now >= twoHoursBefore && now < deadline;
    // 6-hour window: unclaimed tasks notify all members (not just poster)
    const isApproaching = now >= sixHoursBefore && now < twoHoursBefore;

    if (isLate && task.status !== 'escalated') return { status: 'ESCALATE' };
    if (isAlmostDue && !task.reminderSent) return { status: 'SEND_REMINDER' };
    if (isApproaching && !task.approachingSent &&
        (task.status === 'open' || task.status === 'help_requested'))
      return { status: 'SEND_APPROACHING' };
    return { status: 'DONE' };
  }

  // Notify ALL members when a task is approaching its deadline and nobody is on it
  if (action === 'SEND_APPROACHING') {
    const membersRes = await db.query({
      TableName: process.env.MEMBERS_TABLE,
      KeyConditionExpression: 'eventId = :eid',
      ExpressionAttributeValues: { ':eid': eventId },
    });
    for (const m of (membersRes.Items || []).filter((x) => x.status === 'approved')) {
      await storeNotification(m.userId, eventId, 'TASK_APPROACHING',
        `⏰ "${task.title}" needs someone — deadline in under 6 hours. Can you take it?`,
        { taskId });
    }
    await db.update(process.env.TASKS_TABLE, { taskId },
      'SET approachingSent = :a', { ':a': true }, {});
    return { status: 'APPROACHING_SENT' };
  }

  if (action === 'SEND_REMINDER') {
    const claimers = task.claimedBy || [];
    const isOpen = claimers.length === 0 || task.status === 'open' || task.status === 'help_requested';

    const membersRes = await db.query({
      TableName: process.env.MEMBERS_TABLE,
      KeyConditionExpression: 'eventId = :eid',
      ExpressionAttributeValues: { ':eid': eventId },
    });
    const approved = (membersRes.Items || []).filter((m) => m.status === 'approved');

    if (isOpen) {
      // Unclaimed near deadline — notify everyone
      for (const m of approved) {
        await storeNotification(m.userId, eventId, 'TASK_UNCLAIMED_REMINDER',
          `⏰ "${task.title}" is due very soon and still needs someone!`, { taskId });
      }
    } else {
      // Claimed — remind claimers and poster
      for (const claimerId of claimers) {
        await storeNotification(claimerId, eventId, 'TASK_DEADLINE_REMINDER',
          `Reminder: "${task.title}" is due soon`, { taskId });
        const userRes = await db.get(process.env.USERS_TABLE, { userId: claimerId });
        if (userRes.Item?.email && userRes.Item?.notifPrefs?.emailEnabled !== false) {
          await sendEmail(userRes.Item.email,
            `Reminder: "${task.title}" is due soon`,
            `<p>Hi ${userRes.Item.name},</p><p>Your task <strong>"${task.title}"</strong> is due very soon. Please complete it on time.</p>`);
        }
      }
      await storeNotification(task.createdBy, eventId, 'TASK_DEADLINE_REMINDER',
        `Your task "${task.title}" is due soon — claimers have been reminded`, { taskId });
    }

    await db.update(process.env.TASKS_TABLE, { taskId }, 'SET reminderSent = :r', { ':r': true }, {});
    return { status: 'REMINDER_SENT' };
  }

  if (action === 'ESCALATE') {
    if (!task.escalatedToPoster) {
      await storeNotification(task.createdBy, eventId, 'TASK_OVERDUE',
        `"${task.title}" is overdue!`, { taskId });
      await db.update(process.env.TASKS_TABLE, { taskId },
        'SET escalatedToPoster = :e, #status = :s',
        { ':e': true, ':s': 'escalated' }, { '#status': 'status' });

      const members = await db.query({
        TableName: process.env.MEMBERS_TABLE,
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': eventId },
      });
      for (const m of members.Items || []) {
        if (['creator', 'admin'].includes(m.role)) {
          await storeNotification(m.userId, eventId, 'TASK_ESCALATED',
            `Overdue task flagged: "${task.title}"`, { taskId });
        }
      }
    }
    return { status: 'DONE' };
  }

  return { status: 'DONE' };
};
