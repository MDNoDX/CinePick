import type {
  AiChatMessage,
  AssistantConversation,
  DuelHistoryRecord,
  DuelTasteEvent,
  MovieList,
  MovieSummary,
  MovieUserState,
  ScoringWeights,
  SelectionItem,
  SwipeActionRecord,
  ThemeMode,
  UserPreferences,
  UserProfile,
  ViewingHistoryItem,
  WatchStatus,
} from '../../types/movie';
import type { DuelMode, DuelSessionState } from '../duelRanking';

export interface PersistedState {
  theme: ThemeMode;
  language: 'en' | 'uz';
  reduceMotion: 'system' | 'on' | 'off';
  userProfile: UserProfile;
  lists: MovieList[];
  activeListId: string;
  selection: SelectionItem[];
  swipeHistory: SwipeActionRecord[];
  savedMovies: MovieSummary[];
  movieUserStates: Record<string, MovieUserState>;
  duelHistory: DuelHistoryRecord[];
  duelMode: DuelMode;
  activeDuelSession: { listId: string; state: DuelSessionState } | null;
  recentSearches: string[];
  preferences: UserPreferences;
  weights: ScoringWeights;
  viewingHistory: ViewingHistoryItem[];
  aiChatHistory: AiChatMessage[];
  assistantConversations: AssistantConversation[];
  activeConversationId: string | null;
  aiMemoryNotes: string[];
  duelTasteEvents: DuelTasteEvent[];
}

export const DEFAULT_USER_PROFILE: UserProfile = {
  username: '',
  firstName: '',
  lastName: '',
  avatarUrl: '',
  bio: '',
  memberSince: new Date().toISOString(),
};

export const DEFAULT_PREFERENCES: UserPreferences = {
  favoriteGenres: [],
  dislikedGenres: [],
  favoriteActors: [],
  favoriteDirectors: [],
  preferredLanguages: ['en'],
  preferredRuntime: { min: null, max: null, label: 'any' },
  preferredDecades: [],
  preferredPacing: 'any',
  preferredAtmosphere: [],
  contentRestrictions: [],
};

export const DEFAULT_WEIGHTS: ScoringWeights = {
  genrePreference: 20,
  moodMatch: 20,
  atmosphereAndPacing: 15,
  runtimeSuitability: 10,
  verifiedRatingQuality: 15,
  castAndDirector: 10,
  historyPreference: 10,
};

export const DEFAULT_LIST_ID = 'default-list';

export function clampDecimalRating(val: number | null | undefined): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  const clamped = Math.max(0, Math.min(10, val));
  return Math.round(clamped * 10) / 10;
}

export function createMovieList(
  name = 'Main Watchlist',
  id?: string,
  items: SelectionItem[] = [],
  description = ''
): MovieList {
  const now = new Date().toISOString();
  return {
    id: id || `list-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || 'New Watchlist',
    description,
    createdAt: now,
    updatedAt: now,
    items,
    rankedIds: [],
    finalWinnerId: null,
  };
}

export function getWelcomeAiMessage(lang: 'en' | 'uz' = 'en'): AiChatMessage {
  return {
    id: 'welcome',
    role: 'assistant',
    content:
      lang === 'uz'
        ? "Salom! Bugun qaysi filmni tomosha qilamiz? Ro'yxatlaringiz, 0.0–10.0 baholaringiz va duel g'oliblariga qarab aniq tavsiya beraman."
        : "Hello! What are we watching tonight? I can recommend films using your watchlists, 0.0–10.0 ratings, and duel history.",
    createdAt: new Date(0).toISOString(),
  };
}

export const DEFAULT_AI_WELCOME_MESSAGE: AiChatMessage = getWelcomeAiMessage('en');

export const DEFAULT_PERSISTED_STATE: PersistedState = {
  theme: 'dark',
  language: 'en',
  reduceMotion: 'system',
  userProfile: DEFAULT_USER_PROFILE,
  lists: [createMovieList('Main Watchlist', DEFAULT_LIST_ID)],
  activeListId: DEFAULT_LIST_ID,
  selection: [],
  swipeHistory: [],
  savedMovies: [],
  movieUserStates: {},
  duelHistory: [],
  duelMode: 'full_ranking',
  activeDuelSession: null,
  recentSearches: [],
  preferences: DEFAULT_PREFERENCES,
  weights: DEFAULT_WEIGHTS,
  viewingHistory: [],
  aiChatHistory: [DEFAULT_AI_WELCOME_MESSAGE],
  assistantConversations: [],
  activeConversationId: null,
  aiMemoryNotes: [],
  duelTasteEvents: [],
};

const DB_NAME = 'cinepick_store';
const DB_VERSION = 1;
const STORE_NAME = 'app_state';
const STATE_KEY = 'primary_user_state';
const LS_BACKUP_KEY = 'cinepick_state_v1';

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function buildMinimalSummaryFromHistory(v: ViewingHistoryItem): MovieSummary {
  return {
    id: v.movieId,
    tmdbId: v.movieId.startsWith('tmdb:') ? Number(v.movieId.slice(5)) : null,
    imdbId: v.movieId.startsWith('imdb:') ? v.movieId.slice(5) : null,
    wikidataId: v.movieId.startsWith('wd:') ? v.movieId.slice(3) : null,
    sourceProvider: 'custom',
    title: v.title,
    originalTitle: v.title,
    releaseDate: v.releaseYear ? `${v.releaseYear}-01-01` : null,
    releaseYear: v.releaseYear,
    overview: '',
    runtime: null,
    genres: [],
    posterPath: v.posterPath,
    backdropPath: null,
    originalLanguage: 'en',
    ratings: [],
    popularity: 10,
  };
}

export function mergeWithDefaults(raw: Partial<PersistedState> | null | undefined): PersistedState {
  if (!raw || typeof raw !== 'object') return DEFAULT_PERSISTED_STATE;

  const lang: 'en' | 'uz' = raw.language === 'uz' ? 'uz' : 'en';
  // Legacy 'system' is resolved once to what the device shows now; the app has only light/dark.
  const rawTheme = raw.theme as string | undefined;
  const theme: ThemeMode =
    rawTheme === 'light' || rawTheme === 'dark' ? rawTheme : rawTheme === 'system' ? (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : 'dark';
  const legacySelection = Array.isArray(raw.selection) ? raw.selection : [];
  let lists: MovieList[] = [];

  if (Array.isArray(raw.lists) && raw.lists.length > 0) {
    lists = raw.lists
      .filter((l) => l && typeof l === 'object' && typeof l.id === 'string')
      .map((l) => {
        const rankedIds = Array.isArray(l.rankedIds) ? l.rankedIds : [];
        const finalWinnerId =
          rankedIds.length > 0
            ? rankedIds[0]
            : typeof l.finalWinnerId === 'string'
            ? l.finalWinnerId
            : null;
        return {
          id: l.id,
          name: typeof l.name === 'string' && l.name.trim() ? l.name.trim() : 'Main Watchlist',
          description: typeof l.description === 'string' ? l.description : '',
          createdAt: typeof l.createdAt === 'string' ? l.createdAt : new Date().toISOString(),
          updatedAt: typeof l.updatedAt === 'string' ? l.updatedAt : new Date().toISOString(),
          items: Array.isArray(l.items) ? l.items : [],
          rankedIds,
          finalWinnerId,
        };
      });
  }

  if (lists.length === 0) {
    lists = [createMovieList('Main Watchlist', DEFAULT_LIST_ID, legacySelection)];
  }

  const activeListId =
    typeof raw.activeListId === 'string' && lists.some((l) => l.id === raw.activeListId)
      ? raw.activeListId
      : lists[0].id;

  const activeList = lists.find((l) => l.id === activeListId) ?? lists[0];
  const rawChat =
    Array.isArray(raw.aiChatHistory) && raw.aiChatHistory.length > 0
      ? raw.aiChatHistory.slice(-40)
      : [getWelcomeAiMessage(lang)];

  // Normalize / migrate movieUserStates
  const movieMap = new Map<string, MovieSummary>();
  for (const l of lists) {
    for (const item of l.items) {
      movieMap.set(item.movieId, item.movie);
    }
  }
  if (Array.isArray(raw.savedMovies)) {
    for (const m of raw.savedMovies) {
      if (m?.id) movieMap.set(m.id, m);
    }
  }

  const movieUserStates: Record<string, MovieUserState> = {};
  if (raw.movieUserStates && typeof raw.movieUserStates === 'object') {
    for (const [mid, st] of Object.entries(raw.movieUserStates)) {
      if (!mid || !st || typeof st !== 'object') continue;
      const snap = st.movieSnapshot || movieMap.get(mid);
      if (!snap) continue;
      const watchStatus: WatchStatus =
        st.watchStatus === 'planned' || st.watchStatus === 'watched' ? st.watchStatus : 'none';
      movieUserStates[mid] = {
        movieId: mid,
        watchStatus,
        liked: Boolean(st.liked),
        disliked: Boolean(st.disliked),
        personalRating: clampDecimalRating(st.personalRating),
        notes: typeof st.notes === 'string' ? st.notes : '',
        movieSnapshot: snap,
        watchedAt: typeof st.watchedAt === 'string' ? st.watchedAt : null,
        updatedAt: typeof st.updatedAt === 'string' ? st.updatedAt : new Date().toISOString(),
      };
    }
  }

  // Merge legacy viewingHistory entries if not already in movieUserStates
  const viewingHistory = Array.isArray(raw.viewingHistory) ? raw.viewingHistory : [];
  for (const vh of viewingHistory) {
    if (!vh?.movieId || movieUserStates[vh.movieId]) continue;
    const snap = movieMap.get(vh.movieId) || buildMinimalSummaryFromHistory(vh);
    movieUserStates[vh.movieId] = {
      movieId: vh.movieId,
      watchStatus: vh.status === 'planned' ? 'planned' : vh.status === 'watched' ? 'watched' : 'none',
      liked: vh.status === 'liked',
      disliked: vh.status === 'disliked',
      personalRating: clampDecimalRating(vh.userRating),
      notes: vh.notes || '',
      movieSnapshot: snap,
      watchedAt: vh.watchedAt || null,
      updatedAt: vh.watchedAt || new Date().toISOString(),
    };
  }

  // Migrate legacy AI chat history into assistantConversations if none exist yet
  let assistantConversations: AssistantConversation[] = Array.isArray(raw.assistantConversations)
    ? raw.assistantConversations.filter((c) => c && typeof c.id === 'string')
    : [];
  if (assistantConversations.length === 0) {
    const legacyNonWelcome = rawChat.filter((m) => m.id !== 'welcome');
    if (legacyNonWelcome.length > 0) {
      const convId = `conv-migrated-${Date.now()}`;
      const firstUserMsg = legacyNonWelcome.find((m) => m.role === 'user')?.content || 'Film Chat';
      assistantConversations = [
        {
          id: convId,
          title: firstUserMsg.slice(0, 44),
          listId: activeListId,
          createdAt: legacyNonWelcome[0].createdAt || new Date().toISOString(),
          updatedAt: legacyNonWelcome[legacyNonWelcome.length - 1].createdAt || new Date().toISOString(),
          messages: legacyNonWelcome.map((m) => ({
            ...m,
            conversationId: convId,
          })),
        },
      ];
    }
  }

  const activeConversationId =
    typeof raw.activeConversationId === 'string' &&
    assistantConversations.some((c) => c.id === raw.activeConversationId)
      ? raw.activeConversationId
      : assistantConversations[0]?.id || null;

  return {
    theme,
    language: lang,
    reduceMotion:
      raw.reduceMotion === 'on' || raw.reduceMotion === 'off' || raw.reduceMotion === 'system'
        ? raw.reduceMotion
        : 'system',
    userProfile: {
      ...DEFAULT_USER_PROFILE,
      ...(raw.userProfile || {}),
    },
    lists,
    activeListId: activeList.id,
    selection: activeList.items,
    swipeHistory: Array.isArray(raw.swipeHistory) ? raw.swipeHistory : [],
    savedMovies: Array.isArray(raw.savedMovies) ? raw.savedMovies : [],
    movieUserStates,
    duelHistory: Array.isArray(raw.duelHistory) ? raw.duelHistory.slice(0, 50) : [],
    duelMode: raw.duelMode === 'winner_only' ? 'winner_only' : 'full_ranking',
    activeDuelSession: raw.activeDuelSession || null,
    recentSearches: Array.isArray(raw.recentSearches) ? raw.recentSearches : [],
    preferences: {
      ...DEFAULT_PREFERENCES,
      ...(raw.preferences || {}),
      preferredRuntime: {
        ...DEFAULT_PREFERENCES.preferredRuntime,
        ...(raw.preferences?.preferredRuntime || {}),
      },
    },
    weights: {
      ...DEFAULT_WEIGHTS,
      ...(raw.weights || {}),
    },
    viewingHistory,
    aiChatHistory: rawChat,
    assistantConversations,
    activeConversationId,
    aiMemoryNotes: Array.isArray(raw.aiMemoryNotes)
      ? raw.aiMemoryNotes.filter((n): n is string => typeof n === 'string' && n.trim().length > 0).slice(0, 25)
      : [],
    duelTasteEvents: Array.isArray(raw.duelTasteEvents)
      ? raw.duelTasteEvents
          .filter((e) => e && typeof e === 'object' && typeof e.winnerTitle === 'string')
          .slice(0, 80)
      : [],
  };
}

export function exportPersistedBackupJson(state: PersistedState): string {
  return JSON.stringify(
    {
      app: 'CinePick',
      version: 2,
      exportedAt: new Date().toISOString(),
      state,
    },
    null,
    2
  );
}

export function parseAndMigrateBackupJson(rawText: string): PersistedState {
  const parsed = JSON.parse(rawText) as { state?: Partial<PersistedState> } & Partial<PersistedState>;
  const payload = parsed?.state && typeof parsed.state === 'object' ? parsed.state : parsed;
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid CinePick backup JSON file.');
  }
  return mergeWithDefaults(payload);
}

export async function loadPersistedState(): Promise<PersistedState> {
  const db = await openDatabase();
  if (db) {
    const idbData = await new Promise<Partial<PersistedState> | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(STATE_KEY);
        getReq.onsuccess = () => resolve((getReq.result as Partial<PersistedState>) ?? null);
        getReq.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (idbData) {
      return mergeWithDefaults(idbData);
    }
  }

  try {
    const lsRaw = window.localStorage.getItem(LS_BACKUP_KEY);
    if (lsRaw) {
      return mergeWithDefaults(JSON.parse(lsRaw) as Partial<PersistedState>);
    }
  } catch {
    // ignore storage read errors
  }

  return DEFAULT_PERSISTED_STATE;
}

export async function savePersistedState(state: PersistedState): Promise<void> {
  try {
    window.localStorage.setItem('cinepick_theme', state.theme);
    window.localStorage.setItem(LS_BACKUP_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }

  const db = await openDatabase();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(state, STATE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearPersistedState(): Promise<void> {
  try {
    window.localStorage.removeItem(LS_BACKUP_KEY);
  } catch {
    // ignore
  }
  const db = await openDatabase();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(STATE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
