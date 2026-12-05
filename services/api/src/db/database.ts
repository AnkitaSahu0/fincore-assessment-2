import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { env } from '../config/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveMigrationsDir(): string {
  const candidates = [
    path.resolve(__dirname, '../../../../db/migrations'),
    path.resolve(__dirname, '../../migrations'),
    path.resolve(process.cwd(), 'migrations'),
    path.resolve(process.cwd(), 'db/migrations'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  throw new Error(`Unable to locate FinCore SQL migrations directory. Checked: ${candidates.join(', ')}`);
}

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

let pgPool: Pool | null = null;
let pgliteInstance: PGlite | null = null;
let pgliteQueue: Promise<void> = Promise.resolve();
let initialized = false;

function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = pgliteQueue.then(fn, fn);
  pgliteQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export async function getDbEngine(): Promise<{ kind: 'pglite' | 'pg' }> {
  if (env.usePglite) {
    if (!pgliteInstance) {
      if (env.NODE_ENV === 'test' || env.PGLITE_DATA_DIR === ':memory:') {
        pgliteInstance = new PGlite();
      } else {
        const resolved = path.resolve(__dirname, '../../../../', env.PGLITE_DATA_DIR);
        fs.mkdirSync(resolved, { recursive: true });
        pgliteInstance = new PGlite(resolved);
      }
      await pgliteInstance.waitReady;
    }
    return { kind: 'pglite' };
  }
  if (!pgPool) {
    pgPool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return { kind: 'pg' };
}

export async function query<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  const { kind } = await getDbEngine();
  if (kind === 'pglite' && pgliteInstance) {
    return runSerialized(async () => {
      const res = await pgliteInstance!.query<T>(sql, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    });
  }
  const res = await pgPool!.query(sql, params);
  return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
}

export async function withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
  const { kind } = await getDbEngine();
  if (kind === 'pglite' && pgliteInstance) {
    return runSerialized(async () => {
      const db = pgliteInstance!;
      await db.exec('BEGIN');
      const client: DbClient = {
        async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const res = await db.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
        },
      };
      try {
        const result = await fn(client);
        await db.exec('COMMIT');
        return result;
      } catch (err) {
        await db.exec('ROLLBACK');
        throw err;
      }
    });
  }

  const pgClient: PoolClient = await pgPool!.connect();
  const client: DbClient = {
    async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const res = await pgClient.query(sql, params);
      return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
    },
  };
  try {
    await pgClient.query('BEGIN');
    const result = await fn(client);
    await pgClient.query('COMMIT');
    return result;
  } catch (err) {
    await pgClient.query('ROLLBACK');
    throw err;
  } finally {
    pgClient.release();
  }
}

export async function runMigrations(): Promise<string[]> {
  const { kind } = await getDbEngine();
  const migrationsDir = resolveMigrationsDir();
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const applied: string[] = [];
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    if (kind === 'pglite' && pgliteInstance) {
      await runSerialized(async () => {
        await pgliteInstance!.exec(sql);
      });
    } else {
      await pgPool!.query(sql);
    }
    applied.push(file);
  }
  initialized = true;
  return applied;
}

export async function ensureDbReady(): Promise<void> {
  if (!initialized) {
    await runMigrations();
  }
}

export async function resetTestDatabase(): Promise<void> {
  if (pgliteInstance) {
    await pgliteInstance.close();
    pgliteInstance = null;
  }
  initialized = false;
  await runMigrations();
}

export async function closeDb(): Promise<void> {
  if (pgliteInstance) {
    await pgliteInstance.close();
    pgliteInstance = null;
  }
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  initialized = false;
}
