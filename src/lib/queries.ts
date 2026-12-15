import { QueryClient } from '@tanstack/react-query';
import {
  fetchBoxOfficeResearchApi,
  fetchHomeRecommendationsApi,
  fetchMovieDetailApi,
  fetchPersonProfileApi,
  fetchRuntimeBoundsApi,
  fetchSystemHealth,
  fetchGenresApi,
  searchMoviesApi,
  suggestMoviesApi,
} from './api/client';
import type {
  StudioChartDecade,
  StudioChartProvider,
  StudioChartSection,
  BoxOfficeDecadeFilter,
  BoxOfficeResearchMode,
  BoxOfficeResearchResponse,
  DiscoverFilters,
  DiscoverMediaType,
  DuelTasteEvent,
  Movie,
  MovieSummary,
  MovieUserState,
  PersonProfileDetail,
  RuntimeBoundsInfo,
  UserPreferences,
  HomeRecommendationItem,
} from '../types/movie';
import type { AppLanguage } from './i18n';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60_000,
      gcTime: 30 * 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export function serializeDiscoverFiltersKey(filters: DiscoverFilters): string {
  const genreIds =
    filters.genreIds && filters.genreIds.length > 0
      ? [...filters.genreIds].sort((a, b) => a - b)
      : filters.genreId
      ? [filters.genreId]
      : [];
  return JSON.stringify({
    category: filters.category,
    mediaType: filters.mediaType || 'all',
    genreIds,
    minImdbRating: filters.minImdbRating ?? null,
    minRtRating: filters.minRtRating ?? null,
    minMetascore: filters.minMetascore ?? null,
    minBoxOffice: filters.minBoxOffice ?? null,
    minRating: filters.minRating ?? null,
    yearFrom: filters.yearFrom ?? null,
    yearTo: filters.yearTo ?? null,
    minRuntime: filters.minRuntime ?? null,
    maxRuntime: filters.maxRuntime ?? null,
    runtimeTargetMinutes: filters.runtimeTargetMinutes ?? null,
    language: filters.language ?? null,
    sortBy: filters.sortBy || 'popularity.desc',
  });
}

export const queryKeys = {
  movieDetail: (movieId: string, lang: AppLanguage) => ['movieDetail', movieId, lang] as const,
  homeRecs: (lang: AppLanguage, tasteKey = 'default') => ['homeRecs', lang, tasteKey] as const,
  personDetail: (id: string, lang: AppLanguage) => ['personDetail', id, lang] as const,
  discover: (lang: AppLanguage, serializedFilters: string) => ['discover', lang, serializedFilters] as const,
  suggest: (query: string, mediaType: DiscoverMediaType = 'all') => ['suggest', mediaType, query] as const,
  search: (lang: AppLanguage, mediaType: DiscoverMediaType, query: string) =>
    ['search', lang, mediaType, query] as const,
  boxOffice: (
    lang: AppLanguage,
    mode: BoxOfficeResearchMode,
    decade: BoxOfficeDecadeFilter,
    mediaType: DiscoverMediaType = 'all'
  ) => ['boxOffice', lang, mode, decade, mediaType] as const,
  studioChart: (
    lang: AppLanguage,
    provider: StudioChartProvider,
    section: StudioChartSection,
    decade: StudioChartDecade,
    mediaType: DiscoverMediaType
  ) => ['studioChart', lang, provider, section, decade, mediaType] as const,
  health: () => ['systemHealth'] as const,
  genres: () => ['genres'] as const,
  runtimeBounds: () => ['runtimeBounds'] as const,
};

export function fetchMovieDetailQueryFn(
  movieId: string,
  lang: AppLanguage,
  hints?: { title?: string; year?: number | null }
): Promise<Movie> {
  return fetchMovieDetailApi(movieId, hints, lang);
}

export function fetchHomeRecsQueryFn(payload: {
  lang: AppLanguage;
  preferences: UserPreferences;
  duelTasteEvents: DuelTasteEvent[];
  listMovieIds: string[];
  userStates: MovieUserState[];
  excludeShownIds?: string[];
  refreshNonce?: number;
  limit?: number;
  strictExcludeShown?: boolean;
}): Promise<HomeRecommendationItem[]> {
  return fetchHomeRecommendationsApi(payload);
}

export function fetchPersonDetailQueryFn(
  identifier: string,
  lang: AppLanguage
): Promise<PersonProfileDetail | null> {
  return fetchPersonProfileApi(identifier, lang);
}

export function fetchSuggestQueryFn(
  query: string,
  mediaType: DiscoverMediaType = 'all',
  signal?: AbortSignal
): Promise<{
  results: MovieSummary[];
  totalResults: number;
  provider: 'tmdb' | 'wikidata' | 'google_search' | 'cinemeta';
  fallbackNotice: string | null;
}> {
  return suggestMoviesApi(query, signal, mediaType);
}

export function fetchSearchQueryFn(
  query: string,
  page: number,
  lang: AppLanguage,
  mediaType: DiscoverMediaType = 'all',
  signal?: AbortSignal
): Promise<{
  results: MovieSummary[];
  totalResults: number;
  provider: 'tmdb' | 'wikidata' | 'google_search' | 'cinemeta';
  fallbackNotice: string | null;
}> {
  return searchMoviesApi(query, page, signal, lang, mediaType);
}

export function fetchBoxOfficeResearchQueryFn(
  options: {
    mode: BoxOfficeResearchMode;
    decade: BoxOfficeDecadeFilter;
    mediaType: DiscoverMediaType;
    page: number;
    fast?: boolean;
  },
  lang: AppLanguage,
  signal?: AbortSignal
): Promise<BoxOfficeResearchResponse> {
  return fetchBoxOfficeResearchApi(options, signal, lang);
}

export function fetchHealthQueryFn() {
  return fetchSystemHealth();
}

export function fetchGenresQueryFn() {
  return fetchGenresApi();
}

export function fetchRuntimeBoundsQueryFn(): Promise<RuntimeBoundsInfo> {
  return fetchRuntimeBoundsApi();
}
