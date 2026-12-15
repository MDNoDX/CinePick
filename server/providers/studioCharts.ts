/**
 * Provider-specific studio charts (IMDb, Rotten Tomatoes, Metascore).
 *
 * Data sources, all authorized for this use:
 * - IMDb rating + vote count: IMDb's published ratings dataset (title.ratings.tsv.gz). The rating is
 *   IMDb's own weighted rating; nothing is recomputed. (Dataset licence: personal/non-commercial.)
 * - Tomatometer + critic review count, Metascore + critic review count: Wikidata (CC0) "review score"
 *   statements (P444) qualified by reviewer (P447), determination method (P459), number of reviews
 *   (P7887) and point in time (P585). Values are snapshots; the date is shown with every row.
 * - Release year, title and type: Wikidata, keyed by IMDb id.
 *
 * Metrics with no authorized source (Popcornmeter, Top Critics, Certified Fresh, Metacritic User
 * Score, IMDb popularity / Top 250) are not produced here.
 */
import type {
  DiscoverMediaType,
  MovieSummary,
  Rating,
  StudioChartDecade,
  StudioChartProvider,
  StudioChartResponse,
  StudioChartSection,
} from '../../src/types/movie.ts';
import { decadeRange } from '../../src/lib/studioCharts.ts';
import { cachedProviderLoad } from '../lib/persistentCache.ts';
import {
  buildMetahubPosterUrl,
  listImdbDatasetEntries,
  lookupCinemetaMetadata,
  lookupImdbRatingSync,
} from './imdbRatings.ts';

const SPARQL_ENDPOINT = 'https://query.wikidata.org/sparql';
const SPARQL_HEADERS = {
  Accept: 'application/sparql-results+json',
  'User-Agent': 'CinePick/1.0 (https://cinepick.app; studio charts)',
};

const RT_REVIEWER = 'Q105584'; // Rotten Tomatoes
const RT_TOMATOMETER_METHOD = 'Q108403393'; // Tomatometer score
const MC_REVIEWER = 'Q150248'; // Metacritic
const MC_METASCORE_METHOD = 'Q106515043'; // Metascore

const RT_MIN_REVIEWS = 40;
const MC_MIN_REVIEWS = 10;
const IMDB_TOP_RATED_MIN_VOTES = 25_000;
const IMDB_POOL_LIMIT = 2500;
const PAGE_SIZE = 20;
const MAX_RANKED = 250;

export interface PoolTitle {
  imdbId: string;
  title: string | null;
  year: number | null;
  kind: 'movie' | 'series' | 'animation' | 'excluded';
}

export interface ReviewPoolRow extends PoolTitle {
  score: number;
  reviewCount: number;
  asOf: string | null;
}

interface SparqlBinding {
  [key: string]: { value: string } | undefined;
}

async function runSparql(query: string, timeoutMs = 70_000): Promise<SparqlBinding[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(SPARQL_ENDPOINT, {
      method: 'POST',
      headers: { ...SPARQL_HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ query }).toString(),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Wikidata SPARQL ${res.status}`);
    const json = (await res.json()) as { results?: { bindings?: SparqlBinding[] } };
    return json.results?.bindings ?? [];
  } finally {
    clearTimeout(timer);
  }
}

// Whitelist: only items Wikidata classifies as a film or a series qualify (episodes, streams,
// games, shorts and music videos have no place in these charts).
const KIND_BINDINGS = `
  BIND(EXISTS { ?item wdt:P31 ?ser . VALUES ?ser { wd:Q5398426 wd:Q1259759 wd:Q526877 wd:Q117467246 wd:Q581714 wd:Q63952888 wd:Q113687694 wd:Q15416 } } AS ?series)
  BIND(EXISTS { ?item wdt:P31 ?flm . VALUES ?flm { wd:Q11424 wd:Q202866 wd:Q24869 wd:Q506240 wd:Q93204 wd:Q226730 wd:Q20650540 wd:Q29168811 wd:Q20667187 wd:Q17123180 } } AS ?film)
  BIND(EXISTS { ?item wdt:P31|wdt:P136 ?ani . VALUES ?ani { wd:Q202866 wd:Q581714 wd:Q1107 wd:Q117467246 wd:Q63952888 } } AS ?anim)
  BIND(EXISTS { ?item wdt:P31 ?exc . VALUES ?exc { wd:Q21191270 wd:Q1983062 wd:Q7889 wd:Q24862 wd:Q193977 wd:Q102364578 } } AS ?excluded)`;

function bindingKind(b: SparqlBinding): PoolTitle['kind'] {
  const isSeries = b.series?.value === 'true';
  const isFilm = b.film?.value === 'true';
  if (b.excluded?.value === 'true' || (!isSeries && !isFilm)) return 'excluded';
  if (b.anim?.value === 'true') return 'animation';
  return isSeries ? 'series' : 'movie';
}

/** Exported for tests: collapses Wikidata rows (one per statement/date) to one row per title. */
export function aggregateReviewRows(
  rows: Array<{
    imdbId: string;
    score: number;
    reviewCount: number;
    asOf: string | null;
    title: string | null;
    year: number | null;
    kind: PoolTitle['kind'];
  }>
): ReviewPoolRow[] {
  const byId = new Map<string, ReviewPoolRow>();
  for (const r of rows) {
    const cur = byId.get(r.imdbId);
    if (!cur) {
      byId.set(r.imdbId, { ...r });
      continue;
    }
    // Keep the most recent statement; earliest release year; any known title.
    const newer =
      (r.asOf ?? '') > (cur.asOf ?? '') ||
      ((r.asOf ?? '') === (cur.asOf ?? '') && r.reviewCount > cur.reviewCount);
    if (newer) {
      cur.score = r.score;
      cur.reviewCount = r.reviewCount;
      cur.asOf = r.asOf;
    }
    if (r.year != null && (cur.year == null || r.year < cur.year)) cur.year = r.year;
    if (!cur.title && r.title) cur.title = r.title;
    if (r.kind === 'excluded') cur.kind = 'excluded';
  }
  return Array.from(byId.values());
}

function parseScore(raw: string, kind: 'percent' | 'hundred' | 'ten'): number | null {
  if (kind === 'ten') {
    const t = raw.match(/^(\d{1,2}(?:\.\d{1,2})?)(?:\s*\/\s*10)?$/);
    const v = t ? Number(t[1]) : NaN;
    return v >= 0 && v <= 10 ? v : null;
  }
  const m = kind === 'percent' ? raw.match(/^(\d{1,3})\s*%$/) : raw.match(/^(\d{1,3})\s*\/\s*100$/);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 0 && n <= 100 ? n : null;
}

async function loadReviewPool(kind: 'rt' | 'mc'): Promise<ReviewPoolRow[]> {
  const reviewer = kind === 'rt' ? RT_REVIEWER : MC_REVIEWER;
  const method = kind === 'rt' ? RT_TOMATOMETER_METHOD : MC_METASCORE_METHOD;
  const minReviews = kind === 'rt' ? RT_MIN_REVIEWS : MC_MIN_REVIEWS;
  // Light query first (scores only); titles/years/types are resolved in batches afterwards.
  const query = `SELECT ?imdb ?score ?n ?date WHERE {
  ?item p:P444 ?st .
  ?st ps:P444 ?score ; pq:P447 wd:${reviewer} ; pq:P459 wd:${method} ; pq:P7887 ?n .
  FILTER(?n >= ${minReviews})
  OPTIONAL { ?st pq:P585 ?date }
  ?item wdt:P345 ?imdb .
}`;
  const bindings = await runSparql(query);
  const scored = bindings
    .map((b) => {
      const imdbId = b.imdb?.value ?? '';
      const score = parseScore(b.score?.value ?? '', kind === 'rt' ? 'percent' : 'hundred');
      const reviewCount = Number(b.n?.value);
      if (!/^tt\d{5,10}$/.test(imdbId) || score == null || !Number.isFinite(reviewCount)) return null;
      return {
        imdbId,
        score,
        reviewCount: Math.round(reviewCount),
        asOf: b.date?.value ? b.date.value.slice(0, 10) : null,
        title: null,
        year: null,
        kind: 'movie' as PoolTitle['kind'],
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);
  const aggregated = aggregateReviewRows(scored);
  const titles = await loadTitlesForImdbIds(aggregated.map((r) => r.imdbId));
  return aggregated
    .map((r) => {
      const t = titles.get(r.imdbId);
      return { ...r, title: t?.title ?? null, year: t?.year ?? null, kind: t?.kind ?? 'excluded' };
    })
    .filter((r) => r.kind !== 'excluded');
}

function getReviewPool(kind: 'rt' | 'mc'): Promise<ReviewPoolRow[]> {
  return cachedProviderLoad<ReviewPoolRow[]>({
    provider: 'wikidata',
    entityId: `review-pool:${kind}:v3`,
    dataType: 'chart',
    isValid: (rows) => Array.isArray(rows) && rows.length > 100,
    loader: () => loadReviewPool(kind),
  });
}

/** Title, year and type for IMDb ids, from Wikidata, in batches. */
async function loadTitlesForImdbIds(imdbIds: string[]): Promise<Map<string, PoolTitle>> {
  const out = new Map<string, PoolTitle>();
  const batches: string[][] = [];
  for (let i = 0; i < imdbIds.length; i += 500) batches.push(imdbIds.slice(i, i + 500));
  const runBatch = async (batch: string[]) => {
    const values = batch.map((id) => `"${id}"`).join(' ');
    const query = `SELECT ?imdb ?label (MIN(YEAR(?pub)) AS ?year) (SAMPLE(?series) AS ?series) (SAMPLE(?film) AS ?film) (SAMPLE(?anim) AS ?anim) (SAMPLE(?excluded) AS ?excluded) WHERE {
  VALUES ?imdb { ${values} }
  ?item wdt:P345 ?imdb .
  OPTIONAL { ?item wdt:P577|wdt:P580 ?pub }
  OPTIONAL { ?item rdfs:label ?enLabel FILTER(LANG(?enLabel) = "en") }
  OPTIONAL { ?item rdfs:label ?mulLabel FILTER(LANG(?mulLabel) = "mul") }
  BIND(COALESCE(?enLabel, ?mulLabel) AS ?label)
  ${KIND_BINDINGS}
} GROUP BY ?imdb ?label`;
    const rows = await runSparql(query, 45_000);
    for (const b of rows) {
      const imdbId = b.imdb?.value;
      if (!imdbId) continue;
      const year = b.year?.value ? Number(b.year.value) : null;
      const prev = out.get(imdbId);
      const kind = bindingKind(b);
      out.set(imdbId, {
        imdbId,
        title: prev?.title ?? b.label?.value ?? null,
        year: prev?.year ?? (year && Number.isFinite(year) ? year : null),
        kind: prev?.kind === 'excluded' ? 'excluded' : kind,
      });
    }
  };
  for (let i = 0; i < batches.length; i += 4) {
    await Promise.all(batches.slice(i, i + 4).map((b) => runBatch(b).catch(() => undefined)));
  }
  return out;
}

interface ImdbPoolRow extends PoolTitle {
  rating: number;
  votes: number;
}

async function loadImdbPool(sortBy: 'rating' | 'votes'): Promise<ImdbPoolRow[]> {
  const entries = await listImdbDatasetEntries({
    minVotes: IMDB_TOP_RATED_MIN_VOTES,
    sortBy,
    limit: IMDB_POOL_LIMIT,
  });
  if (entries.length === 0) return [];
  const titles = await loadTitlesForImdbIds(entries.map((e) => e.imdbId));
  return entries
    .map((e) => {
      const t = titles.get(e.imdbId);
      // Titles Wikidata cannot classify as a film or series are left out.
      return {
        imdbId: e.imdbId,
        rating: Number(e.rating.toFixed(1)),
        votes: e.votes,
        title: t?.title ?? null,
        year: t?.year ?? null,
        kind: t?.kind ?? 'excluded',
      } satisfies ImdbPoolRow;
    })
    .filter((r) => r.kind !== 'excluded' && r.title);
}

function getImdbPool(sortBy: 'rating' | 'votes'): Promise<ImdbPoolRow[]> {
  return cachedProviderLoad<ImdbPoolRow[]>({
    provider: 'imdb_dataset',
    entityId: `pool:${sortBy}:v3`,
    dataType: 'chart',
    isValid: (rows) => Array.isArray(rows) && rows.length > 100,
    loader: () => loadImdbPool(sortBy),
  });
}

function matchesFilters<T extends PoolTitle>(
  row: T,
  decade: StudioChartDecade,
  mediaType: DiscoverMediaType
): boolean {
  if (row.kind === 'excluded') return false;
  const range = decadeRange(decade);
  if (range && (row.year == null || row.year < range.from || row.year > range.to)) return false;
  if (mediaType === 'movie') return row.kind === 'movie';
  if (mediaType === 'series') return row.kind === 'series';
  if (mediaType === 'animation') return row.kind === 'animation';
  return true;
}

export function imdbRating(imdbId: string, rating: number, votes: number): Rating {
  return {
    provider: 'IMDb',
    providerId: 'imdb_omdb',
    value: rating,
    displayValue: `${rating.toFixed(1)}/10`,
    scale: '10',
    voteCount: votes,
    sourceUrl: `https://www.imdb.com/title/${imdbId}/`,
    updatedAt: new Date().toISOString(),
    isAvailable: true,
    attributionNote: 'IMDb Official Dataset',
  };
}

function tomatometerRating(row: ReviewPoolRow): Rating {
  return {
    provider: 'Rotten Tomatoes',
    providerId: 'rotten_tomatoes_critics',
    value: row.score,
    displayValue: `${row.score}%`,
    scale: '100',
    voteCount: null,
    sourceUrl: null,
    updatedAt: row.asOf ?? new Date().toISOString(),
    isAvailable: true,
    attributionNote: `Tomatometer via Wikidata${row.asOf ? `, as of ${row.asOf}` : ''}`,
    breakdown: { reviewCount: row.reviewCount },
  };
}

function metascoreRating(row: ReviewPoolRow): Rating {
  return {
    provider: 'Metascore',
    providerId: 'metacritic_omdb',
    value: row.score,
    displayValue: `${row.score}/100`,
    scale: '100',
    voteCount: null,
    sourceUrl: null,
    updatedAt: row.asOf ?? new Date().toISOString(),
    isAvailable: true,
    attributionNote: `Metascore via Wikidata${row.asOf ? `, as of ${row.asOf}` : ''}`,
    breakdown: { reviewCount: row.reviewCount },
  };
}

function baseSummary(row: PoolTitle): MovieSummary {
  return {
    id: `imdb:${row.imdbId}`,
    tmdbId: null,
    imdbId: row.imdbId,
    wikidataId: null,
    sourceProvider: 'wikidata',
    title: row.title || row.imdbId,
    originalTitle: row.title || row.imdbId,
    releaseDate: row.year ? `${row.year}-01-01` : null,
    releaseYear: row.year,
    overview: '',
    runtime: null,
    genres: [],
    posterPath: buildMetahubPosterUrl(row.imdbId),
    backdropPath: null,
    originalLanguage: 'en',
    ratings: [],
    popularity: 0,
    mediaType: row.kind === 'excluded' ? 'movie' : row.kind,
  };
}

/** Adds runtime/genres from Cinemeta for the visible page only; never blocks long. */
async function hydratePage(items: MovieSummary[], timeoutMs: number): Promise<void> {
  await Promise.race([
    Promise.allSettled(
      items.map(async (m) => {
        const meta = await lookupCinemetaMetadata(m.imdbId, m.mediaType === 'series' ? 'series' : null);
        if (!meta) return;
        if (m.title === m.imdbId && meta.title) {
          m.title = meta.title;
          m.originalTitle = meta.title;
        }
        if (!m.releaseYear && meta.releaseYear) m.releaseYear = meta.releaseYear;
        if (!m.runtime && meta.runtime) m.runtime = meta.runtime;
        if (m.genres.length === 0 && meta.genres.length > 0) {
          m.genres = meta.genres.map((name, i) => ({ id: i + 1, name }));
        }
        if (!m.overview && meta.description) m.overview = meta.description;
        if (meta.poster) m.posterPath = meta.poster;
      })
    ),
    new Promise((r) => setTimeout(r, timeoutMs)),
  ]);
}

const METHODOLOGY: Record<StudioChartSection, { en: string; uz: string }> = {
  imdb_top_rated: {
    en: `Titles with at least ${IMDB_TOP_RATED_MIN_VOTES.toLocaleString('en-US')} IMDb votes, ordered by IMDb's published weighted rating (ties by votes). Source: IMDb ratings dataset.`,
    uz: `Kamida ${IMDB_TOP_RATED_MIN_VOTES.toLocaleString('en-US')} ta IMDb ovozi bor filmlar, IMDb e'lon qilgan vaznli baho bo'yicha (teng bo'lsa ovozlar soni bo'yicha). Manba: IMDb reyting dataseti.`,
  },
  imdb_most_votes: {
    en: 'Ordered by number of IMDb user votes. Rating shown is IMDb’s published weighted rating. Source: IMDb ratings dataset.',
    uz: "IMDb foydalanuvchi ovozlari soni bo'yicha. Ko'rsatilgan baho — IMDb e'lon qilgan vaznli baho. Manba: IMDb reyting dataseti.",
  },
  rt_tomatometer: {
    en: `Tomatometer (share of positive professional reviews) for titles with at least ${RT_MIN_REVIEWS} counted reviews, ties by review count. Snapshot values from Wikidata; the date is shown per title.`,
    uz: `Tomatometer (ijobiy professional sharhlar ulushi), kamida ${RT_MIN_REVIEWS} ta sharhi bor filmlar; teng bo'lsa sharhlar soni bo'yicha. Qiymatlar Wikidata'dagi suratdan; sana har bir filmda ko'rsatilgan.`,
  },
  rt_most_reviewed: {
    en: 'Ordered by number of professional critic reviews counted in the Tomatometer. Audience ratings are not included. Snapshot values from Wikidata.',
    uz: "Tomatometer'ga kirgan professional sharhlar soni bo'yicha. Tomoshabin baholari kirmaydi. Qiymatlar Wikidata'dagi suratdan.",
  },
  mc_metascore: {
    en: `Metascore (weighted critic aggregate, 0–100) for titles with at least ${MC_MIN_REVIEWS} critic reviews, ties by review count. User Score is a separate metric and is not used. Snapshot values from Wikidata.`,
    uz: `Metascore (tanqidchilarning vaznli umumiy bahosi, 0–100), kamida ${MC_MIN_REVIEWS} ta sharhi bor filmlar. User Score alohida metrika, ishlatilmaydi. Qiymatlar Wikidata'dagi suratdan.`,
  },
  mc_most_reviews: {
    en: 'Ordered by number of professional critic reviews counted in the Metascore. User ratings are not counted. Snapshot values from Wikidata.',
    uz: "Metascore'ga kirgan professional sharhlar soni bo'yicha. Foydalanuvchi baholari hisoblanmaydi. Qiymatlar Wikidata'dagi suratdan.",
  },
};

/** Warms the pools in the background so the first visitor does not pay the cold cost. */
export function warmStudioChartPools(): Promise<void> {
  return getImdbPool('rating')
    .then(() => getImdbPool('votes'))
    .then(() => getReviewPool('rt'))
    .then(() => getReviewPool('mc'))
    .then(() => undefined)
    .catch(() => undefined);
}

export async function getStudioChart(options: {
  provider: StudioChartProvider;
  section: StudioChartSection;
  decade: StudioChartDecade;
  mediaType: DiscoverMediaType;
  page: number;
  lang: 'en' | 'uz';
}): Promise<StudioChartResponse> {
  const { provider, section, decade, mediaType, lang } = options;
  const page = Math.max(1, Math.min(options.page, Math.ceil(MAX_RANKED / PAGE_SIZE)));
  const note = METHODOLOGY[section][lang];
  const empty = (reason: string | null): StudioChartResponse => ({
    provider,
    section,
    decade,
    results: [],
    totalPages: 1,
    methodologyNote: note,
    unavailableReason: reason,
  });

  try {
    let ranked: MovieSummary[] = [];

    if (provider === 'imdb') {
      const pool = await getImdbPool(section === 'imdb_most_votes' ? 'votes' : 'rating');
      if (pool.length === 0) {
        return empty(
          lang === 'uz' ? 'IMDb dataseti hali yuklanmoqda.' : 'The IMDb dataset is still loading.'
        );
      }
      ranked = pool
        .filter((r) => matchesFilters(r, decade, mediaType))
        .slice(0, MAX_RANKED)
        .map((r) => ({ ...baseSummary(r), ratings: [imdbRating(r.imdbId, r.rating, r.votes)] }));
    } else {
      const kind = provider === 'rotten_tomatoes' ? 'rt' : 'mc';
      const pool = await getReviewPool(kind);
      const byCount = section === 'rt_most_reviewed' || section === 'mc_most_reviews';
      const sorted = pool
        .filter((r) => matchesFilters(r, decade, mediaType))
        .sort((a, b) =>
          byCount
            ? b.reviewCount - a.reviewCount || b.score - a.score
            : b.score - a.score || b.reviewCount - a.reviewCount
        )
        .slice(0, MAX_RANKED);
      ranked = sorted.map((r) => {
        const summary = baseSummary(r);
        const primary = kind === 'rt' ? tomatometerRating(r) : metascoreRating(r);
        const imdb = lookupImdbRatingSync(r.imdbId);
        summary.ratings = imdb ? [primary, imdbRating(r.imdbId, imdb.rating, imdb.votes)] : [primary];
        return summary;
      });
    }

    const start = (page - 1) * PAGE_SIZE;
    const paged = ranked.slice(start, start + PAGE_SIZE).map((m, i) => ({ ...m, chartRank: start + i + 1 }));
    await hydratePage(paged, 1800);

    return {
      provider,
      section,
      decade,
      results: paged,
      totalPages: Math.max(1, Math.ceil(ranked.length / PAGE_SIZE)),
      methodologyNote: note,
      unavailableReason: null,
    };
  } catch (err) {
    console.warn('[studioCharts] failed', provider, section, err instanceof Error ? err.message : err);
    return empty(
      lang === 'uz'
        ? "Reyting manbasiga hozir ulanib bo'lmadi. Keyinroq qayta urinib ko'ring."
        : 'The rating source could not be reached. Try again shortly.'
    );
  }
}

// ---------------------------------------------------------------------------
// Review score index: Tomatometer and Metascore for any title, keyed by IMDb id.
// A light Wikidata query (no titles) kept in memory, so every card, row and duel
// can show RT and Metascore without an OMDb key. Lookups never block a request.
// ---------------------------------------------------------------------------

type IndexEntry = [score: number, reviewCount: number, asOf: string | null];

type IndexKind = 'rt' | 'mc' | 'rtavg';
const INDEX_MIN_REVIEWS = { rt: 5, mc: 4, rtavg: 5 } as const;
const RT_AVERAGE_METHOD = 'Q108403540'; // Rotten Tomatoes average of rated (critic) reviews
const reviewIndex: Record<IndexKind, Map<string, IndexEntry> | null> = { rt: null, mc: null, rtavg: null };
const reviewIndexLoading: Record<IndexKind, Promise<void> | null> = { rt: null, mc: null, rtavg: null };

async function loadReviewIndexRows(kind: IndexKind): Promise<Array<[string, ...IndexEntry]>> {
  const reviewer = kind === 'mc' ? MC_REVIEWER : RT_REVIEWER;
  const method = kind === 'rt' ? RT_TOMATOMETER_METHOD : kind === 'rtavg' ? RT_AVERAGE_METHOD : MC_METASCORE_METHOD;
  // The critics' average rating rarely carries a review count, so it is not filtered on one.
  const countClause =
    kind === 'rtavg'
      ? 'OPTIONAL { ?st pq:P7887 ?n }'
      : `?st pq:P7887 ?n . FILTER(?n >= ${INDEX_MIN_REVIEWS[kind]})`;
  const query = `SELECT ?imdb ?score ?n ?date WHERE {
  ?item p:P444 ?st .
  ?st ps:P444 ?score ; pq:P447 wd:${reviewer} ; pq:P459 wd:${method} .
  ${countClause}
  OPTIONAL { ?st pq:P585 ?date }
  ?item wdt:P345 ?imdb .
}`;
  const bindings = await runSparql(query, 90_000);
  const rows = aggregateReviewRows(
    bindings
      .map((b) => {
        const imdbId = b.imdb?.value ?? '';
        const score = parseScore(b.score?.value ?? '', kind === 'rt' ? 'percent' : kind === 'rtavg' ? 'ten' : 'hundred');
        const reviewCount = b.n?.value ? Number(b.n.value) : kind === 'rtavg' ? 0 : NaN;
        if (!/^tt\d{5,10}$/.test(imdbId) || score == null || !Number.isFinite(reviewCount)) return null;
        return {
          imdbId,
          score,
          reviewCount: Math.round(reviewCount),
          asOf: b.date?.value ? b.date.value.slice(0, 10) : null,
          title: null,
          year: null,
          kind: 'movie' as PoolTitle['kind'],
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null)
  );
  return rows.map((r) => [r.imdbId, r.score, r.reviewCount, r.asOf]);
}

function ensureReviewIndex(kind: IndexKind): Promise<void> {
  if (reviewIndex[kind]) return Promise.resolve();
  if (!reviewIndexLoading[kind]) {
    reviewIndexLoading[kind] = cachedProviderLoad<Array<[string, ...IndexEntry]>>({
      provider: 'wikidata',
      entityId: `review-index:${kind}:v1`,
      dataType: 'chart',
      isValid: (rows) => Array.isArray(rows) && rows.length > 1000,
      loader: () => loadReviewIndexRows(kind),
    })
      .then((rows) => {
        reviewIndex[kind] = new Map(rows.map(([id, ...entry]) => [id, entry as IndexEntry]));
      })
      .catch(() => undefined)
      .finally(() => {
        reviewIndexLoading[kind] = null;
      });
  }
  return reviewIndexLoading[kind]!;
}

export function warmReviewIndex(): Promise<void> {
  return ensureReviewIndex('rt')
    .then(() => ensureReviewIndex('mc'))
    .then(() => ensureReviewIndex('rtavg'));
}

/** Tomatometer/Metascore ratings for an IMDb id from the loaded index (never blocks). */
export function lookupReviewScores(imdbId: string | null | undefined): Rating[] {
  if (!imdbId) return [];
  const out: Rating[] = [];
  const rt = reviewIndex.rt?.get(imdbId);
  if (rt) {
    const r = tomatometerRating({ imdbId, title: null, year: null, kind: 'movie', score: rt[0], reviewCount: rt[1], asOf: rt[2] });
    const avg = reviewIndex.rtavg?.get(imdbId);
    if (avg) r.breakdown = { ...r.breakdown, averageScore: `${avg[0].toFixed(1)}/10` };
    out.push(r);
  }
  const mc = reviewIndex.mc?.get(imdbId);
  if (mc) out.push(metascoreRating({ imdbId, title: null, year: null, kind: 'movie', score: mc[0], reviewCount: mc[1], asOf: mc[2] }));
  if (!reviewIndex.rt) void ensureReviewIndex('rt');
  if (!reviewIndex.mc) void ensureReviewIndex('mc');
  if (!reviewIndex.rtavg && reviewIndex.rt) void ensureReviewIndex('rtavg');
  return out;
}


/** Adds index RT/Metascore to a ratings list when that provider is missing or unavailable. */
export function withReviewScores(imdbId: string | null | undefined, ratings: Rating[]): Rating[] {
  const extra = lookupReviewScores(imdbId);
  if (extra.length === 0) return ratings;
  const has = (id: string) => ratings.some((r) => r.providerId === id && r.isAvailable && r.value != null);
  const add = extra.filter((r) => !has(r.providerId));
  if (add.length === 0) return ratings;
  const ids = new Set(add.map((r) => r.providerId));
  return [...ratings.filter((r) => !ids.has(r.providerId)), ...add];
}

/**
 * Walks an API payload and fills RT/Metascore on every movie-like object
 * ({ imdbId, ratings[] }). Depth-limited; mutates in place and returns the payload.
 */
export function attachReviewScores<T>(payload: T): T {
  const visit = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 5) return;
    if (Array.isArray(node)) {
      for (const n of node) visit(n, depth + 1);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (typeof obj.imdbId === 'string' && Array.isArray(obj.ratings)) {
      obj.ratings = withReviewScores(obj.imdbId, obj.ratings as Rating[]);
    }
    for (const key of ['results', 'movies', 'movie', 'recommendations', 'items', 'match']) {
      if (key in obj) visit(obj[key], depth + 1);
    }
  };
  visit(payload, 0);
  return payload;
}


/** Which review indexes are loaded in this instance (for the warm-up route). */
export function reviewIndexStatus(): { rt: number; mc: number; rtavg: number } {
  return { rt: reviewIndex.rt?.size ?? 0, mc: reviewIndex.mc?.size ?? 0, rtavg: reviewIndex.rtavg?.size ?? 0 };
}

