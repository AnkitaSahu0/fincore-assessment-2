import { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { query } from '../db/database.js';
import { logError, logInfo } from '../utils/logger.js';

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

const handlers = new Map<string, JobHandler>();
let bullQueue: Queue | null = null;

export function registerJobHandler(jobType: string, handler: JobHandler): void {
  handlers.set(jobType, handler);
}

/**
 * Enqueues a retry-safe, idempotent background job keyed by `jobKey`.
 * Uses PostgreSQL `background_jobs` deduplication + BullMQ (when Redis is enabled)
 * or safe in-process execution in local/test mode.
 */
export async function enqueueIdempotentJob(
  jobKey: string,
  jobType: string,
  payload: Record<string, unknown>,
): Promise<{ enqueued: boolean; duplicate: boolean }> {
  const inserted = await query<{ id: string }>(
    `INSERT INTO background_jobs (job_key, job_type, payload, status, attempts)
     VALUES ($1, $2, $3::jsonb, 'QUEUED', 0)
     ON CONFLICT (job_key) DO NOTHING
     RETURNING id`,
    [jobKey, jobType, JSON.stringify(payload)],
  );

  if (inserted.rowCount === 0) {
    return { enqueued: false, duplicate: true };
  }

  if (!env.useInMemoryQueue) {
    if (!bullQueue) {
      bullQueue = new Queue('fincore-jobs', {
        connection: { url: env.REDIS_URL },
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: 500,
        },
      });
    }
    await bullQueue.add(jobType, { jobKey, ...payload }, { jobId: jobKey });
    return { enqueued: true, duplicate: false };
  }

  // In-memory / test mode: execute safely with bounded retries
  await processJobRecord(jobKey, jobType, payload);
  return { enqueued: true, duplicate: false };
}

export async function processJobRecord(
  jobKey: string,
  jobType: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const handler = handlers.get(jobType);
  if (!handler) {
    logError('job.missing_handler', { jobKey, jobType });
    return;
  }

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await query(
        `UPDATE background_jobs SET status = 'PROCESSING', attempts = $2, updated_at = NOW() WHERE job_key = $1`,
        [jobKey, attempt],
      );
      await handler(payload);
      await query(
        `UPDATE background_jobs SET status = 'COMPLETED', updated_at = NOW() WHERE job_key = $1`,
        [jobKey],
      );
      logInfo('job.completed', { jobKey, jobType, attempt });
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const finalStatus = attempt === maxAttempts ? 'DEAD_LETTER' : 'FAILED';
      await query(
        `UPDATE background_jobs SET status = $2, last_error = $3, updated_at = NOW() WHERE job_key = $1`,
        [jobKey, finalStatus, msg],
      );
      logError('job.failed', { jobKey, jobType, attempt, finalStatus, error: msg });
    }
  }
}

export async function closeQueue(): Promise<void> {
  if (bullQueue) {
    await bullQueue.close();
    bullQueue = null;
  }
}
