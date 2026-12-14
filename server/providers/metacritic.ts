import { allowUnofficialSources, SourceDisabledError } from '../lib/sourcePolicy.ts';
import type { DiscoverMediaType, MovieSummary, Rating } from '../../src/types/movie.ts';
import { movieCache } from '../lib/cache.ts';
import { mcCircuitBreaker } from '../lib/circuitBreaker.ts';
import { fetchJsonWithRetry } from '../lib/http.ts';
import { buildMetahubPosterUrl, lookupImdbRatingSync } from './imdbRatings.ts';

export interface MetacriticFinderItem {
  id?: number;
  type?: string;
  title?: string;
  slug?: string;
  premiereYear?: number | null;
  releaseDate?: string | null;
  description?: string | null;
  duration?: number | null;
  genres?: Array<{ name?: string }>;
  image?: {
    filename?: string | null;
    bucketPath?: string | null;
  } | null;
  criticScoreSummary?: {
    url?: string | null;
    max?: number | null;
    score?: number | null;
    reviewCount?: number | null;
    sentiment?: string | null;
  } | null;
  userScore?: {
    score?: number | null;
  } | null;
}

interface MetacriticFinderResponse {
  data?: {
    items?: MetacriticFinderItem[];
    totalResults?: number;
  };
}

interface MetacriticStatsResponse {
  data?: {
    item?: {
      max?: number | null;
      score?: number | null;
      reviewCount?: number | null;
      positiveCount?: number | null;
      neutralCount?: number | null;
      negativeCount?: number | null;
      sentiment?: string | null;
      url?: string | null;
    };
  };
}

const metacriticSummaryCache = new Map<string, MovieSummary>();

export function getCachedMetacriticChartSummary(id: string): MovieSummary | null {
  return metacriticSummaryCache.get(id) || null;
}

export function extractImdbIdFromMetacriticImage(
  filename?: string | null,
  bucketPath?: string | null
): string | null {
  const source = `${filename || ''} ${bucketPath || ''}`;
  const match = source.match(/\b(tt\d{6,9})\b/i);
  return match ? match[1].toLowerCase() : null;
}

export function toMetacriticSlugCandidates(title: string, year?: number | null): string[] {
  const base = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!base) return [];
  const candidates = [base];
  if (year && year >= 1900 && year <= 2035 && !base.endsWith(`-${year}`)) {
    candidates.push(`${base}-${year}`);
  }
  return Array.from(new Set(candidates));
}

function buildMetacriticCriticRating(params: {
  score: number;
  reviewCount?: number | null;
  positiveCount?: number | null;
  neutralCount?: number | null;
  negativeCount?: number | null;
  sentiment?: string | null;
  url?: string | null;
}): Rating {
  return {
    provider: 'Metascore',
    providerId: 'metacritic_omdb',
    value: Math.round(params.score),
    displayValue: `${Math.round(params.score)}/100`,
    scale: '100',
    voteCount: params.reviewCount ?? null,
    sourceUrl: params.url
      ? params.url.startsWith('http')
        ? params.url
        : `https://www.metacritic.com${params.url}`
      : 'https://www.metacritic.com',
    updatedAt: new Date().toISOString(),
    isAvailable: true,
    attributionNote: params.sentiment ? `Metacritic Critics · ${params.sentiment}` : 'Metacritic Critics',
    breakdown: {
      reviewCount: params.reviewCount ?? null,
      positiveCount: params.positiveCount ?? null,
      neutralCount: params.neutralCount ?? null,
      negativeCount: params.negativeCount ?? null,
      sentiment: params.sentiment ?? null,
    },
  };
}

function buildMetacriticUserRating(params: {
  score: number;
  reviewCount?: number | null;
  positiveCount?: number | null;
  neutralCount?: number | null;
  negativeCount?: number | null;
  sentiment?: string | null;
  url?: string | null;
}): Rating {
  const rounded = Number(params.score.toFixed(1));
  return {
    provider: 'Metacritic Users',
    providerId: 'metacritic_user',
    value: rounded,
    displayValue: `${rounded.toFixed(1)}/10`,
    scale: '10',
    voteCount: params.reviewCount ?? null,
    sourceUrl: params.url
      ? params.url.startsWith('http')
        ? params.url
        : `https://www.metacritic.com${params.url}`
      : 'https://www.metacritic.com',
    updatedAt: new Date().toISOString(),
    isAvailable: true,
    attributionNote: params.sentiment ? `Metacritic Users · ${params.sentiment}` : 'Metacritic Users',
    breakdown: {
      reviewCount: params.reviewCount ?? null,
      positiveCount: params.positiveCount ?? null,
      neutralCount: params.neutralCount ?? null,
      negativeCount: params.negativeCount ?? null,
      sentiment: params.sentiment ?? null,
    },
  };
}

export function parseMetacriticFinderItems(
  items: MetacriticFinderItem[],
  startRank = 1
): MovieSummary[] {
  const out: MovieSummary[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const title = item.title?.trim();
    const slug = item.slug?.trim();
    if (!title || !slug) continue;

    const imdbId = extractImdbIdFromMetacriticImage(item.image?.filename, item.image?.bucketPath);
    const id = imdbId ? `imdb:${imdbId}` : `mc:${item.type === 'show' ? 'tv' : 'movie'}:${slug}`;
    const mcPoster = item.image?.bucketPath
      ? `https://www.metacritic.com/a/img/catalog${item.image.bucketPath}`
      : null;
    const posterPath = mcPoster || (imdbId ? buildMetahubPosterUrl(imdbId) : null);

    const ratings: Rating[] = [];
    if (imdbId) {
      const sync = lookupImdbRatingSync(imdbId);
      if (sync) {
        ratings.push({
          provider: 'IMDb',
          providerId: 'imdb_omdb',
          value: Number(sync.rating.toFixed(1)),
          displayValue: `${sync.rating.toFixed(1)}/10`,
          scale: '10',
          voteCount: sync.votes,
          sourceUrl: `https://www.imdb.com/title/${imdbId}/`,
          updatedAt: new Date().toISOString(),
          isAvailable: true,
          attributionNote: 'IMDb Official Dataset',
        });
      }
    }

    const criticScore = item.criticScoreSummary?.score;
    if (typeof criticScore === 'number' && Number.isFinite(criticScore) && criticScore > 0) {
      ratings.push(
        buildMetacriticCriticRating({
          score: criticScore,
          reviewCount: item.criticScoreSummary?.reviewCount ?? null,
          sentiment: item.criticScoreSummary?.sentiment ?? null,
          url: item.criticScoreSummary?.url || `/movie/${slug}/critic-reviews/`,
        })
      );
    }

    const userScore = item.userScore?.score;
    if (typeof userScore === 'number' && Number.isFinite(userScore) && userScore > 0) {
      ratings.push(
        buildMetacriticUserRating({
          score: userScore,
          url: item.type === 'show' ? `/tv/${slug}/user-reviews/` : `/movie/${slug}/user-reviews/`,
        })
      );
    }

    const genres = (item.genres || [])
      .map((g, idx) => ({ id: idx + 1, name: (g.name || '').trim() }))
      .filter((g) => Boolean(g.name));

    const inferredMediaType: MovieSummary['mediaType'] =
      item.type === 'show'
        ? 'series'
        : genres.some((g) => /animat|anime|cartoon/i.test(g.name))
        ? 'animation'
        : 'movie';

    const releaseYear =
      typeof item.premiereYear === 'number' && item.premiereYear >= 1888
        ? item.premiereYear
        : item.releaseDate
        ? Number(item.releaseDate.slice(0, 4)) || null
        : null;

    const cleanTitle = title.replace(/\s*\(\d{4}\)$/, '').trim() || title;

    const summary: MovieSummary = {
      id,
      tmdbId: null,
      imdbId,
      wikidataId: null,
      sourceProvider: 'google_search',
      title: cleanTitle,
      originalTitle: cleanTitle,
      releaseDate: item.releaseDate || (releaseYear ? `${releaseYear}-01-01` : null),
      releaseYear,
      overview: (item.description || '').trim(),
      runtime:
        typeof item.duration === 'number' && item.duration > 0 && item.duration <= 600
          ? Math.round(item.duration)
          : null,
      genres,
      posterPath,
      backdropPath: null,
      originalLanguage: 'en',
      ratings,
      popularity: Math.max(10, 120 - (startRank + i)),
      mediaType: inferredMediaType,
      chartRank: startRank + out.length,
      reviewSentiment: item.criticScoreSummary?.sentiment || null,
      webSources: [
        {
          title: `Metacritic — ${cleanTitle}`,
          uri: `https://www.metacritic.com/${item.type === 'show' ? 'tv' : 'movie'}/${slug}/`,
        },
      ],
    };

    metacriticSummaryCache.set(id, summary);
    out.push(summary);
  }

  return out;
}

export async function lookupMetacriticByTitle(
  title: string,
  mediaType?: MovieSummary['mediaType'] | null,
  year?: number | null
): Promise<{ ratings: Rating[]; sentiment: string | null }> {
  if (!allowUnofficialSources()) return { ratings: [], sentiment: null };
  const clean = title.trim();
  if (!clean || clean.length < 2) {
    return { ratings: [], sentiment: null };
  }

  const productSegment = mediaType === 'series' ? 'shows' : 'movies';
  const cacheKey = `mc:title-lookup:v1:${productSegment}:${clean.toLowerCase()}|${year ?? ''}`;
  const existing = movieCache.get<{ ratings: Rating[]; sentiment: string | null }>(cacheKey);
  if (existing && !existing.isStale) {
    return existing.value;
  }

  if (!mcCircuitBreaker.canAttempt()) {
    return { ratings: [], sentiment: null };
  }

  const staleFallback = existing?.value ?? { ratings: [], sentiment: null };

  try {
    const { value } = await movieCache.getOrLoad<{ ratings: Rating[]; sentiment: string | null }>(
      cacheKey,
      1000 * 60 * 60 * 12,
      async () => {
        const candidates = toMetacriticSlugCandidates(clean, year);
        const headers = { 'User-Agent': 'Mozilla/5.0 (compatible; CinePick/1.0)', Accept: 'application/json' };
        let sawTransientError = false;
        let lastTransientErr: unknown = null;

        for (const slug of candidates.slice(0, 2)) {
          if (!mcCircuitBreaker.canAttempt()) {
            sawTransientError = true;
            break;
          }
          try {
            const [criticRes, userRes] = await Promise.all([
              fetch(
                `https://backend.metacritic.com/reviews/metacritic/critic/${productSegment}/${slug}/stats/web`,
                { headers, signal: AbortSignal.timeout(1800) }
              ),
              fetch(
                `https://backend.metacritic.com/reviews/metacritic/user/${productSegment}/${slug}/stats/web`,
                { headers, signal: AbortSignal.timeout(1800) }
              ),
            ]);

            if (criticRes.status >= 500 || criticRes.status === 429 || userRes.status >= 500 || userRes.status === 429) {
              const err = new Error(`Metacritic HTTP ${Math.max(criticRes.status, userRes.status)}`);
              mcCircuitBreaker.recordFailure(err);
              sawTransientError = true;
              lastTransientErr = err;
              continue;
            }
            if (criticRes.ok || userRes.ok || criticRes.status === 404) {
              mcCircuitBreaker.recordSuccess();
            }

            if (!criticRes.ok && !userRes.ok) continue;

            const criticJson = criticRes.ok ? ((await criticRes.json()) as MetacriticStatsResponse) : null;
            const userJson = userRes.ok ? ((await userRes.json()) as MetacriticStatsResponse) : null;

            const cItem = criticJson?.data?.item;
            const uItem = userJson?.data?.item;

            const ratings: Rating[] = [];
            if (typeof cItem?.score === 'number' && Number.isFinite(cItem.score) && cItem.score > 0) {
              ratings.push(
                buildMetacriticCriticRating({
                  score: cItem.score,
                  reviewCount: cItem.reviewCount ?? null,
                  positiveCount: cItem.positiveCount ?? null,
                  neutralCount: cItem.neutralCount ?? null,
                  negativeCount: cItem.negativeCount ?? null,
                  sentiment: cItem.sentiment ?? null,
                  url: cItem.url ?? null,
                })
              );
            }
            if (typeof uItem?.score === 'number' && Number.isFinite(uItem.score) && uItem.score > 0) {
              ratings.push(
                buildMetacriticUserRating({
                  score: uItem.score,
                  reviewCount: uItem.reviewCount ?? null,
                  positiveCount: uItem.positiveCount ?? null,
                  neutralCount: uItem.neutralCount ?? null,
                  negativeCount: uItem.negativeCount ?? null,
                  sentiment: uItem.sentiment ?? null,
                  url: uItem.url ?? null,
                })
              );
            }

            if (ratings.length > 0) {
              return {
                ratings,
                sentiment: cItem?.sentiment || uItem?.sentiment || null,
              };
            }
          } catch (err) {
            mcCircuitBreaker.recordFailure(err);
            sawTransientError = true;
            lastTransientErr = err;
          }
        }

        if (sawTransientError) {
          throw lastTransientErr instanceof Error
            ? lastTransientErr
            : new Error('Metacritic transient fetch failure');
        }

        return { ratings: [], sentiment: null };
      }
    );

    return value;
  } catch {
    return staleFallback;
  }
}

export function getCachedMetacriticLookup(
  title: string,
  mediaType?: MovieSummary['mediaType'] | null,
  year?: number | null
): { ratings: Rating[]; sentiment: string | null } | null {
  const clean = title.trim();
  if (!clean) return null;
  const productSegment = mediaType === 'series' ? 'shows' : 'movies';
  const cacheKey = `mc:title-lookup:v1:${productSegment}:${clean.toLowerCase()}|${year ?? ''}`;
  const hit = movieCache.get<{ ratings: Rating[]; sentiment: string | null }>(cacheKey);
  return hit ? hit.value : null;
}

export async function enrichUserCountsForMetacriticPage(items: MovieSummary[]): Promise<void> {
  if (!allowUnofficialSources()) return;
  if (!mcCircuitBreaker.canAttempt()) return;
  const targets = items.slice(0, 12);
  await Promise.race([
    Promise.allSettled(
      targets.map(async (item) => {
        if (!mcCircuitBreaker.canAttempt()) return;
        const mcLink = item.webSources?.find((w) => w.uri.includes('metacritic.com'))?.uri || '';
        const slugMatch = mcLink.match(/metacritic\.com\/(?:movie|tv)\/([^/]+)/i);
        const slug = slugMatch?.[1] || toMetacriticSlugCandidates(item.title, item.releaseYear)[0];
        if (!slug) return;
        const segment = item.mediaType === 'series' ? 'shows' : 'movies';
        const cacheKey = `mc:user-stats:v2:${segment}:${slug}`;
        const userStats = await movieCache
          .getOrLoad<{
            score: number | null;
            reviewCount: number | null;
            positiveCount: number | null;
            neutralCount: number | null;
            negativeCount: number | null;
            sentiment: string | null;
          } | null>(cacheKey, 1000 * 60 * 60 * 12, async () => {
            try {
              const res = await fetch(
                `https://backend.metacritic.com/reviews/metacritic/user/${segment}/${slug}/stats/web`,
                {
                  headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CinePick/1.0)', Accept: 'application/json' },
                  signal: AbortSignal.timeout(1400),
                }
              );
              if (res.status >= 500 || res.status === 429) {
                const err = new Error(`Metacritic user stats HTTP ${res.status}`);
                mcCircuitBreaker.recordFailure(err);
                throw err;
              }
              if (!res.ok) {
                mcCircuitBreaker.recordSuccess();
                return null;
              }
              mcCircuitBreaker.recordSuccess();
              const json = (await res.json()) as MetacriticStatsResponse;
              const u = json.data?.item;
              if (!u || typeof u.score !== 'number') return null;
              return {
                score: u.score,
                reviewCount: u.reviewCount ?? null,
                positiveCount: u.positiveCount ?? null,
                neutralCount: u.neutralCount ?? null,
                negativeCount: u.negativeCount ?? null,
                sentiment: u.sentiment ?? null,
              };
            } catch (err) {
              mcCircuitBreaker.recordFailure(err);
              throw err;
            }
          })
          .then((r) => r.value)
          .catch(() => null);

        if (userStats && typeof userStats.score === 'number' && userStats.score > 0) {
          const existingIdx = item.ratings.findIndex((r) => r.providerId === 'metacritic_user');
          const refreshed = buildMetacriticUserRating({
            score: userStats.score,
            reviewCount: userStats.reviewCount,
            positiveCount: userStats.positiveCount,
            neutralCount: userStats.neutralCount,
            negativeCount: userStats.negativeCount,
            sentiment: userStats.sentiment,
            url: `/${segment === 'shows' ? 'tv' : 'movie'}/${slug}/user-reviews/`,
          });
          if (existingIdx >= 0) {
            item.ratings[existingIdx] = refreshed;
          } else {
            item.ratings = [...item.ratings, refreshed];
          }
        }
      })
    ),
    new Promise((resolve) => setTimeout(resolve, 950)),
  ]);
}

export async function getMetascoreTop100Chart(
  mediaType: DiscoverMediaType = 'all',
  page = 1,
  fast = false
): Promise<{
  results: MovieSummary[];
  totalPages: number;
  provider: 'google_search';
  fallbackNotice: string | null;
}> {
  if (!allowUnofficialSources()) throw new SourceDisabledError('Metacritic chart');
  const productType = mediaType === 'series' ? 'shows' : 'movies';
  const cacheKey = `chart:metascore-top100:${productType}:v1`;

  const { value: fullPool } = await movieCache.getOrLoad<MovieSummary[]>(
    cacheKey,
    1000 * 60 * 60 * 6,
    async () => {
      if (!mcCircuitBreaker.canAttempt()) {
        throw new Error('Metacritic chart temporarily in cooldown.');
      }
      const headers = {
        'User-Agent': 'Mozilla/5.0 (compatible; CinePick/1.0)',
        Accept: 'application/json',
      };

      try {
        const batches = await Promise.all([
          fetchJsonWithRetry<MetacriticFinderResponse>(
            'Metacritic Top Chart p1',
            `https://backend.metacritic.com/finder/metacritic/web?sortBy=-metaScore&productType=${productType}&page=1&limit=50`,
            { headers },
            { timeoutMs: 3600, retries: 0 }
          ),
          fetchJsonWithRetry<MetacriticFinderResponse>(
            'Metacritic Top Chart p2',
            `https://backend.metacritic.com/finder/metacritic/web?sortBy=-metaScore&productType=${productType}&page=2&limit=50`,
            { headers },
            { timeoutMs: 3600, retries: 0 }
          ).catch(() => ({ data: { items: [] } } as MetacriticFinderResponse)),
        ]);

        const rawItems = [...(batches[0].data?.items || []), ...(batches[1].data?.items || [])];
        const parsed = parseMetacriticFinderItems(rawItems, 1);
        if (parsed.length === 0) {
          throw new Error('Metacritic Top 100 list is currently unavailable.');
        }
        mcCircuitBreaker.recordSuccess();
        return parsed;
      } catch (err) {
        mcCircuitBreaker.recordFailure(err);
        throw err;
      }
    }
  );

  let filtered = fullPool;
  if (mediaType === 'animation') {
    filtered = fullPool.filter(
      (m) =>
        m.mediaType === 'animation' ||
        m.genres.some((g) => /animat|anime|cartoon/i.test(g.name))
    );
  } else if (mediaType === 'movie') {
    filtered = fullPool.filter(
      (m) =>
        m.mediaType !== 'series' &&
        !m.genres.some((g) => /animat|anime|cartoon/i.test(g.name))
    );
  }

  const ranked = filtered.slice(0, 100).map((m, idx) => ({
    ...m,
    chartRank: idx + 1,
    ratings: [...m.ratings],
  }));

  const pageSize = 18;
  const safePage = Math.max(1, page);
  const start = (safePage - 1) * pageSize;
  const paged = ranked.slice(start, start + pageSize);

  if (!fast) {
    await enrichUserCountsForMetacriticPage(paged);
  }

  return {
    results: paged,
    totalPages: Math.max(1, Math.ceil(ranked.length / pageSize)),
    provider: 'google_search',
    fallbackNotice: null,
  };
}
