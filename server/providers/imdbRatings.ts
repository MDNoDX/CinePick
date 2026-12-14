import readline from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import type { Rating } from '../../src/types/movie.ts';

interface ImdbRatingEntry {
  rating: number;
  votes: number;
}

interface RatingsIndex {
  ids: Uint32Array;
  ratings10: Uint8Array;
  votes: Uint32Array;
  count: number;
  loadedAt: string;
}

let indexData: RatingsIndex | null = null;
let loadPromise: Promise<RatingsIndex | null> | null = null;
let lastError: string | null = null;

function parseTtNumber(tconst: string): number {
  if (!tconst.startsWith('tt')) return -1;
  const num = Number(tconst.slice(2));
  return Number.isInteger(num) && num > 0 ? num : -1;
}

async function downloadAndIndexImdbRatings(): Promise<RatingsIndex | null> {
  try {
    const res = await fetch('https://datasets.imdbws.com/title.ratings.tsv.gz', {
      headers: { 'User-Agent': 'CinePick/1.0' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok || !res.body) {
      lastError = `IMDb dataset HTTP ${res.status}`;
      return null;
    }

    const gunzip = createGunzip();
    const nodeStream = Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream).pipe(gunzip);
    const rl = readline.createInterface({ input: nodeStream, crlfDelay: Infinity });

    // Pre-allocate ~2.1M slots; grow if needed
    let capacity = 2_200_000;
    let ids = new Uint32Array(capacity);
    let ratings10 = new Uint8Array(capacity);
    let votes = new Uint32Array(capacity);
    let count = 0;
    let isSorted = true;
    let prevId = 0;
    let isHeader = true;

    for await (const line of rl) {
      if (isHeader) {
        isHeader = false;
        continue;
      }
      const tab1 = line.indexOf('\t');
      if (tab1 <= 2) continue;
      const tab2 = line.indexOf('\t', tab1 + 1);
      if (tab2 <= tab1) continue;

      const idNum = parseTtNumber(line.slice(0, tab1));
      if (idNum <= 0) continue;

      const avg = Number(line.slice(tab1 + 1, tab2));
      const numVotes = Number(line.slice(tab2 + 1));
      if (!Number.isFinite(avg) || !Number.isFinite(numVotes)) continue;

      if (count >= capacity) {
        capacity = Math.floor(capacity * 1.4);
        const nextIds = new Uint32Array(capacity);
        const nextRatings = new Uint8Array(capacity);
        const nextVotes = new Uint32Array(capacity);
        nextIds.set(ids);
        nextRatings.set(ratings10);
        nextVotes.set(votes);
        ids = nextIds;
        ratings10 = nextRatings;
        votes = nextVotes;
      }

      if (idNum < prevId) isSorted = false;
      prevId = idNum;

      ids[count] = idNum;
      ratings10[count] = Math.max(0, Math.min(100, Math.round(avg * 10)));
      votes[count] = Math.max(0, Math.round(numVotes));
      count += 1;
    }

    // Ensure sorted order for O(log N) binary search
    if (!isSorted && count > 1) {
      const order = new Uint32Array(count);
      for (let i = 0; i < count; i++) order[i] = i;
      order.sort((a, b) => ids[a] - ids[b]);

      const sortedIds = new Uint32Array(count);
      const sortedRatings = new Uint8Array(count);
      const sortedVotes = new Uint32Array(count);
      for (let i = 0; i < count; i++) {
        const idx = order[i];
        sortedIds[i] = ids[idx];
        sortedRatings[i] = ratings10[idx];
        sortedVotes[i] = votes[idx];
      }
      ids = sortedIds;
      ratings10 = sortedRatings;
      votes = sortedVotes;
    } else {
      ids = ids.subarray(0, count);
      ratings10 = ratings10.subarray(0, count);
      votes = votes.subarray(0, count);
    }

    lastError = null;
    indexData = {
      ids,
      ratings10,
      votes,
      count,
      loadedAt: new Date().toISOString(),
    };
    return indexData;
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'IMDb dataset load failed';
    return null;
  }
}

export async function ensureImdbRatingsIndex(): Promise<RatingsIndex | null> {
  if (indexData) return indexData;
  if (!loadPromise) {
    loadPromise = downloadAndIndexImdbRatings().finally(() => {
      loadPromise = null;
    });
  }
  return loadPromise;
}

// Warm up in background on server import without blocking startup
void ensureImdbRatingsIndex();

function binarySearchId(ids: Uint32Array, count: number, target: number): number {
  let lo = 0;
  let hi = count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const val = ids[mid];
    if (val === target) return mid;
    if (val < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

export function lookupImdbRatingSync(imdbId: string | null | undefined): ImdbRatingEntry | null {
  if (!indexData || !imdbId) return null;
  const num = parseTtNumber(imdbId.trim());
  if (num <= 0) return null;
  const idx = binarySearchId(indexData.ids, indexData.count, num);
  if (idx === -1) return null;
  return {
    rating: Number((indexData.ratings10[idx] / 10).toFixed(1)),
    votes: indexData.votes[idx],
  };
}

export function buildMetahubPosterUrl(
  imdbId: string | null | undefined,
  size: 'small' | 'medium' | 'large' = 'medium'
): string | null {
  if (!imdbId || !/^tt\d{5,}$/.test(imdbId.trim())) return null;
  return `https://images.metahub.space/poster/${size}/${imdbId.trim()}/img`;
}

export interface WeightedImdbEntry {
  imdbId: string;
  rating: number;
  votes: number;
  weightedScore: number;
}

export async function getTopWeightedImdbEntries(
  limit = 140,
  minVotes = 220_000
): Promise<WeightedImdbEntry[]> {
  await Promise.race([ensureImdbRatingsIndex(), new Promise((r) => setTimeout(r, 4500))]);
  if (!indexData) return [];

  const C = 7.0;
  const entries: WeightedImdbEntry[] = [];
  const { ids, ratings10, votes, count } = indexData;

  for (let i = 0; i < count; i += 1) {
    const v = votes[i];
    if (v < minVotes) continue;
    const r = ratings10[i] / 10;
    if (r < 7.8) continue;
    const weightedScore = (v / (v + minVotes)) * r + (minVotes / (v + minVotes)) * C;
    entries.push({
      imdbId: `tt${String(ids[i]).padStart(7, '0')}`,
      rating: Number(r.toFixed(1)),
      votes: v,
      weightedScore,
    });
  }

  entries.sort((a, b) => {
    if (Math.abs(b.weightedScore - a.weightedScore) > 0.0001) {
      return b.weightedScore - a.weightedScore;
    }
    return b.votes - a.votes;
  });

  return entries.slice(0, limit);
}

/**
 * Lists titles straight from IMDb's published ratings dataset. `rating` is the weighted rating
 * IMDb itself publishes; nothing is recomputed here.
 */
export async function listImdbDatasetEntries(options: {
  minVotes: number;
  sortBy: 'rating' | 'votes';
  limit: number;
}): Promise<Array<{ imdbId: string; rating: number; votes: number }>> {
  await Promise.race([ensureImdbRatingsIndex(), new Promise((r) => setTimeout(r, 6000))]);
  if (!indexData) return [];
  const { ids, ratings10, votes, count } = indexData;
  const out: Array<{ imdbId: string; rating: number; votes: number }> = [];
  for (let i = 0; i < count; i += 1) {
    if (votes[i] < options.minVotes) continue;
    out.push({
      imdbId: `tt${String(ids[i]).padStart(7, '0')}`,
      rating: ratings10[i] / 10,
      votes: votes[i],
    });
  }
  out.sort((a, b) =>
    options.sortBy === 'votes'
      ? b.votes - a.votes || b.rating - a.rating
      : b.rating - a.rating || b.votes - a.votes
  );
  return out.slice(0, options.limit);
}

export async function lookupImdbRating(
  imdbId: string | null | undefined,
  mediaType?: 'movie' | 'series' | 'animation' | null
): Promise<Rating | null> {
  if (!imdbId || !/^tt\d{5,}$/.test(imdbId.trim())) return null;
  const cleanId = imdbId.trim();
  await Promise.race([ensureImdbRatingsIndex(), new Promise((r) => setTimeout(r, 1200))]);
  const entry = lookupImdbRatingSync(cleanId);
  if (entry) {
    return {
      provider: 'IMDb',
      providerId: 'imdb_omdb',
      value: entry.rating,
      displayValue: `${entry.rating.toFixed(1)}/10`,
      scale: '10',
      voteCount: entry.votes,
      sourceUrl: `https://www.imdb.com/title/${cleanId}/`,
      updatedAt: indexData?.loadedAt || new Date().toISOString(),
      isAvailable: true,
      attributionNote: 'IMDb Official Dataset',
    };
  }

  const cinemeta = await lookupCinemetaMetadata(cleanId, mediaType);
  return cinemeta?.rating || null;
}

export interface CinemetaMetaResult {
  imdbId: string;
  title: string | null;
  releaseYear: number | null;
  runtime: number | null;
  awards: string | null;
  genres: string[];
  director: string | null;
  cast: string[];
  poster: string | null;
  background: string | null;
  description: string | null;
  mediaType: 'movie' | 'series' | 'animation' | null;
  rating: Rating | null;
}

interface RawCinemetaPayload {
  meta?: {
    id?: string;
    type?: string;
    name?: string;
    releaseInfo?: string;
    year?: string | number;
    runtime?: string;
    imdbRating?: string | number;
    awards?: string;
    genres?: string[];
    director?: string[];
    cast?: string[];
    poster?: string;
    background?: string;
    description?: string;
  };
}

const cinemetaCache = new Map<string, { expiresAt: number; value: CinemetaMetaResult | null }>();

function parseCinemetaRuntime(raw?: string): number | null {
  if (!raw) return null;
  const m = raw.match(/(\d+)/);
  if (!m) return null;
  const num = Number(m[1]);
  return Number.isFinite(num) && num > 0 && num <= 600 ? num : null;
}

function parseCinemetaYear(year?: string | number, releaseInfo?: string): number | null {
  if (typeof year === 'number' && year >= 1888 && year <= 2035) return year;
  const str = String(year || releaseInfo || '');
  const m = str.match(/(19\d{2}|20\d{2})/);
  return m ? Number(m[1]) : null;
}

async function fetchCinemetaType(
  imdbId: string,
  kind: 'movie' | 'series'
): Promise<RawCinemetaPayload['meta'] | null> {
  try {
    const res = await fetch(`https://v3-cinemeta.strem.io/meta/${kind}/${encodeURIComponent(imdbId)}.json`, {
      headers: { Accept: 'application/json', 'User-Agent': 'CinePick/1.0' },
      signal: AbortSignal.timeout(2600),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as RawCinemetaPayload;
    if (data?.meta && data.meta.name) return data.meta;
    return null;
  } catch {
    return null;
  }
}

export async function lookupCinemetaMetadata(
  imdbId: string | null | undefined,
  preferredType?: 'movie' | 'series' | 'animation' | null
): Promise<CinemetaMetaResult | null> {
  if (!imdbId || !/^tt\d{5,}$/.test(imdbId.trim())) return null;
  const cleanId = imdbId.trim();
  const cacheKey = `${cleanId}:${preferredType || 'auto'}`;
  const cached = cinemetaCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const order: Array<'movie' | 'series'> =
    preferredType === 'series' ? ['series', 'movie'] : ['movie', 'series'];

  let meta: RawCinemetaPayload['meta'] | null = await fetchCinemetaType(cleanId, order[0]);
  if (!meta) {
    meta = await fetchCinemetaType(cleanId, order[1]);
  }

  if (!meta) {
    cinemetaCache.set(cacheKey, { expiresAt: Date.now() + 1000 * 60 * 15, value: null });
    return null;
  }

  const rawScore = Number(meta.imdbRating);
  const hasScore = Number.isFinite(rawScore) && rawScore > 0 && rawScore <= 10;
  const genres = Array.isArray(meta.genres) ? meta.genres.filter((g) => typeof g === 'string' && g.trim()) : [];
  const hasAnim = genres.some((g) => /animat|anime|cartoon/i.test(g));

  const result: CinemetaMetaResult = {
    imdbId: cleanId,
    title: meta.name?.trim() || null,
    releaseYear: parseCinemetaYear(meta.year, meta.releaseInfo),
    runtime: parseCinemetaRuntime(meta.runtime),
    awards: typeof meta.awards === 'string' && meta.awards.trim() ? meta.awards.trim() : null,
    genres,
    director: Array.isArray(meta.director) && meta.director[0] ? String(meta.director[0]).trim() : null,
    cast: Array.isArray(meta.cast) ? meta.cast.slice(0, 10).map((c) => String(c).trim()).filter(Boolean) : [],
    poster: typeof meta.poster === 'string' && meta.poster.startsWith('http') ? meta.poster : null,
    background: typeof meta.background === 'string' && meta.background.startsWith('http') ? meta.background : null,
    description: typeof meta.description === 'string' && meta.description.trim() ? meta.description.trim() : null,
    mediaType: hasAnim ? 'animation' : meta.type === 'series' ? 'series' : 'movie',
    rating: hasScore
      ? {
          provider: 'IMDb',
          providerId: 'imdb_omdb',
          value: Number(rawScore.toFixed(1)),
          displayValue: `${rawScore.toFixed(1)}/10`,
          scale: '10',
          voteCount: null,
          sourceUrl: `https://www.imdb.com/title/${cleanId}/`,
          updatedAt: new Date().toISOString(),
          isAvailable: true,
          attributionNote: 'IMDb (Cinemeta verified)',
        }
      : null,
  };

  cinemetaCache.set(cacheKey, { expiresAt: Date.now() + 1000 * 60 * 60 * 6, value: result });
  return result;
}

export function getImdbDatasetHealth() {
  return {
    ready: Boolean(indexData),
    count: indexData?.count ?? 0,
    loadedAt: indexData?.loadedAt ?? null,
    lastError,
  };
}

