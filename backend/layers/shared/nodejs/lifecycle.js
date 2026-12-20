// Task lifecycle: what the milkar-task-lifecycle Step Functions workflow does
// next for a task, and how a run is started.
//
// The workflow is a loop: CheckTaskStatus → (act | wait) → CheckTaskStatus …
// `nextStep` decides each turn from the task as it is now, so a task that was
// claimed, finished, re-dated or cancelled in the meantime is always handled
// correctly. Milestones, relative to the deadline:
//   −6 h  nobody on it yet        → every member: "can you take it?"
//   −2 h  reminder                → people on it (and the poster), or everyone if still open
//    0    overdue                 → task flagged "escalated"; poster and people on it told
//   +1 h  still not done          → admins told
// Each milestone has a flag on the task, so it fires once per run.
//
// No AWS SDK is loaded at the top of this file, so `nextStep` can be unit-tested.

const HOUR = 3600 * 1000;
const APPROACH_BEFORE = 6 * HOUR;
const REMIND_BEFORE = 2 * HOUR;
const ADMINS_AFTER = 1 * HOUR;
const MIN_WAIT_SECONDS = 60;

const TERMINAL = new Set(['done', 'approved', 'cancelled', 'needs_fixing']);
const NEEDS_PEOPLE = new Set(['open', 'help_requested']);
const FLAGS = ['approachingSent', 'reminderSent', 'escalatedToPoster', 'escalatedToAdmins'];

/**
 * @param task  the task item (or undefined if it no longer exists)
 * @param now   epoch ms
 * @param runId the run asking; an older run whose id no longer matches stops
 * @returns { status: 'WAIT', waitSeconds } | { status: <action> } | { status: 'DONE', reason }
 */
const nextStep = (task, now = Date.now(), runId) => {
  if (!task) return { status: 'DONE', reason: 'task gone' };
  if (runId && task.lifecycleRunId && task.lifecycleRunId !== runId) return { status: 'DONE', reason: 'superseded' };
  if (TERMINAL.has(task.status)) return { status: 'DONE', reason: task.status };
  const deadline = task.deadline ? Date.parse(task.deadline) : NaN;
  if (Number.isNaN(deadline)) return { status: 'DONE', reason: 'no deadline' };

  const waitUntil = (t) => ({ status: 'WAIT', waitSeconds: Math.max(MIN_WAIT_SECONDS, Math.ceil((t - now) / 1000)) });

  if (now >= deadline) {
    if (!task.escalatedToPoster) return { status: 'ESCALATE' };
    if (task.escalatedToAdmins) return { status: 'DONE', reason: 'escalated' };
    if (now >= deadline + ADMINS_AFTER) return { status: 'ESCALATE_ADMINS' };
    return waitUntil(deadline + ADMINS_AFTER);
  }
  if (now >= deadline - REMIND_BEFORE) {
    if (!task.reminderSent) return { status: 'SEND_REMINDER' };
    return waitUntil(deadline);
  }
  if (now >= deadline - APPROACH_BEFORE) {
    if (!task.approachingSent && NEEDS_PEOPLE.has(task.status)) return { status: 'SEND_APPROACHING' };
    return waitUntil(deadline - REMIND_BEFORE);
  }
  return waitUntil(deadline - APPROACH_BEFORE);
};

/**
 * Start (or restart) the workflow for a task. A new run id is written to the
 * task first, so any older run for the same task stops at its next check.
 * Pass { reset: true } when the deadline moved, to re-arm every milestone.
 */
const startLifecycle = async ({ taskId, eventId, deadline }, { reset = false } = {}) => {
  if (!taskId || !deadline) return null;
  const { db } = require('./utils');
  const runId = String(Date.now());
  const sets = ['lifecycleRunId = :r', ...(reset ? FLAGS.map((f) => `${f} = :f`) : [])];
  await db.update(process.env.TASKS_TABLE, { taskId }, `SET ${sets.join(', ')}`,
    { ':r': runId, ...(reset ? { ':f': false } : {}) }, {});
  if (!process.env.STATE_MACHINE_ARN) return runId;
  const { SFNClient, StartExecutionCommand } = require('@aws-sdk/client-sfn');
  const sfn = new SFNClient({ region: process.env.REGION });
  await sfn.send(new StartExecutionCommand({
    stateMachineArn: process.env.STATE_MACHINE_ARN,
    name: `task-${taskId}-${runId}`.slice(0, 80),
    input: JSON.stringify({ taskId, eventId, runId }),
  })).catch((e) => console.warn('Step Functions start failed:', e.message));
  return runId;
};

module.exports = { nextStep, startLifecycle, TERMINAL, APPROACH_BEFORE, REMIND_BEFORE, ADMINS_AFTER };
