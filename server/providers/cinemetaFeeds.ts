import type { DiscoverMediaType, MovieSummary } from '../../src/types/movie.ts';
import { cachedProviderLoad } from '../lib/persistentCache.ts';
import { ensureImdbRatingsIndex, lookupImdbRatingSync } from './imdbRatings.ts';
import { imdbRating } from './studioCharts.ts';

/**
 * Discovery feeds without TMDB, from Stremio's public Cinemeta catalogs (no key).
 * "top" is ordered by current popularity (Trakt / TMDB signals Cinemeta publishes).
 *  - trending:    that order as is (what people are watching now)
 *  - popular:     the same pool, widely known titles first (most IMDb votes)
 *  - now_playing: popular titles released in the last 120 days, newest first
 */

const BASE = 'https://cinemeta-catalogs.strem.io/top/catalog';
const PAGE_SIZE = 20;

interface CinemetaMeta {
  imdb_id?: string;
  id?: string;
  name?: string;
  type?: 'movie' | 'series';
  releaseInfo?: string;
  released?: string;
  poster?: string;
  background?: string;
  description?: string;
  genres?: string[];
  genre?: string[];
  runtime?: string;
  imdbRating?: string;
}

interface FeedRow {
  imdbId: string;
  type: 'movie' | 'series';
  name: string;
  year: number | null;
  released: string | null;
  poster: string | null;
  background: string | null;
  description: string;
  genres: string[];
  runtime: number | null;
  rank: number;
  /** IMDb rating/votes captured when the pool is built, so cold instances need no dataset. */
  imdbRating: number | null;
  votes: number;
}

async function fetchCatalog(type: 'movie' | 'series', skip: number): Promise<CinemetaMeta[]> {
  const url = `${BASE}/${type}/top${skip ? `/skip=${skip}` : ''}.json`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'CinePick/1.0' } });
  if (!res.ok) throw new Error(`Cinemeta ${res.status}`);
  const data = (await res.json()) as { metas?: CinemetaMeta[] };
  return data.metas ?? [];
}

function toRow(m: CinemetaMeta, type: 'movie' | 'series', rank: number): FeedRow | null {
  const imdbId = m.imdb_id || m.id || '';
  if (!/^tt\d{5,10}$/.test(imdbId) || !m.name) return null;
  const year = Number((m.releaseInfo || '').slice(0, 4));
  const runtime = Number((m.runtime || '').match(/\d+/)?.[0]);
  return {
    imdbId,
    type,
    name: m.name,
    year: Number.isFinite(year) && year > 1880 ? year : null,
    released: m.released ? m.released.slice(0, 10) : null,
    poster: m.poster || null,
    background: m.background || null,
    description: m.description || '',
    genres: (m.genres || m.genre || []).slice(0, 4),
    runtime: Number.isFinite(runtime) && runtime > 0 ? runtime : null,
    rank,
    imdbRating: null,
    votes: 0,
  };
}

async function loadPool(): Promise<FeedRow[]> {
  const skips = [0, 50, 100, 150];
  const jobs = (['movie', 'series'] as const).flatMap((type) =>
    skips.map((skip) => fetchCatalog(type, skip).then((metas) => ({ type, skip, metas })))
  );
  const settled = await Promise.allSettled(jobs);
  const rows: FeedRow[] = [];
  const seen = new Set<string>();
  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    s.value.metas.forEach((m, i) => {
      const row = toRow(m, s.value.type, s.value.skip + i);
      if (row && !seen.has(row.imdbId)) {
        seen.add(row.imdbId);
        rows.push(row);
      }
    });
  }
  // Attach IMDb rating and votes from the official dataset (waits for it: this runs rarely).
  await Promise.race([ensureImdbRatingsIndex(), new Promise((r) => setTimeout(r, 40_000))]);
  for (const row of rows) {
    const hit = lookupImdbRatingSync(row.imdbId);
    if (hit) {
      row.imdbRating = hit.rating;
      row.votes = hit.votes;
    }
  }
  return rows;
}

// Short in-memory fallback: a pool built without IMDb data is not persisted, but must not be
// rebuilt on every request either.
let poolMemo: { rows: FeedRow[]; until: number } | null = null;

async function getPool(): Promise<FeedRow[]> {
  if (poolMemo && poolMemo.until > Date.now()) return poolMemo.rows;
  const rows = await loadPersistedPool();
  const complete = rows.filter((r) => r.votes > 0).length >= 50;
  if (rows.length > 0) poolMemo = { rows, until: Date.now() + (complete ? 30 : 10) * 60_000 };
  return rows;
}

function loadPersistedPool(): Promise<FeedRow[]> {
  return cachedProviderLoad<FeedRow[]>({
    provider: 'cinemeta',
    entityId: 'top-feed:v2',
    dataType: 'search', // fresh 6h: popularity moves daily
    // Only keep pools built with IMDb data, otherwise Popular cannot rank.
    isValid: (rows) => Array.isArray(rows) && rows.length >= 100 && rows.filter((r) => r.votes > 0).length >= 50,
    loader: loadPool,
  });
}

export type CinemetaFeed = 'trending' | 'popular' | 'now_playing';
export const isCinemetaFeed = (c: string): c is CinemetaFeed => c === 'trending' || c === 'popular' || c === 'now_playing';

export async function getCinemetaFeed(options: {
  feed: CinemetaFeed;
  mediaType: DiscoverMediaType;
  page: number;
}): Promise<{ results: MovieSummary[]; totalPages: number }> {
  const pool = await getPool();
  const votesById = new Map(pool.map((r) => [r.imdbId, r.votes]));
  const votes = (id: string) => lookupImdbRatingSync(id)?.votes ?? votesById.get(id) ?? 0;

  let rows = pool.filter((r) =>
    options.mediaType === 'all'
      ? true
      : options.mediaType === 'series'
      ? r.type === 'series'
      : options.mediaType === 'animation'
      ? r.genres.some((g) => /animation/i.test(g))
      : r.type === 'movie'
  );
  if (options.feed === 'now_playing') {
    const today = new Date().toISOString().slice(0, 10);
    const cutoff = new Date(Date.now() - 120 * 86_400_000).toISOString().slice(0, 10);
    rows = rows.filter((r) => r.released !== null && r.released >= cutoff && r.released <= today);
  }
  rows = [...rows].sort((a, b) =>
    options.feed === 'popular'
      ? votes(b.imdbId) - votes(a.imdbId) || a.rank - b.rank
      : options.feed === 'now_playing'
      ? (b.released ?? '').localeCompare(a.released ?? '') || a.rank - b.rank
      : a.rank - b.rank
  );
  // Interleave movies and series in "all" so neither type crowds out the other.
  if (options.mediaType === 'all' && options.feed === 'trending') {
    const movies = rows.filter((r) => r.type === 'movie');
    const series = rows.filter((r) => r.type === 'series');
    rows = [];
    for (let i = 0; i < Math.max(movies.length, series.length); i++) {
      if (movies[i]) rows.push(movies[i]);
      if (series[i]) rows.push(series[i]);
    }
  }

  const totalPages = Math.max(1, Math.min(10, Math.ceil(rows.length / PAGE_SIZE)));
  const page = Math.min(Math.max(1, options.page), totalPages);
  const results = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((r): MovieSummary => {
    const live = lookupImdbRatingSync(r.imdbId);
    const imdb = live ?? (r.imdbRating !== null ? { rating: r.imdbRating, votes: r.votes } : null);
    return {
      id: `imdb:${r.imdbId}`,
      tmdbId: null,
      imdbId: r.imdbId,
      wikidataId: null,
      sourceProvider: 'wikidata',
      title: r.name,
      originalTitle: r.name,
      releaseDate: r.released,
      releaseYear: r.year,
      overview: r.description,
      runtime: r.runtime,
      genres: r.genres.map((name, i) => ({ id: i + 1, name })),
      posterPath: r.poster,
      backdropPath: r.background,
      originalLanguage: 'en',
      ratings: imdb ? [imdbRating(r.imdbId, imdb.rating, imdb.votes)] : [],
      popularity: 0,
      mediaType: r.type === 'series' ? 'series' : r.genres.some((g) => /animation/i.test(g)) ? 'animation' : 'movie',
    };
  });
  return { results, totalPages };
}

export function warmCinemetaFeeds(): Promise<void> {
  return getPool().then(() => undefined).catch(() => undefined);
}
