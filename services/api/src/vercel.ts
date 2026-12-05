import { createApp } from './app.js';
import { runMigrations } from './db/database.js';
import { seedSyntheticData } from './db/seed.js';

const app = createApp();
let readyPromise: Promise<void> | null = null;

async function initOnce() {
  if (!readyPromise) {
    readyPromise = (async () => {
      await runMigrations();
      await seedSyntheticData();
    })().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

export default async function handler(req: Parameters<typeof app>[0], res: Parameters<typeof app>[1]) {
  await initOnce();
  return app(req, res);
}
