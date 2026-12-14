import type {
  DiscoverFilters,
  DiscoverMediaType,
  DuelTasteEvent,
  Genre,
  HomeRecommendationItem,
  Movie,
  MovieSummary,
  MovieUserState,
  PersonProfileDetail,
  Rating,
  RuntimeBoundsInfo,
  UserPreferences,
} from '../../src/types/movie.ts';
import { getLocalizedMovieFromDb, saveLocalizedMovieToDb } from '../../src/db/repository.ts';
import { type AssistantMovieDossier, localizeMovieText } from '../ai/gemini.ts';
import { movieCache } from '../lib/cache.ts';
import {
  enrichSingleMovieWithGoogle,
  getGoogleCachedMovieById,
  getGoogleSearchProviderHealth,
  isGoogleSearchMoviesEnabled,
  searchMoviesWithGoogle,
} from './googleSearchMovies.ts';
import {
  applySyncSummaryHydration,
  getBoxOfficeMojoTop100,
  getCachedChartSummary,
  getImdbTop100Chart,
  getRottenTomatoesTopChart,
  hydrateMovieSummaries,
  lookupBoxOfficeMojoTitleFinancials,
  lookupRottenTomatoesRatingsByTitle,
  warmMovieSummariesInBackground,
} from './charts.ts';
import { lookupSingleWikipediaFinancials } from './financials.ts';
import {
  getCachedMetacriticChartSummary,
  getMetascoreTop100Chart,
  lookupMetacriticByTitle,
} from './metacritic.ts';
import { lookupCinemetaMetadata, lookupImdbRating } from './imdbRatings.ts';
import {
  expandCuratedFallbackPool,
  fastSuggestMovies,
  getCachedSuggestSummary,
  getStarterRecommendationPool,
  lookupImdbSummaryById,
} from './imdbSuggest.ts';
import { fetchOmdbSupplemental, getOmdbHealth } from './omdb.ts';
import { fetchRottenTomatoesRatings, getRottenTomatoesHealth } from './rottenTomatoes.ts';
import {
  discoverTmdbMovies,
  getTmdbGenreList,
  getTmdbHealth,
  getTmdbMovieDetails,
  getTmdbPersonMovies,
  getTmdbPersonProfile,
  getTmdbRuntimeBounds,
  getTmdbTvDetails,
  isTmdbConfigured,
  searchTmdbMovies,
  searchTmdbPersonId,
} from './tmdb.ts';
import {
  discoverWikidataMovies,
  getWikidataHealth,
  getWikidataMovieDetails,
  getWikidataMovieDetailsByImdbId,
  getWikidataPersonProfile,
  searchWikidataMovies,
} from './wikidata.ts';

function normalizeRuntimeMinutes(raw: number | null | undefined): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  let mins = raw;
  if (mins > 600 && mins < 36000) {
    mins = mins / 60;
  }
  const rounded = Math.round(mins);
  return rounded > 0 && rounded <= 500 ? rounded : null;
}

function mergeRatings(primary: Rating[], secondary: Rating[]): Rating[] {
  const map = new Map<string, Rating>();
  for (const r of [...primary, ...secondary]) {
    const existing = map.get(r.providerId);
    if (
      !existing ||
      (!existing.isAvailable && r.isAvailable) ||
      (existing.isAvailable && r.isAvailable && !existing.breakdown && r.breakdown) ||
      (existing.isAvailable &&
        r.isAvailable &&
        Boolean(existing.breakdown) === Boolean(r.breakdown) &&
        !existing.voteCount &&
        r.voteCount)
    ) {
      map.set(r.providerId, r);
    }
  }
  return Array.from(map.values());
}

export interface MovieDetailHints {
  title?: string;
  year?: number | null;
  posterPath?: string | null;
}

function filterByMediaType(items: MovieSummary[], mediaType?: DiscoverMediaType): MovieSummary[] {
  if (!mediaType || mediaType === 'all') return items;
  return items.filter((item) => {
    const isAnim =
      item.mediaType === 'animation' ||
      item.genres.some((g) => g.id === 16 || /animat|anime|cartoon/i.test(g.name));
    if (mediaType === 'animation') return isAnim;
    if (mediaType === 'series') {
      return item.mediaType === 'series' || item.id.startsWith('tmdb:tv:');
    }
    return !isAnim && item.mediaType !== 'series' && !item.id.startsWith('tmdb:tv:');
  });
}

export async function suggestMoviesFast(
  query: string,
  mediaType: DiscoverMediaType = 'all'
): Promise<{
  results: MovieSummary[];
  totalResults: number;
  provider: 'tmdb' | 'wikidata' | 'google_search';
  fallbackNotice: string | null;
}> {
  const clean = query.trim();
  if (!clean) {
    return { results: [], totalResults: 0, provider: 'google_search', fallbackNotice: null };
  }

  if (isTmdbConfigured()) {
    try {
      const res = await searchTmdbMovies(clean, 1, mediaType);
      const top = applySyncSummaryHydration(res.results.slice(0, 8));
      await hydrateMovieSummaries(top, {
        timeoutMs: 650,
        enrichRtCount: 6,
        enrichMetascoreCount: 6,
      });
      warmMovieSummariesInBackground(top.slice(6), { enrichRtCount: 2, enrichMetascoreCount: 2 });
      return {
        results: top,
        totalResults: res.totalResults,
        provider: 'tmdb',
        fallbackNotice: null,
      };
    } catch {
      // fall through to ultra-fast IMDb/seed suggest
    }
  }

  const results = applySyncSummaryHydration(filterByMediaType(await fastSuggestMovies(clean), mediaType));
  await hydrateMovieSummaries(results, {
    timeoutMs: 650,
    enrichRtCount: 6,
    enrichMetascoreCount: 6,
  });
  warmMovieSummariesInBackground(results.slice(6), { enrichRtCount: 4, enrichMetascoreCount: 4 });
  return {
    results,
    totalResults: results.length,
    provider: 'google_search',
    fallbackNotice: null,
  };
}

export async function searchMovies(
  query: string,
  page = 1,
  lang: 'en' | 'uz' = 'en',
  mediaType: DiscoverMediaType = 'all'
): Promise<{
  results: MovieSummary[];
  totalResults: number;
  provider: 'tmdb' | 'wikidata' | 'google_search';
  fallbackNotice: string | null;
}> {
  if (isTmdbConfigured()) {
    try {
      const res = await searchTmdbMovies(query, page, mediaType);
      await hydrateMovieSummaries(res.results, {
        timeoutMs: 850,
        enrichRtCount: 10,
        enrichMetascoreCount: 10,
      });
      warmMovieSummariesInBackground(res.results.slice(10), { enrichRtCount: 8, enrichMetascoreCount: 8 });
      return {
        ...res,
        provider: 'tmdb',
        fallbackNotice: null,
      };
    } catch {
      // Fall through cleanly
    }
  }

  const fastResults = applySyncSummaryHydration(filterByMediaType(await fastSuggestMovies(query), mediaType));
  if (fastResults.length > 0) {
    await hydrateMovieSummaries(fastResults, {
      timeoutMs: 850,
      enrichRtCount: 10,
      enrichMetascoreCount: 10,
    });
    warmMovieSummariesInBackground(fastResults.slice(10), { enrichRtCount: 8, enrichMetascoreCount: 8 });
    return {
      results: fastResults,
      totalResults: fastResults.length,
      provider: 'google_search',
      fallbackNotice: null,
    };
  }

  if (isGoogleSearchMoviesEnabled()) {
    try {
      const gsResult = await searchMoviesWithGoogle(query, lang);
      const filteredGs = applySyncSummaryHydration(filterByMediaType(gsResult.results, mediaType));
      if (filteredGs.length > 0) {
        await hydrateMovieSummaries(filteredGs, {
          timeoutMs: 850,
          enrichRtCount: 8,
          enrichMetascoreCount: 8,
        });
        warmMovieSummariesInBackground(filteredGs.slice(8), { enrichRtCount: 6, enrichMetascoreCount: 6 });
        return {
          results: filteredGs,
          totalResults: filteredGs.length,
          provider: 'google_search',
          fallbackNotice: null,
        };
      }
    } catch {
      // fall through to Wikidata
    }
  }

  const fallback = await searchWikidataMovies(query);
  const filteredWd = applySyncSummaryHydration(filterByMediaType(fallback.results, mediaType));
  await hydrateMovieSummaries(filteredWd, {
    timeoutMs: 850,
    enrichRtCount: 8,
    enrichMetascoreCount: 8,
  });
  warmMovieSummariesInBackground(filteredWd.slice(8), { enrichRtCount: 6, enrichMetascoreCount: 6 });
  return {
    results: filteredWd,
    totalResults: filteredWd.length,
    provider: 'wikidata',
    fallbackNotice: null,
  };
}

function buildBasicMovieFromSummary(summary: MovieSummary): Movie {
  return {
    ...summary,
    tagline: null,
    productionCountries: [],
    productionCompanies: [],
    director: summary.directorName
      ? { id: 1, name: summary.directorName, job: 'Director', department: 'Directing', profilePath: null }
      : null,
    writers: [],
    cast: (summary.castNames || []).map((name, i) => ({
      id: i + 10,
      name,
      character: '',
      profilePath: null,
    })),
    certification: null,
    releaseStatus: 'Released',
    budget: null,
    revenue: null,
    awards: summary.awards || null,
    keywords: [],
    videos: [],
    images: { backdrops: [], posters: [] },
    externalLinks: {
      homepage: null,
      imdbUrl: summary.imdbId ? `https://www.imdb.com/title/${summary.imdbId}/` : null,
      tmdbUrl: null,
      wikidataUrl: null,
    },
    similar: [],
    recommendations: [],
    metadataUpdatedAt: new Date().toISOString(),
  };
}

function isEmptyOverview(text: string | null | undefined): boolean {
  if (!text) return true;
  const clean = text.trim();
  return (
    !clean ||
    /^(Rollarda:|Starring:)/i.test(clean) ||
    clean === "Qisqacha ma'lumot mavjud emas." ||
    clean === 'No synopsis available yet.'
  );
}

async function finalizeLocalizedMovie(movie: Movie, lang: 'en' | 'uz'): Promise<Movie> {
  const hasImdb = movie.ratings.some((r) => r.providerId === 'imdb_omdb' && r.isAvailable);

  const needCinemeta =
    Boolean(movie.imdbId) &&
    (!hasImdb || !movie.runtime || !movie.awards || !movie.backdropPath || isEmptyOverview(movie.overview));

  const [imdbDatasetRating, cinemetaMeta] = await Promise.all([
    !hasImdb && movie.imdbId ? lookupImdbRating(movie.imdbId, movie.mediaType ?? null) : Promise.resolve(null),
    needCinemeta && movie.imdbId ? lookupCinemetaMetadata(movie.imdbId, movie.mediaType ?? null) : Promise.resolve(null),
  ]);

  const extraRatings: Rating[] = [
    ...(imdbDatasetRating ? [imdbDatasetRating] : []),
    ...(cinemetaMeta?.rating ? [cinemetaMeta.rating] : []),
  ];
  const mergedRatings = mergeRatings(extraRatings, movie.ratings);

  const rawOverview =
    (!isEmptyOverview(movie.overview) ? movie.overview : null) ||
    cinemetaMeta?.description ||
    '';

  const rawAwards = movie.awards || cinemetaMeta?.awards || null;

  const localized = await localizeMovieText({
    title: movie.originalTitle || movie.title,
    year: movie.releaseYear,
    overview: rawOverview,
    awards: rawAwards,
    mediaType: movie.mediaType || cinemetaMeta?.mediaType || null,
    lang,
  });

  const genres =
    movie.genres.length > 0
      ? movie.genres
      : (cinemetaMeta?.genres || []).map((name, idx) => ({ id: idx + 1, name }));

  const mediaType =
    movie.mediaType ||
    cinemetaMeta?.mediaType ||
    (genres.some((g) => /animat|anime|cartoon/i.test(g.name)) ? 'animation' : 'movie');

  const director =
    movie.director ||
    (cinemetaMeta?.director
      ? { id: 1, name: cinemetaMeta.director, job: 'Director', department: 'Directing', profilePath: null }
      : null);

  const cast =
    movie.cast.length > 0
      ? movie.cast
      : (cinemetaMeta?.cast || []).map((name, i) => ({
          id: i + 100,
          name,
          character: '',
          profilePath: null,
        }));

  const fallbackSynopsis =
    lang === 'uz' ? "Qisqacha ma'lumot mavjud emas." : 'No synopsis available yet.';

  return {
    ...movie,
    mediaType,
    genres,
    director,
    cast,
    posterPath: movie.posterPath || cinemetaMeta?.poster || null,
    backdropPath: movie.backdropPath || cinemetaMeta?.background || null,
    runtime: normalizeRuntimeMinutes(movie.runtime ?? cinemetaMeta?.runtime),
    overview: localized.overview || rawOverview || fallbackSynopsis,
    awards: localized.awards || rawAwards,
    ratings: mergedRatings,
    translationMeta: {
      sourceLang: 'en',
      sourceVersion: 'v7',
      translationVersion: 'v7',
      translationMethod: localized.translationMethod,
    },
  };
}

export async function getMovieById(
  id: string,
  hints?: MovieDetailHints,
  lang: 'en' | 'uz' = 'en'
): Promise<Movie> {
  const detailCacheKey = `movie:detail:v7:${lang}:${id}`;
  const cachedFull = movieCache.get<Movie>(detailCacheKey);
  if (cachedFull && !cachedFull.isStale) {
    return cachedFull.value;
  }

  const dbHit = await getLocalizedMovieFromDb(detailCacheKey, 'v7');
  if (dbHit) {
    movieCache.set(detailCacheKey, dbHit, 1000 * 60 * 60 * 6);
    return dbHit;
  }

  let resolvedMovie: Movie;

  const cachedGoogle = getGoogleCachedMovieById(id);
  if (cachedGoogle) {
    resolvedMovie = await finalizeLocalizedMovie(cachedGoogle, lang);
    movieCache.set(detailCacheKey, resolvedMovie, 1000 * 60 * 60 * 6);
    void saveLocalizedMovieToDb({
      cacheKey: detailCacheKey,
      movieId: id,
      lang,
      sourceLang: 'en',
      sourceVersion: 'v7',
      translationVersion: 'v7',
      translationMethod: resolvedMovie.translationMeta?.translationMethod || 'deterministic',
      movie: resolvedMovie,
    });
    return resolvedMovie;
  }

  // Stage 2: IMDb suggestion ID (`imdb:tt...`), Wikipedia (`wiki:...`), Google (`gs:...`), Rotten Tomatoes (`rt:...`), or Metacritic (`mc:...`)
  if (
    id.startsWith('imdb:') ||
    id.startsWith('wiki:') ||
    id.startsWith('gs:') ||
    id.startsWith('rt:') ||
    id.startsWith('mc:')
  ) {
    const rtSummary = id.startsWith('rt:') ? getCachedChartSummary(id) : null;
    const mcSummary = id.startsWith('mc:') ? getCachedMetacriticChartSummary(id) : null;
    const imdbId = id.startsWith('imdb:') ? id.slice(5).trim() : null;
    const summary =
      rtSummary ||
      mcSummary ||
      getCachedSuggestSummary(id) ||
      (id.startsWith('imdb:') ? await lookupImdbSummaryById(id) : null);

    const wikiFallbackTitle = id.startsWith('wiki:')
      ? decodeURIComponent(id.slice(5))
          .replace(/\s*\((?:\d{4}\s+)?(?:film|TV series|animated series|miniseries)\)$/i, '')
          .trim()
      : id.startsWith('rt:')
      ? id.slice(3).replace(/-/g, ' ').replace(/^(?:m|tv)\s+/i, '').trim()
      : id.startsWith('mc:')
      ? id.slice(3).replace(/^(?:movie|tv):/i, '').replace(/-/g, ' ').trim()
      : '';

    const resolvedTitle = hints?.title?.trim() || summary?.title || wikiFallbackTitle || '';
    const resolvedYear = hints?.year ?? summary?.releaseYear ?? null;
    const resolvedPoster = hints?.posterPath || summary?.posterPath || null;

    if (!resolvedTitle && !imdbId) {
      throw new Error(
        lang === 'uz'
          ? "Film ma'lumotlari topilmadi. Iltimos, filmni qayta qidiring."
          : 'Movie details not found. Please search again.'
      );
    }

    const summaryAlreadyHasRtFull = Boolean(
      summary?.ratings.some(
        (r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable && r.breakdown?.positiveCount != null
      ) &&
        summary?.ratings.some((r) => r.providerId === 'rotten_tomatoes_audience' && r.isAvailable)
    );
    const summaryAlreadyHasMcFull = Boolean(
      summary?.ratings.some(
        (r) => r.providerId === 'metacritic_omdb' && r.isAvailable && r.breakdown?.positiveCount != null
      ) &&
        summary?.ratings.some(
          (r) => r.providerId === 'metacritic_user' && r.isAvailable && r.breakdown?.positiveCount != null
        )
    );

    const [
      wikidataRes,
      cinemetaRes,
      googleRes,
      omdbRes,
      rtRes,
      imdbOfficialRes,
      rtSearchRes,
      mcLookupRes,
      bomFinRes,
      wikiFinRes,
    ] = await Promise.allSettled([
      imdbId
        ? getWikidataMovieDetailsByImdbId(imdbId, lang)
        : resolvedTitle
        ? searchWikidataMovies(resolvedTitle).then((r) =>
            r.results[0] ? getWikidataMovieDetails(r.results[0].id, lang) : null
          )
        : Promise.resolve(null),
      imdbId ? lookupCinemetaMetadata(imdbId, summary?.mediaType ?? null) : Promise.resolve(null),
      isGoogleSearchMoviesEnabled()
        ? Promise.race([
            enrichSingleMovieWithGoogle({
              id,
              title: resolvedTitle,
              year: resolvedYear,
              imdbId,
              existingPoster: resolvedPoster,
              lang,
            }),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 1650)),
          ])
        : Promise.resolve(null),
      imdbId ? fetchOmdbSupplemental(imdbId) : Promise.resolve({ ratings: [], awards: null, revenueInfo: null }),
      imdbId ? fetchRottenTomatoesRatings(imdbId) : Promise.resolve([]),
      imdbId ? lookupImdbRating(imdbId, summary?.mediaType ?? null) : Promise.resolve(null),
      !summaryAlreadyHasRtFull && resolvedTitle
        ? lookupRottenTomatoesRatingsByTitle(resolvedTitle, resolvedYear, {
            mediaType: summary?.mediaType ?? null,
            includeFullScorecard: true,
          })
        : Promise.resolve([]),
      !summaryAlreadyHasMcFull && resolvedTitle
        ? lookupMetacriticByTitle(resolvedTitle, summary?.mediaType ?? null, resolvedYear)
        : Promise.resolve({ ratings: [], sentiment: null }),
      imdbId ? lookupBoxOfficeMojoTitleFinancials(imdbId) : Promise.resolve(null),
      resolvedTitle && !summary?.budgetAmount
        ? lookupSingleWikipediaFinancials({ title: resolvedTitle, year: resolvedYear })
        : Promise.resolve(null),
    ]);

    const wdMovie = wikidataRes.status === 'fulfilled' ? wikidataRes.value : null;
    const cinemeta = cinemetaRes.status === 'fulfilled' ? cinemetaRes.value : null;
    const googleMovie = googleRes.status === 'fulfilled' ? googleRes.value : null;
    const omdbData = omdbRes.status === 'fulfilled' ? omdbRes.value : { ratings: [], awards: null, revenueInfo: null };
    const rtRatings = rtRes.status === 'fulfilled' ? rtRes.value : [];
    const imdbOfficial = imdbOfficialRes.status === 'fulfilled' ? imdbOfficialRes.value : null;
    const rtLookupRatings = rtSearchRes.status === 'fulfilled' ? rtSearchRes.value : [];
    const mcLookup = mcLookupRes.status === 'fulfilled' ? mcLookupRes.value : { ratings: [], sentiment: null };
    const bomFin = bomFinRes.status === 'fulfilled' ? bomFinRes.value : null;
    let wikiFin = wikiFinRes.status === 'fulfilled' ? wikiFinRes.value : null;

    // Fallback: if Wikidata gave an exact English Wikipedia URL and first lookup missed budget, try exact slug
    if (!wdMovie?.budget && !bomFin?.budgetAmount && !wikiFin?.budgetAmount && wdMovie?.externalLinks.wikipediaUrl) {
      const enSlug = wdMovie.externalLinks.wikipediaUrl.split('/wiki/')[1];
      if (enSlug) {
        wikiFin = await lookupSingleWikipediaFinancials({
          title: resolvedTitle,
          year: resolvedYear,
          enwikiTitle: decodeURIComponent(enSlug).replace(/_/g, ' '),
        }).catch(() => null);
      }
    }

    const combinedRatings = mergeRatings(
      mergeRatings(
        [
          ...omdbData.ratings.filter((r) => r.isAvailable),
          ...rtRatings.filter((r) => r.isAvailable),
          ...rtLookupRatings.filter((r) => r.isAvailable),
          ...mcLookup.ratings,
          ...(summary?.ratings.filter((r) => r.isAvailable) || []),
          ...(imdbOfficial ? [imdbOfficial] : []),
          ...(cinemeta?.rating ? [cinemeta.rating] : []),
        ],
        wdMovie?.ratings || []
      ),
      googleMovie?.ratings || []
    );

    const baseMovieSource =
      wdMovie ||
      googleMovie ||
      (summary ? buildBasicMovieFromSummary(summary) : null) ||
      (cinemeta
        ? buildBasicMovieFromSummary({
            id,
            tmdbId: null,
            imdbId: cinemeta.imdbId,
            wikidataId: null,
            sourceProvider: 'google_search',
            title: cinemeta.title || resolvedTitle || cinemeta.imdbId,
            originalTitle: cinemeta.title || resolvedTitle || cinemeta.imdbId,
            releaseDate: cinemeta.releaseYear ? `${cinemeta.releaseYear}-01-01` : null,
            releaseYear: cinemeta.releaseYear,
            overview: cinemeta.description || '',
            runtime: cinemeta.runtime,
            genres: cinemeta.genres.map((name, idx) => ({ id: idx + 1, name })),
            posterPath: cinemeta.poster,
            backdropPath: cinemeta.background,
            originalLanguage: 'en',
            ratings: cinemeta.rating ? [cinemeta.rating] : [],
            popularity: 75,
            mediaType: cinemeta.mediaType || 'movie',
            directorName: cinemeta.director,
            castNames: cinemeta.cast,
            awards: cinemeta.awards,
          })
        : null);

    if (!baseMovieSource) {
      throw new Error(
        lang === 'uz'
          ? "Ushbu film uchun to'liq ma'lumotlarni yuklab bo'lmadi."
          : 'Could not load complete metadata for this title.'
      );
    }

    const fallbackSlots = mergeRatings(combinedRatings, [...omdbData.ratings, ...rtRatings]);

    // When English mode is selected, prefer native English Wikipedia/Cinemeta overview over googleMovie's Uzbek text
    const preferredOverview =
      lang === 'uz'
        ? wdMovie?.overview || googleMovie?.overview || cinemeta?.description || baseMovieSource.overview
        : (!isEmptyOverview(wdMovie?.overview) ? wdMovie?.overview : null) ||
          cinemeta?.description ||
          googleMovie?.overview ||
          baseMovieSource.overview;

    const assembled: Movie = {
      ...baseMovieSource,
      id,
      imdbId: imdbId || wdMovie?.imdbId || baseMovieSource.imdbId,
      wikidataId: wdMovie?.wikidataId || baseMovieSource.wikidataId,
      title: wdMovie?.title || cinemeta?.title || googleMovie?.title || resolvedTitle || baseMovieSource.title,
      originalTitle: wdMovie?.originalTitle || cinemeta?.title || resolvedTitle || baseMovieSource.originalTitle,
      releaseYear:
        wdMovie?.releaseYear ?? cinemeta?.releaseYear ?? googleMovie?.releaseYear ?? resolvedYear ?? baseMovieSource.releaseYear,
      releaseDate: wdMovie?.releaseDate || googleMovie?.releaseDate || baseMovieSource.releaseDate,
      runtime: normalizeRuntimeMinutes(
        wdMovie?.runtime ?? cinemeta?.runtime ?? googleMovie?.runtime ?? baseMovieSource.runtime
      ),
      mediaType: wdMovie?.mediaType || cinemeta?.mediaType || summary?.mediaType || baseMovieSource.mediaType,
      genres:
        (wdMovie?.genres && wdMovie.genres.length > 0 ? wdMovie.genres : null) ||
        (cinemeta?.genres && cinemeta.genres.length > 0
          ? cinemeta.genres.map((name, idx) => ({ id: idx + 1, name }))
          : null) ||
        (googleMovie?.genres && googleMovie.genres.length > 0 ? googleMovie.genres : null) ||
        baseMovieSource.genres,
      director:
        wdMovie?.director ||
        googleMovie?.director ||
        (cinemeta?.director
          ? { id: 1, name: cinemeta.director, job: 'Director', department: 'Directing', profilePath: null }
          : null) ||
        baseMovieSource.director,
      writers:
        (wdMovie?.writers && wdMovie.writers.length > 0 ? wdMovie.writers : null) ||
        googleMovie?.writers ||
        baseMovieSource.writers,
      cast:
        (wdMovie?.cast && wdMovie.cast.length > 0 ? wdMovie.cast : null) ||
        (cinemeta?.cast && cinemeta.cast.length > 0
          ? cinemeta.cast.map((name, i) => ({ id: i + 100, name, character: '', profilePath: null }))
          : null) ||
        googleMovie?.cast ||
        baseMovieSource.cast,
      productionCountries:
        (wdMovie?.productionCountries && wdMovie.productionCountries.length > 0
          ? wdMovie.productionCountries
          : null) ||
        googleMovie?.productionCountries ||
        baseMovieSource.productionCountries,
      productionCompanies:
        (wdMovie?.productionCompanies && wdMovie.productionCompanies.length > 0
          ? wdMovie.productionCompanies
          : null) ||
        googleMovie?.productionCompanies ||
        baseMovieSource.productionCompanies,
      overview: preferredOverview,
      posterPath:
        resolvedPoster || wdMovie?.posterPath || cinemeta?.poster || googleMovie?.posterPath || baseMovieSource.posterPath,
      backdropPath: wdMovie?.backdropPath || cinemeta?.background || googleMovie?.backdropPath || baseMovieSource.backdropPath,
      ratings: fallbackSlots,
      budget: wdMovie?.budget ?? bomFin?.budgetAmount ?? wikiFin?.budgetAmount ?? baseMovieSource.budget,
      revenue:
        wdMovie?.revenue ??
        omdbData.revenueInfo?.amount ??
        bomFin?.worldwideAmount ??
        wikiFin?.worldwideAmount ??
        baseMovieSource.revenue,
      budgetAmount:
        wdMovie?.budget ??
        bomFin?.budgetAmount ??
        wikiFin?.budgetAmount ??
        baseMovieSource.budgetAmount ??
        null,
      boxOfficeAmount:
        wdMovie?.revenue ??
        omdbData.revenueInfo?.amount ??
        bomFin?.worldwideAmount ??
        wikiFin?.worldwideAmount ??
        baseMovieSource.boxOfficeAmount ??
        null,
      budgetInfo:
        wdMovie?.budgetInfo ??
        (bomFin?.budgetAmount
          ? {
              amount: bomFin.budgetAmount,
              currency: 'USD',
              formatted: `$${bomFin.budgetAmount.toLocaleString('en-US')}`,
              source: 'Box Office Mojo',
              updatedAt: new Date().toISOString(),
              metricType: 'production_budget',
            }
          : wikiFin?.budgetAmount
          ? {
              amount: wikiFin.budgetAmount,
              currency: 'USD',
              formatted: `$${wikiFin.budgetAmount.toLocaleString('en-US')}`,
              source: 'Wikipedia',
              updatedAt: new Date().toISOString(),
              metricType: 'production_budget',
            }
          : baseMovieSource.budgetInfo ?? null),
      revenueInfo:
        wdMovie?.revenueInfo ??
        omdbData.revenueInfo ??
        (bomFin?.worldwideAmount
          ? {
              amount: bomFin.worldwideAmount,
              currency: 'USD',
              formatted: `$${bomFin.worldwideAmount.toLocaleString('en-US')}`,
              source: 'Box Office Mojo',
              updatedAt: new Date().toISOString(),
              metricType: 'worldwide_box_office',
            }
          : wikiFin?.worldwideAmount
          ? {
              amount: wikiFin.worldwideAmount,
              currency: 'USD',
              formatted: `$${wikiFin.worldwideAmount.toLocaleString('en-US')}`,
              source: 'Wikipedia',
              updatedAt: new Date().toISOString(),
              metricType: 'worldwide_box_office',
            }
          : baseMovieSource.revenueInfo ?? null),
      reviewSentiment: mcLookup.sentiment || summary?.reviewSentiment || null,
      awards: omdbData.awards || cinemeta?.awards || wdMovie?.awards || googleMovie?.awards || baseMovieSource.awards,
      webSources: googleMovie?.webSources || summary?.webSources,
      externalLinks: {
        ...baseMovieSource.externalLinks,
        imdbUrl: imdbId ? `https://www.imdb.com/title/${imdbId}/` : baseMovieSource.externalLinks.imdbUrl,
        wikidataUrl: wdMovie?.externalLinks.wikidataUrl || baseMovieSource.externalLinks.wikidataUrl,
        wikipediaUrl: wdMovie?.externalLinks.wikipediaUrl || baseMovieSource.externalLinks.wikipediaUrl || null,
      },
    };

    resolvedMovie = await finalizeLocalizedMovie(assembled, lang);
    movieCache.set(detailCacheKey, resolvedMovie, 1000 * 60 * 60 * 6);
    void saveLocalizedMovieToDb({
      cacheKey: detailCacheKey,
      movieId: id,
      lang,
      sourceLang: 'en',
      sourceVersion: 'v7',
      translationVersion: 'v7',
      translationMethod: resolvedMovie.translationMeta?.translationMethod || 'deterministic',
      movie: resolvedMovie,
    });
    return resolvedMovie;
  }

  let baseMovie: Movie;

  if (id.startsWith('tmdb:tv:')) {
    const tvId = Number(id.slice(8));
    if (!Number.isFinite(tvId)) {
      throw new Error(lang === 'uz' ? "Noto'g'ri TMDB serial identifikatori." : 'Invalid TMDB series identifier.');
    }
    baseMovie = await getTmdbTvDetails(tvId);
  } else if (id.startsWith('tmdb:')) {
    const tmdbId = Number(id.slice(5));
    if (!Number.isFinite(tmdbId)) {
      throw new Error(lang === 'uz' ? "Noto'g'ri TMDB film identifikatori." : 'Invalid TMDB movie identifier.');
    }
    baseMovie = await getTmdbMovieDetails(tmdbId);
  } else if (id.startsWith('wd:')) {
    baseMovie = await getWikidataMovieDetails(id, lang);
  } else if (/^\d+$/.test(id) && isTmdbConfigured()) {
    baseMovie = await getTmdbMovieDetails(Number(id));
  } else if (/^Q\d+$/.test(id)) {
    baseMovie = await getWikidataMovieDetails(id, lang);
  } else {
    throw new Error(lang === 'uz' ? 'Film identifikatori topilmadi.' : 'Movie identifier not found.');
  }

  const baseHasRtFull = Boolean(
    baseMovie.ratings.some(
      (r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable && r.breakdown?.positiveCount != null
    ) && baseMovie.ratings.some((r) => r.providerId === 'rotten_tomatoes_audience' && r.isAvailable)
  );
  const baseHasMcFull = Boolean(
    baseMovie.ratings.some(
      (r) => r.providerId === 'metacritic_omdb' && r.isAvailable && r.breakdown?.positiveCount != null
    ) &&
      baseMovie.ratings.some(
        (r) => r.providerId === 'metacritic_user' && r.isAvailable && r.breakdown?.positiveCount != null
      )
  );

  const [omdbRes, rtRes, imdbOfficialRes, mcRes, rtTitleRes, bomRes, wikiFinRes] = await Promise.allSettled([
    fetchOmdbSupplemental(baseMovie.imdbId),
    fetchRottenTomatoesRatings(baseMovie.imdbId),
    lookupImdbRating(baseMovie.imdbId, baseMovie.mediaType ?? null),
    !baseHasMcFull
      ? lookupMetacriticByTitle(
          baseMovie.originalTitle || baseMovie.title,
          baseMovie.mediaType ?? null,
          baseMovie.releaseYear
        )
      : Promise.resolve({ ratings: [], sentiment: null }),
    !baseHasRtFull
      ? lookupRottenTomatoesRatingsByTitle(
          baseMovie.originalTitle || baseMovie.title,
          baseMovie.releaseYear,
          { mediaType: baseMovie.mediaType ?? null, includeFullScorecard: true }
        )
      : Promise.resolve([]),
    !baseMovie.budget || !baseMovie.revenue
      ? lookupBoxOfficeMojoTitleFinancials(baseMovie.imdbId)
      : Promise.resolve(null),
    !baseMovie.budget
      ? lookupSingleWikipediaFinancials({
          title: baseMovie.originalTitle || baseMovie.title,
          year: baseMovie.releaseYear,
        })
      : Promise.resolve(null),
  ]);
  const omdbData = omdbRes.status === 'fulfilled' ? omdbRes.value : { ratings: [], awards: null, revenueInfo: null };
  const rtRatings = rtRes.status === 'fulfilled' ? rtRes.value : [];
  const imdbOfficial = imdbOfficialRes.status === 'fulfilled' ? imdbOfficialRes.value : null;
  const mcLookup = mcRes.status === 'fulfilled' ? mcRes.value : { ratings: [], sentiment: null };
  const rtTitleRatings = rtTitleRes.status === 'fulfilled' ? rtTitleRes.value : [];
  const bomFin = bomRes.status === 'fulfilled' ? bomRes.value : null;
  const wikiFin = wikiFinRes.status === 'fulfilled' ? wikiFinRes.value : null;

  let combinedRatings = mergeRatings(baseMovie.ratings, [
    ...(imdbOfficial ? [imdbOfficial] : []),
    ...omdbData.ratings,
    ...rtRatings,
    ...rtTitleRatings,
    ...mcLookup.ratings,
  ]);

  const budget = baseMovie.budget ?? bomFin?.budgetAmount ?? wikiFin?.budgetAmount ?? null;
  const budgetInfo =
    baseMovie.budgetInfo ??
    (bomFin?.budgetAmount
      ? {
          amount: bomFin.budgetAmount,
          currency: 'USD',
          formatted: `$${bomFin.budgetAmount.toLocaleString('en-US')}`,
          source: 'Box Office Mojo',
          updatedAt: new Date().toISOString(),
          metricType: 'production_budget' as const,
        }
      : wikiFin?.budgetAmount
      ? {
          amount: wikiFin.budgetAmount,
          currency: 'USD',
          formatted: `$${wikiFin.budgetAmount.toLocaleString('en-US')}`,
          source: 'Wikipedia',
          updatedAt: new Date().toISOString(),
          metricType: 'production_budget' as const,
        }
      : null);
  const revenueInfo =
    baseMovie.revenueInfo ??
    omdbData.revenueInfo ??
    (bomFin?.worldwideAmount
      ? {
          amount: bomFin.worldwideAmount,
          currency: 'USD',
          formatted: `$${bomFin.worldwideAmount.toLocaleString('en-US')}`,
          source: 'Box Office Mojo',
          updatedAt: new Date().toISOString(),
          metricType: 'worldwide_box_office' as const,
        }
      : wikiFin?.worldwideAmount
      ? {
          amount: wikiFin.worldwideAmount,
          currency: 'USD',
          formatted: `$${wikiFin.worldwideAmount.toLocaleString('en-US')}`,
          source: 'Wikipedia',
          updatedAt: new Date().toISOString(),
          metricType: 'worldwide_box_office' as const,
        }
      : null);
  const revenue = baseMovie.revenue ?? revenueInfo?.amount ?? null;
  baseMovie.budget = budget;
  baseMovie.budgetInfo = budgetInfo;
  baseMovie.budgetAmount = budget;
  baseMovie.boxOfficeAmount = revenue;
  if (mcLookup.sentiment) baseMovie.reviewSentiment = mcLookup.sentiment;

  const hasImdbScore = combinedRatings.some((r) => r.providerId === 'imdb_omdb' && r.isAvailable);
  const hasRtScore = combinedRatings.some((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable);

  if ((!hasImdbScore || !hasRtScore) && isGoogleSearchMoviesEnabled()) {
    try {
      const enriched = await Promise.race([
        enrichSingleMovieWithGoogle({
          id: baseMovie.id,
          title: baseMovie.originalTitle || baseMovie.title,
          year: baseMovie.releaseYear,
          imdbId: baseMovie.imdbId,
          existingPoster: baseMovie.posterPath,
          lang,
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (enriched) {
        combinedRatings = mergeRatings(combinedRatings, enriched.ratings);
        resolvedMovie = await finalizeLocalizedMovie(
          {
            ...baseMovie,
            overview:
              lang === 'uz'
                ? enriched.overview || baseMovie.overview
                : !isEmptyOverview(baseMovie.overview)
                ? baseMovie.overview
                : enriched.overview,
            ratings: combinedRatings,
            revenue,
            revenueInfo,
            awards: omdbData.awards || enriched.awards || baseMovie.awards,
            webSources: enriched.webSources,
          },
          lang
        );
        movieCache.set(detailCacheKey, resolvedMovie, 1000 * 60 * 60 * 6);
        void saveLocalizedMovieToDb({
          cacheKey: detailCacheKey,
          movieId: id,
          lang,
          sourceLang: 'en',
          sourceVersion: 'v7',
          translationVersion: 'v7',
          translationMethod: resolvedMovie.translationMeta?.translationMethod || 'deterministic',
          movie: resolvedMovie,
        });
        return resolvedMovie;
      }
    } catch {
      // Return gracefully
    }
  }

  resolvedMovie = await finalizeLocalizedMovie(
    {
      ...baseMovie,
      ratings: combinedRatings,
      revenue,
      revenueInfo,
      awards: omdbData.awards || baseMovie.awards,
    },
    lang
  );
  movieCache.set(detailCacheKey, resolvedMovie, 1000 * 60 * 60 * 6);
  void saveLocalizedMovieToDb({
    cacheKey: detailCacheKey,
    movieId: id,
    lang,
    sourceLang: 'en',
    sourceVersion: 'v7',
    translationVersion: 'v7',
    translationMethod: resolvedMovie.translationMeta?.translationMethod || 'deterministic',
    movie: resolvedMovie,
  });
  return resolvedMovie;
}

const FALLBACK_GENRES: Genre[] = [
  { id: 28, name: 'Action' },
  { id: 12, name: 'Adventure' },
  { id: 35, name: 'Comedy' },
  { id: 80, name: 'Crime' },
  { id: 99, name: 'Documentary' },
  { id: 18, name: 'Drama' },
  { id: 14, name: 'Fantasy' },
  { id: 36, name: 'History' },
  { id: 27, name: 'Horror' },
  { id: 9648, name: 'Mystery' },
  { id: 10749, name: 'Romance' },
  { id: 878, name: 'Science Fiction' },
  { id: 53, name: 'Thriller' },
];

const GENRE_NAME_ALIASES: Record<number, RegExp> = {
  28: /action/i,
  12: /adventure/i,
  16: /animat|anime/i,
  35: /comedy/i,
  80: /crime/i,
  99: /documentary/i,
  18: /drama/i,
  14: /fantasy/i,
  36: /history/i,
  27: /horror/i,
  9648: /mystery/i,
  10749: /romance/i,
  878: /sci-fi|science fiction/i,
  53: /thriller/i,
};

function getPrimaryScoreValue(m: MovieSummary): number {
  return (
    m.ratings.find((r) => r.providerId === 'imdb_omdb' && r.isAvailable)?.value ??
    m.ratings.find((r) => r.providerId === 'tmdb' && r.isAvailable)?.value ??
    0
  );
}

function filterFallbackPool(items: MovieSummary[], filters: DiscoverFilters): MovieSummary[] {
  const effectiveMediaType: DiscoverMediaType =
    filters.category === 'animation' ? 'animation' : filters.mediaType || 'all';

  let out = filterByMediaType(items, effectiveMediaType);

  const catGenreMap: Partial<Record<DiscoverFilters['category'], RegExp>> = {
    action: /action/i,
    scifi: /sci-fi|science fiction/i,
    thriller: /thriller/i,
    mystery: /mystery/i,
    crime: /crime/i,
    animation: /animat/i,
  };
  const catPattern = catGenreMap[filters.category];
  if (catPattern) {
    out = out.filter((m) => m.genres.some((g) => catPattern.test(g.name)));
  }

  if (filters.category === 'plot_twist') {
    const plotTwistKeywords = /prestige|shutter island|fight club|memento|se7en|seven|sixth sense|usual suspects|gone girl|oldboy|primal fear|arrival|interstellar|knives out|parasite|prisoners|incendies|mulholland|saw|psycho|identity|machinist|game|shoushenk|shawshank|split|get out|triangle|coherence/i;
    out = out.filter(
      (m) =>
        plotTwistKeywords.test(m.title) ||
        m.genres.some((g) => /mystery|thriller/i.test(g.name)) ||
        /twist|mystery|detective|puzzle|mind/i.test(m.overview)
    );
  }

  if (filters.genreIds && filters.genreIds.length > 0) {
    const requiredPatterns = filters.genreIds.map((id) => GENRE_NAME_ALIASES[id]).filter(Boolean);
    out = out.filter((m) =>
      filters.genreIds!.every((gid) => {
        const pat = GENRE_NAME_ALIASES[gid];
        return m.genres.some((g) => g.id === gid || (pat ? pat.test(g.name) : false));
      })
    );
  } else if (filters.genreId) {
    const pat = GENRE_NAME_ALIASES[filters.genreId];
    out = out.filter((m) =>
      m.genres.some((g) => g.id === filters.genreId || (pat ? pat.test(g.name) : false))
    );
  }

  if (filters.minImdbRating) {
    out = out.filter((m) => {
      const score = getPrimaryScoreValue(m);
      return score === 0 || score >= filters.minImdbRating!;
    });
  } else if (filters.minRating) {
    out = out.filter((m) => {
      const score = getPrimaryScoreValue(m);
      return score === 0 || score >= filters.minRating!;
    });
  }

  if (filters.minRtRating) {
    out = out.filter((m) => {
      const rtCrit = m.ratings.find((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable)?.value;
      const rtAud = m.ratings.find((r) => r.providerId === 'rotten_tomatoes_audience' && r.isAvailable)?.value;
      const best = Math.max(rtCrit ?? 0, rtAud ?? 0);
      return best === 0 || best >= filters.minRtRating!;
    });
  }

  if (filters.minMetascore) {
    out = out.filter((m) => {
      const meta = m.ratings.find((r) => r.providerId === 'metacritic_omdb' && r.isAvailable)?.value;
      return !meta || meta >= filters.minMetascore!;
    });
  }

  if (filters.minBoxOffice) {
    out = out.filter((m) => {
      return !m.boxOfficeAmount || m.boxOfficeAmount >= filters.minBoxOffice!;
    });
  }

  if (filters.yearFrom) {
    out = out.filter((m) => !m.releaseYear || m.releaseYear >= filters.yearFrom!);
  }
  if (filters.yearTo) {
    out = out.filter((m) => !m.releaseYear || m.releaseYear <= filters.yearTo!);
  }

  if (typeof filters.runtimeTargetMinutes === 'number' && filters.runtimeTargetMinutes > 0) {
    const minRt = Math.max(1, filters.runtimeTargetMinutes - 15);
    const maxRt = filters.runtimeTargetMinutes + 15;
    out = out.filter((m) => typeof m.runtime === 'number' && m.runtime >= minRt && m.runtime <= maxRt);
  } else {
    if (filters.minRuntime) {
      out = out.filter((m) => !m.runtime || m.runtime >= filters.minRuntime!);
    }
    if (filters.maxRuntime) {
      out = out.filter((m) => !m.runtime || m.runtime <= filters.maxRuntime!);
    }
    if (filters.category === 'short') {
      out = out.filter((m) => !m.runtime || m.runtime <= 100);
    } else if (filters.category === 'long') {
      out = out.filter((m) => !m.runtime || m.runtime >= 150);
    }
  }

  if (filters.language) {
    out = out.filter((m) => m.originalLanguage === filters.language);
  }

  if (filters.sortBy === 'revenue.desc') {
    out.sort((a, b) => (b.boxOfficeAmount || 0) - (a.boxOfficeAmount || 0));
  } else if (filters.sortBy === 'vote_average.desc' || filters.category === 'top_rated' || filters.category === 'hidden_gems') {
    out.sort((a, b) => getPrimaryScoreValue(b) - getPrimaryScoreValue(a));
  } else if (filters.sortBy === 'primary_release_date.desc') {
    out.sort((a, b) => (b.releaseYear || 0) - (a.releaseYear || 0));
  } else {
    out.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  }

  return out;
}

export async function discoverMovies(
  filters: DiscoverFilters,
  lang: 'en' | 'uz' = 'en'
): Promise<{
  results: MovieSummary[];
  totalPages: number;
  provider: 'tmdb' | 'wikidata' | 'google_search';
  fallbackNotice: string | null;
}> {
  if (filters.category === 'box_office_top_100') {
    try {
      return await getBoxOfficeMojoTop100(filters.mediaType || 'all', filters.page ?? 1);
    } catch {
      // Fall through to local/IMDb high-revenue fallback if Box Office Mojo is unreachable
    }
  }
  if (filters.category === 'imdb_top_100') {
    try {
      return await getImdbTop100Chart(filters.mediaType || 'all', filters.page ?? 1);
    } catch {
      // Fall through cleanly
    }
  }
  if (filters.category === 'rotten_tomatoes') {
    try {
      return await getRottenTomatoesTopChart(filters.mediaType || 'all', filters.page ?? 1);
    } catch {
      // Fall through cleanly
    }
  }
  if (filters.category === 'metascore_top_100') {
    try {
      const mcRes = await getMetascoreTop100Chart(filters.mediaType || 'all', filters.page ?? 1);
      await hydrateMovieSummaries(mcRes.results, {
        timeoutMs: 1150,
        enrichRtCount: 18,
        enrichMetascoreCount: 0,
      });
      return mcRes;
    } catch {
      // Fall through cleanly
    }
  }

  if (isTmdbConfigured()) {
    try {
      const res = await discoverTmdbMovies(filters);
      const isScoreChart = filters.category === 'rotten_tomatoes' || filters.category === 'metascore_top_100';
      await hydrateMovieSummaries(res.results, {
        timeoutMs: isScoreChart ? 4500 : 1050,
        enrichRtCount: 18,
        enrichMetascoreCount: 18,
      });
      if (isScoreChart) {
        // Rank by the chart's own source; titles without that score sink to the bottom.
        const pid = filters.category === 'rotten_tomatoes' ? 'rotten_tomatoes_critics' : 'metacritic_omdb';
        const scoreOf = (m: MovieSummary) =>
          m.ratings.find((r) => r.providerId === pid && r.isAvailable)?.value ?? -1;
        res.results.sort((a, b) => scoreOf(b) - scoreOf(a));
      }

      let filteredResults = res.results;
      if (
        filters.minImdbRating ||
        filters.minRtRating ||
        filters.minMetascore ||
        filters.minBoxOffice
      ) {
        filteredResults = res.results.filter((m) => {
          if (filters.minImdbRating) {
            const imdb =
              m.ratings.find((r) => r.providerId === 'imdb_omdb' && r.isAvailable)?.value ??
              m.ratings.find((r) => r.providerId === 'tmdb' && r.isAvailable)?.value ??
              0;
            if (imdb < filters.minImdbRating) return false;
          }
          if (filters.minRtRating) {
            const rt = m.ratings.find((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable)?.value ?? 0;
            if (rt < filters.minRtRating) return false;
          }
          if (filters.minMetascore) {
            const mc = m.ratings.find((r) => r.providerId === 'metacritic_omdb' && r.isAvailable)?.value ?? 0;
            if (mc < filters.minMetascore) return false;
          }
          if (filters.minBoxOffice) {
            if ((m.boxOfficeAmount ?? 0) < filters.minBoxOffice) return false;
          }
          return true;
        });
      }

      return {
        results: filteredResults,
        totalPages: res.totalPages,
        provider: 'tmdb',
        fallbackNotice: null,
      };
    } catch {
      // Fall through cleanly
    }
  }

  const [starterPool, wdFallback] = await Promise.all([
    getStarterRecommendationPool(),
    discoverWikidataMovies(filters.category, lang).catch(() => ({ results: [] as MovieSummary[], totalPages: 1 })),
  ]);

  const seen = new Set<string>();
  const combined: MovieSummary[] = [];
  for (const m of [...starterPool, ...wdFallback.results]) {
    if (!seen.has(m.id)) {
      seen.add(m.id);
      combined.push(m);
    }
  }

  let filtered = filterFallbackPool(combined, filters);
  if (filtered.length < 6) {
    const expanded = await expandCuratedFallbackPool();
    for (const m of expanded) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        combined.push(m);
      }
    }
    filtered = filterFallbackPool(combined, filters);
  }

  const pageSize = 18;
  const page = Math.max(1, filters.page ?? 1);
  const start = (page - 1) * pageSize;
  const paged = filtered.slice(start, start + pageSize);
  await hydrateMovieSummaries(paged, {
    timeoutMs: 1100,
    enrichRtCount: 18,
    enrichMetascoreCount: 18,
  });

  return {
    results: paged,
    totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)),
    provider: wdFallback.results.length > 0 && starterPool.length === 0 ? 'wikidata' : 'google_search',
    fallbackNotice: null,
  };
}

export async function getMovieGenres(): Promise<Genre[]> {
  if (isTmdbConfigured()) {
    try {
      return await getTmdbGenreList(false);
    } catch {
      // fall through
    }
  }
  return FALLBACK_GENRES;
}

export async function getCatalogRuntimeBounds(): Promise<RuntimeBoundsInfo> {
  return getTmdbRuntimeBounds();
}

export async function getPersonFilmography(personId: number): Promise<MovieSummary[]> {
  if (!isTmdbConfigured()) return [];
  return getTmdbPersonMovies(personId);
}

export async function getPersonDetails(
  personIdOrName: string,
  lang: 'en' | 'uz' = 'en'
): Promise<PersonProfileDetail | null> {
  const decoded = decodeURIComponent(personIdOrName).trim();
  let profile: PersonProfileDetail | null = null;

  if (/^\d+$/.test(decoded) && isTmdbConfigured()) {
    const numId = Number(decoded);
    if (numId > 0) {
      profile = await getTmdbPersonProfile(numId).catch(() => null);
    }
  } else if (isTmdbConfigured() && decoded) {
    const foundId = await searchTmdbPersonId(decoded);
    if (foundId && foundId > 0) {
      profile = await getTmdbPersonProfile(foundId).catch(() => null);
    }
  }

  if (!profile) {
    profile = await getWikidataPersonProfile(decoded, lang).catch(() => null);
  }

  // Supplement sparse or Wikidata-only filmographies with local curated/starter matches
  if (profile && profile.movies.length < 6 && decoded) {
    const needle = decoded.toLowerCase();
    const pool = await getStarterRecommendationPool().catch(() => [] as MovieSummary[]);
    const seen = new Set(profile.movies.map((m) => m.id));
    const matches = pool.filter((m) => {
      if (seen.has(m.id)) return false;
      const inDirector = m.directorName?.toLowerCase() === needle;
      const inCast = (m.castNames || []).some((c) => c.toLowerCase() === needle);
      return inDirector || inCast;
    });
    if (matches.length > 0) {
      profile = {
        ...profile,
        movies: [...profile.movies, ...matches],
      };
    }
  }

  if (!profile && decoded) {
    const needle = decoded.toLowerCase();
    const pool = await getStarterRecommendationPool().catch(() => [] as MovieSummary[]);
    const matches = pool.filter(
      (m) =>
        m.directorName?.toLowerCase() === needle ||
        (m.castNames || []).some((c) => c.toLowerCase() === needle)
    );
    if (matches.length > 0) {
      profile = {
        id: 0,
        name: decoded,
        bio: null,
        profilePath: null,
        knownForDepartment: null,
        birthday: null,
        placeOfBirth: null,
        imdbUrl: null,
        tmdbUrl: null,
        wikipediaUrl: null,
        movies: matches,
      };
    }
  }

  if (profile && profile.movies.length > 0) {
    const scoreOf = (m: MovieSummary) => {
      const imdb = m.ratings.find((r) => r.providerId === 'imdb_omdb' && r.isAvailable)?.value;
      const tmdb = m.ratings.find((r) => r.providerId === 'tmdb' && r.isAvailable)?.value;
      return (imdb ?? tmdb ?? 0) * 10 + Math.log10((m.popularity || 1) + 1);
    };
    const sorted = [...profile.movies].sort((a, b) => scoreOf(b) - scoreOf(a)).slice(0, 8);
    await hydrateMovieSummaries(sorted, {
      timeoutMs: 850,
      enrichRtCount: 8,
      enrichMetascoreCount: 8,
    }).catch(() => {});
    profile = {
      ...profile,
      movies: sorted,
    };
  }

  return profile;
}

const TASTE_GENRE_TO_TMDB_ID: Array<{ pattern: RegExp; id: number }> = [
  { pattern: /action/i, id: 28 },
  { pattern: /adventure/i, id: 12 },
  { pattern: /animat/i, id: 16 },
  { pattern: /comedy/i, id: 35 },
  { pattern: /crime/i, id: 80 },
  { pattern: /drama/i, id: 18 },
  { pattern: /fantasy/i, id: 14 },
  { pattern: /horror/i, id: 27 },
  { pattern: /mystery/i, id: 9648 },
  { pattern: /romance/i, id: 10749 },
  { pattern: /sci-fi|science fiction/i, id: 878 },
  { pattern: /thriller/i, id: 53 },
];

export async function getHomeRecommendations(params: {
  userStates: MovieUserState[];
  duelTasteEvents: DuelTasteEvent[];
  preferences: UserPreferences;
  listMovieIds: string[];
  lang: 'en' | 'uz';
  excludeShownIds?: string[];
  refreshNonce?: number;
}): Promise<HomeRecommendationItem[]> {
  const {
    userStates,
    duelTasteEvents,
    preferences,
    listMovieIds,
    lang,
    excludeShownIds = [],
    refreshNonce = 0,
  } = params;

  const hardExcludedIds = new Set<string>(listMovieIds);
  const softAvoidIds = new Set<string>(excludeShownIds);
  const positiveStates: MovieUserState[] = [];
  const negativeStates: MovieUserState[] = [];
  const dislikedIds = new Set<string>();

  for (const st of userStates) {
    if (st.disliked) {
      dislikedIds.add(st.movieId);
      hardExcludedIds.add(st.movieId);
    }
    if (st.watchStatus === 'watched') {
      hardExcludedIds.add(st.movieId);
    }
    if (st.liked || (typeof st.personalRating === 'number' && st.personalRating >= 7.0)) {
      positiveStates.push(st);
    }
    if (st.disliked || (typeof st.personalRating === 'number' && st.personalRating <= 4.5)) {
      negativeStates.push(st);
    }
  }

  const hasSignals =
    positiveStates.length > 0 ||
    duelTasteEvents.length > 0 ||
    preferences.favoriteGenres.length > 0 ||
    preferences.favoriteDirectors.length > 0 ||
    preferences.favoriteActors.length > 0;

  // Build affinity tables before expanding so Stage 1 & 2 can target favorite genres/directors
  const genreAffinity = new Map<string, number>();
  const mediaTypeAffinity = new Map<string, number>();
  for (const g of preferences.favoriteGenres) {
    genreAffinity.set(g.toLowerCase(), (genreAffinity.get(g.toLowerCase()) || 0) + 20);
  }
  for (const g of preferences.dislikedGenres) {
    genreAffinity.set(g.toLowerCase(), (genreAffinity.get(g.toLowerCase()) || 0) - 24);
  }
  for (const st of positiveStates) {
    const mult = st.personalRating && st.personalRating >= 8.5 ? 16 : 10;
    for (const g of st.movieSnapshot.genres || []) {
      genreAffinity.set(g.name.toLowerCase(), (genreAffinity.get(g.name.toLowerCase()) || 0) + mult);
    }
    if (st.movieSnapshot.mediaType) {
      mediaTypeAffinity.set(
        st.movieSnapshot.mediaType,
        (mediaTypeAffinity.get(st.movieSnapshot.mediaType) || 0) + 8
      );
    }
  }
  for (const st of negativeStates) {
    for (const g of st.movieSnapshot.genres || []) {
      genreAffinity.set(g.name.toLowerCase(), (genreAffinity.get(g.name.toLowerCase()) || 0) - 12);
    }
  }
  for (const ev of duelTasteEvents.slice(0, 40)) {
    for (const g of ev.winnerGenres || []) {
      genreAffinity.set(g.toLowerCase(), (genreAffinity.get(g.toLowerCase()) || 0) + 7);
    }
    for (const g of ev.loserGenres || []) {
      genreAffinity.set(g.toLowerCase(), (genreAffinity.get(g.toLowerCase()) || 0) - 2.5);
    }
  }

  const topTasteGenreNames = Array.from(genreAffinity.entries())
    .filter(([, w]) => w > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name]) => name);

  const topTmdbGenreIds = topTasteGenreNames
    .map((name) => TASTE_GENRE_TO_TMDB_ID.find((m) => m.pattern.test(name))?.id)
    .filter((id): id is number => typeof id === 'number');

  const poolMap = new Map<string, MovieSummary>();
  const addCandidates = (list: MovieSummary[]) => {
    for (const m of list) {
      if (!m?.id || poolMap.has(m.id)) continue;
      poolMap.set(m.id, m);
    }
  };

  const countStrictUnseen = () => {
    let count = 0;
    for (const id of poolMap.keys()) {
      if (!hardExcludedIds.has(id) && !softAvoidIds.has(id)) count += 1;
    }
    return count;
  };

  const basePage = (Math.max(0, refreshNonce) % 4) + 1;
  const starterPromise = getStarterRecommendationPool();

  if (isTmdbConfigured()) {
    try {
      const stage1Reqs: Array<Promise<{ results: MovieSummary[]; totalPages: number }>> = [
        discoverTmdbMovies({ category: 'trending', mediaType: 'movie', page: basePage }),
        discoverTmdbMovies({ category: 'top_rated', mediaType: 'movie', page: basePage }),
        discoverTmdbMovies({ category: 'popular', mediaType: 'series', page: ((basePage - 1) % 3) + 1 }),
      ];
      if (topTmdbGenreIds[0]) {
        stage1Reqs.push(
          discoverTmdbMovies({
            category: 'custom',
            mediaType: topTmdbGenreIds[0] === 16 ? 'animation' : 'movie',
            genreId: topTmdbGenreIds[0] === 16 ? null : topTmdbGenreIds[0],
            minRating: 7.0,
            page: basePage,
          })
        );
      }
      const [starterPool, ...tmdbBatches] = await Promise.all([starterPromise, ...stage1Reqs]);
      for (const b of tmdbBatches) addCandidates(b.results);
      addCandidates(starterPool);
    } catch {
      addCandidates(await starterPromise);
    }
  } else {
    addCandidates(await starterPromise);
  }

  // Stage 2: Immediate Multi-Page Expansion if strict unseen < 14
  if (countStrictUnseen() < 14) {
    if (isTmdbConfigured()) {
      try {
        const nextPage = basePage + 1;
        const page3 = basePage + 2;
        const extraBatches = await Promise.allSettled([
          discoverTmdbMovies({ category: 'trending', mediaType: 'movie', page: nextPage }),
          discoverTmdbMovies({ category: 'top_rated', mediaType: 'movie', page: nextPage }),
          discoverTmdbMovies({ category: 'hidden_gems', mediaType: 'movie', page: ((refreshNonce % 3) + 1) }),
          discoverTmdbMovies({ category: 'popular', mediaType: 'movie', page: page3 }),
          topTmdbGenreIds[1]
            ? discoverTmdbMovies({
                category: 'custom',
                mediaType: 'movie',
                genreId: topTmdbGenreIds[1],
                minRating: 6.8,
                page: nextPage,
              })
            : discoverTmdbMovies({ category: 'top_rated', mediaType: 'series', page: 2 }),
        ]);
        for (const r of extraBatches) {
          if (r.status === 'fulfilled') addCandidates(r.value.results);
        }
      } catch {
        // continue to curated fallback pool below
      }
    }

    if (countStrictUnseen() < 14) {
      const seedTerms = [...topTasteGenreNames, ...preferences.favoriteDirectors].slice(0, 4);
      const [expandedPool, wdTrending] = await Promise.all([
        expandCuratedFallbackPool(seedTerms).catch(() => [] as MovieSummary[]),
        discoverWikidataMovies('trending', lang).catch(() => ({ results: [] as MovieSummary[] })),
      ]);
      addCandidates(expandedPool);
      addCandidates(wdTrending.results);
    }
  }

  // Stage 3: Extreme safety expansion if user has excluded dozens of items across sessions
  if (countStrictUnseen() < 6) {
    if (isTmdbConfigured()) {
      const deepBatches = await Promise.allSettled([
        discoverTmdbMovies({ category: 'popular', mediaType: 'movie', page: basePage + 3 }),
        discoverTmdbMovies({ category: 'top_rated', mediaType: 'movie', page: basePage + 3 }),
        discoverTmdbMovies({ category: 'popular', mediaType: 'series', page: 3 }),
      ]);
      for (const r of deepBatches) {
        if (r.status === 'fulfilled') addCandidates(r.value.results);
      }
    }
    if (countStrictUnseen() < 6) {
      const extraQueries = await expandCuratedFallbackPool(['thriller', 'sci-fi', 'drama', 'animation']).catch(
        () => [] as MovieSummary[]
      );
      addCandidates(extraQueries);
    }
  }

  const favDirectors = new Set(preferences.favoriteDirectors.map((d) => d.toLowerCase()));
  const favActors = new Set(preferences.favoriteActors.map((a) => a.toLowerCase()));
  for (const st of positiveStates) {
    if (st.movieSnapshot.directorName) {
      favDirectors.add(st.movieSnapshot.directorName.toLowerCase());
    }
    for (const actor of (st.movieSnapshot.castNames || []).slice(0, 3)) {
      favActors.add(actor.toLowerCase());
    }
  }

  // Grounded explanations: tie a candidate to the user's own highly rated titles.
  const anchors = positiveStates
    .map((st) => ({
      title: st.movieSnapshot.title,
      rating: typeof st.personalRating === 'number' ? st.personalRating : null,
      genres: new Set((st.movieSnapshot.genres || []).map((g) => g.name.toLowerCase())),
      director: st.movieSnapshot.directorName?.toLowerCase() || null,
    }))
    .sort((a, b) => (b.rating ?? 7) - (a.rating ?? 7))
    .slice(0, 25);
  for (const ev of duelTasteEvents.slice(0, 15)) {
    anchors.push({
      title: ev.winnerTitle,
      rating: null,
      genres: new Set((ev.winnerGenres || []).map((g) => g.toLowerCase())),
      director: null,
    });
  }
  const findAnchor = (m: MovieSummary) => {
    const genres = (m.genres || []).map((g) => g.name.toLowerCase());
    let best: { title: string; rating: number | null; overlap: number; director: boolean } | null = null;
    for (const a of anchors) {
      if (a.title === m.title) continue;
      const overlap = genres.filter((g) => a.genres.has(g)).length;
      const director = Boolean(a.director && m.directorName && a.director === m.directorName.toLowerCase());
      const strength = overlap + (director ? 3 : 0);
      if (strength >= 2 && (!best || strength > best.overlap + (best.director ? 3 : 0))) {
        best = { title: a.title, rating: a.rating, overlap, director };
      }
    }
    return best;
  };

  const scoreCandidate = (m: MovieSummary, idx: number): HomeRecommendationItem => {
    const imdbOrTmdb = getPrimaryScoreValue(m) || 7.4;

    if (!hasSignals) {
      const score = Math.min(95, Math.max(76, Math.round(imdbOrTmdb * 10 - (idx % 12) * 0.4)));
      const genreHint = m.genres.slice(0, 2).map((g) => g.name).join(' · ');
      return {
        movie: m,
        matchScore: score,
        reason:
          lang === 'uz'
            ? `Saralangan tavsiya${genreHint ? ` · ${genreHint}` : ''}`
            : `Curated pick${genreHint ? ` · ${genreHint}` : ''}`,
        isStarterFallback: true,
        signals: [
          lang === 'uz' ? 'Yuksak reytingli' : 'Critically acclaimed',
          ...(genreHint ? [genreHint] : []),
        ],
      };
    }

    let score = 60 + Math.min(18, Math.max(0, (imdbOrTmdb - 6.0) * 5));
    const matchedGenres: string[] = [];
    for (const g of m.genres || []) {
      const w = genreAffinity.get(g.name.toLowerCase()) || 0;
      if (w > 0) {
        score += Math.min(15, w * 0.45);
        matchedGenres.push(g.name);
      } else if (w < 0) {
        score += Math.max(-20, w * 0.65);
      }
    }

    if (m.mediaType && mediaTypeAffinity.has(m.mediaType)) {
      score += Math.min(6, (mediaTypeAffinity.get(m.mediaType) || 0) * 0.3);
    }

    const signals: string[] = [];
    if (matchedGenres.length > 0) {
      signals.push(
        lang === 'uz'
          ? `${matchedGenres.slice(0, 2).join(', ')} didingizga mos`
          : `Matches your taste in ${matchedGenres.slice(0, 2).join(' & ')}`
      );
    }
    if (m.directorName && favDirectors.has(m.directorName.toLowerCase())) {
      score += 11;
      signals.push(lang === 'uz' ? `Rejissyor: ${m.directorName}` : `Director: ${m.directorName}`);
    }
    if (m.castNames?.some((a) => favActors.has(a.toLowerCase()))) {
      score += 8;
      signals.push(lang === 'uz' ? 'Sevimli aktyor ishtirokida' : 'Features favorite cast');
    }
    const anchor = findAnchor(m);
    if (anchor) {
      score += Math.min(8, anchor.overlap * 2 + (anchor.director ? 4 : 0));
      const rated = anchor.rating != null ? ` (${anchor.rating.toFixed(1)})` : '';
      signals.unshift(
        anchor.director
          ? lang === 'uz'
            ? `«${anchor.title}» rejissyoridan`
            : `From the director of ${anchor.title}`
          : lang === 'uz'
          ? `«${anchor.title}»${rated} kabi`
          : `Because you liked ${anchor.title}${rated}`
      );
    }

    const finalScore = Math.max(50, Math.min(98, Math.round(score)));
    const reason = signals[0] || '';

    return {
      movie: m,
      matchScore: finalScore,
      reason,
      isStarterFallback: false,
      signals: signals.slice(0, 3),
    };
  };

  const allPool = Array.from(poolMap.values());
  const strictUnseen: HomeRecommendationItem[] = [];
  const cycledUnlisted: HomeRecommendationItem[] = [];
  const emergencyBackfill: HomeRecommendationItem[] = [];

  allPool.forEach((m, idx) => {
    if (dislikedIds.has(m.id)) return;
    const item = scoreCandidate(m, idx);
    if (!hardExcludedIds.has(m.id) && !softAvoidIds.has(m.id)) {
      strictUnseen.push(item);
    } else if (!hardExcludedIds.has(m.id)) {
      cycledUnlisted.push(item);
    } else {
      emergencyBackfill.push(item);
    }
  });

  const sortBucket = (arr: HomeRecommendationItem[]) => {
    arr.sort((a, b) => {
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      const ap = a.movie.posterPath ? 1 : 0;
      const bp = b.movie.posterPath ? 1 : 0;
      if (bp !== ap) return bp - ap;
      return (b.movie.popularity || 0) - (a.movie.popularity || 0);
    });
  };

  sortBucket(strictUnseen);
  sortBucket(cycledUnlisted);
  sortBucket(emergencyBackfill);

  // Pick 6 with primary genre diversity cap (max 2 per primary genre) first
  const selected: HomeRecommendationItem[] = [];
  const selectedIds = new Set<string>();
  const genreCounts = new Map<string, number>();

  const takeFromBucket = (bucket: HomeRecommendationItem[], enforceDiversity: boolean) => {
    for (const item of bucket) {
      if (selected.length >= 6) break;
      if (selectedIds.has(item.movie.id)) continue;
      const primaryGenre = (item.movie.genres[0]?.name || 'other').toLowerCase();
      if (enforceDiversity && (genreCounts.get(primaryGenre) || 0) >= 2) continue;
      selectedIds.add(item.movie.id);
      genreCounts.set(primaryGenre, (genreCounts.get(primaryGenre) || 0) + 1);
      selected.push(item);
    }
  };

  takeFromBucket(strictUnseen, true);
  if (selected.length < 6) takeFromBucket(strictUnseen, false);
  if (selected.length < 6) takeFromBucket(cycledUnlisted, true);
  if (selected.length < 6) takeFromBucket(cycledUnlisted, false);
  if (selected.length < 6) takeFromBucket(emergencyBackfill, false);

  const topSix = selected.slice(0, 6);

  // Fast bounded Cinemeta + IMDb + Rotten Tomatoes + Metascore backfill for the 6 Home picks
  await hydrateMovieSummaries(
    topSix.map((item) => item.movie),
    {
      timeoutMs: 1200,
      enrichRtCount: 6,
      enrichMetascoreCount: 6,
    }
  );

  return topSix;
}

function toAssistantDossier(movie: Movie, lang: 'en' | 'uz'): AssistantMovieDossier {
  const availableRatings = movie.ratings
    .filter((r) => r.isAvailable)
    .map((r) => ({
      provider: r.provider,
      displayValue: r.displayValue,
      voteCount: r.voteCount,
      attributionNote: r.attributionNote,
    }));

  const imdb = movie.ratings.find((r) => r.providerId === 'imdb_omdb' && r.isAvailable)?.value;
  const rtCritics = movie.ratings.find((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable)?.value;
  const rtAudience = movie.ratings.find((r) => r.providerId === 'rotten_tomatoes_audience' && r.isAvailable)?.value;

  let discrepancyNote: string | null = null;
  if (typeof rtCritics === 'number' && typeof rtAudience === 'number' && Math.abs(rtCritics - rtAudience) >= 18) {
    discrepancyNote =
      lang === 'uz'
        ? `Tanqidchilar (${rtCritics}%) va tomoshabinlar (${rtAudience}%) bahosi orasida sezilarli farq bor.`
        : `Notable gap between Rotten Tomatoes Critics (${rtCritics}%) and Audience (${rtAudience}%).`;
  } else if (typeof imdb === 'number' && typeof rtCritics === 'number' && Math.abs(imdb * 10 - rtCritics) >= 18) {
    discrepancyNote =
      lang === 'uz'
        ? `IMDb (${imdb.toFixed(1)}/10) va Rotten Tomatoes (${rtCritics}%) baholari o'rtasida tafovut mavjud.`
        : `Scores diverge between IMDb (${imdb.toFixed(1)}/10) and Rotten Tomatoes Critics (${rtCritics}%).`;
  }

  return {
    id: movie.id,
    title: movie.title,
    originalTitle: movie.originalTitle,
    releaseYear: movie.releaseYear,
    releaseDate: movie.releaseDate,
    runtimeMinutes: movie.runtime,
    genres: movie.genres.map((g) => g.name),
    certification: movie.certification,
    releaseStatus: movie.releaseStatus,
    director: movie.director?.name || null,
    writers: movie.writers.slice(0, 4).map((w) => ({ name: w.name, role: w.roleCategory || w.job })),
    topCast: movie.cast.slice(0, 6).map((c) => ({ name: c.name, character: c.character })),
    ratings: availableRatings,
    discrepancyNote,
    financials: {
      productionBudget: movie.budgetInfo
        ? {
            formatted: movie.budgetInfo.formatted,
            source: movie.budgetInfo.source,
            metricType: movie.budgetInfo.metricType || 'production_budget',
          }
        : null,
      boxOfficeRevenue: movie.revenueInfo
        ? {
            formatted: movie.revenueInfo.formatted,
            source: movie.revenueInfo.source,
            metricType: movie.revenueInfo.metricType || 'worldwide_box_office',
          }
        : null,
      caution:
        lang === 'uz'
          ? 'Ishlab chiqarish byudjeti va kassa yigʻimini hech qachon qoʻshmang.'
          : 'Do not sum production budget with box office revenue.',
    },
    awards: movie.awards,
    overview: movie.overview.slice(0, 360),
    sources: {
      imdbUrl: movie.externalLinks.imdbUrl,
      tmdbUrl: movie.externalLinks.tmdbUrl,
      wikipediaUrl: movie.externalLinks.wikipediaUrl || null,
    },
  };
}

export async function researchMoviesForAssistant(params: {
  message: string;
  candidates: MovieSummary[];
  lang: 'en' | 'uz';
}): Promise<AssistantMovieDossier[]> {
  const { message, candidates, lang } = params;
  const cleanMsg = message.trim();
  if (!cleanMsg) return [];

  const targetIds: Array<{ id: string; title?: string; year?: number | null }> = [];
  const seenIds = new Set<string>();

  const lowerMsg = cleanMsg.toLowerCase();
  for (const c of candidates) {
    const t = c.title.toLowerCase();
    const ot = c.originalTitle.toLowerCase();
    if ((t.length >= 3 && lowerMsg.includes(t)) || (ot.length >= 3 && lowerMsg.includes(ot))) {
      if (!seenIds.has(c.id)) {
        seenIds.add(c.id);
        targetIds.push({ id: c.id, title: c.title, year: c.releaseYear });
      }
    }
  }

  // Extract quoted titles ("The Shawshank Redemption", 'Inception', etc.)
  const quoted = Array.from(cleanMsg.matchAll(/["'“«]([^"'”»]{2,60})["'”»]/g)).map((m) => m[1].trim());
  const looksLikeFilmQuery =
    quoted.length > 0 ||
    /\b(imdb|rotten|tomatoes|metascore|budget|box office|gross|revenue|director|cast|actors?|writers?|awards?|oscar|ending|explain|review|compare|vs|film|movie|kassa|byudjet|rejissyor|mukofot|reyting|tahlil)\b/i.test(
      cleanMsg
    );

  if (targetIds.length < 2 && looksLikeFilmQuery) {
    const queries = quoted.length > 0 ? quoted.slice(0, 2) : [cleanMsg.slice(0, 80)];
    for (const q of queries) {
      try {
        const res = await suggestMoviesFast(q);
        const first = res.results[0];
        if (first && !seenIds.has(first.id)) {
          seenIds.add(first.id);
          targetIds.push({ id: first.id, title: first.title, year: first.releaseYear });
        }
      } catch {
        // non-fatal
      }
    }
  }

  if (targetIds.length === 0) return [];

  const settled = await Promise.allSettled(
    targetIds.slice(0, 2).map((item) => getMovieById(item.id, { title: item.title, year: item.year }, lang))
  );

  const dossiers: AssistantMovieDossier[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled') {
      dossiers.push(toAssistantDossier(r.value, lang));
    }
  }
  return dossiers;
}

export function getAllMovieProviderHealth() {
  return [
    getGoogleSearchProviderHealth(),
    getWikidataHealth(),
    getTmdbHealth(),
    getOmdbHealth(),
    getRottenTomatoesHealth(),
  ];
}

