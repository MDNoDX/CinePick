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
    const { rows } = await createPool().query<{ bucket: string; count: number }>(
      `INSERT INTO ai_quota (bucket, day, count) VALUES ($1, CURRENT_DATE, 1), ('global', CURRENT_DATE, 1)
       ON CONFLICT (bucket, day) DO UPDATE SET count = ai_quota.count + 1
       RETURNING bucket, count`,
      [bucketFor(clientKey)]
    );
    const client = rows.find((r) => r.bucket !== 'global')?.count ?? 0;
    const global = rows.find((r) => r.bucket === 'global')?.count ?? 0;
    return client <= PER_CLIENT_DAILY && global <= GLOBAL_DAILY;
  } catch {
    disabledUntil = Date.now() + 60_000;
    return true;
  }
}
