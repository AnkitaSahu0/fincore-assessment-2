import express from 'express';
import { createApp } from './app.js';
import { runMigrations } from './db/database.js';
import { seedSyntheticData } from './db/seed.js';

const rootApp = express();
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

rootApp.use(async (_req, _res, next) => {
  try {
    await initOnce();
    next();
  } catch (err) {
    next(err);
  }
});

rootApp.use(app);

export default rootApp;
