const { v4: uuidv4 } = require('uuid');
const { db, ok, err, getUserId, storeNotification } = require('/opt/nodejs/utils');

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const params = event.pathParameters || {};

  try {
    // POST /tasks/:taskId/expenses — request money
    const reqMatch = path.match(/^\/tasks\/([^/]+)\/expenses$/);
    if (method === 'POST' && reqMatch) {
      const taskId = reqMatch[1];
      const task = await db.get(process.env.TASKS_TABLE, { taskId });
      if (!task.Item) return err('Task not found', 404);
      if (!task.Item.claimedBy?.includes(userId)) return err('Only task claimers can request expenses');

      const body = JSON.parse(event.body || '{}');
      const { amount, reason } = body;
      if (!amount || !reason) return err('amount and reason are required');

      const expenseId = uuidv4();
      const expense = {
        expenseId, taskId, eventId: task.Item.eventId,
        requestedBy: userId, amount: Number(amount), reason,
        status: 'pending',
        createdAt: new Date().toISOString(),
        editHistory: [],
      };
      await db.put(process.env.EXPENSES_TABLE, expense);

      // Notify poster and event admins
      const notifyTargets = new Set([task.Item.createdBy]);
      const members = await db.query({
        TableName: process.env.MEMBERS_TABLE,
        KeyConditionExpression: 'eventId = :eid',
        ExpressionAttributeValues: { ':eid': task.Item.eventId },
      });
      for (const m of members.Items || []) {
        if (['creator', 'admin'].includes(m.role) && m.status === 'approved') notifyTargets.add(m.userId);
      }
      for (const uid of notifyTargets) {
        await storeNotification(uid, task.Item.eventId, 'EXPENSE_REQUEST',
          `₹${amount} requested for "${task.Item.title}": ${reason}`,
          { expenseId, taskId });
      }

      return ok(expense, 201);
    }

    // GET /tasks/:taskId/expenses
    const getTaskExpMatch = path.match(/^\/tasks\/([^/]+)\/expenses$/);
    if (method === 'GET' && getTaskExpMatch) {
      const taskId = getTaskExpMatch[1];
      const task = await db.get(process.env.TASKS_TABLE, { taskId });
      if (!task.Item) return err('Task not found', 404);
      const member = await db.get(process.env.MEMBERS_TABLE, { eventId: task.Item.eventId, userId });
      if (!member.Item) return err('Forbidden', 403);

      const result = await db.query({
        TableName: process.env.EXPENSES_TABLE,
        IndexName: 'taskId-index',
        KeyConditionExpression: 'taskId = :tid',
        ExpressionAttributeValues: { ':tid': taskId },
      });

      const isAdminOrPoster = ['creator', 'admin'].includes(member.Item.role) || task.Item.createdBy === userId;
      const expenses = (result.Items || []).map((e) => {
        if (!isAdminOrPoster && e.requestedBy !== userId) {
          return { expenseId: e.expenseId, taskId: e.taskId, status: e.status, amount: e.amount };
        }
        return e;
      });

      return ok(expenses);
    }

    const expenseId = params.expenseId;

    // GET /events/:eventId/expenses — event-level summary. This must run BEFORE
    // the per-expense guard below: this path has no {expenseId}, so the guard
    // would otherwise reject it with "expenseId required" and the Money tab
    // would never load updates.
    const eventExpMatchEarly = path.match(/^\/events\/([^/]+)\/expenses$/);
    if (method === 'GET' && eventExpMatchEarly) {
      return handleEventExpenses(eventExpMatchEarly[1], userId);
    }

    if (!expenseId) return err('expenseId required');

    const expRes = await db.get(process.env.EXPENSES_TABLE, { expenseId });
    if (!expRes.Item) return err('Expense not found', 404);
    const expense = expRes.Item;

    const task = await db.get(process.env.TASKS_TABLE, { taskId: expense.taskId });
    const eventId = expense.eventId;
    const member = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
    const role = member.Item?.role;
    const isApprover = ['creator', 'admin'].includes(role) || task.Item?.createdBy === userId;

    // POST /expenses/:expenseId/approve
    if (method === 'POST' && path === `/expenses/${expenseId}/approve`) {
      if (!isApprover) return err('Forbidden', 403);
      const body = JSON.parse(event.body || '{}');
      const { verdict, approvedAmount, reason } = body; // 'approved' | 'approved_different' | 'declined'

      const historyEntry = { action: verdict, by: userId, at: new Date().toISOString(), reason: reason || '' };
      const finalApproved = approvedAmount !== undefined ? Number(approvedAmount) : expense.amount;
      await db.update(process.env.EXPENSES_TABLE, { expenseId },
        'SET #status = :s, approvedAmount = :aa, approvalReason = :ar, approvedBy = :ab, approvedAt = :aat, editHistory = list_append(if_not_exists(editHistory, :empty), :entry)',
        {
          ':s': verdict,
          ':aa': finalApproved,
          ':ar': reason || '',
          ':ab': userId,
          ':aat': new Date().toISOString(),
          ':empty': [],
          ':entry': [historyEntry],
        },
        { '#status': 'status' }
      );

      // Spend may have been logged before approval — recompute the overspend
      // flag so approvals also surface amounts that now exceed the cap.
      if (expense.amountSpent !== undefined && expense.amountSpent !== null) {
        await db.update(process.env.EXPENSES_TABLE, { expenseId },
          'SET overspent = :o',
          { ':o': expense.amountSpent > finalApproved }, {}
        );
      }

      await storeNotification(expense.requestedBy, eventId, 'EXPENSE_DECISION',
        `Your expense request of ₹${expense.amount} was ${verdict}`,
        { expenseId });

      return ok({ message: `Expense ${verdict}` });
    }

    // POST /expenses/:expenseId/log — log actual spend
    if (method === 'POST' && path === `/expenses/${expenseId}/log`) {
      if (expense.requestedBy !== userId) return err('Forbidden', 403);
      const body = JSON.parse(event.body || '{}');
      const { amountSpent, receiptUrl, note } = body;
      if (amountSpent === undefined) return err('amountSpent is required');

      const spent = Number(amountSpent);
      const approved = expense.approvedAmount || expense.amount;
      const overspent = spent > approved;

      // Duplicate receipt detection
      let duplicateFlag = false;
      if (receiptUrl) {
        const existing = await db.scan({
          TableName: process.env.EXPENSES_TABLE,
          FilterExpression: 'receiptUrl = :r AND expenseId <> :eid',
          ExpressionAttributeValues: { ':r': receiptUrl, ':eid': expenseId },
        });
        duplicateFlag = (existing.Items || []).length > 0;
      }

      const historyEntry = { action: 'logged', by: userId, at: new Date().toISOString(), amountSpent: spent };
      await db.update(process.env.EXPENSES_TABLE, { expenseId },
        'SET amountSpent = :as, receiptUrl = :ru, spendNote = :sn, spendLoggedAt = :la, overspent = :ov, duplicateFlag = :df, editHistory = list_append(if_not_exists(editHistory, :empty), :entry)',
        {
          ':as': spent,
          ':ru': receiptUrl || null,
          ':sn': note || '',
          ':la': new Date().toISOString(),
          ':ov': overspent,
          ':df': duplicateFlag,
          ':empty': [],
          ':entry': [historyEntry],
        },
        {}
      );

      if (overspent || duplicateFlag) {
        await storeNotification(task.Item?.createdBy, eventId, 'EXPENSE_FLAG',
          `Expense flagged: ${overspent ? 'overspent' : ''} ${duplicateFlag ? 'duplicate receipt' : ''}`,
          { expenseId });
      }

      return ok({ message: 'Spend logged', overspent, duplicateFlag });
    }

    // POST /expenses/:expenseId/settle
    if (method === 'POST' && path === `/expenses/${expenseId}/settle`) {
      if (!isApprover) return err('Forbidden', 403);
      const body = JSON.parse(event.body || '{}');
      const { method: paymentMethod } = body;

      await db.update(process.env.EXPENSES_TABLE, { expenseId },
        'SET #status = :s, settledAt = :sa, settledBy = :sb, paymentMethod = :pm',
        {
          ':s': 'settled',
          ':sa': new Date().toISOString(),
          ':sb': userId,
          ':pm': paymentMethod || 'cash',
        },
        { '#status': 'status' }
      );

      await storeNotification(expense.requestedBy, eventId, 'EXPENSE_SETTLED',
        `₹${expense.amountSpent || expense.amount} has been settled`,
        { expenseId });

      return ok({ message: 'Expense settled' });
    }

    return err('Not found', 404);
  } catch (e) {
    console.error(e);
    return err('Internal server error', 500);
  }
};

// Shared handler for the event-level expense summary (admins see everything,
// members see only their own requests plus totals).
async function handleEventExpenses(eid, userId) {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId: eid, userId });
  if (!m.Item) return err('Forbidden', 403);
  const isAdmin = ['creator', 'admin'].includes(m.Item.role);

  const result = await db.scan({
    TableName: process.env.EXPENSES_TABLE,
    FilterExpression: 'eventId = :eid',
    ExpressionAttributeValues: { ':eid': eid },
  });

  const expenses = result.Items || [];
  if (!isAdmin) {
    const mine = expenses.filter((e) => e.requestedBy === userId);
    const totalApproved = expenses.reduce((s, e) => s + (e.approvedAmount || 0), 0);
    const totalSpent = expenses.reduce((s, e) => s + (e.amountSpent || 0), 0);
    return ok({ mine, totalApproved, totalSpent });
  }

  const summary = {};
  for (const e of expenses) {
    if (!summary[e.requestedBy]) summary[e.requestedBy] = { userId: e.requestedBy, totalRequested: 0, totalApproved: 0, totalSpent: 0, totalSettled: 0, unsettled: 0 };
    summary[e.requestedBy].totalRequested += e.amount || 0;
    summary[e.requestedBy].totalApproved += e.approvedAmount || 0;
    summary[e.requestedBy].totalSpent += e.amountSpent || 0;
    if (e.status === 'settled') summary[e.requestedBy].totalSettled += e.amountSpent || 0;
    else summary[e.requestedBy].unsettled += e.amountSpent || 0;
  }

  return ok({ expenses, summary: Object.values(summary) });
}
