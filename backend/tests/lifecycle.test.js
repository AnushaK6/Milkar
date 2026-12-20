// Run with: node --test backend/tests/*.test.js
// Simulates the milkar-task-lifecycle loop (check → act | wait → check) against
// nextStep, the way Step Functions runs it, to prove every milestone fires.
const test = require('node:test');
const assert = require('node:assert/strict');
const { nextStep, APPROACH_BEFORE, REMIND_BEFORE, ADMINS_AFTER } = require('../layers/shared/nodejs/lifecycle');

const HOUR = 3600 * 1000;
const FLAG_FOR = {
  SEND_APPROACHING: 'approachingSent',
  SEND_REMINDER: 'reminderSent',
  ESCALATE: 'escalatedToPoster',
  ESCALATE_ADMINS: 'escalatedToAdmins',
};

/** Run the loop until it ends; returns [{ action, at }] in ms relative to the deadline. */
const simulate = (task, startAt, { onAction, latencyMs = 1500, maxSteps = 200 } = {}) => {
  const deadline = Date.parse(task.deadline);
  let now = startAt;
  const log = [];
  for (let i = 0; i < maxSteps; i++) {
    const step = nextStep(task, now, task.lifecycleRunId);
    if (step.status === 'DONE') return { log, reason: step.reason, endedAt: now - deadline };
    if (step.status === 'WAIT') {
      assert.ok(step.waitSeconds >= 60, 'waits at least a minute');
      now += step.waitSeconds * 1000 + latencyMs;
      continue;
    }
    log.push({ action: step.status, at: now - deadline });
    task[FLAG_FOR[step.status]] = true;
    if (step.status === 'ESCALATE') task.status = 'escalated';
    if (onAction) onAction(step.status, task);
    now += latencyMs;
  }
  throw new Error('loop did not end');
};

const makeTask = (deadline, extra = {}) => ({
  taskId: 't1', status: 'open', claimedBy: [], deadline: new Date(deadline).toISOString(), lifecycleRunId: 'r1', ...extra,
});

test('an open task that nobody does goes through every milestone in order', () => {
  const created = Date.UTC(2027, 0, 1, 9);
  const task = makeTask(created + 3 * 24 * HOUR);
  const { log, reason } = simulate(task, created);
  assert.deepEqual(log.map((l) => l.action), ['SEND_APPROACHING', 'SEND_REMINDER', 'ESCALATE', 'ESCALATE_ADMINS']);
  const [approach, remind, escalate, admins] = log.map((l) => l.at);
  assert.ok(approach >= -APPROACH_BEFORE && approach < -APPROACH_BEFORE + 5 * 60 * 1000);
  assert.ok(remind >= -REMIND_BEFORE && remind < -REMIND_BEFORE + 5 * 60 * 1000);
  assert.ok(escalate >= 0 && escalate < 5 * 60 * 1000, 'escalates right at the deadline');
  assert.ok(admins >= ADMINS_AFTER && admins < ADMINS_AFTER + 5 * 60 * 1000);
  assert.equal(reason, 'escalated');
});

test('a claimed task skips the "needs someone" alert but is still reminded and escalated', () => {
  const created = Date.UTC(2027, 0, 1, 9);
  const task = makeTask(created + 10 * HOUR, { status: 'claimed', claimedBy: ['u1'] });
  const { log } = simulate(task, created);
  assert.deepEqual(log.map((l) => l.action), ['SEND_REMINDER', 'ESCALATE', 'ESCALATE_ADMINS']);
});

test('a deadline months away still gets its reminders (no 7-day cut-off)', () => {
  const created = Date.UTC(2027, 0, 1, 9);
  const task = makeTask(created + 90 * 24 * HOUR);
  const { log } = simulate(task, created);
  assert.deepEqual(log.map((l) => l.action), ['SEND_APPROACHING', 'SEND_REMINDER', 'ESCALATE', 'ESCALATE_ADMINS']);
});

test('finishing the task stops the loop', () => {
  const created = Date.UTC(2027, 0, 1, 9);
  const task = makeTask(created + 10 * HOUR, { status: 'claimed', claimedBy: ['u1'] });
  const { log, reason } = simulate(task, created, { onAction: (a, t) => { if (a === 'SEND_REMINDER') t.status = 'done'; } });
  assert.deepEqual(log.map((l) => l.action), ['SEND_REMINDER']);
  assert.equal(reason, 'done');
});

test('a task due within the hour is reminded at once, then escalated at the deadline', () => {
  const created = Date.UTC(2027, 0, 1, 9);
  const task = makeTask(created + 40 * 60 * 1000);
  const { log } = simulate(task, created);
  assert.deepEqual(log.map((l) => l.action), ['SEND_REMINDER', 'ESCALATE', 'ESCALATE_ADMINS']);
});

test('an older run stops once the deadline is moved and a new run starts', () => {
  const now = Date.UTC(2027, 0, 1, 9);
  const task = makeTask(now + 10 * HOUR, { lifecycleRunId: 'r2' });
  assert.deepEqual(nextStep(task, now, 'r1'), { status: 'DONE', reason: 'superseded' });
  assert.equal(nextStep(task, now, 'r2').status, 'WAIT');
});

test('cancelled, approved and needs-fixing tasks end the loop; no deadline ends it too', () => {
  const now = Date.UTC(2027, 0, 1, 9);
  for (const status of ['cancelled', 'approved', 'needs_fixing', 'done']) {
    assert.equal(nextStep(makeTask(now - HOUR, { status }), now).status, 'DONE');
  }
  assert.equal(nextStep({ status: 'open' }, now).status, 'DONE');
  assert.equal(nextStep(undefined, now).status, 'DONE');
});
