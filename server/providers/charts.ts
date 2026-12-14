import { fetchOmdbSupplemental } from './omdb.ts';
import { allowUnofficialSources, SourceDisabledError } from '../lib/sourcePolicy.ts';
import type { DiscoverMediaType, MovieSummary, Rating } from '../../src/types/movie.ts';
import { movieCache } from '../lib/cache.ts';
import { fetchJsonWithRetry } from '../lib/http.ts';
import {
  buildMetahubPosterUrl,
  getTopWeightedImdbEntries,
  lookupCinemetaMetadata,
  lookupImdbRatingSync,
} from './imdbRatings.ts';
import { getStarterRecommendationPool, lookupImdbSummaryById } from './imdbSuggest.ts';
import { hydrateBoxOfficeBatchFinancials } from './financials.ts';
import { getCachedMetacriticLookup, lookupMetacriticByTitle } from './metacritic.ts';

export interface BoxOfficeMojoRow {
  rank: number;
  imdbId: string;
  title: string;
  grossAmount: number;
  grossFormatted: string;
  releaseYear: number | null;
}

interface RtBrowseResponse {
  grid?: {
    list?: Array<{
      title?: string;
      mediaUrl?: string;
      posterUri?: string;
      releaseDateText?: string;
      type?: string;
      criticsScore?: {
        certified?: boolean;
        score?: string | number;
        scorePercent?: string;
      };
      audienceScore?: {
        certified?: boolean;
        score?: string | number;
        scorePercent?: string;
      };
    }>;
  };
  pageInfo?: {
    endCursor?: string;
    hasNextPage?: boolean;
  };
}

export interface RtLookupMatch {
  title: string;
  year: number | null;
  score: number;
  audienceScore: number | null;
  certified?: boolean;
  url: string;
  posterUrl: string | null;
}

export interface BomTitleFinancials {
  budgetAmount: number | null;
  worldwideAmount: number | null;
  budgetUndisclosed: boolean;
}

const rtSummaryCache = new Map<string, MovieSummary>();

export function getCachedChartSummary(id: string): MovieSummary | null {
  return rtSummaryCache.get(id) || null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .trim();
}

function normalizeTitleCompare(input: string): string {
  return input
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parseBoxOfficeMojoHtml(html: string): BoxOfficeMojoRow[] {
  const rows: BoxOfficeMojoRow[] = [];
  const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;

  while ((trMatch = trRegex.exec(html)) !== null) {
    const rowHtml = trMatch[1];
    const rankMatch = rowHtml.match(/<td[^>]*>\s*(\d{1,4})\s*<\/td>/i);
    const titleMatch = rowHtml.match(
      /<a[^>]*href="(\/title\/(tt\d{5,})\/[^"]*)"[^>]*>([^<]+)<\/a>/i
    );
    const grossMatch = rowHtml.match(/\$([\d,]{6,})/);
    if (!rankMatch || !titleMatch || !grossMatch) continue;

    const rank = Number(rankMatch[1]);
    const imdbId = titleMatch[2];
    const title = decodeHtmlEntities(titleMatch[3]);
    const grossAmount = Number(grossMatch[1].replace(/,/g, ''));
    if (!Number.isFinite(rank) || !Number.isFinite(grossAmount) || !title) continue;

    const yearMatch = rowHtml.match(/<a[^>]*>\s*((?:19|20)\d{2})\s*<\/a>/i) ||
      rowHtml.match(/\b((?:19|20)\d{2})\b/);
    const releaseYear = yearMatch ? Number(yearMatch[1]) : null;

    rows.push({
      rank,
      imdbId,
      title,
      grossAmount,
      grossFormatted: `$${grossMatch[1]}`,
      releaseYear,
    });
  }

  return rows.sort((a, b) => a.rank - b.rank).slice(0, 100);
}

export function parseBoxOfficeMojoTitleFinancials(html: string): BomTitleFinancials {
  const budgetMatch = html.match(/mojo-hero-budget-value[^>]*>\s*\$([\d,]+)/i);
  const budgetAmount = budgetMatch ? Number(budgetMatch[1].replace(/,/g, '')) : null;

  const primaryWorldwideMatch = html.match(
    /(?:mojo-hero-total-primary|Worldwide[^<]*<\/span>)[\s\S]{0,220}?mojo-hero-total-value[^>]*>\s*\$([\d,]+)/i
  );
  let worldwideAmount: number | null = primaryWorldwideMatch
    ? Number(primaryWorldwideMatch[1].replace(/,/g, ''))
    : null;

  if (!worldwideAmount || !Number.isFinite(worldwideAmount)) {
    const totalMatches = Array.from(
      html.matchAll(/mojo-hero-total-value[^>]*>\s*\$([\d,]+)/gi)
    ).map((m) => Number(m[1].replace(/,/g, '')));
    const validTotals = totalMatches.filter((n) => Number.isFinite(n) && n > 0);
    worldwideAmount =
      validTotals.length >= 3
        ? Math.max(...validTotals)
        : validTotals.length === 2
        ? validTotals[0] + validTotals[1]
        : validTotals.length === 1
        ? validTotals[0]
        : null;
  }

  return {
    budgetAmount: budgetAmount && Number.isFinite(budgetAmount) ? budgetAmount : null,
    worldwideAmount: worldwideAmount && Number.isFinite(worldwideAmount) ? worldwideAmount : null,
    budgetUndisclosed: !budgetAmount || !Number.isFinite(budgetAmount),
  };
}

export async function lookupBoxOfficeMojoTitleFinancials(
  imdbId?: string | null
): Promise<BomTitleFinancials | null> {
  if (!allowUnofficialSources()) return null;
  const cleanId = imdbId?.trim();
  if (!cleanId || !/^tt\d{5,}$/i.test(cleanId)) return null;

  const cacheKey = `bom:title-fin:v2:${cleanId}`;
  const hit = movieCache.get<BomTitleFinancials>(cacheKey);
  if (hit && !hit.isStale) return hit.value;

  const { value } = await movieCache.getOrLoad<BomTitleFinancials>(
    cacheKey,
    1000 * 60 * 60 * 12,
    async () => {
      try {
        const res = await fetch(`https://www.boxofficemojo.com/title/${cleanId}/`, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; CinePick/1.0)',
            Accept: 'text/html',
          },
          signal: AbortSignal.timeout(2600),
        });
        if (!res.ok) {
          return { budgetAmount: null, worldwideAmount: null, budgetUndisclosed: true };
        }
        const html = await res.text();
        return parseBoxOfficeMojoTitleFinancials(html);
      } catch {
        return { budgetAmount: null, worldwideAmount: null, budgetUndisclosed: true };
      }
    }
  );

  return value;
}

export function parseRottenTomatoesSearchHtml(html: string): RtLookupMatch[] {
  const matches: RtLookupMatch[] = [];
  const rowRegex = /<search-page-media-row\b([^>]*)>([\s\S]*?)<\/search-page-media-row>/gi;
  let m: RegExpExecArray | null;

  while ((m = rowRegex.exec(html)) !== null) {
    const attrs = m[1];
    const body = m[2];
    const scoreRaw = attrs.match(/tomatometer-score="(\d{1,3})"/i)?.[1];
    const audienceRaw = attrs.match(/audience-score="(\d{1,3})"/i)?.[1];
    const yearRaw = attrs.match(/release-year="(\d{4})"/i)?.[1];
    const certified = /tomatometer-is-certified="true"/i.test(attrs);

    // Match <a> tag with slot="title" regardless of attribute ordering (href before or after slot)
    let href: string | null = null;
    let rawTitle = '';
    const anchorRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let aMatch: RegExpExecArray | null;
    while ((aMatch = anchorRegex.exec(body)) !== null) {
      if (/\bslot="title"/i.test(aMatch[1])) {
        href = aMatch[1].match(/\bhref="([^"]+)"/i)?.[1] || null;
        rawTitle = aMatch[2];
        break;
      }
    }
    if (!scoreRaw || !href) continue;

    const score = Number(scoreRaw);
    if (!Number.isFinite(score) || score < 0 || score > 100) continue;

    const audNum = audienceRaw ? Number(audienceRaw) : NaN;
    const audienceScore = Number.isFinite(audNum) && audNum >= 0 && audNum <= 100 ? audNum : null;

    const url = href.startsWith('http') ? href : `https://www.rottentomatoes.com${href}`;
    const title = decodeHtmlEntities(rawTitle.replace(/<[^>]+>/g, ''));
    if (!title) continue;
    const posterUrl = body.match(/<img\b[^>]*src="([^"]+)"/i)?.[1] || null;

    matches.push({
      title,
      year: yearRaw ? Number(yearRaw) : null,
      score,
      audienceScore,
      certified,
      url,
      posterUrl,
    });
  }

  return matches;
}

interface RtScorecardJson {
  criticsScore?: {
    averageRating?: string | number | null;
    certified?: boolean;
    likedCount?: number | null;
    notLikedCount?: number | null;
    ratingCount?: number | null;
    reviewCount?: number | null;
    scorePercent?: string | null;
    sentiment?: string | null;
  } | null;
  audienceScore?: {
    averageRating?: string | number | null;
    bandedRatingCount?: string | null;
    ratingCount?: number | null;
    reviewCount?: number | null;
    certified?: boolean;
    scorePercent?: string | null;
    sentiment?: string | null;
  } | null;
  overlay?: {
    criticsTop?: {
      scorePercent?: string | null;
      reviewCount?: number | null;
      ratingCount?: number | null;
    } | null;
  } | null;
}

function parsePercentNum(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw !== 'string') return null;
  const m = raw.match(/(\d{1,3})/);
  return m ? Number(m[1]) : null;
}

function parseBandedNumericCount(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = raw.match(/([\d,]+)/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function parseRottenTomatoesScorecardHtml(html: string, sourceUrl: string): Rating[] {
  const scMatch = html.match(/<script\b[^>]*id="media-scorecard-json"[^>]*>([\s\S]*?)<\/script>/i);
  if (!scMatch?.[1]) return [];

  let parsed: RtScorecardJson;
  try {
    parsed = JSON.parse(scMatch[1]) as RtScorecardJson;
  } catch {
    return [];
  }

  const now = new Date().toISOString();
  const out: Rating[] = [];

  const cScore = parsePercentNum(parsed.criticsScore?.scorePercent);
  if (cScore !== null) {
    const cCount = parsed.criticsScore?.reviewCount ?? parsed.criticsScore?.ratingCount ?? null;
    const avgRaw = parsed.criticsScore?.averageRating;
    const avgFormatted = avgRaw ? `${Number(avgRaw).toFixed(1)}/10` : null;
    const topCritScore = parsePercentNum(parsed.overlay?.criticsTop?.scorePercent);
    const topCritCount =
      parsed.overlay?.criticsTop?.reviewCount ?? parsed.overlay?.criticsTop?.ratingCount ?? null;

    out.push({
      provider: 'Rotten Tomatoes Critics',
      providerId: 'rotten_tomatoes_critics',
      value: cScore,
      displayValue: `${cScore}%`,
      scale: '100%',
      voteCount: typeof cCount === 'number' && Number.isFinite(cCount) ? cCount : null,
      sourceUrl,
      updatedAt: now,
      isAvailable: true,
      attributionNote: parsed.criticsScore?.certified
        ? 'Rotten Tomatoes Certified Fresh'
        : 'Rotten Tomatoes Tomatometer',
      breakdown: {
        reviewCount: typeof cCount === 'number' && Number.isFinite(cCount) ? cCount : null,
        positiveCount: parsed.criticsScore?.likedCount ?? null,
        negativeCount: parsed.criticsScore?.notLikedCount ?? null,
        averageScore: avgFormatted,
        certified: Boolean(parsed.criticsScore?.certified),
        sentiment: parsed.criticsScore?.sentiment ?? null,
        topCriticsScore: topCritScore,
        topCriticsCount: topCritCount,
      },
    });
  }

  const aScore = parsePercentNum(parsed.audienceScore?.scorePercent);
  if (aScore !== null) {
    const bandedLabel = parsed.audienceScore?.bandedRatingCount || null;
    const exactOrBandedCount =
      parsed.audienceScore?.ratingCount ??
      parsed.audienceScore?.reviewCount ??
      parseBandedNumericCount(bandedLabel);
    const avgRaw = parsed.audienceScore?.averageRating;
    const avgFormatted = avgRaw ? `${Number(avgRaw).toFixed(1)}/5` : null;

    out.push({
      provider: 'Rotten Tomatoes Audience',
      providerId: 'rotten_tomatoes_audience',
      value: aScore,
      displayValue: `${aScore}%`,
      scale: '100%',
      voteCount: typeof exactOrBandedCount === 'number' ? exactOrBandedCount : null,
      sourceUrl,
      updatedAt: now,
      isAvailable: true,
      attributionNote: 'Rotten Tomatoes Popcornmeter',
      breakdown: {
        reviewCount: typeof exactOrBandedCount === 'number' ? exactOrBandedCount : null,
        bandedCountLabel: bandedLabel,
        averageScore: avgFormatted,
        certified: Boolean(parsed.audienceScore?.certified),
        sentiment: parsed.audienceScore?.sentiment ?? null,
      },
    });
  }

  return out;
}

async function fetchRtScorecardByUrl(url: string): Promise<Rating[]> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CinePick/1.0)', Accept: 'text/html' },
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    return parseRottenTomatoesScorecardHtml(html, url);
  } catch {
    return [];
  }
}

function toRtSlugCandidates(title: string, year?: number | null): string[] {
  const base = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!base) return [];
  const list = year ? [`${base}_${year}`, base] : [base];
  return Array.from(new Set(list));
}

export async function lookupRottenTomatoesRatingsByTitle(
  title: string,
  year?: number | null,
  options: { mediaType?: MovieSummary['mediaType'] | null; includeFullScorecard?: boolean } = {}
): Promise<Rating[]> {
  if (!allowUnofficialSources()) return [];
  const cleanTitle = title.trim();
  if (!cleanTitle || cleanTitle.length < 2) return [];

  const modeKey = options.includeFullScorecard ? 'full' : 'lite';
  const mtKey = options.mediaType === 'series' ? 'tv' : 'm';
  const cacheKey = `rt:title-ratings:v2:${modeKey}:${mtKey}:${cleanTitle.toLowerCase()}|${year ?? ''}`;
  const existing = movieCache.get<Rating[]>(cacheKey);
  if (existing && !existing.isStale) return existing.value;

  // Also reuse full cache if lite was requested
  const fullCacheKey = `rt:title-ratings:v2:full:${mtKey}:${cleanTitle.toLowerCase()}|${year ?? ''}`;
  const fullExisting = movieCache.get<Rating[]>(fullCacheKey);
  if (fullExisting && !fullExisting.isStale && fullExisting.value.length > 0) {
    return fullExisting.value;
  }

  const { value } = await movieCache.getOrLoad<Rating[]>(
    cacheKey,
    1000 * 60 * 60 * 12,
    async () => {
      try {
        // 1) Try search first so we get exact year-matched URL & instant Tomatometer score
        const res = await fetch(
          `https://www.rottentomatoes.com/search?search=${encodeURIComponent(cleanTitle)}`,
          {
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; CinePick/1.0)',
              Accept: 'text/html',
            },
            signal: AbortSignal.timeout(1800),
          }
        );

        let best: RtLookupMatch | null = null;
        if (res.ok) {
          const html = await res.text();
          const rows = parseRottenTomatoesSearchHtml(html);
          const targetNorm = normalizeTitleCompare(cleanTitle);
          let bestScore = -1;

          for (const r of rows) {
            const rowNorm = normalizeTitleCompare(r.title);
            let matchQuality = 0;
            if (rowNorm === targetNorm) matchQuality += 100;
            else if (rowNorm.startsWith(targetNorm) || targetNorm.startsWith(rowNorm)) matchQuality += 60;
            else if (rowNorm.includes(targetNorm)) matchQuality += 30;
            else continue;

            if (year && r.year) {
              const diff = Math.abs(year - r.year);
              if (diff === 0) matchQuality += 50;
              else if (diff === 1) matchQuality += 25;
              else matchQuality -= 40;
            }

            if (matchQuality > bestScore) {
              bestScore = matchQuality;
              best = r;
            }
          }
          if (bestScore < 45) best = null;
        }

        if (best) {
          const fallbackCritic: Rating = {
            provider: 'Rotten Tomatoes Critics',
            providerId: 'rotten_tomatoes_critics',
            value: best.score,
            displayValue: `${best.score}%`,
            scale: '100%',
            voteCount: null,
            sourceUrl: best.url,
            updatedAt: new Date().toISOString(),
            isAvailable: true,
            attributionNote: best.certified
              ? 'Rotten Tomatoes Certified Fresh'
              : 'Rotten Tomatoes Tomatometer',
          };

          if (options.includeFullScorecard) {
            const fullRatings = await fetchRtScorecardByUrl(best.url);
            if (fullRatings.length > 0) return fullRatings;
          }

          return [fallbackCritic];
        }

        // 2) Fallback: direct slug scorecard (especially effective when includeFullScorecard is true)
        if (options.includeFullScorecard) {
          for (const slug of toRtSlugCandidates(cleanTitle, year).slice(0, 2)) {
            const url = `https://www.rottentomatoes.com/${mtKey}/${slug}`;
            const fullRatings = await fetchRtScorecardByUrl(url);
            if (fullRatings.length > 0) return fullRatings;
          }
        }

        return [];
      } catch {
        return [];
      }
    }
  );

  return value;
}

export async function lookupRottenTomatoesByTitle(
  title: string,
  year?: number | null
): Promise<Rating | null> {
  const ratings = await lookupRottenTomatoesRatingsByTitle(title, year, { includeFullScorecard: false });
  return ratings.find((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable) || null;
}

function buildImdbRatingObj(imdbId: string, value: number, votes: number | null, note: string): Rating {
  return {
    provider: 'IMDb',
    providerId: 'imdb_omdb',
    value: Number(value.toFixed(1)),
    displayValue: `${value.toFixed(1)}/10`,
    scale: '10',
    voteCount: votes,
    sourceUrl: `https://www.imdb.com/title/${imdbId}/`,
    updatedAt: new Date().toISOString(),
    isAvailable: true,
    attributionNote: note,
  };
}

export function getCachedRtByTitle(title: string, year?: number | null): Rating | null {
  const cached = getCachedRtRatingsByTitle(title, year);
  return cached.find((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable) || null;
}

export function getCachedRtRatingsByTitle(
  title: string,
  year?: number | null,
  mediaType?: MovieSummary['mediaType'] | null
): Rating[] {
  const cleanTitle = title.trim();
  if (!cleanTitle) return [];
  const mtKey = mediaType === 'series' ? 'tv' : 'm';
  const fullHit = movieCache.get<Rating[]>(
    `rt:title-ratings:v2:full:${mtKey}:${cleanTitle.toLowerCase()}|${year ?? ''}`
  );
  if (fullHit?.value && fullHit.value.length > 0) return fullHit.value;
  const liteHit = movieCache.get<Rating[]>(
    `rt:title-ratings:v2:lite:${mtKey}:${cleanTitle.toLowerCase()}|${year ?? ''}`
  );
  return liteHit?.value || [];
}

function mergeItemRatings(item: MovieSummary, additions: Rating[]) {
  if (additions.length === 0) return;
  const existing = new Map(item.ratings.map((r) => [r.providerId, r]));
  for (const add of additions) {
    const cur = existing.get(add.providerId);
    if (!cur || !cur.isAvailable) {
      existing.set(add.providerId, add);
    }
  }
  item.ratings = Array.from(existing.values());
}

export function applySyncSummaryHydration(items: MovieSummary[]): MovieSummary[] {
  for (const item of items) {
    if (!item.posterPath && item.imdbId) {
      item.posterPath = buildMetahubPosterUrl(item.imdbId);
    }
    if (item.imdbId && !item.ratings.some((r) => r.providerId === 'imdb_omdb' && r.isAvailable)) {
      const sync = lookupImdbRatingSync(item.imdbId);
      if (sync) {
        item.ratings = [
          buildImdbRatingObj(item.imdbId, sync.rating, sync.votes, 'IMDb Official Dataset'),
          ...item.ratings,
        ];
      }
    }
    if (!item.ratings.some((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable)) {
      const cachedRtList = getCachedRtRatingsByTitle(item.title, item.releaseYear, item.mediaType ?? null);
      if (cachedRtList.length > 0) {
        mergeItemRatings(item, cachedRtList);
      }
    }
    if (!item.ratings.some((r) => r.providerId === 'metacritic_omdb' && r.isAvailable)) {
      const cachedMc = getCachedMetacriticLookup(item.title, item.mediaType ?? null, item.releaseYear);
      if (cachedMc && cachedMc.ratings.length > 0) {
        mergeItemRatings(item, cachedMc.ratings);
        if (!item.reviewSentiment && cachedMc.sentiment) {
          item.reviewSentiment = cachedMc.sentiment;
        }
      }
    }
  }
  return items;
}

export function warmMovieSummariesInBackground(
  items: MovieSummary[],
  options: { enrichRtCount?: number; enrichMetascoreCount?: number } = {}
): void {
  if (items.length === 0) return;
  void hydrateMovieSummaries(items, {
    timeoutMs: 2500,
    enrichRtCount: options.enrichRtCount ?? 8,
    enrichMetascoreCount: options.enrichMetascoreCount ?? 8,
  }).catch(() => undefined);
}

export async function hydrateMovieSummaries(
  items: MovieSummary[],
  options: { timeoutMs?: number; enrichRtCount?: number; enrichMetascoreCount?: number } = {}
): Promise<MovieSummary[]> {
  const timeoutMs = options.timeoutMs ?? 950;
  const enrichRtCount = options.enrichRtCount ?? 0;
  const enrichMetascoreCount = options.enrichMetascoreCount ?? 0;

  applySyncSummaryHydration(items);

  const needsCinemeta = items.filter(
    (m) =>
      m.imdbId &&
      (m.genres.length === 0 ||
        !m.runtime ||
        !m.posterPath ||
        !m.ratings.some((r) => r.providerId === 'imdb_omdb' && r.isAvailable))
  );

  const needsRt =
    enrichRtCount > 0
      ? items
          .filter((m) => !m.ratings.some((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable))
          .slice(0, enrichRtCount)
      : [];

  const needsMc =
    enrichMetascoreCount > 0
      ? items
          .filter((m) => !m.ratings.some((r) => r.providerId === 'metacritic_omdb' && r.isAvailable))
          .slice(0, enrichMetascoreCount)
      : [];

  if (needsCinemeta.length === 0 && needsRt.length === 0 && needsMc.length === 0) {
    return items;
  }

  await Promise.race([
    Promise.allSettled([
      ...needsCinemeta.slice(0, 18).map(async (item) => {
        if (!item.imdbId) return;
        const meta = await lookupCinemetaMetadata(item.imdbId, item.mediaType ?? null);
        if (!meta) return;
        if (meta.poster) item.posterPath = meta.poster;
        if (!item.backdropPath && meta.background) item.backdropPath = meta.background;
        if (!item.runtime && meta.runtime) item.runtime = meta.runtime;
        if (item.genres.length === 0 && meta.genres.length > 0) {
          item.genres = meta.genres.map((name, idx) => ({ id: idx + 1, name }));
        }
        if (!item.directorName && meta.director) item.directorName = meta.director;
        if ((!item.castNames || item.castNames.length === 0) && meta.cast.length > 0) {
          item.castNames = meta.cast;
        }
        if (!item.awards && meta.awards) item.awards = meta.awards;
        if (!item.overview && meta.description) item.overview = meta.description;
        if (meta.mediaType && !item.mediaType) item.mediaType = meta.mediaType;
        if (
          meta.rating &&
          !item.ratings.some((r) => r.providerId === 'imdb_omdb' && r.isAvailable)
        ) {
          item.ratings = [meta.rating, ...item.ratings];
        }
      }),
      // Policy path: RT critics + Metascore come from the OMDb API (one call per title).
      ...(!allowUnofficialSources()
        ? Array.from(new Set([...needsRt, ...needsMc]))
            .filter((item) => item.imdbId)
            .slice(0, 18)
            .map(async (item) => {
              const omdb = await fetchOmdbSupplemental(item.imdbId);
              const available = omdb.ratings.filter((r) => r.isAvailable);
              if (available.length > 0) mergeItemRatings(item, available);
            })
        : []),
      ...needsRt.map(async (item) => {
        const rtList = await lookupRottenTomatoesRatingsByTitle(item.title, item.releaseYear, {
          mediaType: item.mediaType ?? null,
          includeFullScorecard: false,
        });
        if (rtList.length > 0) {
          mergeItemRatings(item, rtList);
        }
      }),
      ...needsMc.map(async (item) => {
        const mcData = await lookupMetacriticByTitle(item.title, item.mediaType ?? null, item.releaseYear);
        if (mcData.ratings.length > 0) {
          mergeItemRatings(item, mcData.ratings);
          if (!item.reviewSentiment && mcData.sentiment) {
            item.reviewSentiment = mcData.sentiment;
          }
        }
      }),
    ]),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);

  return items;
}

export async function getBoxOfficeMojoTop100(
  mediaType: DiscoverMediaType = 'all',
  page = 1
): Promise<{
  results: MovieSummary[];
  totalPages: number;
  provider: 'google_search';
  fallbackNotice: string | null;
}> {
  if (!allowUnofficialSources()) throw new SourceDisabledError('Box Office Mojo');
  if (mediaType === 'series') {
    return {
      results: [],
      totalPages: 1,
      provider: 'google_search',
      fallbackNotice: null,
    };
  }

  const { value: rows } = await movieCache.getOrLoad<BoxOfficeMojoRow[]>(
    'chart:box-office-mojo:top100:v1',
    1000 * 60 * 60 * 6,
    async () => {
      const res = await fetch('https://www.boxofficemojo.com/chart/ww_top_lifetime_gross/?area=XWW', {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; CinePick/1.0)',
          Accept: 'text/html',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        throw new Error(`Box Office Mojo HTTP ${res.status}`);
      }
      const html = await res.text();
      const parsed = parseBoxOfficeMojoHtml(html);
      if (parsed.length === 0) {
        throw new Error('Unable to parse Box Office Mojo Top 100 rows.');
      }
      return parsed;
    }
  );

  const mapped: MovieSummary[] = rows.map((row) => {
    const id = `imdb:${row.imdbId}`;
    const sync = lookupImdbRatingSync(row.imdbId);
    return {
      id,
      tmdbId: null,
      imdbId: row.imdbId,
      wikidataId: null,
      sourceProvider: 'google_search',
      title: row.title,
      originalTitle: row.title,
      releaseDate: row.releaseYear ? `${row.releaseYear}-01-01` : null,
      releaseYear: row.releaseYear,
      overview: '',
      runtime: null,
      genres: [],
      posterPath: buildMetahubPosterUrl(row.imdbId),
      backdropPath: null,
      originalLanguage: 'en',
      ratings: sync
        ? [buildImdbRatingObj(row.imdbId, sync.rating, sync.votes, 'IMDb Official Dataset')]
        : [],
      popularity: Math.max(10, 110 - row.rank),
      mediaType: 'movie',
      chartRank: row.rank,
      boxOfficeAmount: row.grossAmount,
    };
  });

  const hydrateBoxOfficePageFinancials = async (pageItems: MovieSummary[]) => {
    await Promise.race([
      Promise.allSettled([
        hydrateBoxOfficeBatchFinancials(pageItems),
        hydrateMovieSummaries(pageItems, {
          timeoutMs: 1450,
          enrichRtCount: 18,
          enrichMetascoreCount: 18,
        }),
      ]),
      new Promise((resolve) => setTimeout(resolve, 2400)),
    ]);
  };

  if (mediaType === 'animation') {
    // Hydrate top 50 quickly to filter animated blockbusters accurately
    await hydrateMovieSummaries(mapped.slice(0, 60), { timeoutMs: 1200 });
    const animated = mapped.filter(
      (m) =>
        m.mediaType === 'animation' ||
        m.genres.some((g) => /animat|anime|cartoon/i.test(g.name)) ||
        /inside out|frozen|lion king|incredibles|mario|minions|toy story|zootopia|finding|despicable|shrek|moana|coco|ne zha/i.test(
          m.title
        )
    );
    const pageSize = 18;
    const start = (Math.max(1, page) - 1) * pageSize;
    const paged = animated.slice(start, start + pageSize);
    await hydrateBoxOfficePageFinancials(paged);
    return {
      results: paged,
      totalPages: Math.max(1, Math.ceil(animated.length / pageSize)),
      provider: 'google_search',
      fallbackNotice: null,
    };
  }

  const pageSize = 18;
  const safePage = Math.max(1, page);
  const start = (safePage - 1) * pageSize;
  const paged = mapped.slice(start, start + pageSize);
  await hydrateBoxOfficePageFinancials(paged);

  return {
    results: paged,
    totalPages: Math.max(1, Math.ceil(mapped.length / pageSize)),
    provider: 'google_search',
    fallbackNotice: null,
  };
}

export async function getImdbTop100Chart(
  mediaType: DiscoverMediaType = 'all',
  page = 1
): Promise<{
  results: MovieSummary[];
  totalPages: number;
  provider: 'google_search';
  fallbackNotice: string | null;
}> {
  const { value: fullTopPool } = await movieCache.getOrLoad<MovieSummary[]>(
    'chart:imdb-top100:base:v2',
    1000 * 60 * 60 * 6,
    async () => {
      const minVotes = 200_000;
      const weighted = await getTopWeightedImdbEntries(170, minVotes);

      if (weighted.length > 0) {
        const summaries = await Promise.all(
          weighted.map(async (entry, idx) => {
            const id = `imdb:${entry.imdbId}`;
            const base = await Promise.race([
              lookupImdbSummaryById(id).catch(() => null),
              new Promise<null>((r) => setTimeout(() => r(null), 1500)),
            ]);
            // Skip TV episodes / video games excluded by lookupImdbSummaryById
            const meta = await Promise.race([
              lookupCinemetaMetadata(entry.imdbId, base?.mediaType ?? null),
              new Promise<null>((r) => setTimeout(() => r(null), 1500)),
            ]);
            if (!base && !meta) return null;

            const title = base?.title || meta?.title;
            if (!title) return null;

            const genres =
              meta?.genres && meta.genres.length > 0
                ? meta.genres.map((name, i) => ({ id: i + 1, name }))
                : base?.genres || [];

            const inferredType: MovieSummary['mediaType'] =
              genres.some((g) => /animat|anime|cartoon/i.test(g.name))
                ? 'animation'
                : base?.mediaType || meta?.mediaType || 'movie';

            const summary: MovieSummary = {
              id,
              tmdbId: null,
              imdbId: entry.imdbId,
              wikidataId: null,
              sourceProvider: 'google_search',
              title,
              originalTitle: title,
              releaseDate:
                base?.releaseYear || meta?.releaseYear
                  ? `${base?.releaseYear || meta?.releaseYear}-01-01`
                  : null,
              releaseYear: base?.releaseYear ?? meta?.releaseYear ?? null,
              overview: meta?.description || base?.overview || '',
              runtime: meta?.runtime ?? base?.runtime ?? null,
              genres,
              posterPath: base?.posterPath || meta?.poster || buildMetahubPosterUrl(entry.imdbId),
              backdropPath: meta?.background || base?.backdropPath || null,
              originalLanguage: 'en',
              ratings: [
                buildImdbRatingObj(
                  entry.imdbId,
                  entry.rating,
                  entry.votes,
                  'IMDb Official Dataset'
                ),
              ],
              popularity: 170 - idx,
              mediaType: inferredType,
              awards: meta?.awards || base?.awards || null,
              directorName: meta?.director || base?.directorName || null,
              castNames: meta?.cast?.length ? meta.cast : base?.castNames || [],
            };
            return summary;
          })
        );

        const valid = summaries.filter((s): s is MovieSummary => Boolean(s));
        if (valid.length >= 25) {
          return valid;
        }
      }

      // Cold-start fallback if IMDb dataset TSV is still downloading
      const starter = await getStarterRecommendationPool();
      const sorted = [...starter].sort((a, b) => {
        const ra = a.ratings.find((r) => r.providerId === 'imdb_omdb')?.value ?? 0;
        const rb = b.ratings.find((r) => r.providerId === 'imdb_omdb')?.value ?? 0;
        return rb - ra;
      });
      await hydrateMovieSummaries(sorted.slice(0, 36), { timeoutMs: 1400 });
      return sorted;
    }
  );

  let filtered = fullTopPool;
  if (mediaType === 'series') {
    filtered = fullTopPool.filter((m) => m.mediaType === 'series');
  } else if (mediaType === 'animation') {
    filtered = fullTopPool.filter(
      (m) =>
        m.mediaType === 'animation' ||
        m.genres.some((g) => /animat|anime|cartoon/i.test(g.name))
    );
  } else if (mediaType === 'movie') {
    filtered = fullTopPool.filter(
      (m) =>
        m.mediaType !== 'series' &&
        m.mediaType !== 'animation' &&
        !m.genres.some((g) => /animat|anime|cartoon/i.test(g.name))
    );
  }

  const rankedTop100 = filtered.slice(0, 100).map((m, idx) => ({
    ...m,
    chartRank: idx + 1,
  }));

  const pageSize = 18;
  const safePage = Math.max(1, page);
  const start = (safePage - 1) * pageSize;
  const paged = rankedTop100.slice(start, start + pageSize);
  await hydrateMovieSummaries(paged, {
    timeoutMs: 1200,
    enrichRtCount: 18,
    enrichMetascoreCount: 18,
  });

  return {
    results: paged,
    totalPages: Math.max(1, Math.ceil(rankedTop100.length / pageSize)),
    provider: 'google_search',
    fallbackNotice: null,
  };
}

export async function getRottenTomatoesTopChart(
  mediaType: DiscoverMediaType = 'all',
  page = 1
): Promise<{
  results: MovieSummary[];
  totalPages: number;
  provider: 'google_search';
  fallbackNotice: string | null;
}> {
  if (!allowUnofficialSources()) throw new SourceDisabledError('Rotten Tomatoes chart');
  const kindKey = mediaType === 'series' ? 'tv_series_browse' : 'movies_at_home';
  const cacheKey = `chart:rotten-tomatoes:${kindKey}:v1`;

  const { value: fullList } = await movieCache.getOrLoad<MovieSummary[]>(
    cacheKey,
    1000 * 60 * 60 * 4,
    async () => {
      const collected: MovieSummary[] = [];
      let afterCursor: string | null = null;
      const seenTitles = new Set<string>();

      for (let batch = 0; batch < 3; batch += 1) {
        const url: string = `https://www.rottentomatoes.com/cnapi/browse/${kindKey}/critics:certified_fresh~sort:popular${
          afterCursor ? `?after=${encodeURIComponent(afterCursor)}` : ''
        }`;
        const data: RtBrowseResponse = await fetchJsonWithRetry<RtBrowseResponse>(
          'Rotten Tomatoes Browse',
          url,
          { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CinePick/1.0)', Accept: 'application/json' } },
          { timeoutMs: 3200, retries: 0 }
        );

        const list = data.grid?.list || [];
        for (const item of list) {
          const title = item.title?.trim();
          if (!title) continue;
          const dedupeKey = title.toLowerCase();
          if (seenTitles.has(dedupeKey)) continue;
          seenTitles.add(dedupeKey);

          const yearMatch = String(item.releaseDateText || '').match(/((?:19|20)\d{2})/);
          const year = yearMatch ? Number(yearMatch[1]) : null;
          const criticNum = Number(item.criticsScore?.score);
          const audienceNum = Number(item.audienceScore?.score);
          const rtUrl = item.mediaUrl
            ? `https://www.rottentomatoes.com${item.mediaUrl}`
            : 'https://www.rottentomatoes.com';
          const slug = (item.mediaUrl || title).replace(/[^a-z0-9]+/gi, '-').toLowerCase();
          const id = `rt:${slug}`;

          const ratings: Rating[] = [];
          if (Number.isFinite(criticNum)) {
            ratings.push({
              provider: 'Rotten Tomatoes Critics',
              providerId: 'rotten_tomatoes_critics',
              value: criticNum,
              displayValue: `${criticNum}%`,
              scale: '100%',
              voteCount: null,
              sourceUrl: rtUrl,
              updatedAt: new Date().toISOString(),
              isAvailable: true,
              attributionNote: item.criticsScore?.certified
                ? 'Rotten Tomatoes Certified Fresh'
                : 'Rotten Tomatoes Tomatometer',
            });
          }
          if (Number.isFinite(audienceNum)) {
            ratings.push({
              provider: 'Rotten Tomatoes Audience',
              providerId: 'rotten_tomatoes_audience',
              value: audienceNum,
              displayValue: `${audienceNum}%`,
              scale: '100%',
              voteCount: null,
              sourceUrl: rtUrl,
              updatedAt: new Date().toISOString(),
              isAvailable: true,
              attributionNote: 'Rotten Tomatoes Popcornmeter',
            });
          }

          const summary: MovieSummary = {
            id,
            tmdbId: null,
            imdbId: null,
            wikidataId: null,
            sourceProvider: 'google_search',
            title,
            originalTitle: title,
            releaseDate: year ? `${year}-01-01` : null,
            releaseYear: year,
            overview: item.releaseDateText || '',
            runtime: null,
            genres: [],
            posterPath: item.posterUri || null,
            backdropPath: null,
            originalLanguage: 'en',
            ratings,
            popularity: Math.max(20, 120 - collected.length),
            mediaType: mediaType === 'series' || /series|tv/i.test(item.type || '') ? 'series' : 'movie',
            chartRank: collected.length + 1,
            webSources: [{ title: `Rotten Tomatoes — ${title}`, uri: rtUrl }],
          };
          rtSummaryCache.set(id, summary);
          collected.push(summary);
        }

        if (!data.pageInfo?.hasNextPage || !data.pageInfo?.endCursor) break;
        afterCursor = data.pageInfo.endCursor;
      }

      return collected;
    }
  );

  const pageSize = 18;
  const safePage = Math.max(1, page);
  const start = (safePage - 1) * pageSize;
  const paged = fullList.slice(start, start + pageSize).map((item) => ({ ...item, ratings: [...item.ratings] }));

  // Hydrate IMDb rating + Metascore + genres/runtime for RT chart items quickly
  await Promise.race([
    Promise.allSettled([
      ...paged.map(async (item) => {
        if (!item.imdbId) {
          try {
            const firstLetter = item.title
              .normalize('NFKD')
              .replace(/[^a-z0-9]/gi, '')
              .charAt(0)
              .toLowerCase();
            if (firstLetter) {
              const imdbUrl = `https://v3.sg.media-imdb.com/suggestion/${firstLetter}/${encodeURIComponent(
                item.title.slice(0, 60)
              )}.json`;
              const suggestRes = await fetch(imdbUrl, { signal: AbortSignal.timeout(1100) });
              if (suggestRes.ok) {
                const json = (await suggestRes.json()) as {
                  d?: Array<{ id?: string; l?: string; y?: number }>;
                };
                const targetNorm = normalizeTitleCompare(item.title);
                const match =
                  (json.d || []).find(
                    (cand) =>
                      cand.id?.startsWith('tt') &&
                      normalizeTitleCompare(cand.l || '') === targetNorm &&
                      (!item.releaseYear || !cand.y || Math.abs(item.releaseYear - cand.y) <= 1)
                  ) ||
                  (json.d || []).find(
                    (cand) =>
                      cand.id?.startsWith('tt') &&
                      (!item.releaseYear || !cand.y || Math.abs(item.releaseYear - cand.y) <= 2)
                  );
                if (match?.id) {
                  item.imdbId = match.id;
                  const sync = lookupImdbRatingSync(match.id);
                  if (sync) {
                    mergeItemRatings(item, [
                      buildImdbRatingObj(match.id, sync.rating, sync.votes, 'IMDb Official Dataset'),
                    ]);
                  }
                }
              }
            }
          } catch {
            // non-fatal
          }
        }
        const mcData = await lookupMetacriticByTitle(item.title, item.mediaType ?? null, item.releaseYear).catch(
          () => ({ ratings: [], sentiment: null })
        );
        if (mcData.ratings.length > 0) {
          mergeItemRatings(item, mcData.ratings);
          if (!item.reviewSentiment && mcData.sentiment) item.reviewSentiment = mcData.sentiment;
        }
        if (item.imdbId && (item.genres.length === 0 || !item.runtime)) {
          const meta = await lookupCinemetaMetadata(item.imdbId, item.mediaType ?? null).catch(() => null);
          if (meta) {
            if (!item.runtime && meta.runtime) item.runtime = meta.runtime;
            if (item.genres.length === 0 && meta.genres.length > 0) {
              item.genres = meta.genres.map((name, idx) => ({ id: idx + 1, name }));
            }
            if (!item.overview && meta.description) item.overview = meta.description;
            if (meta.rating && !item.ratings.some((r) => r.providerId === 'imdb_omdb' && r.isAvailable)) {
              mergeItemRatings(item, [meta.rating]);
            }
          }
        }
      }),
    ]),
    new Promise((resolve) => setTimeout(resolve, 1450)),
  ]);

  return {
    results: paged,
    totalPages: Math.max(1, Math.ceil(fullList.length / pageSize)),
    provider: 'google_search',
    fallbackNotice: null,
  };
}
