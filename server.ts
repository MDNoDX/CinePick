import 'dotenv/config';
import { sanitizeSharedMovie } from './server/lib/shareSanitize.ts';
import { warmCinemetaFeeds } from './server/providers/cinemetaFeeds.ts';
import { consumeAiQuota } from './server/lib/aiQuota.ts';
import { attachReviewScores, lookupReviewScores, reviewIndexStatus, getStudioChart, warmReviewIndex, warmStudioChartPools } from './server/providers/studioCharts.ts';
import { isStudioSectionForProvider, STUDIO_DECADES } from './src/lib/studioCharts.ts';
import express from 'express';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type {
  BoxOfficeDecadeFilter,
  StudioChartDecade,
  DiscoverMediaType,
  BoxOfficeResearchMode,
  DiscoverFilters,
  MovieSummary,
  SharedRankingSnapshot,
  SystemHealthResponse,
} from './src/types/movie.ts';
import {
  chatWithCurator,
  generateConversationTitle,
  getGeminiHealth,
  parseNaturalSearchQuery,
  recommendFromCandidates,
  streamAssistantChat,
} from './server/ai/gemini.ts';
import { aiCache, movieCache } from './server/lib/cache.ts';
import { safeDecode, sanitizeErrorMessage, UpstreamError } from './server/lib/http.ts';
import {
  discoverMovies,
  enrichMoviesBatch,
  getAllMovieProviderHealth,
  getBoxOfficeResearch,
  getCatalogRuntimeBounds,
  getHomeRecommendations,
  getMovieById,
  getMovieGenres,
  getPersonDetails,
  getPersonFilmography,
  researchMoviesForAssistant,
  searchMovies,
  suggestMoviesFast,
} from './server/providers/movieEngine.ts';
import { optionalAuth, requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  ConflictError,
  createOrUpdateList,
  createSharedRankingRecord,
  deleteAssistantConversation,
  deleteListForUser,
  ensureUserRecord,
  getSharedRankingRecord,
  getUserBootstrap,
  importUserSnapshot,
  recordDuelTasteEvent,
  removeItemFromListOnly,
  saveAssistantMessage,
  saveDuelSessionRecord,
  updateUserProfile,
  updateUserSettings,
  upsertAssistantConversation,
  upsertMovieUserState,
} from './src/db/repository.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3000);
// Behind Vercel's proxy: req.ip must be the caller's address, not the proxy's.
app.set('trust proxy', 1);
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', sanitizeErrorMessage(reason));
});

// Public, user-independent GET endpoints: let the CDN keep successful responses so
// switching sections or reopening a title is served from the edge.
const EDGE_CACHE_RULES: Array<[RegExp, string]> = [
  [/^\/api\/movies\/(suggest|search)$/, 'public, s-maxage=600, stale-while-revalidate=86400'],
  [/^\/api\/movies\/(discover|box-office|studio-chart)$/, 'public, s-maxage=1800, stale-while-revalidate=86400'],
  [/^\/api\/movies\/(?!discover$|box-office$|studio-chart$|suggest$|search$)[^/]+$/, 'public, s-maxage=3600, stale-while-revalidate=86400'],
];
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.headers.authorization) return next();
  const rule = EDGE_CACHE_RULES.find(([re]) => re.test(req.path));
  if (!rule) return next();
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode < 400 && !res.getHeader('Cache-Control')) {
      const results = (body as { results?: Array<{ budgetAmount?: number | null }> } | null)?.results;
      const empty = Array.isArray(results) && results.length === 0;
      // A cold box-office answer may still lack budgets; keep it only briefly.
      const partial =
        req.path.endsWith('/box-office') && Array.isArray(results) && !results.some((m) => m?.budgetAmount);
      res.setHeader('Cache-Control', empty || partial ? 'public, s-maxage=30' : rule[1]);
    }
    return json(body);
  };
  next();
});

app.use(express.json({ limit: '4mb' }));

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Optional CORS for split deployments (frontend and API on different origins).
const allowedOrigins = new Set(
  (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).end();
  }
  next();
});

// Per-IP limit for creating public shared rankings (6 per minute).
const shareRateLimitMap = new Map<string, { count: number; resetAt: number }>();
function pruneRateMap(map: Map<string, { resetAt: number }>, now: number) {
  if (map.size < 5000) return;
  for (const [k, v] of map) if (v.resetAt <= now) map.delete(k);
}
function checkShareRateLimit(ip: string): boolean {
  const now = Date.now();
  pruneRateMap(shareRateLimitMap, now);
  const entry = shareRateLimitMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    shareRateLimitMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 6) return false;
  entry.count += 1;
  return true;
}

// Per-IP rate limiter for AI endpoints
const aiRateLimitMap = new Map<string, { count: number; resetAt: number }>();
function checkAiRateLimit(ip: string): boolean {
  const now = Date.now();
  pruneRateMap(aiRateLimitMap, now);
  const entry = aiRateLimitMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    aiRateLimitMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 25) {
    return false;
  }
  entry.count += 1;
  return true;
}

const MovieSummarySchema = z.object({
  id: z.string().min(1),
  tmdbId: z.number().nullable(),
  imdbId: z.string().nullable(),
  wikidataId: z.string().nullable(),
  sourceProvider: z.enum(['tmdb', 'wikidata', 'google_search', 'custom']),
  title: z.string(),
  originalTitle: z.string(),
  releaseDate: z.string().nullable(),
  releaseYear: z.number().nullable(),
  overview: z.string(),
  runtime: z.number().nullable(),
  genres: z.array(z.object({ id: z.number(), name: z.string() })),
  posterPath: z.string().nullable(),
  backdropPath: z.string().nullable(),
  originalLanguage: z.string(),
  ratings: z.array(z.any()),
  popularity: z.number(),
  mediaType: z.enum(['movie', 'series', 'animation']).nullable().optional(),
  awards: z.string().nullable().optional(),
  directorName: z.string().nullable().optional(),
  castNames: z.array(z.string()).optional(),
  chartRank: z.number().nullable().optional(),
  boxOfficeAmount: z.number().nullable().optional(),
  budgetAmount: z.number().nullable().optional(),
  budgetUndisclosed: z.boolean().optional(),
  reviewSentiment: z.string().nullable().optional(),
});

const PreferencesSchema = z.object({
  favoriteGenres: z.array(z.string()).default([]),
  dislikedGenres: z.array(z.string()).default([]),
  favoriteActors: z.array(z.string()).default([]),
  favoriteDirectors: z.array(z.string()).default([]),
  preferredLanguages: z.array(z.string()).default([]),
  preferredRuntime: z
    .object({
      min: z.number().nullable(),
      max: z.number().nullable(),
      label: z.enum(['short', 'medium', 'long', 'any']),
    })
    .default({ min: null, max: null, label: 'any' }),
  preferredDecades: z.array(z.string()).default([]),
  preferredPacing: z.enum(['fast', 'balanced', 'slow', 'any']).default('any'),
  preferredAtmosphere: z.array(z.string()).default([]),
  contentRestrictions: z.array(z.string()).default([]),
});

const WeightsSchema = z.object({
  genrePreference: z.number().min(0).max(100),
  moodMatch: z.number().min(0).max(100),
  atmosphereAndPacing: z.number().min(0).max(100),
  runtimeSuitability: z.number().min(0).max(100),
  verifiedRatingQuality: z.number().min(0).max(100),
  castAndDirector: z.number().min(0).max(100),
  historyPreference: z.number().min(0).max(100),
});

const ViewingMemoryItemSchema = z.object({
  title: z.string(),
  releaseYear: z.number().nullable(),
  status: z.enum(['watched', 'liked', 'disliked', 'planned']),
  userRating: z.number().nullable(),
  notes: z.string(),
});

const RankedListMemorySchema = z.object({
  listName: z.string(),
  winnerTitle: z.string().nullable(),
  rankedTitles: z.array(z.string()).max(25),
});

const DuelTasteEventSchema = z.object({
  id: z.string(),
  winnerId: z.string(),
  winnerTitle: z.string(),
  winnerGenres: z.array(z.string()).default([]),
  winnerYear: z.number().nullable(),
  loserId: z.string(),
  loserTitle: z.string(),
  loserGenres: z.array(z.string()).default([]),
  loserYear: z.number().nullable(),
  timestamp: z.string(),
});

// ==================== PUBLIC MOVIE & HEALTH ENDPOINTS ====================

app.get('/api/health', (_req, res) => {
  const movieProviders = getAllMovieProviderHealth();
  const gemini = getGeminiHealth();
  const mStats = movieCache.stats();
  const aStats = aiCache.stats();

  const payload: SystemHealthResponse = {
    providers: [...movieProviders, gemini.providerStatus],
    gemini: {
      model: gemini.model,
      keyCount: gemini.keyCount,
      keys: gemini.keys,
    },
    cache: {
      entries: mStats.entries,
      hits: mStats.hits,
      misses: mStats.misses,
      aiCacheEntries: aStats.entries,
    },
    languageDefault: 'en',
  };

  res.json(payload);
});

app.post('/api/cache/clear', (req, res) => {
  // Admin-only: anonymous callers must not be able to flush shared caches.
  const adminToken = process.env.ADMIN_TOKEN;
  if (!adminToken || req.headers['x-admin-token'] !== adminToken) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  movieCache.clear();
  aiCache.clear();
  res.json({ ok: true, message: 'Server cache cleared.' });
});

const ALLOWED_MEDIA_TYPES = new Set(['all', 'movie', 'series', 'animation']);

app.get('/api/movies/suggest', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const mtRaw = typeof req.query.mediaType === 'string' ? req.query.mediaType : 'all';
  const mediaType = (ALLOWED_MEDIA_TYPES.has(mtRaw) ? mtRaw : 'all') as DiscoverFilters['mediaType'];
  if (!q) {
    return res.json({ results: [], totalResults: 0, provider: 'google_search', fallbackNotice: null });
  }
  if (q.length > 120) {
    return res.status(400).json({ error: 'Search query is too long.' });
  }

  try {
    const data = await suggestMoviesFast(q, mediaType);
    return res.json(attachReviewScores(data));
  } catch (err) {
    const status = err instanceof UpstreamError ? err.status : 502;
    return res.status(status).json({ error: sanitizeErrorMessage(err) });
  }
});

app.get('/api/movies/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const page = Math.max(1, Math.min(20, Number(req.query.page) || 1));
  const lang = req.query.lang === 'uz' ? 'uz' : 'en';
  const mtRaw = typeof req.query.mediaType === 'string' ? req.query.mediaType : 'all';
  const mediaType = (ALLOWED_MEDIA_TYPES.has(mtRaw) ? mtRaw : 'all') as DiscoverFilters['mediaType'];

  if (!q) {
    return res.json({ results: [], totalResults: 0, provider: 'google_search', fallbackNotice: null });
  }
  if (q.length > 120) {
    return res.status(400).json({ error: lang === 'uz' ? "Qidiruv so'rovi juda uzun." : 'Search query is too long.' });
  }

  try {
    const data = await searchMovies(q, page, lang, mediaType);
    return res.json(attachReviewScores(data));
  } catch (err) {
    const status = err instanceof UpstreamError ? err.status : 502;
    return res.status(status).json({ error: sanitizeErrorMessage(err) });
  }
});

app.get('/api/movies/genres', async (_req, res) => {
  try {
    const genres = await getMovieGenres();
    res.json({ genres });
  } catch (err) {
    res.status(502).json({ error: sanitizeErrorMessage(err) });
  }
});

app.get('/api/movies/runtime-bounds', async (_req, res) => {
  try {
    const bounds = await getCatalogRuntimeBounds();
    res.json(bounds);
  } catch (err) {
    res.status(502).json({ error: sanitizeErrorMessage(err) });
  }
});

app.get('/api/movies/discover', async (req, res) => {
  const categoryRaw = typeof req.query.category === 'string' ? req.query.category : 'trending';
  const lang = req.query.lang === 'uz' ? 'uz' : 'en';
  const mtRaw = typeof req.query.mediaType === 'string' ? req.query.mediaType : 'all';
  const mediaType = (ALLOWED_MEDIA_TYPES.has(mtRaw) ? mtRaw : 'all') as DiscoverFilters['mediaType'];

  const allowedCategories = new Set([
    'trending',
    'popular',
    'top_rated',
    'imdb_top_100',
    'box_office_top_100',
    'rotten_tomatoes',
    'metascore_top_100',
    'now_playing',
    'hidden_gems',
    'plot_twist',
    'action',
    'scifi',
    'thriller',
    'mystery',
    'crime',
    'animation',
    'short',
    'long',
    'custom',
  ]);
  const category = (allowedCategories.has(categoryRaw) ? categoryRaw : 'trending') as DiscoverFilters['category'];

  const genreIdsParam = typeof req.query.genreIds === 'string'
    ? req.query.genreIds.split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : undefined;

  const filters: DiscoverFilters = {
    category,
    mediaType,
    genreId: req.query.genreId ? Number(req.query.genreId) : null,
    genreIds: genreIdsParam && genreIdsParam.length > 0 ? genreIdsParam : undefined,
    minRating: req.query.minRating ? Number(req.query.minRating) : null,
    minImdbRating: req.query.minImdbRating ? Number(req.query.minImdbRating) : null,
    minRtRating: req.query.minRtRating ? Number(req.query.minRtRating) : null,
    minMetascore: req.query.minMetascore ? Number(req.query.minMetascore) : null,
    minBoxOffice: req.query.minBoxOffice ? Number(req.query.minBoxOffice) : null,
    yearFrom: req.query.yearFrom ? Number(req.query.yearFrom) : null,
    yearTo: req.query.yearTo ? Number(req.query.yearTo) : null,
    minRuntime: req.query.minRuntime ? Number(req.query.minRuntime) : null,
    maxRuntime: req.query.maxRuntime ? Number(req.query.maxRuntime) : null,
    runtimeTargetMinutes: req.query.runtimeTargetMinutes ? Number(req.query.runtimeTargetMinutes) : null,
    language: typeof req.query.language === 'string' && req.query.language ? req.query.language : null,
    sortBy:
      typeof req.query.sortBy === 'string' &&
      ['popularity.desc', 'vote_average.desc', 'primary_release_date.desc', 'revenue.desc'].includes(req.query.sortBy)
        ? (req.query.sortBy as DiscoverFilters['sortBy'])
        : 'popularity.desc',
    page: Math.max(1, Math.min(20, Number(req.query.page) || 1)),
  };

  const fast = req.query.fast === '1' || req.query.fast === 'true';

  try {
    const data = await discoverMovies(filters, lang, { fast });
    return res.json(attachReviewScores(data));
  } catch (err) {
    const status = err instanceof UpstreamError ? err.status : 502;
    return res.status(status).json({ error: sanitizeErrorMessage(err) });
  }
});

app.get('/api/movies/box-office', async (req, res) => {
  const modeRaw = typeof req.query.mode === 'string' ? req.query.mode : 'worldwide';
  const decadeRaw = typeof req.query.decade === 'string' ? req.query.decade : 'all';
  const mtRaw = typeof req.query.mediaType === 'string' ? req.query.mediaType : 'all';
  const lang = req.query.lang === 'uz' ? 'uz' : 'en';
  const page = Math.max(1, Math.min(20, Number(req.query.page) || 1));
  const fast = req.query.fast === '1' || req.query.fast === 'true';

  const allowedModes = new Set(['worldwide', 'domestic', 'inflation', 'budget', 'multiple', 'opening', 'decade']);
  const allowedDecades = new Set(['all', '2020s', '2010s', '2000s', '1990s', 'classic']);

  const mode = (allowedModes.has(modeRaw) ? modeRaw : 'worldwide') as BoxOfficeResearchMode;
  const decade = (allowedDecades.has(decadeRaw) ? decadeRaw : 'all') as BoxOfficeDecadeFilter;
  const mediaType = (ALLOWED_MEDIA_TYPES.has(mtRaw) ? mtRaw : 'all') as DiscoverFilters['mediaType'];

  try {
    const data = await getBoxOfficeResearch({ mode, decade, mediaType, page, fast, lang });
    return res.json(attachReviewScores(data));
  } catch (err) {
    const status = err instanceof UpstreamError ? err.status : 502;
    return res.status(status).json({ error: sanitizeErrorMessage(err) });
  }
});

// Scheduled warm-up (Vercel Cron). Loads the Wikidata review index or the studio chart pools
// inside the function time limit; results persist in the provider cache for later instances.
app.get('/api/cron/warm', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }
  const started = Date.now();
  const work = (
    req.query.part === 'pools'
      ? warmCinemetaFeeds().then(() => warmStudioChartPools())
      : warmReviewIndex()
  ).catch(() => undefined);
  await Promise.race([work, new Promise((r) => setTimeout(r, 55_000))]);
  return res.json({ ok: true, part: req.query.part === 'pools' ? 'pools' : 'index', ms: Date.now() - started, index: reviewIndexStatus() });
});

app.get('/api/movies/studio-chart', async (req, res) => {
  const providerRaw = typeof req.query.provider === 'string' ? req.query.provider : '';
  const sectionRaw = typeof req.query.section === 'string' ? req.query.section : '';
  const decadeRaw = typeof req.query.decade === 'string' ? req.query.decade : 'all';
  const mtRaw = typeof req.query.mediaType === 'string' ? req.query.mediaType : 'all';
  const lang = req.query.lang === 'uz' ? 'uz' : 'en';
  const page = Math.max(1, Math.min(13, Number(req.query.page) || 1));

  if (providerRaw !== 'imdb' && providerRaw !== 'rotten_tomatoes' && providerRaw !== 'metascore') {
    return res.status(400).json({ error: 'Unknown chart provider.' });
  }
  if (!isStudioSectionForProvider(providerRaw, sectionRaw)) {
    return res.status(400).json({ error: 'Unknown chart section for this provider.' });
  }
  const decade = (STUDIO_DECADES as string[]).includes(decadeRaw) ? (decadeRaw as StudioChartDecade) : 'all';
  const mediaType = (ALLOWED_MEDIA_TYPES.has(mtRaw) ? mtRaw : 'all') as DiscoverMediaType;

  try {
    const data = await getStudioChart({ provider: providerRaw, section: sectionRaw, decade, mediaType, page, lang });
    // Partial/empty answers (source still loading) must not stick at the edge.
    res.setHeader(
      'Cache-Control',
      data.results.length > 0
        ? 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400'
        : 'public, max-age=30, s-maxage=30'
    );
    return res.json(attachReviewScores(data));
  } catch (err) {
    return res.status(502).json({ error: sanitizeErrorMessage(err) });
  }
});

app.get('/api/movies/person/:personId', async (req, res) => {
  const personId = Number(req.params.personId);
  if (!Number.isFinite(personId) || personId <= 0) {
    return res.status(400).json({ error: 'Invalid person identifier.' });
  }
  try {
    const movies = await getPersonFilmography(personId);
    return res.json(attachReviewScores({ movies }));
  } catch (err) {
    return res.status(502).json({ error: sanitizeErrorMessage(err) });
  }
});

app.get('/api/movies/person-detail/:identifier', async (req, res) => {
  const identifier = safeDecode(req.params.identifier || '').trim();
  const lang = req.query.lang === 'uz' ? 'uz' : 'en';
  if (!identifier) {
    return res.status(400).json({ error: 'Invalid person identifier.' });
  }
  try {
    const person = await getPersonDetails(identifier, lang);
    return res.json({ person });
  } catch (err) {
    return res.status(502).json({ error: sanitizeErrorMessage(err) });
  }
});

app.get('/api/movies/:id', async (req, res) => {
  const movieId = safeDecode(req.params.id || '');
  const lang = req.query.lang === 'uz' ? 'uz' : 'en';
  const hintTitle = typeof req.query.title === 'string' ? req.query.title.trim().slice(0, 120) : undefined;
  const hintYearRaw = typeof req.query.year === 'string' ? Number(req.query.year) : NaN;
  const hintYear = Number.isFinite(hintYearRaw) && hintYearRaw >= 1888 && hintYearRaw <= 2035 ? hintYearRaw : undefined;

  if (!movieId || movieId.length > 160) {
    return res.status(400).json({ error: lang === 'uz' ? "Noto'g'ri film identifikatori." : 'Invalid movie identifier.' });
  }
  try {
    const movie = await getMovieById(
      movieId,
      {
        title: hintTitle,
        year: hintYear,
      },
      lang
    );
    return res.json(attachReviewScores({ movie }));
  } catch (err) {
    const status = err instanceof UpstreamError ? err.status : 404;
    return res.status(status).json({ error: sanitizeErrorMessage(err) });
  }
});

app.post('/api/movies/enrich', async (req, res) => {
  const schema = z.object({
    title: z.string().min(1).max(120),
    year: z.number().int().min(1888).max(2030).nullable().optional(),
    lang: z.enum(['en', 'uz']).optional().default('en'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Enter a movie title.' });
  }
  const q = parsed.data.year ? `${parsed.data.title} ${parsed.data.year}` : parsed.data.title;
  try {
    const data = await searchMovies(q, 1, parsed.data.lang);
    const first = data.results[0] || null;
    if (!first) {
      return res.json({ match: null, provider: data.provider });
    }
    try {
      const full = await getMovieById(
        first.id,
        {
          title: first.title,
          year: first.releaseYear ?? parsed.data.year ?? null,
          posterPath: first.posterPath,
        },
        parsed.data.lang
      );
      return res.json(attachReviewScores({ match: full, provider: full.sourceProvider }));
    } catch {
      return res.json(attachReviewScores({ match: first, provider: data.provider }));
    }
  } catch (err) {
    return res.status(502).json({ error: sanitizeErrorMessage(err) });
  }
});

app.post('/api/movies/enrich-batch', async (req, res) => {
  const schema = z.object({
    items: z
      .array(
        z.object({
          id: z.string().min(1).max(160),
          imdbId: z.string().nullable().optional(),
          title: z.string().min(1).max(200),
          releaseYear: z.number().int().min(1888).max(2035).nullable().optional(),
          mediaType: z.enum(['movie', 'series', 'animation']).nullable().optional(),
        })
      )
      .max(24),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid batch enrichment payload.' });
  }

  try {
    const patches = await enrichMoviesBatch(parsed.data.items);
    return res.json({ patches });
  } catch (err) {
    return res.status(502).json({ error: sanitizeErrorMessage(err) });
  }
});

app.post('/api/home/recommendations', optionalAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    lang: z.enum(['en', 'uz']).optional().default('en'),
    preferences: PreferencesSchema.optional(),
    duelTasteEvents: z.array(DuelTasteEventSchema).max(80).default([]),
    listMovieIds: z.array(z.string()).max(300).default([]),
    excludeShownIds: z.array(z.string()).max(200).default([]),
    refreshNonce: z.number().int().min(0).max(500).optional().default(0),
    limit: z.number().int().min(1).max(24).optional().default(6),
    strictExcludeShown: z.boolean().optional().default(false),
    userStates: z
      .array(
        z.object({
          movieId: z.string(),
          watchStatus: z.enum(['none', 'planned', 'watched']).default('none'),
          liked: z.boolean().default(false),
          disliked: z.boolean().default(false),
          personalRating: z.number().nullable().default(null),
          notes: z.string().default(''),
          movieSnapshot: MovieSummarySchema,
          watchedAt: z.string().nullable().default(null),
          updatedAt: z.string().default(() => new Date().toISOString()),
        })
      )
      .max(200)
      .default([]),
  });

  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid home recommendation request.' });
  }

  try {
    let userStates = parsed.data.userStates;
    let duelTasteEvents = parsed.data.duelTasteEvents;
    let preferences = parsed.data.preferences || {
      favoriteGenres: [],
      dislikedGenres: [],
      favoriteActors: [],
      favoriteDirectors: [],
      preferredLanguages: ['en'],
      preferredRuntime: { min: null, max: null, label: 'any' as const },
      preferredDecades: [],
      preferredPacing: 'any' as const,
      preferredAtmosphere: [],
      contentRestrictions: [],
    };
    let listMovieIds = parsed.data.listMovieIds;

    if (req.user) {
      const dbUser = await ensureUserRecord(req.user);
      const boot = await getUserBootstrap(dbUser.id);
      if (userStates.length === 0) {
        userStates = Object.values(boot.movieUserStates);
      }
      if (duelTasteEvents.length === 0) {
        duelTasteEvents = boot.duelTasteEvents;
      }
      preferences = boot.preferences;
      if (listMovieIds.length === 0) {
        listMovieIds = boot.lists.flatMap((l) => l.items.map((i) => i.movieId));
      }
    }

    const items = await getHomeRecommendations({
      userStates,
      duelTasteEvents,
      preferences,
      listMovieIds,
      excludeShownIds: parsed.data.excludeShownIds,
      refreshNonce: parsed.data.refreshNonce,
      limit: parsed.data.limit,
      strictExcludeShown: parsed.data.strictExcludeShown,
      lang: parsed.data.lang,
    });
    return res.json(attachReviewScores({ recommendations: items }));
  } catch (err) {
    return res.status(502).json({ error: sanitizeErrorMessage(err) });
  }
});

// ==================== AI RECOMMENDATION & STREAMING CHAT ====================

app.post('/api/ai/recommend', async (req, res) => {
  const ip = req.ip || 'local';
  if (!checkAiRateLimit(ip)) {
    return res.status(429).json({ error: 'Too many AI requests. Please retry in a minute.' });
  }

  const schema = z.object({
    candidates: z.array(MovieSummarySchema).min(1).max(20),
    moodPrompt: z.string().max(600).default(''),
    preferences: PreferencesSchema,
    weights: WeightsSchema,
    watchedTitles: z.array(z.string()).max(30).default([]),
    lang: z.enum(['en', 'uz']).optional().default('en'),
    viewingHistory: z.array(ViewingMemoryItemSchema).max(30).default([]),
    rankedLists: z.array(RankedListMemorySchema).max(15).default([]),
    duelTasteEvents: z.array(DuelTasteEventSchema).max(80).default([]),
    memoryNotes: z.array(z.string()).max(25).default([]),
    activeListName: z.string().max(120).optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid AI recommendation payload.' });
  }
  if (!(await consumeAiQuota(ip))) {
    return res.status(429).json({ error: 'Daily AI limit reached. Please try again tomorrow.' });
  }

  try {
    const result = await recommendFromCandidates({
      ...parsed.data,
      viewingHistory: parsed.data.viewingHistory.filter(
        (v): v is { title: string; releaseYear: number | null; status: 'watched' | 'liked' | 'disliked'; userRating: number | null; notes: string } =>
          v.status === 'watched' || v.status === 'liked' || v.status === 'disliked'
      ),
    });
    return res.json(result);
  } catch (err) {
    const status = err instanceof UpstreamError ? err.status : 502;
    return res.status(status).json({ error: sanitizeErrorMessage(err) });
  }
});

const ChatPayloadSchema = z.object({
  message: z.string().min(1).max(1500),
  history: z
    .array(
      z.object({
        id: z.string(),
        role: z.enum(['user', 'assistant']),
        content: z.string(),
        createdAt: z.string(),
      })
    )
    .max(40)
    .default([]),
  candidates: z.array(MovieSummarySchema).max(25).default([]),
  shortlistedIds: z.array(z.string()).max(25).default([]),
  preferences: PreferencesSchema,
  allowNewSuggestions: z.boolean().default(false),
  lang: z.enum(['en', 'uz']).optional().default('en'),
  viewingHistory: z.array(ViewingMemoryItemSchema).max(30).default([]),
  rankedLists: z.array(RankedListMemorySchema).max(15).default([]),
  duelTasteEvents: z.array(DuelTasteEventSchema).max(80).default([]),
  memoryNotes: z.array(z.string()).max(25).default([]),
  activeListName: z.string().max(120).optional(),
  generateTitle: z.boolean().optional().default(false),
  spoilerFree: z.boolean().optional().default(true),
});

app.post('/api/ai/chat', async (req, res) => {
  const ip = req.ip || 'local';
  if (!checkAiRateLimit(ip)) {
    return res.status(429).json({ error: 'Too many AI requests. Please retry in a minute.' });
  }

  const parsed = ChatPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid AI chat payload.' });
  }
  if (!(await consumeAiQuota(ip))) {
    return res.status(429).json({ error: 'Daily AI limit reached. Please try again tomorrow.' });
  }

  try {
    const researchDossiers = await researchMoviesForAssistant({
      message: parsed.data.message,
      candidates: parsed.data.candidates,
      lang: parsed.data.lang,
    });
    const result = await chatWithCurator({
      ...parsed.data,
      researchDossiers,
      spoilerFree: parsed.data.spoilerFree,
      viewingHistory: parsed.data.viewingHistory.filter(
        (v): v is { title: string; releaseYear: number | null; status: 'watched' | 'liked' | 'disliked'; userRating: number | null; notes: string } =>
          v.status === 'watched' || v.status === 'liked' || v.status === 'disliked'
      ),
    });
    return res.json(result);
  } catch (err) {
    const status = err instanceof UpstreamError ? err.status : 502;
    return res.status(status).json({ error: sanitizeErrorMessage(err) });
  }
});

app.post('/api/ai/chat/stream', async (req, res) => {
  const ip = req.ip || 'local';
  if (!checkAiRateLimit(ip)) {
    return res.status(429).json({ error: 'Too many AI requests. Please retry in a minute.' });
  }

  const parsed = ChatPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid AI chat payload.' });
  }
  if (!(await consumeAiQuota(ip))) {
    return res.status(429).json({ error: 'Daily AI limit reached. Please try again tomorrow.' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // Stop model work and writes once the client goes away.
  const aborter = new AbortController();
  res.on('close', () => aborter.abort());
  const sendEvent = (payload: Record<string, unknown>) => {
    if (aborter.signal.aborted || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    const [title, researchDossiers] = await Promise.all([
      parsed.data.generateTitle
        ? generateConversationTitle(parsed.data.message, parsed.data.lang)
        : Promise.resolve(undefined),
      researchMoviesForAssistant({
        message: parsed.data.message,
        candidates: parsed.data.candidates,
        lang: parsed.data.lang,
      }).catch(() => []),
    ]);

    const streamRes = await streamAssistantChat({
      ...parsed.data,
      researchDossiers,
      spoilerFree: parsed.data.spoilerFree,
      onToken: (delta) => sendEvent({ type: 'token', delta }),
      signal: aborter.signal,
    });

    sendEvent({
      type: 'done',
      reply: streamRes.reply,
      recommendedMovieIds: streamRes.recommendedMovieIds,
      learnedMemoryNote: streamRes.learnedMemoryNote,
      modelUsed: streamRes.modelUsed,
      title,
    });
  } catch (err) {
    sendEvent({ type: 'error', error: sanitizeErrorMessage(err) });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

app.post('/api/ai/parse-query', async (req, res) => {
  const ip = req.ip || 'local';
  if (!checkAiRateLimit(ip)) {
    return res.status(429).json({ error: 'Too many AI requests. Please retry in a minute.' });
  }

  const schema = z.object({
    query: z.string().trim().min(2).max(300),
    lang: z.enum(['en', 'uz']).optional().default('en'),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Enter a descriptive movie search query (2–300 chars).' });
  }
  if (!(await consumeAiQuota(ip))) {
    return res.status(429).json({ error: 'Daily AI limit reached. Please try again tomorrow.' });
  }

  try {
    const genres = await getMovieGenres();
    const result = await parseNaturalSearchQuery(parsed.data.query, genres, parsed.data.lang);
    return res.json(result);
  } catch (err) {
    const status = err instanceof UpstreamError ? err.status : 502;
    return res.status(status).json({ error: sanitizeErrorMessage(err) });
  }
});

// ==================== SHAREABLE RANKING SNAPSHOTS ====================

app.post('/api/share', optionalAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    title: z.string().trim().min(1).max(120),
    creatorName: z.string().trim().max(80).optional().default(''),
    winnerId: z.string().max(160).nullable().optional().default(null),
    items: z.array(MovieSummarySchema).min(1).max(50),
    ratingsMap: z.record(z.string(), z.number().min(0).max(10)).default({}),
  });

  if (!checkShareRateLimit(req.ip || 'unknown')) {
    return res.status(429).json({ error: 'Too many shared rankings. Try again in a minute.' });
  }
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid shared ranking payload.' });
  }

  try {
    let userId: number | null = null;
    if (req.user) {
      try {
        const dbUser = await ensureUserRecord(req.user);
        userId = dbUser.id;
      } catch {
        userId = null;
      }
    }

    const slug = randomBytes(6).toString('base64url').slice(0, 8);
    const snapshot = await createSharedRankingRecord({
      slug,
      userId,
      title: parsed.data.title,
      creatorName: parsed.data.creatorName,
      winnerId: parsed.data.winnerId,
      // Public page: keep only checked fields; RT/Metascore come from our own index when known.
      items: parsed.data.items.map((raw) => {
        const m = sanitizeSharedMovie(raw as MovieSummary);
        const known = lookupReviewScores(m.imdbId);
        const ids = new Set(known.map((r) => r.providerId));
        return { ...m, ratings: [...m.ratings.filter((r) => !ids.has(r.providerId)), ...known] };
      }),
      ratingsMap: parsed.data.ratingsMap,
    });

    movieCache.set(`share:${slug}`, snapshot, 1000 * 60 * 60 * 24 * 7);
    return res.status(201).json({ slug, snapshot });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.get('/api/share/:slug', async (req, res) => {
  const slug = String(req.params.slug || '').trim();
  if (!/^[A-Za-z0-9_-]{4,24}$/.test(slug)) {
    return res.status(400).json({ error: 'Invalid share slug.' });
  }

  try {
    const fromDb = await getSharedRankingRecord(slug);
    const cached = movieCache.get<SharedRankingSnapshot>(`share:${slug}`)?.value ?? null;
    const snapshot = fromDb || cached;
    if (!snapshot) {
      return res.status(404).json({ error: 'Shared ranking was not found.' });
    }
    movieCache.set(`share:${slug}`, snapshot, 1000 * 60 * 60 * 24 * 7);
    return res.json({ snapshot });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

// ==================== CLOUD SQL AUTHENTICATED USER ROUTES ====================

app.get('/api/me/bootstrap', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    const bootstrap = await getUserBootstrap(user.id);
    return res.json(bootstrap);
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.post('/api/me/migrate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    const updated = await importUserSnapshot(user.id, req.body || {}, 'merge');
    return res.json(updated);
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.patch('/api/me/profile', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    username: z.string().max(32).optional(),
    firstName: z.string().max(60).optional(),
    lastName: z.string().max(60).optional(),
    avatarUrl: z.string().max(350_000).optional(),
    bio: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid profile update payload.' });
  }
  try {
    const user = await ensureUserRecord(req.user!);
    const profile = await updateUserProfile(user.id, parsed.data);
    return res.json({ profile });
  } catch (err) {
    if (err instanceof ConflictError) {
      return res.status(409).json({ error: err.message });
    }
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.patch('/api/me/settings', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    await updateUserSettings(user.id, req.body || {});
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.put('/api/me/movie-state', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    movieId: z.string().min(1),
    watchStatus: z.enum(['none', 'planned', 'watched']).default('none'),
    liked: z.boolean().default(false),
    disliked: z.boolean().default(false),
    personalRating: z.number().min(0).max(10).nullable().optional().default(null),
    notes: z.string().max(1000).optional().default(''),
    movieSnapshot: MovieSummarySchema,
    watchedAt: z.string().nullable().optional(),
    preserveRatingOnUnwatch: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid movie state payload.' });
  }
  try {
    const user = await ensureUserRecord(req.user!);
    const state = await upsertMovieUserState(user.id, parsed.data);
    return res.json({ state });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.put('/api/me/lists', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    await createOrUpdateList(user.id, req.body);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.delete('/api/me/lists/:listId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    await deleteListForUser(user.id, String(req.params.listId));
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.delete('/api/me/lists/:listId/items/:movieId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    await removeItemFromListOnly(user.id, String(req.params.listId), safeDecode(String(req.params.movieId)));
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.post('/api/me/duels', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    await saveDuelSessionRecord(user.id, req.body);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.post('/api/me/duel-taste', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    await recordDuelTasteEvent(user.id, req.body);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.put('/api/me/assistant/conversations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    await upsertAssistantConversation(user.id, req.body);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.delete('/api/me/assistant/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    await deleteAssistantConversation(user.id, String(req.params.id));
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.post('/api/me/assistant/messages', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    await saveAssistantMessage(user.id, req.body);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.get('/api/me/backup/export', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    const bootstrap = await getUserBootstrap(user.id);
    return res.json({
      app: 'CinePick',
      version: 2,
      exportedAt: new Date().toISOString(),
      state: bootstrap,
    });
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

app.post('/api/me/backup/import', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await ensureUserRecord(req.user!);
    const mode = req.body?.mode === 'replace' ? 'replace' : 'merge';
    const state = req.body?.state || req.body || {};
    // Replace wipes the account first: only allow it with a real backup payload.
    const hasData =
      state && typeof state === 'object' && ['lists', 'watchedMovies', 'selection', 'duelHistory'].some((k) => Array.isArray((state as Record<string, unknown>)[k]));
    if (mode === 'replace' && (!req.body?.state || !hasData)) {
      return res.status(400).json({ error: 'A full backup is required to replace your data.' });
    }
    const updated = await importUserSnapshot(user.id, state, mode);
    return res.json(updated);
  } catch (err) {
    return res.status(500).json({ error: sanitizeErrorMessage(err) });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CinePick server running on http://0.0.0.0:${PORT}`);
    // Studio chart pools are large; build them once in the background after startup.
    setTimeout(() => void warmReviewIndex(), 1_500).unref();
    setTimeout(() => void warmStudioChartPools(), 20_000).unref();
  });
}

// On Vercel the app runs as a function (see scripts/build-vercel.mjs); elsewhere it listens.
if (!process.env.VERCEL) {
  void startServer();
}

export default app;
