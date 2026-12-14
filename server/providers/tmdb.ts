import type {
  CastMember,
  CrewMember,
  DiscoverFilters,
  DiscoverMediaType,
  FinancialMetric,
  Genre,
  ImageAsset,
  Movie,
  MovieSummary,
  PersonProfileDetail,
  Rating,
  RuntimeBoundsInfo,
  VideoItem,
} from '../../src/types/movie.ts';
import { movieCache } from '../lib/cache.ts';
import { cachedProviderLoad } from '../lib/persistentCache.ts';
import { fetchJsonWithRetry, maskSecret, sanitizeErrorMessage, UpstreamError } from '../lib/http.ts';
import { getSeedRuntimeCeiling } from './imdbSuggest.ts';

interface TmdbConfiguration {
  images: {
    secure_base_url: string;
    backdrop_sizes: string[];
    poster_sizes: string[];
    profile_sizes: string[];
    logo_sizes: string[];
  };
}

interface TmdbMovieListItem {
  id: number;
  title: string;
  original_title: string;
  overview: string;
  release_date?: string;
  poster_path: string | null;
  backdrop_path: string | null;
  genre_ids?: number[];
  original_language: string;
  vote_average: number;
  vote_count: number;
  popularity: number;
}

interface TmdbTvListItem {
  id: number;
  name: string;
  original_name: string;
  overview: string;
  first_air_date?: string;
  poster_path: string | null;
  backdrop_path: string | null;
  genre_ids?: number[];
  original_language: string;
  vote_average: number;
  vote_count: number;
  popularity: number;
}

interface TmdbSearchResponse {
  page: number;
  results: TmdbMovieListItem[];
  total_results: number;
  total_pages: number;
}

interface TmdbTvSearchResponse {
  page: number;
  results: TmdbTvListItem[];
  total_results: number;
  total_pages: number;
}

interface TmdbGenreResponse {
  genres: Genre[];
}

interface TmdbMovieDetailResponse {
  id: number;
  imdb_id: string | null;
  title: string;
  original_title: string;
  tagline: string | null;
  overview: string;
  release_date: string | null;
  runtime: number | null;
  genres: Genre[];
  poster_path: string | null;
  backdrop_path: string | null;
  original_language: string;
  production_countries: Array<{ iso_3166_1: string; name: string }>;
  production_companies: Array<{ id: number; name: string }>;
  status: string;
  budget: number;
  revenue: number;
  homepage: string | null;
  vote_average: number;
  vote_count: number;
  popularity: number;
  credits?: {
    cast: Array<{ id: number; name: string; character: string; profile_path: string | null; order: number }>;
    crew: Array<{ id: number; name: string; job: string; department: string; profile_path: string | null }>;
  };
  images?: {
    backdrops: Array<{ file_path: string; width: number; height: number; aspect_ratio: number }>;
    posters: Array<{ file_path: string; width: number; height: number; aspect_ratio: number }>;
  };
  videos?: {
    results: Array<{
      id: string;
      key: string;
      name: string;
      site: string;
      type: string;
      official: boolean;
    }>;
  };
  external_ids?: {
    imdb_id: string | null;
    wikidata_id: string | null;
  };
  release_dates?: {
    results: Array<{
      iso_3166_1: string;
      release_dates: Array<{ certification: string; type: number }>;
    }>;
  };
  keywords?: {
    keywords: Array<{ id: number; name: string }>;
  };
  similar?: { results: TmdbMovieListItem[] };
  recommendations?: { results: TmdbMovieListItem[] };
}

interface TmdbTvDetailResponse {
  id: number;
  name: string;
  original_name: string;
  tagline: string | null;
  overview: string;
  first_air_date: string | null;
  episode_run_time?: number[];
  genres: Genre[];
  poster_path: string | null;
  backdrop_path: string | null;
  original_language: string;
  production_countries: Array<{ iso_3166_1: string; name: string }>;
  production_companies: Array<{ id: number; name: string }>;
  created_by?: Array<{ id: number; name: string; profile_path: string | null }>;
  status: string;
  homepage: string | null;
  vote_average: number;
  vote_count: number;
  popularity: number;
  credits?: {
    cast: Array<{ id: number; name: string; character: string; profile_path: string | null; order: number }>;
    crew: Array<{ id: number; name: string; job: string; department: string; profile_path: string | null }>;
  };
  images?: {
    backdrops: Array<{ file_path: string; width: number; height: number; aspect_ratio: number }>;
    posters: Array<{ file_path: string; width: number; height: number; aspect_ratio: number }>;
  };
  videos?: {
    results: Array<{
      id: string;
      key: string;
      name: string;
      site: string;
      type: string;
      official: boolean;
    }>;
  };
  external_ids?: {
    imdb_id: string | null;
    wikidata_id: string | null;
  };
  content_ratings?: {
    results: Array<{ iso_3166_1: string; rating: string }>;
  };
  keywords?: {
    results: Array<{ id: number; name: string }>;
  };
  similar?: { results: TmdbTvListItem[] };
  recommendations?: { results: TmdbTvListItem[] };
}

const tmdbState = {
  lastSuccessAt: null as string | null,
  lastError: null as string | null,
  recentFailures: 0,
};

export function isTmdbConfigured(): boolean {
  return Boolean(process.env.TMDB_API_READ_ACCESS_TOKEN?.trim() || process.env.TMDB_API_KEY?.trim());
}

export function getTmdbHealth() {
  const token = process.env.TMDB_API_READ_ACCESS_TOKEN?.trim();
  const key = process.env.TMDB_API_KEY?.trim();
  const configured = Boolean(token || key);
  return {
    id: 'tmdb' as const,
    name: 'TMDB (The Movie Database)',
    configured,
    operational: configured && tmdbState.recentFailures < 5,
    mode: configured
      ? token
        ? 'Bearer Read Access Token connected'
        : 'API v3 key connected'
      : 'Not configured (Wikidata fallback active)',
    maskedKey: maskSecret(token || key),
    lastSuccessAt: tmdbState.lastSuccessAt,
    lastError: tmdbState.lastError,
    recentFailures: tmdbState.recentFailures,
    note: configured
      ? 'Provides HD posters, 16:9 backdrops, trailers, cast, and filmography via TMDB API.'
      : 'Configure TMDB_API_READ_ACCESS_TOKEN in environment settings for full artwork and trailers.',
  };
}

async function tmdbFetch<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const token = process.env.TMDB_API_READ_ACCESS_TOKEN?.trim();
  const apiKey = process.env.TMDB_API_KEY?.trim();
  if (!token && !apiKey) {
    throw new UpstreamError('TMDB', 401, 'TMDB API kaliti sozlanmagan.', false);
  }

  const url = new URL(`https://api.themoviedb.org/3${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  if (!token && apiKey) {
    url.searchParams.set('api_key', apiKey);
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const data = await fetchJsonWithRetry<T>('TMDB', url.toString(), { headers }, { timeoutMs: 8500, retries: 2 });
    tmdbState.lastSuccessAt = new Date().toISOString();
    tmdbState.lastError = null;
    tmdbState.recentFailures = 0;
    return data;
  } catch (err) {
    tmdbState.lastError = sanitizeErrorMessage(err);
    tmdbState.recentFailures += 1;
    throw err;
  }
}

export async function getTmdbConfig(): Promise<TmdbConfiguration> {
  const { value } = await movieCache.getOrLoad<TmdbConfiguration>(
    'tmdb:config',
    1000 * 60 * 60 * 24,
    () => tmdbFetch<TmdbConfiguration>('/configuration')
  );
  return value;
}

export async function getTmdbGenres(language = 'en-US'): Promise<Map<number, string>> {
  const { value } = await movieCache.getOrLoad<TmdbGenreResponse>(
    `tmdb:genres:${language}`,
    1000 * 60 * 60 * 24,
    () => tmdbFetch<TmdbGenreResponse>('/genre/movie/list', { language })
  );
  const map = new Map<number, string>();
  for (const g of value.genres || []) {
    map.set(g.id, g.name);
  }
  return map;
}

export async function getTmdbTvGenres(language = 'en-US'): Promise<Map<number, string>> {
  const { value } = await movieCache.getOrLoad<TmdbGenreResponse>(
    `tmdb:tv-genres:${language}`,
    1000 * 60 * 60 * 24,
    () => tmdbFetch<TmdbGenreResponse>('/genre/tv/list', { language })
  );
  const map = new Map<number, string>();
  for (const g of value.genres || []) {
    map.set(g.id, g.name);
  }
  return map;
}

export async function getTmdbGenreList(includeAnimation = false): Promise<Genre[]> {
  const map = await getTmdbGenres('en-US');
  return Array.from(map.entries())
    .filter(([id, name]) => includeAnimation || (id !== 16 && !/^animation$/i.test(name)))
    .map(([id, name]) => ({ id, name }));
}

function pickSize(sizes: string[], preferred: string[], fallback: string): string {
  for (const candidate of preferred) {
    if (sizes.includes(candidate)) return candidate;
  }
  return sizes[sizes.length - 1] || fallback;
}

function buildImageUrl(
  config: TmdbConfiguration,
  path: string | null | undefined,
  kind: 'poster' | 'backdrop' | 'profile' | 'logo',
  highRes = false
): string | null {
  if (!path) return null;
  const base = config.images.secure_base_url || 'https://image.tmdb.org/t/p/';
  let size = 'original';
  if (kind === 'poster') {
    size = pickSize(config.images.poster_sizes, highRes ? ['original', 'w780', 'w500'] : ['w500', 'w342', 'original'], 'w500');
  } else if (kind === 'backdrop') {
    size = pickSize(config.images.backdrop_sizes, highRes ? ['original', 'w1280', 'w780'] : ['w1280', 'w780', 'original'], 'w1280');
  } else if (kind === 'profile') {
    size = pickSize(config.images.profile_sizes, ['w185', 'h632', 'original'], 'w185');
  } else {
    size = pickSize(config.images.logo_sizes, ['w154', 'w92', 'original'], 'w154');
  }
  return `${base}${size}${path}`;
}

function buildTmdbRating(
  voteAverage: number,
  voteCount: number,
  tmdbId: number,
  kind: 'movie' | 'tv' = 'movie'
): Rating {
  const now = new Date().toISOString();
  const hasVotes = voteCount > 0 && Number.isFinite(voteAverage);
  return {
    provider: 'TMDB',
    providerId: 'tmdb',
    value: hasVotes ? Number(voteAverage.toFixed(1)) : null,
    displayValue: hasVotes ? `${voteAverage.toFixed(1)}/10` : 'Unavailable',
    scale: '10',
    voteCount: hasVotes ? voteCount : null,
    sourceUrl: `https://www.themoviedb.org/${kind}/${tmdbId}`,
    updatedAt: now,
    isAvailable: hasVotes,
    attributionNote: 'Source: The Movie Database (TMDB)',
  };
}

function normalizeSummary(
  item: TmdbMovieListItem,
  config: TmdbConfiguration,
  genreMap: Map<number, string>
): MovieSummary {
  const yearStr = item.release_date ? item.release_date.slice(0, 4) : '';
  const releaseYear = /^\d{4}$/.test(yearStr) ? Number(yearStr) : null;
  const genres: Genre[] = (item.genre_ids || []).map((id) => ({
    id,
    name: genreMap.get(id) || 'Film',
  }));
  const isAnim = (item.genre_ids || []).includes(16) || genres.some((g) => /animat/i.test(g.name));

  return {
    id: `tmdb:${item.id}`,
    tmdbId: item.id,
    imdbId: null,
    wikidataId: null,
    sourceProvider: 'tmdb',
    title: item.title || item.original_title,
    originalTitle: item.original_title || item.title,
    releaseDate: item.release_date || null,
    releaseYear,
    overview: item.overview || '',
    runtime: null,
    genres,
    posterPath: buildImageUrl(config, item.poster_path, 'poster', false),
    backdropPath: buildImageUrl(config, item.backdrop_path, 'backdrop', false),
    originalLanguage: item.original_language || 'en',
    ratings: [buildTmdbRating(item.vote_average, item.vote_count, item.id, 'movie')],
    popularity: item.popularity || 0,
    mediaType: isAnim ? 'animation' : 'movie',
  };
}

function normalizeTvSummary(
  item: TmdbTvListItem,
  config: TmdbConfiguration,
  tvGenreMap: Map<number, string>
): MovieSummary {
  const yearStr = item.first_air_date ? item.first_air_date.slice(0, 4) : '';
  const releaseYear = /^\d{4}$/.test(yearStr) ? Number(yearStr) : null;
  const genres: Genre[] = (item.genre_ids || []).map((id) => ({
    id,
    name: tvGenreMap.get(id) || 'Series',
  }));
  const isAnim = (item.genre_ids || []).includes(16) || genres.some((g) => /animat/i.test(g.name));

  return {
    id: `tmdb:tv:${item.id}`,
    tmdbId: item.id,
    imdbId: null,
    wikidataId: null,
    sourceProvider: 'tmdb',
    title: item.name || item.original_name,
    originalTitle: item.original_name || item.name,
    releaseDate: item.first_air_date || null,
    releaseYear,
    overview: item.overview || '',
    runtime: null,
    genres,
    posterPath: buildImageUrl(config, item.poster_path, 'poster', false),
    backdropPath: buildImageUrl(config, item.backdrop_path, 'backdrop', false),
    originalLanguage: item.original_language || 'en',
    ratings: [buildTmdbRating(item.vote_average, item.vote_count, item.id, 'tv')],
    popularity: item.popularity || 0,
    mediaType: isAnim ? 'animation' : 'series',
  };
}

function computeQueryMatchScore(query: string, item: MovieSummary): number {
  const q = query.trim().toLowerCase();
  const t = item.title.toLowerCase();
  const ot = item.originalTitle.toLowerCase();
  let score = Math.min(item.popularity / 10, 20);
  if (t === q || ot === q) score += 100;
  else if (t.startsWith(q) || ot.startsWith(q)) score += 60;
  else if (t.includes(q) || ot.includes(q)) score += 35;

  const yearMatch = q.match(/\b(19\d{2}|20\d{2})\b/);
  if (yearMatch && item.releaseYear === Number(yearMatch[1])) {
    score += 40;
  }
  return score;
}

export async function searchTmdbMovies(
  query: string,
  page = 1,
  mediaType: DiscoverMediaType = 'all'
): Promise<{ results: MovieSummary[]; totalResults: number }> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return { results: [], totalResults: 0 };

  const yearMatch = cleanQuery.match(/\b(19\d{2}|20\d{2})\b/);
  const extractedYear = yearMatch ? Number(yearMatch[1]) : undefined;
  const titleQuery = yearMatch ? cleanQuery.replace(yearMatch[0], '').trim() || cleanQuery : cleanQuery;

  const cacheKey = `tmdb:search:v2:${mediaType}:${titleQuery.toLowerCase()}:${extractedYear ?? ''}:${page}`;
  const { value } = await movieCache.getOrLoad<{ results: MovieSummary[]; totalResults: number }>(
    cacheKey,
    1000 * 60 * 15,
    async () => {
      const includeMovie = mediaType !== 'series';
      const includeTv = mediaType !== 'movie';
      const [config, movieGenreMap, tvGenreMap, movieSearch, tvSearch] = await Promise.all([
        getTmdbConfig(),
        getTmdbGenres('en-US'),
        includeTv ? getTmdbTvGenres('en-US') : Promise.resolve(new Map<number, string>()),
        includeMovie
          ? tmdbFetch<TmdbSearchResponse>('/search/movie', {
              query: titleQuery,
              include_adult: 'false',
              language: 'en-US',
              page,
              year: extractedYear,
            })
          : Promise.resolve({ page: 1, results: [], total_results: 0, total_pages: 0 }),
        includeTv
          ? tmdbFetch<TmdbTvSearchResponse>('/search/tv', {
              query: titleQuery,
              include_adult: 'false',
              language: 'en-US',
              page,
              first_air_date_year: extractedYear,
            })
          : Promise.resolve({ page: 1, results: [], total_results: 0, total_pages: 0 }),
      ]);

      let combined: MovieSummary[] = [
        ...(movieSearch.results || []).map((item) => normalizeSummary(item, config, movieGenreMap)),
        ...(tvSearch.results || []).map((item) => normalizeTvSummary(item, config, tvGenreMap)),
      ];

      if (mediaType === 'animation') {
        combined = combined.filter(
          (item) => item.mediaType === 'animation' || item.genres.some((g) => g.id === 16 || /animat/i.test(g.name))
        );
      } else if (mediaType === 'series') {
        combined = combined.filter((item) => item.mediaType === 'series' || item.id.startsWith('tmdb:tv:'));
      } else if (mediaType === 'movie') {
        combined = combined.filter((item) => !item.id.startsWith('tmdb:tv:'));
      }

      combined.sort((a, b) => computeQueryMatchScore(cleanQuery, b) - computeQueryMatchScore(cleanQuery, a));

      return {
        results: combined,
        totalResults:
          mediaType === 'series'
            ? tvSearch.total_results || combined.length
            : mediaType === 'movie'
            ? movieSearch.total_results || combined.length
            : (movieSearch.total_results || 0) + (tvSearch.total_results || 0) || combined.length,
      };
    }
  );
  return value;
}

export async function getTmdbMovieDetails(tmdbId: number): Promise<Movie> {
  const cacheKey = `tmdb:detail:v2:${tmdbId}`;

  void cacheKey;
  const value = await cachedProviderLoad<Movie>({ provider: 'tmdb', entityId: `movie:${tmdbId}`, dataType: 'metadata', loader: async () => {
    const [config, genreMap, detail] = await Promise.all([
      getTmdbConfig(),
      getTmdbGenres('en-US'),
      tmdbFetch<TmdbMovieDetailResponse>(`/movie/${tmdbId}`, {
        language: 'en-US',
        append_to_response: 'credits,images,videos,external_ids,release_dates,similar,recommendations,keywords',
        include_image_language: 'en,null',
      }),
    ]);

    const yearStr = detail.release_date ? detail.release_date.slice(0, 4) : '';
    const releaseYear = /^\d{4}$/.test(yearStr) ? Number(yearStr) : null;

    const crewList = detail.credits?.crew || [];
    const directorRaw = crewList.find((c) => c.job === 'Director') || null;
    const director: CrewMember | null = directorRaw
      ? {
          id: directorRaw.id,
          name: directorRaw.name,
          job: directorRaw.job,
          department: directorRaw.department,
          profilePath: buildImageUrl(config, directorRaw.profile_path, 'profile'),
        }
      : null;

    const writers: CrewMember[] = crewList
      .filter((c) => ['Writer', 'Screenplay', 'Story'].includes(c.job))
      .slice(0, 6)
      .map((w) => ({
        id: w.id,
        name: w.name,
        job: w.job,
        department: w.department,
        profilePath: buildImageUrl(config, w.profile_path, 'profile'),
        roleCategory: w.job === 'Screenplay' ? 'Screenplay' : w.job === 'Story' ? 'Story' : 'Writer',
      }));

    const cast: CastMember[] = (detail.credits?.cast || []).slice(0, 14).map((c) => ({
      id: c.id,
      name: c.name,
      character: c.character,
      profilePath: buildImageUrl(config, c.profile_path, 'profile'),
    }));

    let certification: string | null = null;
    const relResults = detail.release_dates?.results || [];
    const usEntry = relResults.find((r) => r.iso_3166_1 === 'US') || relResults[0];
    if (usEntry) {
      const certObj = usEntry.release_dates.find((d) => d.certification && d.certification.trim() !== '');
      certification = certObj?.certification ?? null;
    }

    const videos: VideoItem[] = (detail.videos?.results || [])
      .filter((v) => v.site === 'YouTube' && ['Trailer', 'Teaser'].includes(v.type))
      .sort((a, b) => Number(b.official) - Number(a.official))
      .slice(0, 6)
      .map((v) => ({
        id: v.id,
        key: v.key,
        name: v.name,
        site: v.site,
        type: v.type,
        official: v.official,
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(v.key)}`,
        embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.key)}`,
      }));

    const backdrops: ImageAsset[] = (detail.images?.backdrops || []).slice(0, 10).map((img) => ({
      filePath: img.file_path,
      url: buildImageUrl(config, img.file_path, 'backdrop', true) || '',
      thumbnailUrl: buildImageUrl(config, img.file_path, 'backdrop', false) || '',
      width: img.width,
      height: img.height,
      aspectRatio: img.aspect_ratio,
    }));

    const posters: ImageAsset[] = (detail.images?.posters || []).slice(0, 10).map((img) => ({
      filePath: img.file_path,
      url: buildImageUrl(config, img.file_path, 'poster', true) || '',
      thumbnailUrl: buildImageUrl(config, img.file_path, 'poster', false) || '',
      width: img.width,
      height: img.height,
      aspectRatio: img.aspect_ratio,
    }));

    const imdbId = detail.external_ids?.imdb_id || detail.imdb_id || null;

    const nowIso = new Date().toISOString();
    const budgetAmt = detail.budget > 0 ? detail.budget : null;
    const revenueAmt = detail.revenue > 0 ? detail.revenue : null;
    const budgetInfo: FinancialMetric | null = budgetAmt
      ? {
          amount: budgetAmt,
          currency: 'USD',
          formatted: `$${budgetAmt.toLocaleString('en-US')}`,
          source: 'TMDB',
          updatedAt: nowIso,
          metricType: 'production_budget',
        }
      : null;
    const revenueInfo: FinancialMetric | null = revenueAmt
      ? {
          amount: revenueAmt,
          currency: 'USD',
          formatted: `$${revenueAmt.toLocaleString('en-US')}`,
          source: 'TMDB',
          updatedAt: nowIso,
          metricType: 'worldwide_box_office',
        }
      : null;

    return {
      id: `tmdb:${detail.id}`,
      tmdbId: detail.id,
      imdbId,
      wikidataId: detail.external_ids?.wikidata_id || null,
      sourceProvider: 'tmdb',
      title: detail.title || detail.original_title,
      originalTitle: detail.original_title || detail.title,
      tagline: detail.tagline || null,
      releaseDate: detail.release_date || null,
      releaseYear,
      overview: detail.overview || '',
      runtime: detail.runtime ?? null,
      genres: detail.genres || [],
      posterPath: buildImageUrl(config, detail.poster_path, 'poster', true),
      backdropPath: buildImageUrl(config, detail.backdrop_path, 'backdrop', true),
      originalLanguage: detail.original_language || 'en',
      productionCountries: (detail.production_countries || []).map((c) => c.name),
      productionCompanies: (detail.production_companies || []).map((c) => c.name),
      director,
      writers,
      cast,
      ratings: [buildTmdbRating(detail.vote_average, detail.vote_count, detail.id, 'movie')],
      certification,
      releaseStatus: detail.status || null,
      budget: budgetAmt,
      revenue: revenueAmt,
      budgetInfo,
      revenueInfo,
      awards: null,
      mediaType: (detail.genres || []).some((g) => /animat/i.test(g.name)) ? 'animation' : 'movie',
      keywords: (detail.keywords?.keywords || []).slice(0, 12).map((k) => k.name),
      videos,
      images: { backdrops, posters },
      externalLinks: {
        homepage: detail.homepage || null,
        imdbUrl: imdbId ? `https://www.imdb.com/title/${imdbId}/` : null,
        tmdbUrl: `https://www.themoviedb.org/movie/${detail.id}`,
        wikidataUrl: detail.external_ids?.wikidata_id
          ? `https://www.wikidata.org/wiki/${detail.external_ids.wikidata_id}`
          : null,
      },
      similar: (detail.similar?.results || []).slice(0, 8).map((m) => normalizeSummary(m, config, genreMap)),
      recommendations: (detail.recommendations?.results || []).slice(0, 8).map((m) => normalizeSummary(m, config, genreMap)),
      popularity: detail.popularity || 0,
      metadataUpdatedAt: new Date().toISOString(),
    };
  } });

  return value;
}

export async function getTmdbTvDetails(tvId: number): Promise<Movie> {
  const cacheKey = `tmdb:tv-detail:v2:${tvId}`;
  void cacheKey;
  const value = await cachedProviderLoad<Movie>({ provider: 'tmdb', entityId: `tv:${tvId}`, dataType: 'metadata', loader: async () => {
    const [config, tvGenreMap, detail] = await Promise.all([
      getTmdbConfig(),
      getTmdbTvGenres('en-US'),
      tmdbFetch<TmdbTvDetailResponse>(`/tv/${tvId}`, {
        language: 'en-US',
        append_to_response: 'credits,images,videos,external_ids,content_ratings,similar,recommendations,keywords',
        include_image_language: 'en,null',
      }),
    ]);

    const yearStr = detail.first_air_date ? detail.first_air_date.slice(0, 4) : '';
    const releaseYear = /^\d{4}$/.test(yearStr) ? Number(yearStr) : null;

    const creatorRaw = detail.created_by?.[0] || null;
    const crewList = detail.credits?.crew || [];
    const directorRaw =
      creatorRaw
        ? {
            id: creatorRaw.id,
            name: creatorRaw.name,
            job: 'Creator',
            department: 'Directing',
            profile_path: creatorRaw.profile_path,
          }
        : crewList.find((c) => /Director|Creator|Showrunner/i.test(c.job)) || null;

    const director: CrewMember | null = directorRaw
      ? {
          id: directorRaw.id,
          name: directorRaw.name,
          job: directorRaw.job,
          department: directorRaw.department,
          profilePath: buildImageUrl(config, directorRaw.profile_path, 'profile'),
        }
      : null;

    const writers: CrewMember[] = crewList
      .filter((c) => ['Writer', 'Screenplay', 'Story', 'Creator'].includes(c.job))
      .slice(0, 6)
      .map((w) => ({
        id: w.id,
        name: w.name,
        job: w.job,
        department: w.department,
        profilePath: buildImageUrl(config, w.profile_path, 'profile'),
        roleCategory: w.job,
      }));

    const cast: CastMember[] = (detail.credits?.cast || []).slice(0, 14).map((c) => ({
      id: c.id,
      name: c.name,
      character: c.character,
      profilePath: buildImageUrl(config, c.profile_path, 'profile'),
    }));

    const crResults = detail.content_ratings?.results || [];
    const usCr = crResults.find((r) => r.iso_3166_1 === 'US') || crResults[0];
    const certification = usCr?.rating?.trim() || null;

    const videos: VideoItem[] = (detail.videos?.results || [])
      .filter((v) => v.site === 'YouTube' && ['Trailer', 'Teaser'].includes(v.type))
      .sort((a, b) => Number(b.official) - Number(a.official))
      .slice(0, 6)
      .map((v) => ({
        id: v.id,
        key: v.key,
        name: v.name,
        site: v.site,
        type: v.type,
        official: v.official,
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(v.key)}`,
        embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.key)}`,
      }));

    const backdrops: ImageAsset[] = (detail.images?.backdrops || []).slice(0, 10).map((img) => ({
      filePath: img.file_path,
      url: buildImageUrl(config, img.file_path, 'backdrop', true) || '',
      thumbnailUrl: buildImageUrl(config, img.file_path, 'backdrop', false) || '',
      width: img.width,
      height: img.height,
      aspectRatio: img.aspect_ratio,
    }));

    const posters: ImageAsset[] = (detail.images?.posters || []).slice(0, 10).map((img) => ({
      filePath: img.file_path,
      url: buildImageUrl(config, img.file_path, 'poster', true) || '',
      thumbnailUrl: buildImageUrl(config, img.file_path, 'poster', false) || '',
      width: img.width,
      height: img.height,
      aspectRatio: img.aspect_ratio,
    }));

    const imdbId = detail.external_ids?.imdb_id || null;
    const epRuntime = Array.isArray(detail.episode_run_time) && detail.episode_run_time.length > 0 ? detail.episode_run_time[0] : null;
    const isAnim = (detail.genres || []).some((g) => g.id === 16 || /animat/i.test(g.name));

    return {
      id: `tmdb:tv:${detail.id}`,
      tmdbId: detail.id,
      imdbId,
      wikidataId: detail.external_ids?.wikidata_id || null,
      sourceProvider: 'tmdb',
      title: detail.name || detail.original_name,
      originalTitle: detail.original_name || detail.name,
      tagline: detail.tagline || null,
      releaseDate: detail.first_air_date || null,
      releaseYear,
      overview: detail.overview || '',
      runtime: typeof epRuntime === 'number' && epRuntime > 0 ? epRuntime : null,
      genres: detail.genres || [],
      posterPath: buildImageUrl(config, detail.poster_path, 'poster', true),
      backdropPath: buildImageUrl(config, detail.backdrop_path, 'backdrop', true),
      originalLanguage: detail.original_language || 'en',
      productionCountries: (detail.production_countries || []).map((c) => c.name),
      productionCompanies: (detail.production_companies || []).map((c) => c.name),
      director,
      writers,
      cast,
      ratings: [buildTmdbRating(detail.vote_average, detail.vote_count, detail.id, 'tv')],
      certification,
      releaseStatus: detail.status || null,
      budget: null,
      revenue: null,
      budgetInfo: null,
      revenueInfo: null,
      awards: null,
      mediaType: isAnim ? 'animation' : 'series',
      keywords: (detail.keywords?.results || []).slice(0, 12).map((k) => k.name),
      videos,
      images: { backdrops, posters },
      externalLinks: {
        homepage: detail.homepage || null,
        imdbUrl: imdbId ? `https://www.imdb.com/title/${imdbId}/` : null,
        tmdbUrl: `https://www.themoviedb.org/tv/${detail.id}`,
        wikidataUrl: detail.external_ids?.wikidata_id
          ? `https://www.wikidata.org/wiki/${detail.external_ids.wikidata_id}`
          : null,
      },
      similar: (detail.similar?.results || []).slice(0, 8).map((m) => normalizeTvSummary(m, config, tvGenreMap)),
      recommendations: (detail.recommendations?.results || [])
        .slice(0, 8)
        .map((m) => normalizeTvSummary(m, config, tvGenreMap)),
      popularity: detail.popularity || 0,
      metadataUpdatedAt: new Date().toISOString(),
    };
  } });

  return value;
}

function buildRuntimeRange(filters: DiscoverFilters): { minRt?: number; maxRt?: number } {
  if (typeof filters.runtimeTargetMinutes === 'number' && filters.runtimeTargetMinutes > 0) {
    return {
      minRt: Math.max(1, filters.runtimeTargetMinutes - 15),
      maxRt: filters.runtimeTargetMinutes + 15,
    };
  }
  return {
    minRt: filters.minRuntime ?? undefined,
    maxRt: filters.maxRuntime ?? undefined,
  };
}

function resolveActiveGenreIds(filters: DiscoverFilters): number[] {
  if (filters.genreIds && filters.genreIds.length > 0) {
    return filters.genreIds.slice(0, 3);
  }
  if (filters.genreId) return [filters.genreId];
  return [];
}

function buildTmdbMovieDiscoverRequest(filters: DiscoverFilters): {
  endpoint: string;
  params: Record<string, string | number | undefined>;
} {
  const page = filters.page ?? 1;
  let endpoint = '/discover/movie';
  const activeGenres = resolveActiveGenreIds(filters);
  const hasDeepFilter = Boolean(
    activeGenres.length > 0 ||
      filters.minRating ||
      filters.minImdbRating ||
      filters.minRtRating ||
      filters.minMetascore ||
      filters.minBoxOffice ||
      filters.yearFrom ||
      filters.yearTo ||
      filters.runtimeTargetMinutes ||
      filters.minRuntime ||
      filters.maxRuntime ||
      filters.language
  );

  const params: Record<string, string | number | undefined> = {
    language: 'en-US',
    include_adult: 'false',
    page,
    sort_by: filters.sortBy || (filters.minBoxOffice ? 'revenue.desc' : 'popularity.desc'),
  };

  switch (filters.category) {
    // Chart categories served from authorized TMDB data (scraped charts are off by policy).
    case 'box_office_top_100':
      params.sort_by = 'revenue.desc';
      params['vote_count.gte'] = 200;
      break;
    case 'imdb_top_100':
    case 'rotten_tomatoes':
    case 'metascore_top_100':
      params.sort_by = 'vote_average.desc';
      params['vote_count.gte'] = 3000;
      break;
    case 'trending':
      if (!hasDeepFilter && (!filters.mediaType || filters.mediaType === 'all' || filters.mediaType === 'movie')) {
        endpoint = '/trending/movie/week';
      }
      break;
    case 'popular':
      if (!hasDeepFilter && (!filters.mediaType || filters.mediaType === 'all' || filters.mediaType === 'movie')) {
        endpoint = '/movie/popular';
      }
      break;
    case 'top_rated':
      if (!hasDeepFilter && (!filters.mediaType || filters.mediaType === 'all' || filters.mediaType === 'movie')) {
        endpoint = '/movie/top_rated';
      } else {
        params.sort_by = 'vote_average.desc';
        params['vote_count.gte'] = 400;
      }
      break;
    case 'now_playing':
      if (!hasDeepFilter) {
        endpoint = '/movie/now_playing';
      } else {
        params.sort_by = 'primary_release_date.desc';
      }
      break;
    case 'hidden_gems':
      // Shown as "Classics": well-voted, highly rated films released before 1990.
      params['vote_average.gte'] = filters.minRating ?? 7.6;
      params['vote_count.gte'] = 1000;
      if (!filters.yearTo) params['primary_release_date.lte'] = '1989-12-31';
      params.sort_by = 'vote_average.desc';
      break;
    case 'plot_twist':
      params.with_genres = '9648|53';
      params['vote_average.gte'] = filters.minRating ?? 7.4;
      params['vote_count.gte'] = 450;
      params.sort_by = 'vote_average.desc';
      break;
    case 'action':
      params.with_genres = 28;
      params['vote_count.gte'] = 200;
      break;
    case 'scifi':
      params.with_genres = 878;
      params['vote_count.gte'] = 200;
      break;
    case 'thriller':
      params.with_genres = 53;
      params['vote_average.gte'] = filters.minRating ?? 7.0;
      params['vote_count.gte'] = 300;
      break;
    case 'mystery':
      params.with_genres = 9648;
      params['vote_count.gte'] = 200;
      break;
    case 'crime':
      params.with_genres = '80,18';
      params['vote_count.gte'] = 250;
      break;
    case 'animation':
      params.with_genres = 16;
      params['vote_count.gte'] = 200;
      break;
    case 'short':
      params['with_runtime.lte'] = 100;
      params['vote_count.gte'] = 250;
      break;
    case 'long':
      params['with_runtime.gte'] = 150;
      params['vote_count.gte'] = 250;
      break;
    default:
      break;
  }

  if (filters.mediaType === 'animation' || filters.category === 'animation') {
    const extraGenres = activeGenres.filter((id) => id !== 16);
    params.with_genres = extraGenres.length > 0 ? `16,${extraGenres.join(',')}` : '16';
    params['vote_count.gte'] = params['vote_count.gte'] ?? 120;
  } else if (activeGenres.length > 0) {
    params.with_genres = activeGenres.join(',');
  }

  if (filters.minRating) {
    params['vote_average.gte'] = filters.minRating;
  } else if (filters.minImdbRating) {
    params['vote_average.gte'] = Math.max(5.5, filters.minImdbRating - 0.3);
    params['vote_count.gte'] = params['vote_count.gte'] ?? 300;
  } else if (filters.minRtRating || filters.minMetascore) {
    params['vote_count.gte'] = params['vote_count.gte'] ?? 250;
    params.sort_by = params.sort_by || 'vote_average.desc';
  }
  if (filters.yearFrom) params['primary_release_date.gte'] = `${filters.yearFrom}-01-01`;
  if (filters.yearTo) params['primary_release_date.lte'] = `${filters.yearTo}-12-31`;
  const { minRt, maxRt } = buildRuntimeRange(filters);
  if (minRt) params['with_runtime.gte'] = minRt;
  if (maxRt) params['with_runtime.lte'] = maxRt;
  if (filters.language) params.with_original_language = filters.language;

  return { endpoint, params };
}

function mapMovieGenreToTvGenre(genreId: number): number | null {
  if (genreId === 28 || genreId === 12) return 10759; // Action & Adventure
  if (genreId === 878 || genreId === 14) return 10765; // Sci-Fi & Fantasy
  return genreId;
}

function buildTmdbTvDiscoverRequest(filters: DiscoverFilters): {
  endpoint: string;
  params: Record<string, string | number | undefined>;
} {
  const page = filters.page ?? 1;
  let endpoint = '/discover/tv';
  const activeGenres = resolveActiveGenreIds(filters);
  const tvSort =
    filters.sortBy === 'primary_release_date.desc'
      ? 'first_air_date.desc'
      : filters.sortBy === 'revenue.desc'
      ? 'popularity.desc'
      : filters.sortBy || 'popularity.desc';

  const params: Record<string, string | number | undefined> = {
    language: 'en-US',
    include_adult: 'false',
    page,
    sort_by: tvSort,
  };

  const hasDeepFilter = Boolean(
    activeGenres.length > 0 ||
      filters.minRating ||
      filters.minImdbRating ||
      filters.minRtRating ||
      filters.minMetascore ||
      filters.minBoxOffice ||
      filters.yearFrom ||
      filters.yearTo ||
      filters.runtimeTargetMinutes ||
      filters.minRuntime ||
      filters.maxRuntime ||
      filters.language
  );

  if (!hasDeepFilter && filters.mediaType === 'series') {
    if (filters.category === 'trending') endpoint = '/trending/tv/week';
    else if (filters.category === 'popular') endpoint = '/tv/popular';
    else if (filters.category === 'top_rated') endpoint = '/tv/top_rated';
  }

  if (filters.category === 'top_rated' && endpoint === '/discover/tv') {
    params.sort_by = 'vote_average.desc';
    params['vote_count.gte'] = 300;
  } else if (filters.category === 'hidden_gems') {
    // Shown as "Classics": well-voted, highly rated series that premiered before 2000.
    params['vote_average.gte'] = filters.minRating ?? 7.6;
    params['vote_count.gte'] = 300;
    if (!filters.yearTo) params['first_air_date.lte'] = '1999-12-31';
    params.sort_by = 'vote_average.desc';
  } else if (filters.category === 'plot_twist') {
    params.with_genres = '9648|80';
    params['vote_average.gte'] = filters.minRating ?? 7.6;
    params['vote_count.gte'] = 150;
    params.sort_by = 'vote_average.desc';
  } else if (filters.category === 'action') {
    params.with_genres = 10759;
    params['vote_count.gte'] = 150;
  } else if (filters.category === 'scifi') {
    params.with_genres = 10765;
    params['vote_count.gte'] = 150;
  } else if (filters.category === 'mystery') {
    params.with_genres = 9648;
    params['vote_count.gte'] = 150;
  } else if (filters.category === 'crime') {
    params.with_genres = '80,18';
    params['vote_count.gte'] = 150;
  }

  if (filters.mediaType === 'animation' || filters.category === 'animation') {
    const mapped = activeGenres
      .map(mapMovieGenreToTvGenre)
      .filter((id): id is number => id !== null && id !== 16);
    params.with_genres = mapped.length > 0 ? `16,${mapped.join(',')}` : '16';
    params['vote_count.gte'] = params['vote_count.gte'] ?? 80;
  } else if (activeGenres.length > 0) {
    const mapped = activeGenres
      .map(mapMovieGenreToTvGenre)
      .filter((id): id is number => id !== null);
    if (mapped.length > 0) params.with_genres = mapped.join(',');
  }

  if (filters.minRating) {
    params['vote_average.gte'] = filters.minRating;
  } else if (filters.minImdbRating) {
    params['vote_average.gte'] = Math.max(5.5, filters.minImdbRating - 0.3);
    params['vote_count.gte'] = params['vote_count.gte'] ?? 150;
  }
  if (filters.yearFrom) params['first_air_date.gte'] = `${filters.yearFrom}-01-01`;
  if (filters.yearTo) params['first_air_date.lte'] = `${filters.yearTo}-12-31`;
  const { minRt, maxRt } = buildRuntimeRange(filters);
  if (minRt) params['with_runtime.gte'] = minRt;
  if (maxRt) params['with_runtime.lte'] = maxRt;
  if (filters.language) params.with_original_language = filters.language;

  return { endpoint, params };
}

export async function discoverTmdbMovies(
  filters: DiscoverFilters
): Promise<{ results: MovieSummary[]; totalPages: number }> {
  const effectiveMediaType: DiscoverMediaType =
    filters.category === 'animation' ? 'animation' : filters.mediaType || 'movie';

  const cacheKey = `tmdb:discover:v2:${effectiveMediaType}:${JSON.stringify(filters)}`;
  const { value } = await movieCache.getOrLoad<{ results: MovieSummary[]; totalPages: number }>(
    cacheKey,
    1000 * 60 * 30,
    async () => {
      const includeMovie = effectiveMediaType === 'movie' || effectiveMediaType === 'all' || effectiveMediaType === 'animation';
      const includeTv = effectiveMediaType === 'series' || effectiveMediaType === 'all' || effectiveMediaType === 'animation';

      const movieReq = buildTmdbMovieDiscoverRequest(filters);
      const tvReq = buildTmdbTvDiscoverRequest(filters);

      const [config, movieGenres, tvGenres, movieData, tvData] = await Promise.all([
        getTmdbConfig(),
        includeMovie ? getTmdbGenres('en-US') : Promise.resolve(new Map<number, string>()),
        includeTv ? getTmdbTvGenres('en-US') : Promise.resolve(new Map<number, string>()),
        includeMovie
          ? tmdbFetch<TmdbSearchResponse>(movieReq.endpoint, movieReq.params)
          : Promise.resolve({ page: 1, results: [], total_results: 0, total_pages: 1 }),
        includeTv
          ? tmdbFetch<TmdbTvSearchResponse>(tvReq.endpoint, tvReq.params).catch(() => ({
              page: 1,
              results: [],
              total_results: 0,
              total_pages: 1,
            }))
          : Promise.resolve({ page: 1, results: [], total_results: 0, total_pages: 1 }),
      ]);

      const movies = (movieData.results || []).map((m) => normalizeSummary(m, config, movieGenres));
      const series = (tvData.results || []).map((tv) => normalizeTvSummary(tv, config, tvGenres));

      let results: MovieSummary[] = [];
      if (effectiveMediaType === 'series') {
        results = series;
      } else if (effectiveMediaType === 'movie') {
        results = movies;
      } else {
        // Interleave movie & TV results smoothly so mixed discovery/animation feels rich
        const maxLen = Math.max(movies.length, series.length);
        for (let i = 0; i < maxLen; i++) {
          if (i < movies.length) results.push(movies[i]);
          if (i < series.length) results.push(series[i]);
        }
      }

      const totalPages = Math.min(
        Math.max(movieData.total_pages || 1, tvData.total_pages || 1),
        20
      );

      return {
        results: results.slice(0, 24),
        totalPages,
      };
    }
  );
  return value;
}

export async function getTmdbRuntimeBounds(): Promise<RuntimeBoundsInfo> {
  const seed = getSeedRuntimeCeiling();
  const roundUp30 = (mins: number, minFloor = 90, maxCap = 240) => {
    const clamped = Math.max(minFloor, Math.min(maxCap, mins));
    return Math.ceil(clamped / 30) * 30;
  };

  if (!isTmdbConfigured()) {
    const movieMaxMinutes = roundUp30(seed.movieMax, 180, 240);
    const seriesEpisodeMaxMinutes = roundUp30(seed.seriesMax, 60, 120);
    const animationMaxMinutes = roundUp30(seed.animationMax, 120, 180);
    return {
      stepMinutes: 30,
      minMinutes: 30,
      maxMinutes: Math.max(movieMaxMinutes, seriesEpisodeMaxMinutes, animationMaxMinutes),
      movieMaxMinutes,
      seriesEpisodeMaxMinutes,
      animationMaxMinutes,
    };
  }

  const { value } = await movieCache.getOrLoad<RuntimeBoundsInfo>(
    'tmdb:runtime-bounds:v1',
    1000 * 60 * 60 * 24,
    async () => {
      try {
        const [longMovies, longAnim, longTv] = await Promise.all([
          tmdbFetch<TmdbSearchResponse>('/discover/movie', {
            'with_runtime.gte': 180,
            'vote_count.gte': 1200,
            sort_by: 'vote_count.desc',
            page: 1,
          }),
          tmdbFetch<TmdbSearchResponse>('/discover/movie', {
            with_genres: 16,
            'with_runtime.gte': 120,
            'vote_count.gte': 800,
            sort_by: 'vote_count.desc',
            page: 1,
          }),
          tmdbFetch<TmdbTvSearchResponse>('/discover/tv', {
            'with_runtime.gte': 75,
            'vote_count.gte': 500,
            sort_by: 'vote_count.desc',
            page: 1,
          }),
        ]);

        const movieMaxMinutes = (longMovies.results?.length || 0) > 0 ? 240 : roundUp30(seed.movieMax, 180, 240);
        const animationMaxMinutes = (longAnim.results?.length || 0) > 0 ? 150 : 120;
        const seriesEpisodeMaxMinutes = (longTv.results?.length || 0) > 0 ? 90 : 60;

        return {
          stepMinutes: 30,
          minMinutes: 30,
          maxMinutes: Math.max(movieMaxMinutes, animationMaxMinutes, seriesEpisodeMaxMinutes),
          movieMaxMinutes,
          seriesEpisodeMaxMinutes,
          animationMaxMinutes,
        };
      } catch {
        return {
          stepMinutes: 30,
          minMinutes: 30,
          maxMinutes: 210,
          movieMaxMinutes: 210,
          seriesEpisodeMaxMinutes: 90,
          animationMaxMinutes: 150,
        };
      }
    }
  );
  return value;
}

export async function getTmdbPersonMovies(personId: number): Promise<MovieSummary[]> {
  const profile = await getTmdbPersonProfile(personId);
  return profile.movies;
}

export async function getTmdbPersonProfile(personId: number): Promise<PersonProfileDetail> {
  const { value } = await movieCache.getOrLoad<PersonProfileDetail>(
    `tmdb:person:profile:${personId}`,
    1000 * 60 * 60 * 6,
    async () => {
      const [config, genreMap, personInfo, credits] = await Promise.all([
        getTmdbConfig(),
        getTmdbGenres('en-US'),
        tmdbFetch<{
          id: number;
          name: string;
          biography?: string;
          profile_path?: string | null;
          known_for_department?: string;
          birthday?: string | null;
          place_of_birth?: string | null;
          imdb_id?: string | null;
        }>(`/person/${personId}`, { language: 'en-US' }),
        tmdbFetch<{
          cast: TmdbMovieListItem[];
          crew: Array<TmdbMovieListItem & { job?: string; department?: string }>;
        }>(`/person/${personId}/movie_credits`, {
          language: 'en-US',
        }),
      ]);
      const directedOnly = (credits.crew || []).filter((c) => c.job === 'Director');
      const primaryPool =
        personInfo.known_for_department === 'Directing' && directedOnly.length >= 2
          ? directedOnly
          : personInfo.known_for_department === 'Acting' && (credits.cast || []).length >= 2
          ? credits.cast || []
          : [...(credits.crew || []), ...(credits.cast || [])];

      const seen = new Set<number>();
      const unique: TmdbMovieListItem[] = [];
      for (const item of primaryPool) {
        if (!seen.has(item.id) && item.title) {
          seen.add(item.id);
          unique.push(item);
        }
      }

      const rankScore = (m: TmdbMovieListItem) => {
        const votes = m.vote_count || 0;
        const avg = m.vote_average || 0;
        const pop = m.popularity || 0;
        // Bayesian weighted rating favoring well-known high-rated films
        const weight = votes / (votes + 800);
        return weight * avg * 10 + (1 - weight) * 62 + Math.min(18, Math.log10(pop + 1) * 6);
      };
      unique.sort((a, b) => rankScore(b) - rankScore(a));

      return {
        id: personInfo.id,
        name: personInfo.name,
        bio: personInfo.biography?.trim() || null,
        profilePath: buildImageUrl(config, personInfo.profile_path, 'profile'),
        knownForDepartment: personInfo.known_for_department || null,
        birthday: personInfo.birthday || null,
        placeOfBirth: personInfo.place_of_birth || null,
        imdbUrl: personInfo.imdb_id ? `https://www.imdb.com/name/${personInfo.imdb_id}/` : null,
        tmdbUrl: `https://www.themoviedb.org/person/${personInfo.id}`,
        wikipediaUrl: null,
        movies: unique.slice(0, 8).map((m) => normalizeSummary(m, config, genreMap)),
      };
    }
  );
  return value;
}

export async function searchTmdbPersonId(name: string): Promise<number | null> {
  const clean = name.trim();
  if (!clean || !isTmdbConfigured()) return null;
  const cacheKey = `tmdb:person-id:${clean.toLowerCase()}`;
  const { value } = await movieCache.getOrLoad<number | null>(cacheKey, 1000 * 60 * 60 * 24, async () => {
    try {
      const data = await tmdbFetch<{ results: Array<{ id: number; name: string; popularity?: number }> }>(
        '/search/person',
        { query: clean, language: 'en-US' }
      );
      const first = data.results?.[0];
      return first?.id ?? null;
    } catch {
      return null;
    }
  });
  return value;
}

export async function discoverTmdbByTraits(params: {
  crewId?: number;
  castId?: number;
  yearFrom?: number;
  yearTo?: number;
  language?: string;
  genreIds?: number[];
  page?: number;
}): Promise<MovieSummary[]> {
  if (!isTmdbConfigured()) return [];
  const cacheKey = `tmdb:discover-traits:${JSON.stringify(params)}`;
  const { value } = await movieCache.getOrLoad<MovieSummary[]>(cacheKey, 1000 * 60 * 30, async () => {
    try {
      const query: Record<string, string | number | undefined> = {
        language: 'en-US',
        include_adult: 'false',
        sort_by: 'popularity.desc',
        'vote_count.gte': 60,
        page: params.page ?? 1,
      };
      if (params.crewId) query.with_crew = params.crewId;
      if (params.castId) query.with_cast = params.castId;
      if (params.yearFrom) query['primary_release_date.gte'] = `${params.yearFrom}-01-01`;
      if (params.yearTo) query['primary_release_date.lte'] = `${params.yearTo}-12-31`;
      if (params.language) query.with_original_language = params.language;
      if (params.genreIds && params.genreIds.length > 0) query.with_genres = params.genreIds.join('|');

      const [config, genreMap, data] = await Promise.all([
        getTmdbConfig(),
        getTmdbGenres('en-US'),
        tmdbFetch<TmdbSearchResponse>('/discover/movie', query),
      ]);
      return (data.results || []).slice(0, 12).map((m) => normalizeSummary(m, config, genreMap));
    } catch {
      return [];
    }
  });
  return value;
}

export async function getTmdbSimilarRecommendedSeeds(
  tmdbId: number,
  mediaType: 'movie' | 'series' | 'animation' = 'movie'
): Promise<MovieSummary[]> {
  if (!isTmdbConfigured() || !Number.isFinite(tmdbId) || tmdbId <= 0) return [];
  const isTv = mediaType === 'series';
  const cacheKey = `tmdb:seeds:${isTv ? 'tv' : 'movie'}:${tmdbId}`;
  const { value } = await movieCache.getOrLoad<MovieSummary[]>(cacheKey, 1000 * 60 * 60 * 6, async () => {
    try {
      const [config, movieGenres, tvGenres, recs, sim] = await Promise.all([
        getTmdbConfig(),
        isTv ? Promise.resolve(new Map<number, string>()) : getTmdbGenres('en-US'),
        isTv ? getTmdbTvGenres('en-US') : Promise.resolve(new Map<number, string>()),
        isTv
          ? tmdbFetch<TmdbTvSearchResponse>(`/tv/${tmdbId}/recommendations`, { language: 'en-US', page: 1 })
          : tmdbFetch<TmdbSearchResponse>(`/movie/${tmdbId}/recommendations`, { language: 'en-US', page: 1 }),
        isTv
          ? tmdbFetch<TmdbTvSearchResponse>(`/tv/${tmdbId}/similar`, { language: 'en-US', page: 1 })
          : tmdbFetch<TmdbSearchResponse>(`/movie/${tmdbId}/similar`, { language: 'en-US', page: 1 }),
      ]);
      const combined = isTv
        ? [...((recs as TmdbTvSearchResponse).results || []), ...((sim as TmdbTvSearchResponse).results || [])]
            .slice(0, 14)
            .map((tv) => normalizeTvSummary(tv, config, tvGenres))
        : [...((recs as TmdbSearchResponse).results || []), ...((sim as TmdbSearchResponse).results || [])]
            .slice(0, 14)
            .map((m) => normalizeSummary(m, config, movieGenres));
      return combined;
    } catch {
      return [];
    }
  });
  return value;
}
