import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

/** True when any Postgres connection is configured. */
export const isDatabaseConfigured = () =>
  Boolean(process.env['DATABASE_URL'] || process.env['POSTGRES_URL'] || (process.env['SQL_HOST'] && process.env['SQL_DB_NAME']));

export const createPool = () => {
  if (!global._postgresPool) {
    // DATABASE_URL (e.g. Neon / Vercel Postgres, TLS) takes precedence over Cloud SQL SQL_* settings.
    const url = process.env['DATABASE_URL'] || process.env['POSTGRES_URL'];
    global._postgresPool = url
      ? new Pool({
          connectionString: url,
          ssl: /sslmode=disable/.test(url) ? false : { rejectUnauthorized: true },
          max: 5,
          connectionTimeoutMillis: 15000,
          idleTimeoutMillis: 10000,
        })
      : new Pool({
          host: process.env['SQL_HOST'],
          user: process.env['SQL_USER'],
          password: process.env['SQL_PASSWORD'],
          database: process.env['SQL_DB_NAME'],
          max: 10,
          connectionTimeoutMillis: 15000,
        });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
