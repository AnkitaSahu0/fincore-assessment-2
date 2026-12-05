import { Worker } from 'bullmq';
import { env } from './config/env.js';
import { closeDb, runMigrations } from './db/database.js';
import { processJobRecord } from './jobs/queue.js';
import './modules/notifications/notifications.service.js';
import { logError, logInfo } from './utils/logger.js';

async function startWorker() {
  await runMigrations();
  const worker = new Worker(
    'fincore-jobs',
    async (job) => {
      const { jobKey, ...payload } = job.data as { jobKey: string; [k: string]: unknown };
      await processJobRecord(jobKey, job.name, payload);
    },
    {
      connection: { url: env.REDIS_URL },
      concurrency: 5,
    },
  );

  worker.on('ready', () => logInfo('worker.ready', { queue: 'fincore-jobs' }));
  worker.on('failed', (job, err) => logError('worker.job_failed', { jobId: job?.id, error: err.message }));

  const shutdown = async () => {
    await worker.close();
    await closeDb();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startWorker().catch((err) => {
  console.error('Worker startup failed:', err);
  process.exit(1);
});
