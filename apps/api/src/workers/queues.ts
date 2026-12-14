import { Queue, type JobsOptions } from 'bullmq';
import { createBullMQConnection } from '../lib/redis.js';
import { logger } from '../lib/logger.js';

export const WORKFLOW_QUEUE_NAME = 'neqtra-workflows';
export const SEQUENCE_QUEUE_NAME = 'neqtra-sequences';

export function getBullMQPrefix(): string {
  return process.env.BULLMQ_PREFIX?.trim() || 'neqtra';
}

export interface WorkflowExecuteJobData {
  executionId: string;
  organizationId: string;
  startNodeKey?: string;
  branchOverride?: 'approved' | 'rejected';
  actorId?: string | null;
}

export interface SequenceStepJobData {
  enrollmentId: string;
  organizationId: string;
  stepOrder: number;
  ignoreBusinessHours?: boolean;
}

export const DEFAULT_BULLMQ_JOB_OPTIONS: JobsOptions = {
  attempts: 4,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { count: 500 },
  removeOnFail: false, // Retain failed jobs in failed set for DLQ inspection
};

let workflowQueue: Queue | null = null;
let sequenceQueue: Queue | null = null;
let initializedPrefix: string | null = null;

function ensureQueues(): { workflowQueue: Queue; sequenceQueue: Queue } {
  const prefix = getBullMQPrefix();
  if (!workflowQueue || !sequenceQueue || initializedPrefix !== prefix) {
    initializedPrefix = prefix;
    workflowQueue = new Queue(WORKFLOW_QUEUE_NAME, {
      prefix,
      connection: createBullMQConnection('queue-workflows'),
      defaultJobOptions: DEFAULT_BULLMQ_JOB_OPTIONS,
    });
    sequenceQueue = new Queue(SEQUENCE_QUEUE_NAME, {
      prefix,
      connection: createBullMQConnection('queue-sequences'),
      defaultJobOptions: DEFAULT_BULLMQ_JOB_OPTIONS,
    });
  }
  return { workflowQueue, sequenceQueue };
}

export function getWorkflowQueue(): Queue {
  return ensureQueues().workflowQueue;
}

export function getSequenceQueue(): Queue {
  return ensureQueues().sequenceQueue;
}

/**
 * Enqueues a workflow execution (immediate or delayed) onto BullMQ with deterministic jobId.
 * Falls back gracefully when Redis is offline because WorkflowExecution / WorkflowSchedule
 * remain durably persisted in PostgreSQL.
 */
export async function enqueueWorkflowExecutionJob(
  data: WorkflowExecuteJobData & { delayMs?: number; idempotencySuffix?: string }
): Promise<{ queued: boolean; via: 'bullmq' | 'postgres-fallback'; jobId?: string; error?: string }> {
  const jobId = `wf_exec_${data.executionId}_${data.startNodeKey ?? 'root'}_${data.idempotencySuffix ?? 'run'}`;
  try {
    const queue = getWorkflowQueue();
    const job = await Promise.race([
      queue.add(
        'workflow.execute',
        {
          executionId: data.executionId,
          organizationId: data.organizationId,
          startNodeKey: data.startNodeKey,
          branchOverride: data.branchOverride,
          actorId: data.actorId ?? null,
        },
        {
          ...DEFAULT_BULLMQ_JOB_OPTIONS,
          jobId,
          ...(data.delayMs && data.delayMs > 0 ? { delay: data.delayMs } : {}),
        }
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('BullMQ workflow enqueue timeout')), 1_500)
      ),
    ]);
    return { queued: true, via: 'bullmq', jobId: job.id };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'BullMQ enqueue failed';
    logger.warn(
      { executionId: data.executionId, err: message },
      'BullMQ unavailable; PostgreSQL durable fallback will execute workflow'
    );
    return { queued: false, via: 'postgres-fallback', error: message };
  }
}

/**
 * Enqueues a single sequence enrollment step onto BullMQ with deterministic step-level jobId.
 */
export async function enqueueSequenceStepJob(
  data: SequenceStepJobData & { delayMs?: number; attemptTag?: number }
): Promise<{ queued: boolean; jobId?: string; error?: string }> {
  const jobId = `seq_${data.enrollmentId}_step_${data.stepOrder}_try_${data.attemptTag ?? 0}`;
  try {
    const queue = getSequenceQueue();
    const job = await Promise.race([
      queue.add(
        'sequence.step',
        {
          enrollmentId: data.enrollmentId,
          organizationId: data.organizationId,
          stepOrder: data.stepOrder,
          ignoreBusinessHours: data.ignoreBusinessHours,
        },
        {
          ...DEFAULT_BULLMQ_JOB_OPTIONS,
          jobId,
          ...(data.delayMs && data.delayMs > 0 ? { delay: data.delayMs } : {}),
        }
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('BullMQ sequence enqueue timeout')), 1_500)
      ),
    ]);
    return { queued: true, jobId: job.id };
  } catch (err) {
    return {
      queued: false,
      error: err instanceof Error ? err.message : 'Sequence enqueue failed',
    };
  }
}

export async function getBullMQQueueMetrics() {
  try {
    const { workflowQueue: wq, sequenceQueue: sq } = ensureQueues();
    const [wfCounts, seqCounts] = await Promise.race([
      Promise.all([
        wq.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed'),
        sq.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed'),
      ]),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Queue metrics timeout')), 1_500)),
    ]);
    return {
      available: true,
      prefix: getBullMQPrefix(),
      queues: {
        [WORKFLOW_QUEUE_NAME]: wfCounts,
        [SEQUENCE_QUEUE_NAME]: seqCounts,
      },
    };
  } catch (err) {
    return {
      available: false,
      prefix: getBullMQPrefix(),
      error: err instanceof Error ? err.message : 'BullMQ metrics unavailable',
      queues: {},
    };
  }
}

/**
 * Lists failed dead-letter jobs belonging strictly to the authenticated tenant organization.
 */
export async function getTenantFailedJobs(organizationId: string, limit = 25) {
  try {
    const { workflowQueue: wq, sequenceQueue: sq } = ensureQueues();
    const [wfFailed, seqFailed] = await Promise.race([
      Promise.all([wq.getFailed(0, 50), sq.getFailed(0, 50)]),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('DLQ query timeout')), 1_500)),
    ]);

    const format = (queueName: string, jobs: typeof wfFailed) =>
      jobs
        .filter((j) => (j.data as { organizationId?: string } | undefined)?.organizationId === organizationId)
        .map((j) => ({
          queue: queueName,
          id: j.id,
          name: j.name,
          attemptsMade: j.attemptsMade,
          failedReason: j.failedReason,
          timestamp: j.timestamp,
          finishedOn: j.finishedOn ?? null,
          data: j.data,
        }));

    return [...format(WORKFLOW_QUEUE_NAME, wfFailed), ...format(SEQUENCE_QUEUE_NAME, seqFailed)]
      .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
      .slice(0, limit);
  } catch {
    return [];
  }
}

export async function closeBullMQQueues(): Promise<void> {
  const wq = workflowQueue;
  const sq = sequenceQueue;
  workflowQueue = null;
  sequenceQueue = null;
  initializedPrefix = null;
  await Promise.all([wq?.close().catch(() => {}), sq?.close().catch(() => {})]);
}
