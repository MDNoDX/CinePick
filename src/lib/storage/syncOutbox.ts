export type OutboxMutationKind =
  | 'settings'
  | 'movie-state'
  | 'upsert-list'
  | 'delete-list'
  | 'remove-list-item'
  | 'duel-session'
  | 'duel-taste';

export interface OutboxEntry {
  id: string;
  kind: OutboxMutationKind;
  dedupeKey: string;
  payload: unknown;
  createdAt: string;
  attempts: number;
  /** Firebase uid of the account that queued the mutation. */
  ownerUid?: string;
}

export type OutboxStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const OUTBOX_STORAGE_KEY = 'cinepick_sync_outbox_v1';
const MAX_OUTBOX_ENTRIES = 100;
const MAX_RETRY_ATTEMPTS = 8;

function resolveStorage(storage?: OutboxStorageLike): OutboxStorageLike | null {
  if (storage) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadOutbox(storage?: OutboxStorageLike): OutboxEntry[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OutboxEntry =>
        Boolean(item && typeof item.kind === 'string' && typeof item.dedupeKey === 'string')
    );
  } catch {
    return [];
  }
}

function saveOutbox(entries: OutboxEntry[], storage?: OutboxStorageLike): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    if (entries.length === 0) {
      store.removeItem(OUTBOX_STORAGE_KEY);
    } else {
      store.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(entries.slice(-MAX_OUTBOX_ENTRIES)));
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function clearOutbox(storage?: OutboxStorageLike): void {
  saveOutbox([], storage);
}

export function enqueueOutboxMutation(
  kind: OutboxMutationKind,
  dedupeKey: string,
  payload: unknown,
  storage?: OutboxStorageLike,
  ownerUid?: string
): OutboxEntry[] {
  const current = loadOutbox(storage);
  let filtered = current;

  if (kind === 'delete-list') {
    filtered = current.filter(
      (entry) =>
        !(entry.kind === 'upsert-list' && entry.dedupeKey === dedupeKey) &&
        !(entry.kind === 'remove-list-item' && entry.dedupeKey.startsWith(`${dedupeKey}:`)) &&
        !(entry.kind === 'delete-list' && entry.dedupeKey === dedupeKey)
    );
  } else if (kind === 'settings') {
    const existing = current.find((e) => e.kind === 'settings' && e.dedupeKey === dedupeKey);
    const mergedPayload =
      existing &&
      typeof existing.payload === 'object' &&
      existing.payload !== null &&
      typeof payload === 'object' &&
      payload !== null
        ? { ...(existing.payload as Record<string, unknown>), ...(payload as Record<string, unknown>) }
        : payload;
    filtered = current.filter((e) => !(e.kind === 'settings' && e.dedupeKey === dedupeKey));
    payload = mergedPayload;
  } else {
    filtered = current.filter((e) => !(e.kind === kind && e.dedupeKey === dedupeKey));
  }

  const nextEntry: OutboxEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind,
    dedupeKey,
    payload,
    createdAt: new Date().toISOString(),
    attempts: 0,
    ...(ownerUid ? { ownerUid } : {}),
  };

  const next = [...filtered, nextEntry].slice(-MAX_OUTBOX_ENTRIES);
  saveOutbox(next, storage);
  return next;
}

export type OutboxExecutors = Record<OutboxMutationKind, (payload: unknown) => Promise<void>>;

export async function replaySyncOutbox(
  executors: OutboxExecutors,
  storage?: OutboxStorageLike,
  ownerUid?: string,
  /** Returns true once the signed-in account changed: replay stops and writes nothing more. */
  isStale: () => boolean = () => false
): Promise<{ syncedCount: number; remainingCount: number }> {
  // Never replay another account's queued writes: entries owned by someone else are dropped.
  const queue = loadOutbox(storage).filter(
    (entry) => !ownerUid || !entry.ownerUid || entry.ownerUid === ownerUid
  );
  if (queue.length === 0) {
    return { syncedCount: 0, remainingCount: 0 };
  }

  let syncedCount = 0;
  const remaining: OutboxEntry[] = [];

  for (let i = 0; i < queue.length; i += 1) {
    const entry = queue[i];
    const exec = executors[entry.kind];
    if (!exec) continue;
    if (isStale()) return { syncedCount, remainingCount: 0 };

    try {
      await exec(entry.payload);
      syncedCount += 1;
    } catch {
      const nextAttempts = (entry.attempts || 0) + 1;
      if (nextAttempts < MAX_RETRY_ATTEMPTS) {
        remaining.push({ ...entry, attempts: nextAttempts });
      }
      // Keep subsequent entries intact if network dropped mid-replay
      for (let j = i + 1; j < queue.length; j += 1) {
        remaining.push(queue[j]);
      }
      break;
    }
  }

  if (isStale()) return { syncedCount, remainingCount: 0 };
  saveOutbox(remaining, storage);
  return { syncedCount, remainingCount: remaining.length };
}
