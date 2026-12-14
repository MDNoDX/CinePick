import { createPool } from '../../src/db/index.ts';
import { TtlCache } from './cache.ts';

/**
 * Two-level provider cache.
 *  L1: small in-process TtlCache (per instance, fast repeat hits).
 *  L2: Postgres table `provider_cache` (survives restarts / serverless cold starts).
 *
 * Stale-while-revalidate: fresh -> return; stale -> return and refresh in background;
 * expired/missing -> load. A failed or invalid load never overwrites a valid stored value.
 */

export type CacheDataType = 'ratings' | 'metadata' | 'financials' | 'search' | 'person' | 'chart';

/** Freshness / staleness windows per data type (ms). */
export const CACHE_POLICY: Record<CacheDataType, { freshMs: number; staleMs: number }> = {
  ratings: { freshMs: 24 * 3600e3, staleMs: 14 * 24 * 3600e3 },
  metadata: { freshMs: 7 * 24 * 3600e3, staleMs: 60 * 24 * 3600e3 },
  financials: { freshMs: 30 * 24 * 3600e3, staleMs: 365 * 24 * 3600e3 },
  search: { freshMs: 6 * 3600e3, staleMs: 3 * 24 * 3600e3 },
  person: { freshMs: 14 * 24 * 3600e3, staleMs: 90 * 24 * 3600e3 },
  chart: { freshMs: 12 * 3600e3, staleMs: 7 * 24 * 3600e3 },
};

const SOURCE_VERSION = 'v1';
const l1 = new TtlCache(1500);
const inflight = new Map<string, Promise<unknown>>();

let tableReady: Promise<boolean> | null = null;
let disabledUntil = 0;

export function isDatabaseConfigured(): boolean {
  return Boolean(
    process.env.DATABASE_URL || process.env.POSTGRES_URL || (process.env.SQL_HOST && process.env.SQL_DB_NAME)
  );
}

function l2Available(): boolean {
  return isDatabaseConfigured() && Date.now() >= disabledUntil;
}

/** Circuit breaker: stop hitting the DB for a minute after a failure. */
function tripBreaker(err: unknown) {
  disabledUntil = Date.now() + 60_000;
  console.warn('[provider-cache] L2 disabled for 60s:', err instanceof Error ? err.message : 'unknown error');
}

async function ensureTable(): Promise<boolean> {
  if (!tableReady) {
    tableReady = createPool()
      .query(
        `CREATE TABLE IF NOT EXISTS provider_cache (
           cache_key text PRIMARY KEY,
           provider text NOT NULL,
           entity_id text NOT NULL,
           data_type text NOT NULL,
           locale text NOT NULL DEFAULT 'en',
           payload jsonb NOT NULL,
           retrieved_at timestamptz NOT NULL DEFAULT now(),
           fresh_until timestamptz NOT NULL,
           stale_until timestamptz NOT NULL,
           source_version text NOT NULL DEFAULT 'v1',
           validation_state text NOT NULL DEFAULT 'valid'
         );
         CREATE INDEX IF NOT EXISTS provider_cache_entity_idx ON provider_cache (provider, entity_id);`
      )
      .then(() => true)
      .catch((err) => {
        tableReady = null;
        tripBreaker(err);
        return false;
      });
  }
  return tableReady;
}

interface L2Row<T> {
  payload: T;
  fresh_until: Date;
  stale_until: Date;
}

async function readL2<T>(key: string): Promise<L2Row<T> | null> {
  if (!l2Available() || !(await ensureTable())) return null;
  try {
    const res = await createPool().query(
      `SELECT payload, fresh_until, stale_until FROM provider_cache
        WHERE cache_key = $1 AND source_version = $2 AND validation_state = 'valid'`,
      [key, SOURCE_VERSION]
    );
    return (res.rows[0] as L2Row<T> | undefined) ?? null;
  } catch (err) {
    tripBreaker(err);
    return null;
  }
}

async function writeL2(
  key: string,
  meta: { provider: string; entityId: string; dataType: CacheDataType; locale: string },
  payload: unknown,
  policy: { freshMs: number; staleMs: number }
): Promise<void> {
  if (!l2Available() || !(await ensureTable())) return;
  const now = Date.now();
  try {
    await createPool().query(
      `INSERT INTO provider_cache
         (cache_key, provider, entity_id, data_type, locale, payload, retrieved_at, fresh_until, stale_until, source_version, validation_state)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb, now(), $7, $8, $9, 'valid')
       ON CONFLICT (cache_key) DO UPDATE SET
         payload = EXCLUDED.payload, retrieved_at = now(), fresh_until = EXCLUDED.fresh_until,
         stale_until = EXCLUDED.stale_until, source_version = EXCLUDED.source_version, validation_state = 'valid'`,
      [
        key,
        meta.provider,
        meta.entityId,
        meta.dataType,
        meta.locale,
        JSON.stringify(payload),
        new Date(now + policy.freshMs),
        new Date(now + policy.staleMs),
        SOURCE_VERSION,
      ]
    );
  } catch (err) {
    tripBreaker(err);
  }
}

export interface CachedLoadOptions<T> {
  provider: string;
  entityId: string;
  dataType: CacheDataType;
  locale?: string;
  loader: () => Promise<T>;
  /** Return false for incomplete/failed payloads so they are not persisted. */
  isValid?: (value: T) => boolean;
}

/** Load through L1 -> L2 -> provider with stale-while-revalidate. */
export async function cachedProviderLoad<T>(opts: CachedLoadOptions<T>): Promise<T> {
  const locale = opts.locale || 'en';
  const key = `${opts.provider}:${opts.dataType}:${locale}:${opts.entityId}`;
  const policy = CACHE_POLICY[opts.dataType];
  const isValid = opts.isValid || (() => true);
  const meta = { provider: opts.provider, entityId: opts.entityId, dataType: opts.dataType, locale };

  const l1Hit = l1.get<T>(key);
  if (l1Hit && !l1Hit.isStale) return l1Hit.value;

  const refresh = (): Promise<T> => {
    const existing = inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const p = opts
      .loader()
      .then(async (value) => {
        if (isValid(value)) {
          l1.set(key, value, Math.min(policy.freshMs, 6 * 3600e3), Math.min(policy.staleMs, 24 * 3600e3));
          await writeL2(key, meta, value, policy);
        }
        return value;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };

  if (l1Hit) {
    void refresh().catch(() => undefined);
    return l1Hit.value;
  }

  const row = await readL2<T>(key);
  if (row) {
    const now = Date.now();
    if (now < new Date(row.fresh_until).getTime()) {
      l1.set(key, row.payload, Math.min(policy.freshMs, 6 * 3600e3));
      return row.payload;
    }
    if (now < new Date(row.stale_until).getTime()) {
      l1.set(key, row.payload, 60_000);
      void refresh().catch(() => undefined);
      return row.payload;
    }
  }

  return refresh();
}

export function getProviderCacheStats() {
  return { l1: l1.stats(), l2Enabled: l2Available() };
}
