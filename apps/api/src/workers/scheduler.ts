import { Worker, type Job } from 'bullmq';
import { prisma } from '@neqtra/database';
import { executeWorkflowRun } from '../modules/workflows/engine.js';
import { getChannelAdapter } from '../lib/adapters.js';
import { logger } from '../lib/logger.js';
import { realtimeBus } from '../lib/realtime.js';
import { createBullMQConnection } from '../lib/redis.js';
import { registerDistributedRateLimiter } from '../lib/redis-rate-limit.js';
import {
  computeScheduledResumeUtc,
  isBusinessHourInTimeZone,
  nextBusinessHourUtc,
  normalizeIanaTimeZone,
} from '../lib/timezone.js';
import {
  SEQUENCE_QUEUE_NAME,
  WORKFLOW_QUEUE_NAME,
  closeBullMQQueues,
  enqueueSequenceStepJob,
  enqueueWorkflowExecutionJob,
  getBullMQPrefix,
  getSequenceQueue,
  getWorkflowQueue,
  type SequenceStepJobData,
  type WorkflowExecuteJobData,
} from './queues.js';

export interface WorkerTickSummary {
  recoveredStalledExecutions: number;
  processedSchedules: number;
  deferredSchedules: number;
  processedSequenceSteps: number;
  stoppedSequences: number;
  failedDeliveries: number;
  lastRunAt: string;
}

let workerTimer: NodeJS.Timeout | null = null;
let inFlightTick: Promise<WorkerTickSummary> | null = null;
let shuttingDown = false;
let activeBullMQWorkers: { close: () => Promise<void> } | null = null;

let lastSummary: WorkerTickSummary = {
  recoveredStalledExecutions: 0,
  processedSchedules: 0,
  deferredSchedules: 0,
  processedSequenceSteps: 0,
  stoppedSequences: 0,
  failedDeliveries: 0,
  lastRunAt: new Date(0).toISOString(),
};

/**
 * Legacy helper preserved for backwards compatibility; evaluates UTC default window.
 * Production scheduling routes through workspace-timezone-aware `isBusinessHourInTimeZone`.
 */
export function isBusinessHourUtc(date = new Date()): boolean {
  return isBusinessHourInTimeZone(date, { timezone: 'UTC', startHour: 8, endHour: 18 });
}

/**
 * Processes a single WorkflowEnrollment step using PostgreSQL row-level optimistic claim locking,
 * workspace IANA timezone business hours, stop-on-reply / opt-out / meeting rules,
 * bounded exponential retries, and duplicate prevention.
 */
export async function processSingleEnrollmentStep(
  enrollmentId: string,
  options?: { ignoreBusinessHours?: boolean }
): Promise<'processed' | 'stopped' | 'failed' | 'deferred' | 'skipped'> {
  const now = new Date();
  const enr = await prisma.workflowEnrollment.findUnique({
    where: { id: enrollmentId },
    include: {
      sequence: {
        include: { steps: { orderBy: { stepOrder: 'asc' } } },
      },
    },
  });

  if (!enr || enr.status !== 'ACTIVE' || !enr.nextRunAt || enr.nextRunAt > now) {
    return 'skipped';
  }

  const [contact, workspace] = await Promise.all([
    prisma.contact.findFirst({ where: { id: enr.contactId, deletedAt: null } }),
    prisma.workspace.findUnique({
      where: { id: enr.workspaceId },
      select: { timezone: true, companyProfile: true },
    }),
  ]);

  if (!contact) {
    await prisma.workflowEnrollment.update({
      where: { id: enr.id },
      data: { status: 'CANCELLED', stopReason: 'Contact deleted', completedAt: now, nextRunAt: null },
    });
    return 'stopped';
  }

  if (enr.sequence.respectOptOut && contact.optedOut) {
    await prisma.workflowEnrollment.update({
      where: { id: enr.id },
      data: { status: 'STOPPED_OPT_OUT', stopReason: 'Contact opted out', completedAt: now, nextRunAt: null },
    });
    return 'stopped';
  }

  if (enr.sequence.stopOnReply) {
    const inboundReply = await prisma.message.findFirst({
      where: {
        organizationId: enr.organizationId,
        direction: 'INBOUND',
        createdAt: { gte: enr.enrolledAt },
        conversation: { contactId: contact.id },
      },
      select: { id: true },
    });
    if (inboundReply) {
      await prisma.workflowEnrollment.update({
        where: { id: enr.id },
        data: { status: 'STOPPED_REPLY', stopReason: 'Prospect replied', completedAt: now, nextRunAt: null },
      });
      return 'stopped';
    }
  }

  if (enr.sequence.stopOnMeeting && enr.leadId) {
    const meeting = await prisma.meeting.findFirst({
      where: {
        leadId: enr.leadId,
        status: { in: ['PROPOSED', 'CONFIRMED', 'RESCHEDULED'] },
      },
      select: { id: true },
    });
    if (meeting) {
      await prisma.workflowEnrollment.update({
        where: { id: enr.id },
        data: { status: 'STOPPED_MEETING', stopReason: 'Meeting scheduled', completedAt: now, nextRunAt: null },
      });
      return 'stopped';
    }
  }

  const step = enr.sequence.steps[enr.currentStep];
  if (!step) {
    await prisma.workflowEnrollment.update({
      where: { id: enr.id },
      data: { status: 'COMPLETED', completedAt: now, nextRunAt: null },
    });
    return 'skipped';
  }

  // Respect optional workspace business-hour configuration if enabled on workspace profile
  const profileBh = (
    workspace?.companyProfile as {
      businessHours?: { enabled?: boolean; startHour?: number; endHour?: number; workDays?: number[] };
    } | null
  )?.businessHours;
  const workspaceTz = normalizeIanaTimeZone(workspace?.timezone);

  if (!options?.ignoreBusinessHours && profileBh?.enabled) {
    const policy = {
      timezone: workspaceTz,
      startHour: profileBh.startHour,
      endHour: profileBh.endHour,
      workDays: profileBh.workDays,
    };
    if (!isBusinessHourInTimeZone(now, policy)) {
      const nextWindow = nextBusinessHourUtc(now, policy);
      await prisma.workflowEnrollment.updateMany({
        where: { id: enr.id, status: 'ACTIVE', currentStep: enr.currentStep },
        data: { nextRunAt: nextWindow },
      });
      return 'deferred';
    }
  }

  // Atomic optimistic claim so concurrent workers (even across replicas) NEVER double-send
  const claimed = await prisma.workflowEnrollment.updateMany({
    where: {
      id: enr.id,
      status: 'ACTIVE',
      currentStep: enr.currentStep,
      nextRunAt: { lte: now },
    },
    data: { nextRunAt: null },
  });
  if (claimed.count !== 1) return 'skipped';

  const adapter = getChannelAdapter(step.channel);
  const bodyText = step.bodyTemplate
    .replace(/\{\{\s*firstName\s*\}\}/gi, contact.firstName)
    .replace(/\{\{\s*company\s*\}\}/gi, contact.company ?? '');

  const dispatch = await adapter.sendMessage({
    organizationId: enr.organizationId,
    workspaceId: enr.workspaceId,
    channel: step.channel,
    recipientAddress: contact.email,
    subject: step.subject ?? `Follow-up: ${enr.sequence.name}`,
    bodyText,
    idempotencyKey: `seq_${enr.id}_step_${step.stepOrder}`,
  });

  if (!dispatch.delivered) {
    const retryMatch = enr.stopReason?.match(/^\[retry=(\d+)\/3\]/);
    const priorRetries = retryMatch ? Number(retryMatch[1]) : 0;

    if (dispatch.retryable && priorRetries < 3) {
      const nextAttempts = priorRetries + 1;
      const backoffMs = Math.pow(2, priorRetries) * 60_000;
      await prisma.workflowEnrollment.update({
        where: { id: enr.id },
        data: {
          status: 'ACTIVE',
          stopReason: `[retry=${nextAttempts}/3] ${(dispatch.errorMessage ?? 'Transient delivery error').slice(0, 220)}`,
          nextRunAt: new Date(now.getTime() + backoffMs),
        },
      });
      return 'deferred';
    }

    await prisma.workflowEnrollment.update({
      where: { id: enr.id },
      data: {
        status: 'FAILED_DELIVERY',
        stopReason: dispatch.errorMessage ?? 'No connected sender channel available',
        completedAt: now,
        nextRunAt: null,
      },
    });
    realtimeBus.emit(
      enr.organizationId,
      'sequence.delivery_failed',
      { enrollmentId: enr.id, stepOrder: step.stepOrder, error: dispatch.errorMessage },
      enr.workspaceId
    );
    return 'failed';
  }

  const nextIdx = enr.currentStep + 1;
  const nextStep = enr.sequence.steps[nextIdx];
  const nextRunAt = nextStep
    ? computeScheduledResumeUtc(now, {
        delayDays: nextStep.delayDays,
        timezone: workspaceTz,
        businessHoursOnly: Boolean(profileBh?.enabled),
        startHour: profileBh?.startHour,
        endHour: profileBh?.endHour,
        workDays: profileBh?.workDays,
      })
    : null;

  await prisma.workflowEnrollment.update({
    where: { id: enr.id },
    data: nextStep
      ? {
          currentStep: nextIdx,
          nextRunAt,
          stopReason: null,
        }
      : {
          currentStep: nextIdx,
          status: 'COMPLETED',
          completedAt: now,
          nextRunAt: null,
          stopReason: null,
        },
  });

  return 'processed';
}

/**
 * Durable recovery sweep across PostgreSQL (stalled executions, delayed WorkflowSchedule rows,
 * and due WorkflowEnrollment follow-up steps). Works identically whether invoked via
 * BullMQ repeatable coordinator OR direct recovery fallback.
 */
export async function runWorkerRecoveryTick(options?: {
  staleThresholdMs?: number;
  ignoreBusinessHours?: boolean;
  organizationId?: string;
}): Promise<WorkerTickSummary> {
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - (options?.staleThresholdMs ?? 5 * 60 * 1000));

  let recoveredStalledExecutions = 0;
  let processedSchedules = 0;
  let deferredSchedules = 0;
  let processedSequenceSteps = 0;
  let stoppedSequences = 0;
  let failedDeliveries = 0;

  // 1. Recover stalled RUNNING workflow executions
  const stalled = await prisma.workflowExecution.findMany({
    where: {
      status: 'RUNNING',
      startedAt: { lt: staleCutoff },
      ...(options?.organizationId ? { organizationId: options.organizationId } : {}),
    },
    take: 20,
  });

  for (const exec of stalled) {
    const claimed = await prisma.workflowExecution.updateMany({
      where: { id: exec.id, status: 'RUNNING' },
      data: { status: 'PENDING', error: 'Recovered stalled execution after worker restart' },
    });
    if (claimed.count === 1) {
      recoveredStalledExecutions++;
      await executeWorkflowRun({
        executionId: exec.id,
        startNodeKey: exec.currentNodeKey ?? undefined,
      }).catch((err) => {
        logger.error({ err, executionId: exec.id }, 'Failed recovering stalled workflow execution');
      });
    }
  }

  // 2. Process due WorkflowSchedule rows atomically using Workspace / Schedule IANA timezones
  const dueSchedules = await prisma.workflowSchedule.findMany({
    where: {
      status: 'SCHEDULED',
      resumeAt: { lte: now },
      ...(options?.organizationId ? { organizationId: options.organizationId } : {}),
    },
    take: 25,
    orderBy: { resumeAt: 'asc' },
  });

  for (const sched of dueSchedules) {
    if (sched.businessHoursOnly && !options?.ignoreBusinessHours) {
      const ws = await prisma.workspace.findUnique({
        where: { id: sched.workspaceId },
        select: { timezone: true, companyProfile: true },
      });
      const profileBh = (
        ws?.companyProfile as {
          businessHours?: { startHour?: number; endHour?: number; workDays?: number[] };
        } | null
      )?.businessHours;
      const tz = normalizeIanaTimeZone(
        sched.timezone && sched.timezone !== 'UTC' ? sched.timezone : ws?.timezone
      );
      const policy = {
        timezone: tz,
        startHour: profileBh?.startHour ?? 9,
        endHour: profileBh?.endHour ?? 17,
        workDays: profileBh?.workDays ?? [1, 2, 3, 4, 5],
      };

      if (!isBusinessHourInTimeZone(now, policy)) {
        const nextWindow = nextBusinessHourUtc(now, policy);
        await prisma.workflowSchedule.updateMany({
          where: { id: sched.id, status: 'SCHEDULED' },
          data: { resumeAt: nextWindow },
        });
        deferredSchedules++;
        continue;
      }
    }

    const claimed = await prisma.workflowSchedule.updateMany({
      where: { id: sched.id, status: 'SCHEDULED' },
      data: { status: 'PROCESSING' },
    });
    if (claimed.count !== 1) continue;

    try {
      await executeWorkflowRun({
        executionId: sched.executionId,
        startNodeKey: sched.nextNodeKey,
      });
      await prisma.workflowSchedule.update({
        where: { id: sched.id },
        data: { status: 'COMPLETED' },
      });
      processedSchedules++;
    } catch {
      await prisma.workflowSchedule.update({
        where: { id: sched.id },
        data: { status: 'FAILED' },
      });
    }
  }

  // 3. Process due WorkflowEnrollment follow-up sequences safely
  const dueEnrollments = await prisma.workflowEnrollment.findMany({
    where: {
      status: 'ACTIVE',
      nextRunAt: { lte: now },
      ...(options?.organizationId ? { organizationId: options.organizationId } : {}),
    },
    select: { id: true },
    take: 25,
    orderBy: { nextRunAt: 'asc' },
  });

  for (const item of dueEnrollments) {
    const outcome = await processSingleEnrollmentStep(item.id, {
      ignoreBusinessHours: options?.ignoreBusinessHours,
    });
    if (outcome === 'processed') processedSequenceSteps++;
    else if (outcome === 'stopped') stoppedSequences++;
    else if (outcome === 'failed') failedDeliveries++;
  }

  lastSummary = {
    recoveredStalledExecutions,
    processedSchedules,
    deferredSchedules,
    processedSequenceSteps,
    stoppedSequences,
    failedDeliveries,
    lastRunAt: new Date().toISOString(),
  };

  return lastSummary;
}

/**
 * Coordinates scheduled enrollments onto BullMQ `sequence.step` jobs across distributed instances.
 */
export async function dispatchDueSequenceJobsToBullMQ(organizationId?: string): Promise<number> {
  const due = await prisma.workflowEnrollment.findMany({
    where: {
      status: 'ACTIVE',
      nextRunAt: { lte: new Date() },
      ...(organizationId ? { organizationId } : {}),
    },
    select: { id: true, organizationId: true, currentStep: true, stopReason: true },
    take: 50,
    orderBy: { nextRunAt: 'asc' },
  });

  let dispatched = 0;
  for (const enr of due) {
    const retryMatch = enr.stopReason?.match(/^\[retry=(\d+)\/3\]/);
    const attemptTag = retryMatch ? Number(retryMatch[1]) : 0;
    const res = await enqueueSequenceStepJob({
      enrollmentId: enr.id,
      organizationId: enr.organizationId,
      stepOrder: enr.currentStep,
      attemptTag,
    });
    if (res.queued) dispatched++;
  }
  return dispatched;
}

/**
 * Spawns BullMQ Worker consumers for both workflow execution and sequence steps.
 * Safe to invoke concurrently across multiple processes or worker containers.
 */
export function createBullMQWorkers(options?: { workerId?: string; concurrency?: number }) {
  const prefix = getBullMQPrefix();
  const workerId = options?.workerId ?? `worker-${process.pid}`;
  const concurrency = options?.concurrency ?? 5;

  const workflowWorker = new Worker(
    WORKFLOW_QUEUE_NAME,
    async (job: Job) => {
      if (job.name === 'workflow.execute') {
        const data = job.data as WorkflowExecuteJobData;
        await executeWorkflowRun({
          executionId: data.executionId,
          startNodeKey: data.startNodeKey,
          branchOverride: data.branchOverride,
          actorId: data.actorId,
        });
        return { executionId: data.executionId, workerId };
      }

      if (job.name === 'workflow.recovery-sweep') {
        const summary = await runWorkerRecoveryTick();
        return { summary, workerId };
      }

      return { ignored: true, name: job.name };
    },
    {
      prefix,
      concurrency,
      connection: createBullMQConnection(`${workerId}-wf`),
    }
  );

  const sequenceWorker = new Worker(
    SEQUENCE_QUEUE_NAME,
    async (job: Job) => {
      if (job.name === 'sequence.step') {
        const data = job.data as SequenceStepJobData;
        const outcome = await processSingleEnrollmentStep(data.enrollmentId, {
          ignoreBusinessHours: data.ignoreBusinessHours,
        });
        return { enrollmentId: data.enrollmentId, outcome, workerId };
      }

      if (job.name === 'sequence.coordinator-tick') {
        const queued = await dispatchDueSequenceJobsToBullMQ();
        const summary = await runWorkerRecoveryTick();
        return { queued, summary, workerId };
      }

      return { ignored: true, name: job.name };
    },
    {
      prefix,
      concurrency,
      connection: createBullMQConnection(`${workerId}-seq`),
    }
  );

  for (const w of [workflowWorker, sequenceWorker]) {
    w.on('error', (err) => {
      logger.warn({ workerId, queue: w.name, err: err.message }, 'BullMQ worker error');
    });
    w.on('stalled', (jobId) => {
      logger.warn({ workerId, queue: w.name, jobId }, 'BullMQ job stalled and recovered');
    });
    w.on('failed', (job, err) => {
      logger.error(
        { workerId, queue: w.name, jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message },
        'BullMQ job failed'
      );
    });
  }

  return {
    workerId,
    workflowWorker,
    sequenceWorker,
    async close() {
      await Promise.all([
        workflowWorker.close().catch(() => {}),
        sequenceWorker.close().catch(() => {}),
      ]);
    },
  };
}

export function getWorkerTelemetry(): WorkerTickSummary & {
  running: boolean;
  shuttingDown: boolean;
  bullmqRunning: boolean;
} {
  return {
    ...lastSummary,
    running: Boolean(workerTimer || activeBullMQWorkers),
    bullmqRunning: Boolean(activeBullMQWorkers),
    shuttingDown,
  };
}

export async function startDurableWorker(intervalMs = 30_000): Promise<void> {
  if (workerTimer || activeBullMQWorkers) return;
  shuttingDown = false;

  registerDistributedRateLimiter();

  // Start BullMQ distributed consumers cleanly (auto-recovers if Redis blips/restarts)
  try {
    activeBullMQWorkers = createBullMQWorkers();

    const wq = getWorkflowQueue();
    const sq = getSequenceQueue();
    await Promise.race([
      Promise.all([
        wq.upsertJobScheduler(
          'workflow-recovery-sweep',
          { every: intervalMs },
          { name: 'workflow.recovery-sweep', data: {} }
        ),
        sq.upsertJobScheduler(
          'sequence-coordinator-tick',
          { every: intervalMs },
          { name: 'sequence.coordinator-tick', data: {} }
        ),
      ]),
      new Promise<void>((resolve) => setTimeout(resolve, 1_500)),
    ]);
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : 'BullMQ worker init failed' },
      'Continuing with PostgreSQL durable polling fallback'
    );
  }

  const tick = async () => {
    if (shuttingDown || inFlightTick) return;
    inFlightTick = runWorkerRecoveryTick().catch((err) => {
      logger.error({ err }, 'Durable worker tick error');
      return lastSummary;
    });
    await inFlightTick;
    inFlightTick = null;
  };

  void tick();
  workerTimer = setInterval(() => {
    void tick();
  }, intervalMs);
}

export async function stopDurableWorker(): Promise<void> {
  shuttingDown = true;
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
  if (inFlightTick) {
    await inFlightTick;
  }
  if (activeBullMQWorkers) {
    await activeBullMQWorkers.close();
    activeBullMQWorkers = null;
  }
  await closeBullMQQueues();
}

export { enqueueWorkflowExecutionJob, enqueueSequenceStepJob };
