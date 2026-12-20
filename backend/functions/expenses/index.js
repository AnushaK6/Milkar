const { v4: uuidv4 } = require('uuid');
const { db, ok, err, getUserId, storeNotification } = require('/opt/nodejs/utils');

// Sanity cap on a single request / spend (₹10 lakh) — catches typos like extra zeros
const MAX_AMOUNT = 1000000;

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
      const mem = await db.get(process.env.MEMBERS_TABLE, { eventId: task.Item.eventId, userId });
      if (mem.Item?.status !== 'approved') return err('Forbidden', 403);
      const amount = Math.round(Number(body.amount) * 100) / 100;
      const reason = String(body.reason || '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 300);
      if (!(amount > 0)) return err('Enter an amount more than 0');
      if (amount > MAX_AMOUNT) return err(`That's more than ₹${MAX_AMOUNT.toLocaleString('en-IN')} — please split it or check the amount`);
      if (reason.length < 3) return err('Say what the money is for (at least 3 characters)');

      const expenseId = uuidv4();
      const expense = {
        expenseId, taskId, eventId: task.Item.eventId,
        requestedBy: userId, amount: Number(amount), reason,
        status: 'pending',
        createdAt: new Date().toISOString(),
        editHistory: [],
        // expires with the rest of the event's data
        ...(task.Item.ttl ? { ttl: task.Item.ttl } : {}),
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
      // Would approving it go over the event budget?
      const money = await eventMoney(task.Item.eventId);
      const left = money.budget == null ? null : money.budget - money.approved;
      const budgetNote = left == null ? ''
        : amount > left ? ` ⚠ Over budget: only ${rupee(Math.max(0, left))} of the ${rupee(money.budget)} budget is left`
        : ` (${rupee(left)} of the budget left)`;
      for (const uid of notifyTargets) {
        await storeNotification(uid, task.Item.eventId, 'EXPENSE_REQUEST',
          `₹${amount} requested for "${task.Item.title}": ${reason}${budgetNote}`,
          { expenseId, taskId, actorId: userId });
      }

      return ok({ ...expense, budgetLeft: left, overBudgetIfApproved: left != null && amount > left }, 201);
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
      // Approvers see how much of the event budget is left for each request
      const money = isAdminOrPoster ? await eventMoney(task.Item.eventId) : null;
      const expenses = (result.Items || []).map((e) => {
        if (!isAdminOrPoster && e.requestedBy !== userId) {
          return { expenseId: e.expenseId, taskId: e.taskId, status: e.status, amount: e.amount };
        }
        return money ? { ...e, budget: money.budget, budgetLeft: budgetLeftFor(money, e) } : e;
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
    if (member.Item?.status !== 'approved') return err('Forbidden', 403);
    const role = member.Item?.role;
    const isApprover = ['creator', 'admin'].includes(role) || task.Item?.createdBy === userId;

    // Ledger model (best practice for volunteer reimbursements):
    //   request → approve (same / different amount) or decline
    //   → optional advance cash handed over by an approver
    //   → helper logs actual spend + receipt (re-loggable, every change kept)
    //   → approver settles the NET (spent − advance): org pays helper back, or
    //     helper returns unused change. Settlement records method + reference.
    // Every action appends to editHistory, so amounts can't be quietly changed.
    const now = () => new Date().toISOString();
    const appendHistory = async (entry, setExpr, values, names = {}) =>
      db.update(process.env.EXPENSES_TABLE, { expenseId },
        `${setExpr}, editHistory = list_append(if_not_exists(editHistory, :empty), :entry)`,
        { ...values, ':empty': [], ':entry': [{ ...entry, by: userId, at: now() }] }, names);
    const approvedCap = (e) => (e.approvedAmount ?? e.amount);

    // POST /expenses/:expenseId/approve — { verdict, approvedAmount?, reason? }
    if (method === 'POST' && path === `/expenses/${expenseId}/approve`) {
      if (!isApprover) return err('Forbidden', 403);
      if (expense.status === 'settled') return err('Already settled');
      const body = JSON.parse(event.body || '{}');
      let { verdict } = body;
      const reason = String(body.reason || '').slice(0, 300);
      if (!['approved', 'approved_different', 'declined'].includes(verdict)) return err('verdict must be approved, approved_different or declined');
      if (verdict === 'declined' && !reason) return err('Please give a reason when declining');
      let finalApproved = verdict === 'declined' ? 0 : expense.amount;
      if (verdict !== 'declined' && body.approvedAmount !== undefined && body.approvedAmount !== '') {
        finalApproved = Number(body.approvedAmount);
        if (!(finalApproved > 0) || finalApproved > MAX_AMOUNT) return err('Approved amount must be more than 0 and a sensible amount');
        if (finalApproved !== expense.amount) verdict = 'approved_different';
      }

      const overspent = expense.amountSpent != null && verdict !== 'declined' ? expense.amountSpent > finalApproved : false;
      // Event budget: everything else approved + this approval
      const money = await eventMoney(eventId);
      const approvedAfter = money.approved - approvedOf(expense) + (verdict === 'declined' ? 0 : finalApproved);
      const overBudget = verdict !== 'declined' && money.budget != null && approvedAfter > money.budget;
      await appendHistory({ action: verdict, approvedAmount: finalApproved, reason, ...(overBudget ? { overBudget: true, approvedTotal: approvedAfter, budget: money.budget } : {}) },
        'SET #status = :s, approvedAmount = :aa, approvalReason = :ar, approvedBy = :ab, approvedAt = :aat, overspent = :ov, approvedOverBudget = :ob',
        { ':s': verdict, ':aa': finalApproved, ':ar': reason, ':ab': userId, ':aat': now(), ':ov': overspent, ':ob': overBudget },
        { '#status': 'status' });
      if (overBudget) {
        for (const uid of await approverIds(eventId, task.Item?.createdBy)) {
          await storeNotification(uid, eventId, 'BUDGET_EXCEEDED',
            `⚠ ${rupee(finalApproved)} approved for "${expense.reason}" takes approved money to ${rupee(approvedAfter)}, ${rupee(approvedAfter - money.budget)} over the ${rupee(money.budget)} event budget`,
            { expenseId, taskId: expense.taskId, actorId: userId });
        }
      }

      const msg = verdict === 'declined'
        ? `Your request of ₹${expense.amount} for "${expense.reason}" was declined: ${reason}`
        : verdict === 'approved_different'
          ? `₹${finalApproved} approved (you asked ₹${expense.amount}) for "${expense.reason}"${reason ? ` — ${reason}` : ''}`
          : `₹${finalApproved} approved for "${expense.reason}"`;
      await storeNotification(expense.requestedBy, eventId, 'EXPENSE_DECISION', msg,
        { expenseId, taskId: expense.taskId, actorId: userId });
      return ok({ message: `Expense ${verdict}`, approvedAmount: finalApproved, overBudget, approvedTotal: approvedAfter, budget: money.budget });
    }

    // POST /expenses/:expenseId/advance — approver hands over cash up front
    if (method === 'POST' && path === `/expenses/${expenseId}/advance`) {
      if (!isApprover) return err('Forbidden', 403);
      if (!['approved', 'approved_different'].includes(expense.status)) return err('Approve the request before giving an advance');
      const body = JSON.parse(event.body || '{}');
      const amount = Number(body.amount);
      if (!(amount >= 0) || amount > MAX_AMOUNT) return err('amount must be 0 or more');
      await appendHistory({ action: 'advance', amount, method: body.method || 'cash' },
        'SET advanceGiven = :a, advanceMethod = :m, advanceBy = :b, advanceAt = :t',
        { ':a': amount, ':m': body.method || 'cash', ':b': userId, ':t': now() });
      await storeNotification(expense.requestedBy, eventId, 'EXPENSE_ADVANCE',
        `₹${amount} advance recorded for "${expense.reason}" — log what you spend when done`,
        { expenseId, taskId: expense.taskId, actorId: userId });
      return ok({ message: 'Advance recorded' });
    }

    // POST /expenses/:expenseId/log — log actual spend (helper; re-loggable until settled)
    if (method === 'POST' && path === `/expenses/${expenseId}/log`) {
      if (expense.requestedBy !== userId) return err('Only the person who requested can log spend', 403);
      if (expense.status === 'settled') return err('Already settled');
      if (expense.status === 'declined') return err('This request was declined');
      const body = JSON.parse(event.body || '{}');
      const { receiptUrl, receiptKey, note } = body;
      const spent = Number(body.amountSpent);
      if (!(spent >= 0)) return err('amountSpent is required');
      if (spent > MAX_AMOUNT) return err('That amount looks too large — check for extra zeros');

      const overspent = spent > approvedCap(expense);

      // Duplicate receipt: same file content (S3 ETag = MD5) used on another expense
      let receiptEtag = null; let duplicateFlag = false; let receiptTotal = null;
      if (receiptKey) {
        receiptEtag = await receiptFingerprint(receiptKey);
        if (receiptEtag) {
          const existing = await db.scanAll({
            TableName: process.env.EXPENSES_TABLE,
            FilterExpression: 'receiptEtag = :r AND expenseId <> :eid',
            ExpressionAttributeValues: { ':r': receiptEtag, ':eid': expenseId },
          });
          duplicateFlag = (existing.Items || []).length > 0;
        }
        receiptTotal = await readReceiptTotal(receiptKey);
      }
      const receiptMismatch = receiptTotal != null && Math.abs(receiptTotal - spent) > Math.max(1, spent * 0.02);

      // Event budget: everything else spent + this spend
      const money = await eventMoney(eventId);
      const spentAfter = money.spent - spentOf(expense) + spent;
      const spentOverBudget = money.budget != null && spentAfter > money.budget;

      const values = {
        ':as': spent, ':ru': receiptUrl || expense.receiptUrl || null, ':rk': receiptKey || expense.receiptKey || null,
        ':re': receiptEtag || expense.receiptEtag || null, ':rt': receiptTotal, ':rm': receiptMismatch,
        ':sn': String(note || '').slice(0, 300), ':la': now(), ':ov': overspent, ':df': duplicateFlag, ':sob': spentOverBudget,
      };
      await appendHistory({ action: expense.amountSpent != null ? 'spend_edited' : 'spend_logged', amountSpent: spent, previous: expense.amountSpent ?? null },
        'SET amountSpent = :as, receiptUrl = :ru, receiptKey = :rk, receiptEtag = :re, receiptTotal = :rt, receiptMismatch = :rm, spendNote = :sn, spendLoggedAt = :la, overspent = :ov, duplicateFlag = :df, spentOverBudget = :sob',
        values);

      // Tell the poster + admins: spend logged (and why it's flagged, if it is)
      const flags = [overspent && `over the approved ₹${approvedCap(expense)}`, duplicateFlag && 'receipt used before', receiptMismatch && `receipt says ₹${receiptTotal}`,
        spentOverBudget && `event spending is now ${rupee(spentAfter)}, over the ${rupee(money.budget)} budget`].filter(Boolean);
      for (const uid of await approverIds(eventId, task.Item?.createdBy)) {
        await storeNotification(uid, eventId, flags.length ? 'EXPENSE_FLAG' : 'EXPENSE_LOGGED',
          `₹${spent} spent on "${expense.reason}"${flags.length ? ` ⚠ ${flags.join(', ')}` : ' — ready to settle'}`,
          { expenseId, taskId: expense.taskId, actorId: userId });
      }
      return ok({ message: 'Spend logged', overspent, duplicateFlag, receiptTotal, receiptMismatch, spentOverBudget });
    }

    // POST /expenses/:expenseId/settle — { method, reference?, note?, amountSpent? }
    if (method === 'POST' && path === `/expenses/${expenseId}/settle`) {
      if (!isApprover) return err('Forbidden', 403);
      if (expense.status === 'settled') return err('Already settled');
      if (!['approved', 'approved_different'].includes(expense.status)) return err('Only approved requests can be settled');
      const body = JSON.parse(event.body || '{}');
      // An approver may confirm the spend themselves (e.g. no bill, told verbally)
      const spent = expense.amountSpent ?? (body.amountSpent !== undefined ? Number(body.amountSpent) : null);
      if (spent == null || !(spent >= 0)) return err('Log the amount spent before settling');
      const advance = expense.advanceGiven || 0;
      const net = spent - advance;
      const direction = net > 0 ? 'org_pays_helper' : net < 0 ? 'helper_returns' : 'even';
      const paymentMethod = String(body.method || 'cash').slice(0, 30);

      await appendHistory({ action: 'settled', amountSpent: spent, net, direction, method: paymentMethod, reference: body.reference || '' },
        'SET #status = :s, amountSpent = if_not_exists(amountSpent, :sp), settledAt = :sa, settledBy = :sb, paymentMethod = :pm, paymentRef = :pr, settleNote = :sn, settledAmount = :amt, settleDirection = :dir',
        { ':s': 'settled', ':sp': spent, ':sa': now(), ':sb': userId, ':pm': paymentMethod,
          ':pr': String(body.reference || '').slice(0, 80), ':sn': String(body.note || '').slice(0, 200),
          ':amt': Math.abs(net), ':dir': direction },
        { '#status': 'status' });

      const msg = direction === 'org_pays_helper' ? `₹${net} paid back to you for "${expense.reason}" (${paymentMethod})`
        : direction === 'helper_returns' ? `₹${-net} unused advance returned for "${expense.reason}" — settled`
        : `"${expense.reason}" is settled — advance matched spend`;
      await storeNotification(expense.requestedBy, eventId, 'EXPENSE_SETTLED', msg,
        { expenseId, taskId: expense.taskId, actorId: userId });
      return ok({ message: 'Expense settled', net, direction });
    }

    return err('Not found', 404);
  } catch (e) {
    console.error(e);
    return err('Internal server error', 500);
  }
};

// ─── helpers ────────────────────────────────────────────────────────────────
const { S3Client, HeadObjectCommand } = require('@aws-sdk/client-s3');
const s3 = new S3Client({ region: process.env.REGION });
let textractDisabled = false;

// ─── Event budget ───────────────────────────────────────────────────────────
// Money is checked against the event's budget (set when creating or editing
// the event, or on the Money tab). Going over is allowed but never silent:
// the approver is warned first, the expense is flagged, organisers are told.
const COUNTS_AS_APPROVED = new Set(['approved', 'approved_different', 'settled']);
const approvedOf = (e) => (COUNTS_AS_APPROVED.has(e.status) ? (e.approvedAmount ?? e.amount ?? 0) : 0);
const spentOf = (e) => (e.status === 'declined' ? 0 : (e.amountSpent || 0));

async function eventMoney(eventId) {
  const [ev, res] = await Promise.all([
    db.get(process.env.EVENTS_TABLE, { eventId }).then((r) => r.Item),
    db.scanAll({ TableName: process.env.EXPENSES_TABLE, FilterExpression: 'eventId = :eid', ExpressionAttributeValues: { ':eid': eventId } }),
  ]);
  const all = res.Items || [];
  const budget = Number(ev?.budget) > 0 ? Number(ev.budget) : null;
  return {
    budget, all,
    approved: all.reduce((t, e) => t + approvedOf(e), 0),
    spent: all.reduce((t, e) => t + spentOf(e), 0),
  };
}

// What's left of the budget for this expense: the budget minus everything
// else already approved (null when the event has no budget)
const budgetLeftFor = (money, e) => (money.budget == null ? null : money.budget - (money.approved - approvedOf(e)));

const rupee = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;

async function approverIds(eventId, posterId) {
  const members = await db.query({
    TableName: process.env.MEMBERS_TABLE,
    KeyConditionExpression: 'eventId = :eid',
    ExpressionAttributeValues: { ':eid': eventId },
  });
  const ids = new Set(posterId ? [posterId] : []);
  for (const m of members.Items || []) if (['creator', 'admin'].includes(m.role) && m.status === 'approved') ids.add(m.userId);
  return [...ids];
}

async function receiptFingerprint(key) {
  try {
    const h = await s3.send(new HeadObjectCommand({ Bucket: process.env.MEDIA_BUCKET, Key: key }));
    return `${(h.ETag || '').replace(/"/g, '')}:${h.ContentLength}`;
  } catch (e) { console.warn('receipt HeadObject failed:', e.message); return null; }
}

// Stretch goal: read the receipt total with Textract AnalyzeExpense. On the
// Free plan Textract is SCP-denied, so this quietly returns null (no flag).
async function readReceiptTotal(key) {
  if (textractDisabled || !/\.(jpe?g|png|pdf|tiff?)$/i.test(key)) return null;
  try {
    const { TextractClient, AnalyzeExpenseCommand } = require('@aws-sdk/client-textract');
    const tx = new TextractClient({ region: process.env.REGION });
    const r = await tx.send(new AnalyzeExpenseCommand({ Document: { S3Object: { Bucket: process.env.MEDIA_BUCKET, Name: key } } }));
    for (const doc of r.ExpenseDocuments || []) {
      const total = (doc.SummaryFields || []).find((f) => f.Type?.Text === 'TOTAL' || f.Type?.Text === 'AMOUNT_PAID');
      const n = total && Number(String(total.ValueDetection?.Text || '').replace(/[^\d.]/g, ''));
      if (n > 0) return n;
    }
    return null;
  } catch (e) {
    if (/AccessDenied|explicit deny|not authorized|SubscriptionRequired|Cannot find module/i.test(`${e.name} ${e.message}`)) textractDisabled = true;
    console.warn('Textract receipt read unavailable:', e.message || e.name);
    return null;
  }
}

// Event-level money view. Admins see every expense; a task's poster sees the
// expenses on their tasks; everyone else sees their own plus totals.
async function handleEventExpenses(eid, userId) {
  const m = await db.get(process.env.MEMBERS_TABLE, { eventId: eid, userId });
  if (!m.Item || m.Item.status !== 'approved') return err('Forbidden', 403);
  const isAdmin = ['creator', 'admin'].includes(m.Item.role);

  const [result, ev] = await Promise.all([
    db.scanAll({ TableName: process.env.EXPENSES_TABLE, FilterExpression: 'eventId = :eid', ExpressionAttributeValues: { ':eid': eid } }),
    db.get(process.env.EVENTS_TABLE, { eventId: eid }),
  ]);
  const all = result.Items || [];

  const taskIds = [...new Set(all.map((e) => e.taskId))];
  const tasks = Object.fromEntries((await Promise.all(taskIds.map((id) => db.get(process.env.TASKS_TABLE, { taskId: id }).then((r) => r.Item).catch(() => null))))
    .filter(Boolean).map((t) => [t.taskId, t]));
  const userIds = [...new Set(all.map((e) => e.requestedBy))];
  const names = Object.fromEntries((await Promise.all(userIds.map((id) => db.get(process.env.USERS_TABLE, { userId: id }).then((r) => r.Item).catch(() => null))))
    .filter(Boolean).map((u) => [u.userId, u.name]));

  const budget = Number(ev.Item?.budget) > 0 ? Number(ev.Item.budget) : null;
  const approvedTotal = all.reduce((t, e) => t + approvedOf(e), 0);
  const enrich = (e) => {
    const advance = e.advanceGiven || 0;
    const spent = e.amountSpent ?? null;
    const live = !['declined', 'settled'].includes(e.status);
    return {
      ...e,
      requesterName: names[e.requestedBy] || 'Member',
      taskTitle: tasks[e.taskId]?.title || '',
      canApprove: isAdmin || tasks[e.taskId]?.createdBy === userId,
      budget,
      budgetLeft: budget == null ? null : budget - (approvedTotal - approvedOf(e)),
      // + means the org owes the helper, − means the helper holds unused cash
      balance: live && spent != null ? spent - advance : live ? -advance : 0,
    };
  };
  const visible = all.filter((e) => isAdmin || e.requestedBy === userId || tasks[e.taskId]?.createdBy === userId).map(enrich);

  const totals = all.reduce((t, e) => {
    if (e.status === 'declined') return t;
    t.requested += e.amount || 0;
    if (['approved', 'approved_different', 'settled'].includes(e.status)) t.approved += e.approvedAmount ?? e.amount ?? 0;
    t.spent += e.amountSpent || 0;
    t.advanced += e.advanceGiven || 0;
    if (e.status === 'settled') t.settled += e.amountSpent || 0;
    if (e.status === 'pending') t.pending += 1;
    return t;
  }, { requested: 0, approved: 0, spent: 0, advanced: 0, settled: 0, pending: 0 });
  const people = {};
  for (const e of all.map(enrich)) {
    if (e.status === 'declined') continue;
    const p = (people[e.requestedBy] ||= { userId: e.requestedBy, name: e.requesterName, totalRequested: 0, totalApproved: 0, totalSpent: 0, totalSettled: 0, advance: 0, owed: 0, holding: 0, unsettled: 0 });
    p.totalRequested += e.amount || 0;
    if (e.status !== 'pending') p.totalApproved += e.approvedAmount ?? e.amount ?? 0;
    p.totalSpent += e.amountSpent || 0;
    p.advance += e.advanceGiven || 0;
    if (e.status === 'settled') p.totalSettled += e.amountSpent || 0;
    if (e.balance > 0) p.owed += e.balance;
    if (e.balance < 0) p.holding += -e.balance;
  }
  for (const p of Object.values(people)) p.unsettled = p.owed; // legacy field

  const mine = visible.filter((e) => e.requestedBy === userId);
  return ok({
    isAdmin,
    expenses: visible,
    mine,
    summary: isAdmin ? Object.values(people).sort((a, b) => b.owed - a.owed || b.holding - a.holding) : Object.values(people).filter((p) => p.userId === userId),
    totals, budget,
    overBudget: budget != null && totals.approved > budget,
    spentOverBudget: budget != null && totals.spent > budget,
    budgetLeft: budget == null ? null : budget - totals.approved,
    // legacy flat fields
    totalApproved: totals.approved, totalSpent: totals.spent,
  });
}
