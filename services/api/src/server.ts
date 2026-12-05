import { createApp } from './app.js';
import { env } from './config/env.js';
import { closeDb, runMigrations } from './db/database.js';
import { seedSyntheticData } from './db/seed.js';
import { closeQueue } from './jobs/queue.js';
import { logInfo } from './utils/logger.js';

async function bootstrap() {
  await runMigrations();
  const seed = await seedSyntheticData();
  const app = createApp();

  const server = app.listen(env.API_PORT, env.API_HOST, () => {
    logInfo('api.started', {
      port: env.API_PORT,
      host: env.API_HOST,
      dbEngine: env.usePglite ? 'pglite' : 'postgresql',
      seeded: seed.seeded,
    });
    console.log(`FinCore API listening on http://${env.API_HOST}:${env.API_PORT}/api/v1 (simulated=true)`);
  });

  const shutdown = async (signal: string) => {
    logInfo('api.shutdown', { signal });
    server.close(async () => {
      await closeQueue();
      await closeDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('Failed to start FinCore API:', err);
  process.exit(1);
});
