import type {
  AiChatMessage,
  AiMemoryViewingItem,
  AiParsedQueryResult,
  AiRankedListContext,
  AiRecommendationResult,
  AssistantMessage,
  BoxOfficeDecadeFilter,
  BoxOfficeResearchMode,
  BoxOfficeResearchResponse,
  DiscoverFilters,
  DiscoverMediaType,
  DuelHistoryRecord,
  DuelTasteEvent,
  Genre,
  HomeRecommendationItem,
  Movie,
  MovieBatchEnrichmentPatch,
  MovieList,
  MovieSummary,
  MovieUserState,
  PersonProfileDetail,
  RuntimeBoundsInfo,
  ScoringWeights,
  SharedRankingSnapshot,
  SystemHealthResponse,
  ThemeMode,
  UserPreferences,
  UserProfile,
  StudioChartDecade,
  StudioChartProvider,
  StudioChartResponse,
  StudioChartSection,
} from '../../types/movie';
import { authFetch, getAuthHeaders } from '../firebase';

/** Error carrying the HTTP status, so callers can tell client errors (4xx) from transient ones. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

async function handleResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = typeof data?.error === 'string' ? data.error : `Server error (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export async function fetchSystemHealth(): Promise<SystemHealthResponse> {
  const res = await fetch('/api/health');
  return handleResponse<SystemHealthResponse>(res);
}

export async function clearServerCache(): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/cache/clear', { method: 'POST' });
  return handleResponse(res);
}

export async function suggestMoviesApi(
  query: string,
  signal?: AbortSignal,
  mediaType: DiscoverMediaType = 'all'
): Promise<{
  results: MovieSummary[];
  totalResults: number;
  provider: 'tmdb' | 'wikidata' | 'google_search' | 'cinemeta';
  fallbackNotice: string | null;
}> {
  const params = new URLSearchParams({ q: query });
  if (mediaType && mediaType !== 'all') params.set('mediaType', mediaType);
  const res = await fetch(`/api/movies/suggest?${params.toString()}`, { signal });
  return handleResponse(res);
}

export async function searchMoviesApi(
  query: string,
  page = 1,
  signal?: AbortSignal,
  lang: 'en' | 'uz' = 'en',
  mediaType: DiscoverMediaType = 'all'
): Promise<{
  results: MovieSummary[];
  totalResults: number;
  provider: 'tmdb' | 'wikidata' | 'google_search' | 'cinemeta';
  fallbackNotice: string | null;
}> {
  const params = new URLSearchParams({
    q: query,
    page: String(page),
    lang,
  });
  if (mediaType && mediaType !== 'all') params.set('mediaType', mediaType);
  const res = await fetch(`/api/movies/search?${params.toString()}`, { signal });
  return handleResponse(res);
}

export async function enrichMovieApi(
  title: string,
  year?: number | null,
  lang: 'en' | 'uz' = 'en'
): Promise<{ match: MovieSummary | null; provider: string }> {
  const res = await fetch('/api/movies/enrich', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, year: year ?? null, lang }),
  });
  return handleResponse(res);
}

export async function discoverMoviesApi(
  filters: DiscoverFilters,
  signal?: AbortSignal,
  lang: 'en' | 'uz' = 'en',
  options?: { fast?: boolean }
): Promise<{
  results: MovieSummary[];
  totalPages: number;
  provider: 'tmdb' | 'wikidata' | 'google_search' | 'cinemeta';
  fallbackNotice: string | null;
}> {
  const params = new URLSearchParams();
  params.set('category', filters.category);
  params.set('lang', lang);
  if (options?.fast) params.set('fast', '1');
  if (filters.mediaType && filters.mediaType !== 'all') params.set('mediaType', filters.mediaType);
  if (filters.genreIds && filters.genreIds.length > 0) {
    params.set('genreIds', filters.genreIds.join(','));
  } else if (filters.genreId) {
    params.set('genreId', String(filters.genreId));
  }
  if (filters.minImdbRating) params.set('minImdbRating', String(filters.minImdbRating));
  if (filters.minRtRating) params.set('minRtRating', String(filters.minRtRating));
  if (filters.minMetascore) params.set('minMetascore', String(filters.minMetascore));
  if (filters.minBoxOffice) params.set('minBoxOffice', String(filters.minBoxOffice));
  if (filters.minRating) params.set('minRating', String(filters.minRating));
  if (filters.yearFrom) params.set('yearFrom', String(filters.yearFrom));
  if (filters.yearTo) params.set('yearTo', String(filters.yearTo));
  if (filters.minRuntime) params.set('minRuntime', String(filters.minRuntime));
  if (filters.maxRuntime) params.set('maxRuntime', String(filters.maxRuntime));
  if (filters.runtimeTargetMinutes) {
    params.set('runtimeTargetMinutes', String(filters.runtimeTargetMinutes));
  }
  if (filters.language) params.set('language', filters.language);
  if (filters.sortBy) params.set('sortBy', filters.sortBy);
  if (filters.page) params.set('page', String(filters.page));

  const res = await fetch(`/api/movies/discover?${params.toString()}`, { signal });
  return handleResponse(res);
}

export async function fetchBoxOfficeResearchApi(
  options: {
    mode?: BoxOfficeResearchMode;
    decade?: BoxOfficeDecadeFilter;
    mediaType?: DiscoverMediaType;
    page?: number;
    fast?: boolean;
  },
  signal?: AbortSignal,
  lang: 'en' | 'uz' = 'en'
): Promise<BoxOfficeResearchResponse> {
  const params = new URLSearchParams();
  params.set('mode', options.mode || 'worldwide');
  params.set('decade', options.decade || 'all');
  params.set('lang', lang);
  if (options.mediaType && options.mediaType !== 'all') params.set('mediaType', options.mediaType);
  if (options.page) params.set('page', String(options.page));
  if (options.fast) params.set('fast', '1');
  const res = await fetch(`/api/movies/box-office?${params.toString()}`, { signal });
  return handleResponse<BoxOfficeResearchResponse>(res);
}

export async function fetchStudioChartApi(
  options: {
    provider: StudioChartProvider;
    section: StudioChartSection;
    decade: StudioChartDecade;
    mediaType: DiscoverMediaType;
    page: number;
  },
  signal?: AbortSignal,
  lang: 'en' | 'uz' = 'en'
): Promise<StudioChartResponse> {
  const params = new URLSearchParams({
    provider: options.provider,
    section: options.section,
    decade: options.decade,
    lang,
    page: String(options.page),
  });
  if (options.mediaType !== 'all') params.set('mediaType', options.mediaType);
  const res = await fetch(`/api/movies/studio-chart?${params.toString()}`, { signal });
  return handleResponse<StudioChartResponse>(res);
}

export async function enrichMoviesBatchApi(
  items: Array<{
    id: string;
    imdbId?: string | null;
    title: string;
    releaseYear?: number | null;
    mediaType?: MovieSummary['mediaType'];
  }>,
  signal?: AbortSignal
): Promise<Record<string, MovieBatchEnrichmentPatch>> {
  if (items.length === 0) return {};
  const res = await fetch('/api/movies/enrich-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: items.slice(0, 24) }),
    signal,
  });
  const data = await handleResponse<{ patches: Record<string, MovieBatchEnrichmentPatch> }>(res);
  return data.patches || {};
}

export async function parseNaturalSearchQueryApi(
  query: string,
  lang: 'en' | 'uz' = 'en'
): Promise<AiParsedQueryResult> {
  const res = await fetch('/api/ai/parse-query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, lang }),
  });
  return handleResponse<AiParsedQueryResult>(res);
}

export async function createSharedRankingApi(payload: {
  title: string;
  creatorName?: string;
  winnerId?: string | null;
  items: MovieSummary[];
  ratingsMap: Record<string, number>;
}): Promise<{ slug: string; snapshot: SharedRankingSnapshot }> {
  const authHeaders = await getAuthHeaders().catch(() => ({}));
  const res = await fetch('/api/share', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(payload),
  });
  return handleResponse<{ slug: string; snapshot: SharedRankingSnapshot }>(res);
}

export async function fetchSharedRankingApi(slug: string): Promise<SharedRankingSnapshot> {
  const res = await fetch(`/api/share/${encodeURIComponent(slug)}`);
  const data = await handleResponse<{ snapshot: SharedRankingSnapshot }>(res);
  return data.snapshot;
}

export async function fetchGenresApi(): Promise<Genre[]> {
  const res = await fetch('/api/movies/genres');
  const data = await handleResponse<{ genres: Genre[] }>(res);
  return data.genres;
}

export async function fetchRuntimeBoundsApi(): Promise<RuntimeBoundsInfo> {
  const res = await fetch('/api/movies/runtime-bounds');
  return handleResponse<RuntimeBoundsInfo>(res);
}

export async function fetchMovieDetailApi(
  id: string,
  hints?: { title?: string; year?: number | null },
  lang: 'en' | 'uz' = 'en'
): Promise<Movie> {
  const params = new URLSearchParams({ lang });
  if (hints?.title) params.set('title', hints.title);
  if (hints?.year) params.set('year', String(hints.year));
  const res = await fetch(`/api/movies/${encodeURIComponent(id)}?${params.toString()}`);
  const data = await handleResponse<{ movie: Movie }>(res);
  return data.movie;
}

export async function fetchPersonFilmographyApi(personId: number): Promise<MovieSummary[]> {
  const res = await fetch(`/api/movies/person/${personId}`);
  const data = await handleResponse<{ movies: MovieSummary[] }>(res);
  return data.movies;
}

export async function fetchPersonProfileApi(
  identifier: string | number,
  lang: 'en' | 'uz' = 'en'
): Promise<PersonProfileDetail | null> {
  const res = await fetch(
    `/api/movies/person-detail/${encodeURIComponent(String(identifier))}?lang=${lang}`
  );
  const data = await handleResponse<{ person: PersonProfileDetail | null }>(res);
  return data.person;
}

export async function fetchHomeRecommendationsApi(payload: {
  lang: 'en' | 'uz';
  preferences: UserPreferences;
  duelTasteEvents: DuelTasteEvent[];
  listMovieIds: string[];
  userStates: MovieUserState[];
  excludeShownIds?: string[];
  refreshNonce?: number;
  limit?: number;
  strictExcludeShown?: boolean;
}): Promise<HomeRecommendationItem[]> {
  const authHeaders = await getAuthHeaders().catch(() => ({}));
  const res = await fetch('/api/home/recommendations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(payload),
  });
  const data = await handleResponse<{ recommendations: HomeRecommendationItem[] }>(res);
  return data.recommendations;
}

export async function requestAiRecommendation(payload: {
  candidates: MovieSummary[];
  moodPrompt: string;
  preferences: UserPreferences;
  weights: ScoringWeights;
  watchedTitles: string[];
  lang?: 'en' | 'uz';
  viewingHistory?: AiMemoryViewingItem[];
  rankedLists?: AiRankedListContext[];
  duelTasteEvents?: DuelTasteEvent[];
  memoryNotes?: string[];
  activeListName?: string;
}): Promise<AiRecommendationResult> {
  const res = await fetch('/api/ai/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<AiRecommendationResult>(res);
}

export async function sendAiChatMessage(payload: {
  message: string;
  history: AiChatMessage[];
  candidates: MovieSummary[];
  shortlistedIds: string[];
  preferences: UserPreferences;
  allowNewSuggestions: boolean;
  spoilerFree?: boolean;
  lang?: 'en' | 'uz';
  viewingHistory?: AiMemoryViewingItem[];
  rankedLists?: AiRankedListContext[];
  duelTasteEvents?: DuelTasteEvent[];
  memoryNotes?: string[];
  activeListName?: string;
}): Promise<{
  reply: string;
  recommendedMovieIds: string[];
  learnedMemoryNote?: string | null;
  modelUsed: string;
}> {
  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function streamAssistantChatApi(
  payload: {
    message: string;
    history: AiChatMessage[];
    candidates: MovieSummary[];
    shortlistedIds: string[];
    preferences: UserPreferences;
    allowNewSuggestions: boolean;
    spoilerFree?: boolean;
    lang?: 'en' | 'uz';
    viewingHistory?: AiMemoryViewingItem[];
    rankedLists?: AiRankedListContext[];
    duelTasteEvents?: DuelTasteEvent[];
    memoryNotes?: string[];
    activeListName?: string;
    generateTitle?: boolean;
  },
  handlers: {
    onToken: (delta: string) => void;
    onDone: (res: {
      reply: string;
      recommendedMovieIds: string[];
      learnedMemoryNote: string | null;
      modelUsed: string;
      title?: string;
    }) => void;
    onError: (err: string) => void;
    signal?: AbortSignal;
  }
): Promise<void> {
  const res = await fetch('/api/ai/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: handlers.signal,
  });

  if (!res.ok || !res.body) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(typeof errJson?.error === 'string' ? errJson.error : `Stream error (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let receivedDone = false;
  let sawError = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const part of parts) {
      const line = part.trim();
      if (!line.startsWith('data:')) continue;
      const rawJson = line.slice(5).trim();
      if (!rawJson) continue;
      try {
        const evt = JSON.parse(rawJson) as {
          type: 'token' | 'done' | 'error';
          delta?: string;
          reply?: string;
          recommendedMovieIds?: string[];
          learnedMemoryNote?: string | null;
          modelUsed?: string;
          title?: string;
          error?: string;
        };
        if (evt.type === 'token' && evt.delta) {
          handlers.onToken(evt.delta);
        } else if (evt.type === 'done') {
          receivedDone = true;
          handlers.onDone({
            reply: evt.reply || '',
            recommendedMovieIds: evt.recommendedMovieIds || [],
            learnedMemoryNote: evt.learnedMemoryNote ?? null,
            modelUsed: evt.modelUsed || 'Gemini',
            title: evt.title,
          });
        } else if (evt.type === 'error') {
          sawError = true;
          handlers.onError(evt.error || 'Assistant error');
        }
      } catch {
        // Ignore malformed SSE chunk
      }
    }
  }

  // A stream that ended with an error keeps its error bubble; no synthetic empty reply.
  if (!receivedDone && !sawError) {
    handlers.onDone({
      reply: '',
      recommendedMovieIds: [],
      learnedMemoryNote: null,
      modelUsed: 'Gemini',
    });
  }
}

// ==================== CLOUD SQL AUTHENTICATED SYNC HELPERS ====================

export async function bootstrapCloudWorkspaceApi() {
  const res = await authFetch('/api/me/bootstrap');
  return handleResponse<{
    profile: UserProfile;
    language: 'en' | 'uz';
    theme: ThemeMode;
    region?: string;
    reduceMotion: 'system' | 'on' | 'off';
    activeListId: string;
    lists: MovieList[];
    movieUserStates: Record<string, MovieUserState>;
    duelHistory: DuelHistoryRecord[];
    activeDuelState: { listId: string; state: Record<string, unknown> } | null;
    duelTasteEvents: DuelTasteEvent[];
    assistantConversations: Array<{
      id: string;
      title: string;
      listId: string | null;
      createdAt: string;
      updatedAt: string;
      messages: AssistantMessage[];
    }>;
    preferences: UserPreferences;
    weights: ScoringWeights;
    aiMemoryNotes: string[];
    recentSearches: string[];
    savedMovies: MovieSummary[];
  }>(res);
}

export async function migrateGuestStateToCloudApi(snapshot: unknown) {
  const res = await authFetch('/api/me/migrate', {
    method: 'POST',
    body: JSON.stringify(snapshot),
  });
  return handleResponse(res);
}

export async function updateCloudProfileApi(
  patch: Partial<Pick<UserProfile, 'username' | 'firstName' | 'lastName' | 'avatarUrl' | 'bio'>>
): Promise<UserProfile> {
  const res = await authFetch('/api/me/profile', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  const data = await handleResponse<{ profile: UserProfile }>(res);
  return data.profile;
}

export async function updateCloudSettingsApi(patch: Record<string, unknown>): Promise<void> {
  const res = await authFetch('/api/me/settings', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  await handleResponse(res);
}

export async function upsertCloudMovieStateApi(
  state: MovieUserState & { preserveRatingOnUnwatch?: boolean }
): Promise<MovieUserState> {
  const res = await authFetch('/api/me/movie-state', {
    method: 'PUT',
    body: JSON.stringify(state),
  });
  const data = await handleResponse<{ state: MovieUserState }>(res);
  return data.state;
}

export async function upsertCloudListApi(list: MovieList & { sortOrder?: number }): Promise<void> {
  const res = await authFetch('/api/me/lists', {
    method: 'PUT',
    body: JSON.stringify(list),
  });
  await handleResponse(res);
}

export async function deleteCloudListApi(listId: string): Promise<void> {
  const res = await authFetch(`/api/me/lists/${encodeURIComponent(listId)}`, {
    method: 'DELETE',
  });
  await handleResponse(res);
}

export async function removeCloudListItemApi(listId: string, movieId: string): Promise<void> {
  const res = await authFetch(
    `/api/me/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(movieId)}`,
    { method: 'DELETE' }
  );
  await handleResponse(res);
}

export async function saveCloudDuelSessionApi(payload: {
  id: string;
  listId: string;
  listName: string;
  status: 'active' | 'paused' | 'completed';
  state: Record<string, unknown>;
  rankedIds: string[];
  winnerId: string | null;
  winnerTitle: string | null;
  totalPicksDone: number;
  completedAt?: string | null;
}): Promise<void> {
  const res = await authFetch('/api/me/duels', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  await handleResponse(res);
}

export async function recordCloudDuelTasteApi(event: DuelTasteEvent): Promise<void> {
  const res = await authFetch('/api/me/duel-taste', {
    method: 'POST',
    body: JSON.stringify(event),
  });
  await handleResponse(res);
}

export async function upsertCloudConversationApi(conv: {
  id: string;
  title: string;
  listId?: string | null;
}): Promise<void> {
  const res = await authFetch('/api/me/assistant/conversations', {
    method: 'PUT',
    body: JSON.stringify(conv),
  });
  await handleResponse(res);
}

export async function deleteCloudConversationApi(convId: string): Promise<void> {
  const res = await authFetch(`/api/me/assistant/conversations/${encodeURIComponent(convId)}`, {
    method: 'DELETE',
  });
  await handleResponse(res);
}

export async function saveCloudMessageApi(msg: AssistantMessage): Promise<void> {
  const res = await authFetch('/api/me/assistant/messages', {
    method: 'POST',
    body: JSON.stringify(msg),
  });
  await handleResponse(res);
}

export async function importCloudBackupApi(state: unknown, mode: 'merge' | 'replace' = 'merge') {
  const res = await authFetch('/api/me/backup/import', {
    method: 'POST',
    body: JSON.stringify({ state, mode }),
  });
  return handleResponse(res);
}
