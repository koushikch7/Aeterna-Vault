import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';
import { DATABASE_POOL_DEFAULTS } from '../config/defaults.ts';
import { parsePositiveIntEnv } from './scaleUtils.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = (): Pool => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: parsePositiveIntEnv(process.env.PG_POOL_MAX, DATABASE_POOL_DEFAULTS.postgresql.poolMax, 2, 200),
      idleTimeoutMillis: parsePositiveIntEnv(
        process.env.PG_IDLE_TIMEOUT_MS,
        DATABASE_POOL_DEFAULTS.postgresql.idleTimeoutMs,
        5_000,
        300_000
      ),
      connectionTimeoutMillis: parsePositiveIntEnv(
        process.env.PG_CONNECT_TIMEOUT_MS,
        DATABASE_POOL_DEFAULTS.postgresql.connectTimeoutMs,
        1_000,
        60_000
      ),
      statement_timeout: parsePositiveIntEnv(
        process.env.PG_STATEMENT_TIMEOUT_MS,
        DATABASE_POOL_DEFAULTS.postgresql.statementTimeoutMs,
        1_000,
        120_000
      ),
      allowExitOnIdle: false,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export async function closePostgresPool(): Promise<void> {
  if (global._postgresPool) {
    const active = global._postgresPool;
    global._postgresPool = undefined;
    await active.end();
  }
}

export const db = drizzle(pool, { schema });
