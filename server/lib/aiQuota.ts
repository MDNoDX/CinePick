import { createHash } from 'node:crypto';
import { createPool, isDatabaseConfigured } from '../../src/db/index.ts';

/**
 * Daily AI request budget shared by every server instance (Postgres counter), on top of
 * the per-instance per-minute limiter. Keeps Gemini spend bounded on serverless hosts where
 * in-memory limits reset per instance. Fails open to the in-memory limiter if the DB is down.
 */
const PER_CLIENT_DAILY = Number(process.env.AI_DAILY_LIMIT_PER_CLIENT || 150);
const GLOBAL_DAILY = Number(process.env.AI_DAILY_LIMIT_GLOBAL || 4000);

let tableReady: Promise<boolean> | null = null;
let disabledUntil = 0;

function ensureTable(): Promise<boolean> {
  if (!tableReady) {
    tableReady = createPool()
      .query(
        `CREATE TABLE IF NOT EXISTS ai_quota (
           bucket text NOT NULL,
           day date NOT NULL,
           count integer NOT NULL DEFAULT 0,
           PRIMARY KEY (bucket, day)
         )`
      )
      .then(() => true)
      .catch(() => {
        tableReady = null;
        disabledUntil = Date.now() + 60_000;
        return false;
      });
  }
  return tableReady;
}

/** Hashes the client key so raw IPs are never stored. */
function bucketFor(clientKey: string): string {
  return 'c:' + createHash('sha256').update(clientKey).digest('hex').slice(0, 24);
}

export async function consumeAiQuota(clientKey: string): Promise<boolean> {
  if (!isDatabaseConfigured() || Date.now() < disabledUntil) return true;
  if (!(await ensureTable())) return true;
  try {
    // Count the client first; touch the global budget only for requests that pass,
    // so one client cannot drain the shared budget with rejected calls.
    const { rows } = await createPool().query<{ client_count: number | null; global_count: number | null }>(
      `WITH c AS (
         INSERT INTO ai_quota (bucket, day, count) VALUES ($1, CURRENT_DATE, 1)
         ON CONFLICT (bucket, day) DO UPDATE SET count = ai_quota.count + 1
           WHERE ai_quota.count < $2
         RETURNING count
       ), g AS (
         INSERT INTO ai_quota (bucket, day, count)
         SELECT 'global', CURRENT_DATE, 1 FROM c
         ON CONFLICT (bucket, day) DO UPDATE SET count = ai_quota.count + 1
           WHERE ai_quota.count < $3
         RETURNING count
       )
       SELECT (SELECT count FROM c) AS client_count, (SELECT count FROM g) AS global_count`,
      [bucketFor(clientKey), PER_CLIENT_DAILY, GLOBAL_DAILY]
    );
    return rows[0]?.client_count != null && rows[0]?.global_count != null;
  } catch {
    disabledUntil = Date.now() + 60_000;
    return true;
  }
}
