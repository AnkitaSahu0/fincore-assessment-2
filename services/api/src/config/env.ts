import { z } from 'zod';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  APP_ENV: z.string().default('local'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  API_HOST: z.string().default('0.0.0.0'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  DATABASE_URL: z.string().default('postgres://fincore:fincore_dev_password@localhost:5432/fincore'),
  USE_PGLITE: z.string().default('true'),
  PGLITE_DATA_DIR: z.string().default('./data/pglite'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  USE_INMEMORY_QUEUE: z.string().default('true'),
  JWT_ACCESS_SECRET: z.string().min(16).default('fincore_dev_access_secret_minimum_32_chars'),
  JWT_REFRESH_SECRET: z.string().min(16).default('fincore_dev_refresh_secret_minimum_32_chars'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),
  REAUTH_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  WEBHOOK_SIGNING_SECRET: z.string().default('fincore_sandbox_webhook_hmac_secret_2026'),
  WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().positive().default(300),
  ANALYTICS_URL: z.string().default('http://localhost:8000'),
  ANALYTICS_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
});

const parsed = envSchema.parse(process.env);

export const env = {
  ...parsed,
  PGLITE_DATA_DIR:
    process.env.PGLITE_DATA_DIR || (process.env.VERCEL ? '/tmp/fincore-pglite' : parsed.PGLITE_DATA_DIR),
  usePglite:
    parsed.USE_PGLITE === 'true' ||
    parsed.NODE_ENV === 'test' ||
    (Boolean(process.env.VERCEL) && !process.env.DATABASE_URL),
  useInMemoryQueue:
    parsed.USE_INMEMORY_QUEUE === 'true' || parsed.NODE_ENV === 'test' || !process.env.REDIS_URL,
};
