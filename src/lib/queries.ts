import { QueryClient } from '@tanstack/react-query';
import {
  fetchHomeRecommendationsApi,
  fetchMovieDetailApi,
  fetchPersonProfileApi,
  fetchRuntimeBoundsApi,
  fetchSystemHealth,
  fetchGenresApi,
} from './api/client';
import type {
  DuelTasteEvent,
  Movie,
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

export const queryKeys = {
  movieDetail: (movieId: string, lang: AppLanguage) => ['movieDetail', movieId, lang] as const,
  homeRecs: (lang: AppLanguage, tasteKey = 'default') => ['homeRecs', lang, tasteKey] as const,
  personDetail: (id: string, lang: AppLanguage) => ['personDetail', id, lang] as const,
  health: () => ['systemHealth'] as const,
  genres: () => ['genres'] as const,
  runtimeBounds: () => ['runtimeBounds'] as const,
  discover: (lang: AppLanguage, filters: object) => ['discover', lang, filters] as const,
  suggest: (q: string, mediaType: string) => ['suggest', q, mediaType] as const,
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
}): Promise<HomeRecommendationItem[]> {
  return fetchHomeRecommendationsApi(payload);
}

export function fetchPersonDetailQueryFn(
  identifier: string,
  lang: AppLanguage
): Promise<PersonProfileDetail | null> {
  return fetchPersonProfileApi(identifier, lang);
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
