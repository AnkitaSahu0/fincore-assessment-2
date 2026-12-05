import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';
import { env } from './config/env.js';
import { query, runMigrations } from './db/database.js';
import { seedSyntheticData } from './db/seed.js';
import { errorHandlerMiddleware, requestContextMiddleware, sendSuccess } from './middleware/context.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { disputesRouter } from './modules/disputes/disputes.routes.js';
import { opsRouter } from './modules/ops/ops.routes.js';
import { paymentsRouter } from './modules/payments/payments.routes.js';
import { statementsRouter } from './modules/statements/statements.routes.js';
import { transfersRouter } from './modules/transfers/transfers.routes.js';
import { walletsRouter } from './modules/wallets/wallets.routes.js';
import { metrics } from './utils/logger.js';

export function createApp() {
  const app = express();

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()),
      credentials: true,
    }),
  );

  // Capture rawBody for webhook HMAC-SHA256 verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf.toString('utf8');
      },
    }),
  );

  app.use(requestContextMiddleware);

  // Health, readiness & observability metrics
  app.get('/api/v1/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'fincore-api',
      environment: env.APP_ENV,
      simulatedMode: true,
      ts: new Date().toISOString(),
    });
  });

  app.get('/api/v1/ready', async (_req, res) => {
    try {
      await query('SELECT 1');
      res.status(200).json({ status: 'ready', db: env.usePglite ? 'pglite' : 'postgresql' });
    } catch {
      res.status(503).json({ status: 'not_ready' });
    }
  });

  app.get('/api/v1/metrics', (req, res) => {
    sendSuccess(req, res, 200, metrics);
  });

  // OpenAPI / Swagger UI (Assessment 13)
  const openapiPath = path.resolve(__dirname, '../../../docs/openapi.yaml');
  if (fs.existsSync(openapiPath)) {
    const spec = YAML.parse(fs.readFileSync(openapiPath, 'utf8'));
    app.use('/api/v1/docs', swaggerUi.serve, swaggerUi.setup(spec));
  }

  // Domain API v1 Routes
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/wallets', walletsRouter);
  app.use('/api/v1/transfers', transfersRouter);
  app.use('/api/v1/payments', paymentsRouter);
  app.use('/api/v1/disputes', disputesRouter);
  app.use('/api/v1/statements', statementsRouter);
  app.use('/api/v1/ops', opsRouter);

  app.use((req, res) => {
    res.status(404).json({
      success: false,
      data: null,
      error: { code: 'ROUTE_NOT_FOUND', message: `No route for ${req.method} ${req.originalUrl}` },
      requestId: req.requestId,
    });
  });

  app.use(errorHandlerMiddleware);
  return app;
}

const vercelApp = express();
let vercelReadyPromise: Promise<void> | null = null;

function ensureVercelBoot() {
  if (!vercelReadyPromise) {
    vercelReadyPromise = (async () => {
      await runMigrations();
      await seedSyntheticData();
    })().catch((err) => {
      vercelReadyPromise = null;
      throw err;
    });
  }
  return vercelReadyPromise;
}

vercelApp.use(async (_req, _res, next) => {
  try {
    await ensureVercelBoot();
    next();
  } catch (err) {
    next(err);
  }
});

vercelApp.use(createApp());

export default vercelApp;
