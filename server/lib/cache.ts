interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  staleUntil: number;
  createdAt: number;
}

export class TtlCache {
  private store = new Map<string, CacheEntry<unknown>>();
  private inflight = new Map<string, Promise<unknown>>();
  private maxEntries: number;
  public hits = 0;
  public misses = 0;

  constructor(maxEntries = 600) {
    this.maxEntries = maxEntries;
  }

  get<T>(key: string): { value: T; isStale: boolean } | null {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return null;
    }
    const now = Date.now();
    if (now > entry.staleUntil) {
      this.store.delete(key);
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    // Refresh insertion order for basic LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    return {
      value: entry.value as T,
      isStale: now > entry.expiresAt,
    };
  }

  set<T>(key: string, value: T, ttlMs: number, staleTtlMs = ttlMs * 2): void {
    if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    const now = Date.now();
    this.store.set(key, {
      value,
      createdAt: now,
      expiresAt: now + ttlMs,
      staleUntil: now + Math.max(ttlMs, staleTtlMs),
    });
  }

  async getOrLoad<T>(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
    options?: { staleTtlMs?: number }
  ): Promise<{ value: T; cached: boolean }> {
    const hit = this.get<T>(key);
    if (hit && !hit.isStale) {
      return { value: hit.value, cached: true };
    }

    if (hit && hit.isStale) {
      // Stale-while-revalidate: trigger background refresh if not already inflight
      if (!this.inflight.has(key)) {
        const bg = loader()
          .then((fresh) => {
            this.set(key, fresh, ttlMs, options?.staleTtlMs ?? ttlMs * 2);
            return fresh;
          })
          .catch(() => hit.value)
          .finally(() => {
            this.inflight.delete(key);
          });
        this.inflight.set(key, bg);
      }
      return { value: hit.value, cached: true };
    }

    const existingInflight = this.inflight.get(key) as Promise<T> | undefined;
    if (existingInflight) {
      const val = await existingInflight;
      return { value: val, cached: true };
    }

    const promise = loader()
      .then((fresh) => {
        this.set(key, fresh, ttlMs, options?.staleTtlMs ?? ttlMs * 2);
        return fresh;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    const val = await promise;
    return { value: val, cached: false };
  }

  clear(): void {
    this.store.clear();
    this.hits = 0;
    this.misses = 0;
  }

  stats() {
    return {
      entries: this.store.size,
      hits: this.hits,
      misses: this.misses,
    };
  }
}

export const movieCache = new TtlCache(800);
export const aiCache = new TtlCache(200);
