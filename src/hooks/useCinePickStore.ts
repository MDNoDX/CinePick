import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AiChatMessage,
  AssistantConversation,
  AssistantMessage,
  DuelHistoryRecord,
  DuelTasteEvent,
  HomeRecommendationItem,
  MovieList,
  MovieSummary,
  MovieUserState,
  ScoringWeights,
  SelectionItem,
  SharedRankingSnapshot,
  SwipeActionRecord,
  SwipeStatus,
  SystemHealthResponse,
  ThemeMode,
  UserPreferences,
  UserProfile,
  ViewingHistoryItem,
  WatchStatus,
} from '../types/movie';
import type { DuelMode, DuelSessionState } from '../lib/duelRanking';
import {
  bootstrapCloudWorkspaceApi,
  deleteCloudConversationApi,
  deleteCloudListApi,
  importCloudBackupApi,
  migrateGuestStateToCloudApi,
  recordCloudDuelTasteApi,
  removeCloudListItemApi,
  saveCloudDuelSessionApi,
  saveCloudMessageApi,
  streamAssistantChatApi,
  updateCloudProfileApi,
  updateCloudSettingsApi,
  upsertCloudConversationApi,
  upsertCloudListApi,
  upsertCloudMovieStateApi,
} from '../lib/api/client';
import {
  fetchHomeRecsQueryFn,
  fetchMovieDetailQueryFn,
  queryClient,
  queryKeys,
} from '../lib/queries';
import { COPY } from '../lib/i18n';
import { auth, completeRedirectSignIn, logOut, signInWithGoogle } from '../lib/firebase';
import {
  clampDecimalRating,
  clearPersistedState,
  createMovieList,
  DEFAULT_LIST_ID,
  DEFAULT_PERSISTED_STATE,
  getWelcomeAiMessage,
  loadPersistedState,
  type PersistedState,
  savePersistedState,
} from '../lib/storage/persistence';
import {
  clearOutbox,
  enqueueOutboxMutation,
  loadOutbox,
  type OutboxMutationKind,
  replaySyncOutbox,
} from '../lib/storage/syncOutbox';

export type AppView = 'home' | 'search' | 'duel' | 'assistant' | 'profile';
export type DuelStage = 'lists' | 'swipe' | 'final';

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warning';
}

export type PendingConfirmAction =
  | {
      type: 'remove-movie';
      movieId: string;
      movieTitle: string;
      listId: string;
      listName: string;
    }
  | {
      type: 'clear-list';
      listId: string;
      listName: string;
      count: number;
    }
  | {
      type: 'delete-list';
      listId: string;
      listName: string;
      count: number;
    };

function syncActiveSelection(lists: MovieList[], activeListId: string): SelectionItem[] {
  return lists.find((l) => l.id === activeListId)?.items ?? lists[0]?.items ?? [];
}

function applyThemeToDocument(theme: ThemeMode) {
  if (typeof document === 'undefined') return;
  const isDark = theme !== 'light';
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.classList.toggle('light', !isDark);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', isDark ? '#0C0C0E' : '#FAF8F4');
  }
  try {
    window.localStorage.setItem('cinepick_theme', theme);
  } catch {
    // ignore
  }
}

const OWNER_KEY = 'cinepick:workspace-owner';
function readWorkspaceOwner(): string | null {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}
function writeWorkspaceOwner(uid: string | null) {
  try {
    if (uid) localStorage.setItem(OWNER_KEY, uid);
    else localStorage.removeItem(OWNER_KEY);
  } catch {
    // storage unavailable
  }
}

/** Local (guest) entries the cloud workspace does not have yet, shaped for a merge import. */
function guestOnlyAdditions(
  local: PersistedState,
  cloud: { lists: PersistedState['lists']; movieUserStates: PersistedState['movieUserStates'] }
): Record<string, unknown> | null {
  const movieUserStates = Object.fromEntries(
    Object.entries(local.movieUserStates).filter(([id]) => !cloud.movieUserStates[id])
  );
  const isDefault = (id: string) => id === 'default-list' || id.startsWith('default-');
  const lists = local.lists
    .map((list) => {
      const match = cloud.lists.find((c) => c.id === list.id || (isDefault(list.id) && isDefault(c.id)));
      if (!match) return list;
      const known = new Set(match.items.map((i) => i.movieId));
      const items = list.items.filter((i) => !known.has(i.movieId));
      // Keep the cloud list's own name and ranking; only append new items.
      return items.length ? { ...match, items } : null;
    })
    .filter((l): l is NonNullable<typeof l> => l !== null);
  if (!Object.keys(movieUserStates).length && !lists.length) return null;
  return { movieUserStates, lists };
}

export function useCinePickStore() {
  const [hydrated, setHydrated] = useState(false);
  const [state, setState] = useState<PersistedState>(DEFAULT_PERSISTED_STATE);
  const [activeView, setActiveView] = useState<AppView>('home');
  const [duelStage, setDuelStage] = useState<DuelStage>('lists');
  const [detailMovieId, setDetailMovieId] = useState<string | null>(null);
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [sessionPaused, setSessionPaused] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);

  const [authUser, setAuthUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const authUserRef = useRef<FirebaseUser | null>(null);
  const authGenRef = useRef(0);
  /** Resets this device's workspace (memory, disk, pending writes); keeps theme and language. */
  const wipeLocalWorkspace = useCallback(() => {
    authGenRef.current += 1; // invalidates in-flight bootstrap, merge and assistant streams
    assistantAbortRef.current?.abort();
    assistantAbortRef.current = null;
    const keep = { theme: stateRef.current.theme, language: stateRef.current.language };
    stateRef.current = { ...DEFAULT_PERSISTED_STATE, ...keep };
    setState(stateRef.current);
    clearOutbox();
    writeWorkspaceOwner(null);
    void clearPersistedState();
  }, []);
  authUserRef.current = authUser;
  const outboxReplayLockRef = useRef(false);

  const [homeRecommendations, setHomeRecommendations] = useState<HomeRecommendationItem[]>([]);
  const [homeRecsLoading, setHomeRecsLoading] = useState(false);
  const [homeRecsLoadingMore, setHomeRecsLoadingMore] = useState(false);
  const [homeHasMore, setHomeHasMore] = useState(true);
  const [languageSwitching, setLanguageSwitching] = useState(false);
  const [spoilerFree, setSpoilerFree] = useState(true);

  const [assistantStreamingConvId, setAssistantStreamingConvId] = useState<string | null>(null);
  const assistantAbortRef = useRef<AbortController | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const knownMovieMapRef = useRef<Map<string, MovieSummary>>(new Map());
  const stateRef = useRef<PersistedState>(state);
  stateRef.current = state;

  const homeRecsRef = useRef<HomeRecommendationItem[]>([]);
  homeRecsRef.current = homeRecommendations;
  const shownHomeRecIdsRef = useRef<string[]>([]);
  const homeRefreshNonceRef = useRef<number>(0);
  const homeAutoRefillTimerRef = useRef<number | null>(null);
  const activeViewRef = useRef<AppView>(activeView);
  activeViewRef.current = activeView;
  const homeNeedsRefreshRef = useRef<boolean>(false);
  const initialHomeLoadedRef = useRef<boolean>(false);
  const refreshHomeRecsRef = useRef<
    (
      force?: boolean,
      langOverride?: 'en' | 'uz',
      options?: { commit?: boolean }
    ) => Promise<HomeRecommendationItem[]>
  >(async () => []);

  const activeList = useMemo(
    () => state.lists.find((l) => l.id === state.activeListId) ?? state.lists[0],
    [state.lists, state.activeListId]
  );

  const activeSelection = useMemo(() => activeList?.items ?? [], [activeList]);
  const finalWinnerId =
    activeList?.rankedIds && activeList.rankedIds.length > 0
      ? activeList.rankedIds[0]
      : activeList?.finalWinnerId ?? null;

  const rememberMovies = useCallback((movies: MovieSummary[]) => {
    for (const m of movies) {
      knownMovieMapRef.current.set(m.id, m);
    }
  }, []);

  const getKnownMovie = useCallback(
    (movieId: string | null): MovieSummary | null => {
      if (!movieId) return null;
      const fromUserState = state.movieUserStates[movieId]?.movieSnapshot;
      if (fromUserState) return fromUserState;
      for (const list of state.lists) {
        const found = list.items.find((s) => s.movieId === movieId)?.movie;
        if (found) return found;
      }
      return (
        state.savedMovies.find((m) => m.id === movieId) ||
        knownMovieMapRef.current.get(movieId) ||
        null
      );
    },
    [state.lists, state.movieUserStates, state.savedMovies]
  );

  const pushToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const { fetchSystemHealth } = await import('../lib/api/client');
      const h = await fetchSystemHealth();
      setHealth(h);
    } catch {
      // ignore initial offline health check error
    }
  }, []);

  // Load initial local storage/IndexedDB state
  useEffect(() => {
    let mounted = true;
    loadPersistedState().then((loaded) => {
      if (!mounted) return;
      setState(loaded);
      applyThemeToDocument(loaded.theme);
      if (typeof document !== 'undefined') {
        document.documentElement.lang = loaded.language;
      }
      setHydrated(true);
    });
    refreshHealth();
    return () => {
      mounted = false;
    };
  }, [refreshHealth]);

  // Apply theme; a cross-fade via the View Transitions API where the browser supports it.
  useEffect(() => {
    const doc = typeof document !== 'undefined' ? (document as Document & { startViewTransition?: (cb: () => void) => unknown }) : null;
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const isChange = doc?.documentElement.classList.contains(state.theme === 'light' ? 'dark' : 'light');
    if (doc?.startViewTransition && isChange && !reduce) {
      doc.startViewTransition(() => applyThemeToDocument(state.theme));
    } else {
      applyThemeToDocument(state.theme);
    }
  }, [state.theme]);

  // Save local state debounced
  useEffect(() => {
    if (!hydrated) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      savePersistedState(state);
    }, 150);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [state, hydrated]);

  const runCloudMutation = useCallback(
    (kind: OutboxMutationKind, dedupeKey: string, payload: unknown, executor: () => Promise<unknown>) => {
      const owner = authUserRef.current;
      if (!owner) return;
      void executor().catch((err: unknown) => {
        // Client errors (auth, validation, conflict) will not succeed on retry.
        const status = (err as { status?: number })?.status;
        if (typeof status === 'number' && status >= 400 && status < 500) return;
        if (authUserRef.current?.uid !== owner.uid) return;
        enqueueOutboxMutation(kind, dedupeKey, payload, undefined, owner.uid);
      });
    },
    []
  );

  const replayPendingOutbox = useCallback(async () => {
    const owner = authUserRef.current;
    if (!owner || outboxReplayLockRef.current) return;
    if (loadOutbox().length === 0) return;
    outboxReplayLockRef.current = true;
    try {
      const { syncedCount } = await replaySyncOutbox({
        settings: async (payload) => {
          await updateCloudSettingsApi(payload as Record<string, unknown>);
        },
        'movie-state': async (payload) => {
          await upsertCloudMovieStateApi(payload as Parameters<typeof upsertCloudMovieStateApi>[0]);
        },
        'upsert-list': async (payload) => {
          await upsertCloudListApi(payload as Parameters<typeof upsertCloudListApi>[0]);
        },
        'delete-list': async (payload) => {
          const { listId } = payload as { listId: string };
          await deleteCloudListApi(listId);
        },
        'remove-list-item': async (payload) => {
          const { listId, movieId } = payload as { listId: string; movieId: string };
          await removeCloudListItemApi(listId, movieId);
        },
        'duel-session': async (payload) => {
          await saveCloudDuelSessionApi(payload as Parameters<typeof saveCloudDuelSessionApi>[0]);
        },
        'duel-taste': async (payload) => {
          await recordCloudDuelTasteApi(payload as DuelTasteEvent);
        },
      }, undefined, owner.uid, () => auth.currentUser?.uid !== owner.uid || authUserRef.current?.uid !== owner.uid);
      if (syncedCount > 0) {
        const msg = COPY[stateRef.current.language].profile.queuedSyncToast.replace(
          '{count}',
          String(syncedCount)
        );
        pushToast(msg, 'success');
      }
    } finally {
      outboxReplayLockRef.current = false;
    }
  }, [pushToast]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      void replayPendingOutbox();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [replayPendingOutbox]);

  // Installed iOS app signs in by redirect: finish it once after the reload.
  useEffect(() => {
    void completeRedirectSignIn().then((error) => {
      if (error) pushToast(stateRef.current.language === 'uz' ? `Kirish amalga oshmadi: ${error}` : `Sign-in failed: ${error}`, 'warning');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync Firebase Auth & hydrate Cloud SQL PostgreSQL workspace when signed in
  useEffect(() => {
    if (!hydrated) return;
    const unsub = onAuthStateChanged(auth, async (user) => {
      const previousUser = authUserRef.current;
      setAuthUser(user);
      authUserRef.current = user;
      setAuthReady(true);
      // Owner of the local data: the cloud profile uid stored with the data itself, else the
      // device marker. True guest data has neither.
      const profileOwner = stateRef.current.userProfile?.uid || null;
      const markerOwner = readWorkspaceOwner();
      const dataOwner = profileOwner || markerOwner;

      if (!user) {
        // Signed out (also in other tabs): drop the account's workspace from memory and disk.
        if (previousUser || dataOwner) wipeLocalWorkspace();
        authGenRef.current += 1;
        return;
      }

      // Ownership check runs synchronously, before any network call: another account's data
      // (or this tab switching accounts) is wiped, never merged into this account.
      const switched = Boolean(previousUser && previousUser.uid !== user.uid);
      const foreignOwner = [profileOwner, markerOwner].some((o) => o && o !== user.uid);
      if (switched || foreignOwner) wipeLocalWorkspace();
      writeWorkspaceOwner(user.uid);
      // Every auth change starts a new generation; stale async work below stops at its next await.
      const gen = ++authGenRef.current;
      const stale = () => gen !== authGenRef.current;

      setCloudSyncing(true);
      try {
        await replayPendingOutbox();
        if (stale()) return;
        let boot = await bootstrapCloudWorkspaceApi();
        if (stale()) return;
        const cloudHasData =
          Object.keys(boot.movieUserStates).length > 0 ||
          boot.lists.some((l) => l.items.length > 0) ||
          boot.assistantConversations.length > 0;

        const cur = stateRef.current;
        const localHasData =
          Object.keys(cur.movieUserStates).length > 0 ||
          cur.lists.some((l) => l.items.length > 0) ||
          cur.assistantConversations.length > 0;

        if (!cloudHasData && localHasData) {
          boot = (await migrateGuestStateToCloudApi(cur)) as typeof boot;
          if (stale()) return;
        } else if (cloudHasData && localHasData) {
          // Both sides have data: add only what the cloud lacks; never overwrite cloud entries.
          const extra = guestOnlyAdditions(cur, boot);
          if (extra) {
            await importCloudBackupApi(extra, 'merge');
            if (stale()) return;
            boot = await bootstrapCloudWorkspaceApi();
            if (stale()) return;
          }
        }

        setState((prev) => {
          const nextLists = boot.lists.length > 0 ? boot.lists : prev.lists;
          const activeId = nextLists.some((l) => l.id === boot.activeListId)
            ? boot.activeListId
            : nextLists[0]?.id || DEFAULT_LIST_ID;
          return {
            ...prev,
            theme: boot.theme || prev.theme,
            language: boot.language || prev.language,
            reduceMotion: boot.reduceMotion || prev.reduceMotion,
            userProfile: boot.profile,
            lists: nextLists,
            activeListId: activeId,
            selection: syncActiveSelection(nextLists, activeId),
            movieUserStates: boot.movieUserStates,
            duelHistory: boot.duelHistory,
            activeDuelSession: boot.activeDuelState
              ? {
                  listId: boot.activeDuelState.listId,
                  state: boot.activeDuelState.state as unknown as DuelSessionState,
                }
              : prev.activeDuelSession,
            duelTasteEvents: boot.duelTasteEvents,
            assistantConversations: boot.assistantConversations,
            activeConversationId:
              boot.assistantConversations[0]?.id || prev.activeConversationId || null,
            preferences: boot.preferences,
            weights: boot.weights,
            aiMemoryNotes: boot.aiMemoryNotes,
            recentSearches: boot.recentSearches,
            savedMovies: boot.savedMovies,
          };
        });
        if (cloudHasData) {
          if (activeViewRef.current === 'home') {
            queueMicrotask(() => {
              void refreshHomeRecsRef.current(false);
            });
          } else {
            homeNeedsRefreshRef.current = true;
          }
        }
      } catch {
        // Keep local workspace accessible if network temporarily fails
      } finally {
        if (!stale()) setCloudSyncing(false);
      }
    });

    return () => unsub();
  }, [hydrated]);

  const signInWithGoogleAccount = useCallback(async () => {
    try {
      await signInWithGoogle();
      pushToast(
        stateRef.current.language === 'uz' ? 'Google hisobiga muvaffaqiyatli kirdingiz' : 'Signed in with Google',
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Google sign-in cancelled', 'warning');
    }
  }, [pushToast]);

  const signOutAccount = useCallback(async () => {
    try {
      wipeLocalWorkspace();
      await logOut();
      pushToast(stateRef.current.language === 'uz' ? 'Hisobdan chiqdingiz' : 'Signed out', 'info');
    } catch {
      // ignore
    }
  }, [pushToast]);

  const homeTasteKey = useMemo(() => {
    const listCount = state.lists.reduce((acc, l) => acc + l.items.length, 0);
    const statesArr = Object.values(state.movieUserStates);
    const watchedOrDisliked = statesArr.filter(
      (s) => s.watchStatus === 'watched' || s.disliked || typeof s.personalRating === 'number'
    ).length;
    return [
      listCount,
      watchedOrDisliked,
      state.preferences.favoriteGenres.slice(0, 5).join(','),
      state.preferences.dislikedGenres.slice(0, 5).join(','),
      state.duelTasteEvents.length,
    ].join('|');
  }, [
    state.lists,
    state.movieUserStates,
    state.preferences.favoriteGenres,
    state.preferences.dislikedGenres,
    state.duelTasteEvents.length,
  ]);
  const homeTasteKeyRef = useRef(homeTasteKey);
  homeTasteKeyRef.current = homeTasteKey;

  const refreshHomeRecommendations = useCallback(
    async (
      force = false,
      langOverride?: 'en' | 'uz',
      options?: { commit?: boolean }
    ): Promise<HomeRecommendationItem[]> => {
      const shouldCommit = options?.commit !== false;
      homeNeedsRefreshRef.current = false;
      if (shouldCommit) setHomeRecsLoading(true);
      try {
        const cur = stateRef.current;
        const lang = langOverride || cur.language;
        if (force) {
          homeRefreshNonceRef.current += 1;
          await queryClient.invalidateQueries({ queryKey: ['homeRecs', lang] });
        }
        const listMovieIds = Array.from(
          new Set(cur.lists.flatMap((l) => l.items.map((i) => i.movieId)))
        );
        const nonce = homeRefreshNonceRef.current;
        const excludeShownIds = force ? shownHomeRecIdsRef.current : undefined;
        const items = await queryClient.fetchQuery({
          queryKey: queryKeys.homeRecs(lang, `${homeTasteKeyRef.current}|n=${nonce}`),
          queryFn: () =>
            fetchHomeRecsQueryFn({
              lang,
              preferences: cur.preferences,
              duelTasteEvents: cur.duelTasteEvents,
              listMovieIds,
              userStates: Object.values(cur.movieUserStates),
              excludeShownIds,
              refreshNonce: nonce,
              limit: 6,
            }),
        });
        const topSix = items.slice(0, 6);
        if (shouldCommit) {
          setHomeRecommendations(topSix);
          setHomeHasMore(topSix.length >= 6);
        }
        rememberMovies(topSix.map((r) => r.movie));

        const nextIds = topSix.map((r) => r.movie.id);
        const allSeenAlready =
          nextIds.length > 0 && nextIds.every((id) => shownHomeRecIdsRef.current.includes(id));
        if (allSeenAlready) {
          shownHomeRecIdsRef.current = nextIds;
        } else {
          const merged = Array.from(new Set([...shownHomeRecIdsRef.current, ...nextIds]));
          shownHomeRecIdsRef.current = merged.slice(-60);
        }
        return topSix;
      } catch {
        return homeRecsRef.current;
      } finally {
        if (shouldCommit) setHomeRecsLoading(false);
      }
    },
    [rememberMovies]
  );
  refreshHomeRecsRef.current = refreshHomeRecommendations;

  const loadMoreHomeRecommendations = useCallback(async () => {
    if (homeRecsLoadingMore || homeRecsLoading) return;
    setHomeRecsLoadingMore(true);
    try {
      const cur = stateRef.current;
      const lang = cur.language;
      const currentIds = homeRecsRef.current.map((r) => r.movie.id);
      const excludeIds = Array.from(new Set([...shownHomeRecIdsRef.current, ...currentIds]));
      const listMovieIds = Array.from(
        new Set(cur.lists.flatMap((l) => l.items.map((i) => i.movieId)))
      );
      homeRefreshNonceRef.current += 1;
      const nonce = homeRefreshNonceRef.current;
      const items = await queryClient.fetchQuery({
        queryKey: queryKeys.homeRecs(lang, `${homeTasteKeyRef.current}|more=${nonce}`),
        queryFn: () =>
          fetchHomeRecsQueryFn({
            lang,
            preferences: cur.preferences,
            duelTasteEvents: cur.duelTasteEvents,
            listMovieIds,
            userStates: Object.values(cur.movieUserStates),
            excludeShownIds: excludeIds,
            refreshNonce: nonce,
            limit: 6,
            strictExcludeShown: true,
          }),
      });
      const existingSet = new Set(currentIds);
      const freshItems = items.filter((item) => !existingSet.has(item.movie.id)).slice(0, 6);
      if (freshItems.length > 0) {
        setHomeRecommendations((prev) => [...prev, ...freshItems]);
        rememberMovies(freshItems.map((r) => r.movie));
        const merged = Array.from(
          new Set([...shownHomeRecIdsRef.current, ...freshItems.map((r) => r.movie.id)])
        );
        shownHomeRecIdsRef.current = merged.slice(-72);
      }
      if (freshItems.length < 6) {
        setHomeHasMore(false);
      }
    } catch {
      // Keep visible recommendations on transient error
    } finally {
      setHomeRecsLoadingMore(false);
    }
  }, [homeRecsLoading, homeRecsLoadingMore, rememberMovies]);

  const navigateView = useCallback(
    (nextView: AppView) => {
      const prevView = activeViewRef.current;
      setActiveView(nextView);
      if (nextView === 'home' && prevView !== 'home' && homeNeedsRefreshRef.current) {
        homeNeedsRefreshRef.current = false;
        void refreshHomeRecommendations(true);
      }
    },
    [refreshHomeRecommendations]
  );

  const scheduleHomeRefillForMovie = useCallback(
    (_movieId?: string) => {
      // Never remove cards live while on Home; mark Home stale so manual Refresh,
      // navigating away & returning to Home, or reloading cycles watched/rated titles out.
      homeNeedsRefreshRef.current = true;
    },
    []
  );

  useEffect(() => {
    if (!hydrated || initialHomeLoadedRef.current) return;
    initialHomeLoadedRef.current = true;
    void refreshHomeRecommendations(false);
  }, [hydrated, refreshHomeRecommendations]);

  useEffect(() => {
    return () => {
      if (homeAutoRefillTimerRef.current) {
        window.clearTimeout(homeAutoRefillTimerRef.current);
      }
    };
  }, []);

  const selectionIds = useMemo(
    () => new Set(activeSelection.map((s) => s.movieId)),
    [activeSelection]
  );
  const savedIds = useMemo(() => new Set(state.savedMovies.map((m) => m.id)), [state.savedMovies]);

  const syncSettingsToCloud = useCallback(
    (patch: Record<string, unknown>) => {
      runCloudMutation('settings', 'user-settings', patch, () => updateCloudSettingsApi(patch));
    },
    [runCloudMutation]
  );

  const syncListToCloud = useCallback(
    (list: MovieList, sortOrder = 0) => {
      const payload = { ...list, sortOrder };
      runCloudMutation('upsert-list', list.id, payload, () => upsertCloudListApi(payload));
    },
    [runCloudMutation]
  );

  // ==================== INDEPENDENT MOVIE USER STATES ====================

  const getMovieUserState = useCallback(
    (movieId: string | null): MovieUserState | null => {
      if (!movieId) return null;
      return state.movieUserStates[movieId] ?? null;
    },
    [state.movieUserStates]
  );

  const updateMovieUserState = useCallback(
    (
      movie: MovieSummary,
      updater: (existing: MovieUserState, prevState: PersistedState) => MovieUserState,
      toastText?: string,
      toastTone: ToastMessage['tone'] = 'success',
      syncExtra?: { preserveRatingOnUnwatch?: boolean }
    ) => {
      const now = new Date().toISOString();
      let updatedRecord!: MovieUserState;

      setState((prev) => {
        const current: MovieUserState = prev.movieUserStates[movie.id] ?? {
          movieId: movie.id,
          watchStatus: 'none',
          liked: false,
          disliked: false,
          personalRating: null,
          notes: '',
          movieSnapshot: movie,
          watchedAt: null,
          updatedAt: now,
        };

        updatedRecord = updater(
          {
            ...current,
            movieSnapshot: movie.posterPath || !current.movieSnapshot ? movie : current.movieSnapshot,
            updatedAt: now,
          },
          prev
        );

        let nextNotes = prev.aiMemoryNotes;
        if (updatedRecord.personalRating !== null && updatedRecord.personalRating >= 9.0) {
          const genresText = movie.genres.slice(0, 2).map((g) => g.name).join(', ');
          const note =
            prev.language === 'uz'
              ? `"${movie.title}" (${genresText || 'film'}) ga ${updatedRecord.personalRating.toFixed(1)}/10 baho berdi`
              : `Rated "${movie.title}" (${genresText || 'film'}) ${updatedRecord.personalRating.toFixed(1)}/10`;
          if (!nextNotes.some((n) => n.toLowerCase().includes(movie.title.toLowerCase()))) {
            nextNotes = [note, ...nextNotes].slice(0, 25);
          }
        }

        const vhStatus: ViewingHistoryItem['status'] = updatedRecord.liked
          ? 'liked'
          : updatedRecord.disliked
          ? 'disliked'
          : updatedRecord.watchStatus === 'planned'
          ? 'planned'
          : 'watched';

        const filteredVh = prev.viewingHistory.filter((h) => h.movieId !== movie.id);
        const nextVhItem: ViewingHistoryItem = {
          movieId: movie.id,
          title: movie.title,
          posterPath: updatedRecord.movieSnapshot.posterPath,
          releaseYear: movie.releaseYear,
          status: vhStatus,
          watchedAt: updatedRecord.watchedAt || now,
          userRating: updatedRecord.personalRating,
          notes: updatedRecord.notes,
        };

        return {
          ...prev,
          movieUserStates: {
            ...prev.movieUserStates,
            [movie.id]: updatedRecord,
          },
          viewingHistory: [nextVhItem, ...filteredVh].slice(0, 150),
          aiMemoryNotes: nextNotes,
        };
      });

      queueMicrotask(() => {
        const payload = {
          ...updatedRecord,
          ...(syncExtra || {}),
        };
        runCloudMutation('movie-state', updatedRecord.movieId, payload, () =>
          upsertCloudMovieStateApi(payload)
        );
      });
      if (toastText) pushToast(toastText, toastTone);
    },
    [pushToast, runCloudMutation]
  );

  const setMovieWatchStatus = useCallback(
    (movie: MovieSummary, nextStatus: WatchStatus) => {
      const lang = stateRef.current.language;
      // Manual 'watched' mode is retired; Rating = Watched
      const normalizedStatus: WatchStatus = nextStatus === 'watched' ? 'planned' : nextStatus;

      const msg =
        normalizedStatus === 'planned'
          ? lang === 'uz'
            ? `"${movie.title}" rejaga qo'shildi`
            : `Added "${movie.title}" to Planned`
          : lang === 'uz'
          ? `"${movie.title}" rejadan olib tashlandi`
          : `Removed "${movie.title}" from Planned`;

      updateMovieUserState(
        movie,
        (cur) => ({
          ...cur,
          watchStatus:
            normalizedStatus === 'none' && typeof cur.personalRating === 'number'
              ? 'watched'
              : normalizedStatus,
          watchedAt:
            normalizedStatus === 'none' && typeof cur.personalRating !== 'number'
              ? null
              : cur.watchedAt,
        }),
        msg,
        normalizedStatus === 'none' ? 'info' : 'success'
      );
    },
    [updateMovieUserState]
  );

  const toggleMovieLiked = useCallback(
    (movie: MovieSummary) => {
      const existing = stateRef.current.movieUserStates[movie.id];
      const nextLiked = !existing?.liked;
      const lang = stateRef.current.language;
      updateMovieUserState(
        movie,
        (cur) => ({
          ...cur,
          liked: !cur.liked,
          disliked: false,
        }),
        nextLiked
          ? lang === 'uz'
            ? `"${movie.title}" yoqdi deb belgilandi`
            : `Liked "${movie.title}"`
          : undefined
      );
    },
    [updateMovieUserState]
  );

  const toggleMovieDisliked = useCallback(
    (movie: MovieSummary) => {
      const existing = stateRef.current.movieUserStates[movie.id];
      const nextDisliked = !existing?.disliked;
      const lang = stateRef.current.language;
      updateMovieUserState(
        movie,
        (cur) => ({
          ...cur,
          disliked: !cur.disliked,
          liked: false,
        }),
        nextDisliked
          ? lang === 'uz'
            ? `"${movie.title}" mos emas deb belgilandi`
            : `Marked "${movie.title}" as passed`
          : undefined,
        'info'
      );
      if (nextDisliked) {
        scheduleHomeRefillForMovie(movie.id);
      }
    },
    [scheduleHomeRefillForMovie, updateMovieUserState]
  );

  const setMovieDecimalRating = useCallback(
    (movie: MovieSummary, rating: number | null) => {
      const clamped = clampDecimalRating(rating);
      updateMovieUserState(
        movie,
        (cur, prevState) => {
          const inAnyList = prevState.lists.some((l) => l.items.some((i) => i.movieId === movie.id));
          return {
            ...cur,
            personalRating: clamped,
            watchStatus: clamped !== null ? 'watched' : inAnyList ? 'planned' : 'none',
            watchedAt: clamped !== null ? cur.watchedAt || new Date().toISOString() : null,
            liked:
              clamped !== null
                ? clamped >= 7.0
                  ? true
                  : clamped <= 4.0
                  ? false
                  : cur.liked
                : false,
            disliked:
              clamped !== null
                ? clamped <= 4.0
                  ? true
                  : clamped >= 7.0
                  ? false
                  : cur.disliked
                : false,
          };
        },
        undefined,
        'info'
      );
      if (clamped !== null) {
        scheduleHomeRefillForMovie(movie.id);
      }
    },
    [scheduleHomeRefillForMovie, updateMovieUserState]
  );

  // Compatibility wrapper
  const setMovieStarRating = useCallback(
    (movie: MovieSummary, rating: number | null) => {
      setMovieDecimalRating(movie, rating);
    },
    [setMovieDecimalRating]
  );

  // Compatibility wrapper
  const markViewingHistory = useCallback(
    (movie: MovieSummary, status: ViewingHistoryItem['status'], userRating?: number | null, notes = '') => {
      const lang = stateRef.current.language;
      updateMovieUserState(
        movie,
        (cur) => ({
          ...cur,
          watchStatus: status === 'planned' ? 'planned' : status === 'watched' ? 'watched' : cur.watchStatus,
          liked: status === 'liked' ? true : status === 'disliked' ? false : cur.liked,
          disliked: status === 'disliked' ? true : status === 'liked' ? false : cur.disliked,
          personalRating: userRating !== undefined ? clampDecimalRating(userRating) : cur.personalRating,
          notes: notes || cur.notes,
          watchedAt: status === 'watched' ? new Date().toISOString() : cur.watchedAt,
        }),
        lang === 'uz' ? `"${movie.title}" saqlandi` : `Saved "${movie.title}"`
      );
    },
    [updateMovieUserState]
  );

  const userRatingMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const [id, st] of Object.entries(state.movieUserStates)) {
      if (typeof st.personalRating === 'number') {
        map.set(id, st.personalRating);
      }
    }
    return map;
  }, [state.movieUserStates]);

  // ==================== WATCHLISTS & DUEL HUB ====================

  const setActiveList = useCallback(
    (listId: string) => {
      setState((prev) => {
        if (!prev.lists.some((l) => l.id === listId)) return prev;
        return {
          ...prev,
          activeListId: listId,
          selection: syncActiveSelection(prev.lists, listId),
        };
      });
      syncSettingsToCloud({ activeListId: listId });
    },
    [syncSettingsToCloud]
  );

  const createList = useCallback(
    (name: string, switchToNew = true, description = ''): string => {
      const trimmed =
        name.trim() ||
        (stateRef.current.language === 'uz'
          ? `Ro'yxat ${stateRef.current.lists.length + 1}`
          : `Watchlist ${stateRef.current.lists.length + 1}`);
      const newList = createMovieList(trimmed, undefined, [], description);
      let sortOrd = 0;
      setState((prev) => {
        sortOrd = prev.lists.length;
        const nextLists = [...prev.lists, newList];
        const nextActiveId = switchToNew ? newList.id : prev.activeListId;
        return {
          ...prev,
          lists: nextLists,
          activeListId: nextActiveId,
          selection: syncActiveSelection(nextLists, nextActiveId),
        };
      });
      syncListToCloud(newList, sortOrd);
      if (switchToNew) syncSettingsToCloud({ activeListId: newList.id });
      pushToast(
        stateRef.current.language === 'uz' ? `"${trimmed}" ro'yxati yaratildi` : `Created "${trimmed}"`,
        'success'
      );
      return newList.id;
    },
    [pushToast, syncListToCloud, syncSettingsToCloud]
  );

  const duplicateList = useCallback(
    (listId: string) => {
      const source = stateRef.current.lists.find((l) => l.id === listId);
      if (!source) return;
      const copyName = `${source.name} (${stateRef.current.language === 'uz' ? 'nusxa' : 'Copy'})`;
      const cloned = createMovieList(copyName, undefined, source.items.map((it, idx) => ({ ...it, position: idx })), source.description);
      let sortOrd = 0;
      setState((prev) => {
        sortOrd = prev.lists.length;
        const nextLists = [...prev.lists, cloned];
        return {
          ...prev,
          lists: nextLists,
          activeListId: cloned.id,
          selection: cloned.items,
        };
      });
      syncListToCloud(cloned, sortOrd);
      pushToast(
        stateRef.current.language === 'uz' ? `"${copyName}" yaratildi` : `Duplicated as "${copyName}"`,
        'success'
      );
    },
    [pushToast, syncListToCloud]
  );

  const renameList = useCallback(
    (listId: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      let updatedList: MovieList | undefined;
      let sortOrd = 0;
      setState((prev) => ({
        ...prev,
        lists: prev.lists.map((l, idx) => {
          if (l.id !== listId) return l;
          sortOrd = idx;
          updatedList = { ...l, name: trimmed, updatedAt: new Date().toISOString() };
          return updatedList;
        }),
      }));
      if (updatedList) syncListToCloud(updatedList, sortOrd);
      pushToast(
        stateRef.current.language === 'uz' ? `Ro'yxat nomi "${trimmed}" ga o'zgartirildi` : `Renamed to "${trimmed}"`,
        'success'
      );
    },
    [pushToast, syncListToCloud]
  );

  const executeDeleteList = useCallback(
    (listId: string) => {
      setState((prev) => {
        const remaining = prev.lists.filter((l) => l.id !== listId);
        const fallbackName = prev.language === 'uz' ? "Asosiy ro'yxat" : 'Main Watchlist';
        const nextLists = remaining.length > 0 ? remaining : [createMovieList(fallbackName)];
        const nextActiveId = nextLists.some((l) => l.id === prev.activeListId)
          ? prev.activeListId
          : nextLists[0].id;
        return {
          ...prev,
          lists: nextLists,
          activeListId: nextActiveId,
          selection: syncActiveSelection(nextLists, nextActiveId),
          activeDuelSession: prev.activeDuelSession?.listId === listId ? null : prev.activeDuelSession,
        };
      });
      runCloudMutation('delete-list', listId, { listId }, () => deleteCloudListApi(listId));
      pushToast(stateRef.current.language === 'uz' ? "Ro'yxat o'chirildi" : 'Watchlist deleted', 'info');
    },
    [pushToast, runCloudMutation]
  );

  const addToSelection = useCallback(
    (movie: MovieSummary, targetListId?: string) => {
      const cur = stateRef.current;
      const chosenListId = targetListId || cur.activeListId;
      const targetList = cur.lists.find((l) => l.id === chosenListId) ?? cur.lists[0];
      if (!targetList) return;

      if (targetList.items.some((item) => item.movieId === movie.id)) {
        pushToast(
          cur.language === 'uz'
            ? `"${movie.title}" allaqachon "${targetList.name}" ro'yxatida bor`
            : `"${movie.title}" is already in "${targetList.name}"`,
          'warning'
        );
        return;
      }

      let updatedList: MovieList | undefined;
      let sortOrd = 0;
      let autoPlannedState: MovieUserState | undefined;

      setState((prev) => {
        const nextLists = prev.lists.map((l, idx) => {
          if (l.id !== targetList.id) return l;
          if (l.items.some((item) => item.movieId === movie.id)) return l;
          sortOrd = idx;
          const nextItem: SelectionItem = {
            movieId: movie.id,
            movie,
            addedAt: new Date().toISOString(),
            swipeStatus: 'pending',
            position: l.items.length,
            isShortlisted: false,
          };
          updatedList = {
            ...l,
            items: [...l.items, nextItem],
            updatedAt: new Date().toISOString(),
          };
          return updatedList;
        });

        const existingState = prev.movieUserStates[movie.id];
        let nextMovieStates = prev.movieUserStates;
        if (!existingState || existingState.watchStatus === 'none') {
          const now = new Date().toISOString();
          autoPlannedState = {
            movieId: movie.id,
            watchStatus: 'planned',
            liked: existingState?.liked ?? false,
            disliked: existingState?.disliked ?? false,
            personalRating: existingState?.personalRating ?? null,
            notes: existingState?.notes ?? '',
            movieSnapshot: movie,
            watchedAt: existingState?.watchedAt ?? null,
            updatedAt: now,
          };
          nextMovieStates = {
            ...prev.movieUserStates,
            [movie.id]: autoPlannedState,
          };
        }

        return {
          ...prev,
          lists: nextLists,
          movieUserStates: nextMovieStates,
          selection: syncActiveSelection(nextLists, prev.activeListId),
        };
      });

      if (updatedList) syncListToCloud(updatedList, sortOrd);
      if (autoPlannedState) {
        const st = autoPlannedState;
        runCloudMutation('movie-state', st.movieId, st, () => upsertCloudMovieStateApi(st));
      }
      knownMovieMapRef.current.set(movie.id, movie);
      scheduleHomeRefillForMovie(movie.id);
      pushToast(
        cur.language === 'uz'
          ? `"${movie.title}" — "${targetList.name}" ga qo'shildi`
          : `Added "${movie.title}" to "${targetList.name}"`,
        'success'
      );

      // Background metadata enrichment
      const hasImdb = movie.ratings.some((r) => r.providerId === 'imdb_omdb' && r.isAvailable);
      const hasRt = movie.ratings.some((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable);
      const needsEnrich =
        movie.sourceProvider !== 'custom' &&
        (movie.runtime === null || !hasImdb || !hasRt || !movie.awards || !movie.overview);
      if (needsEnrich) {
        queryClient
          .fetchQuery({
            queryKey: queryKeys.movieDetail(movie.id, cur.language),
            queryFn: () =>
              fetchMovieDetailQueryFn(movie.id, cur.language, {
                title: movie.title,
                year: movie.releaseYear,
              }),
          })
          .then((full) => {
            const mergedSummary: MovieSummary = {
              ...movie,
              title: full.title || movie.title,
              runtime: full.runtime ?? movie.runtime,
              genres: full.genres.length > 0 ? full.genres : movie.genres,
              ratings: full.ratings.length > 0 ? full.ratings : movie.ratings,
              overview: full.overview || movie.overview,
              awards: full.awards || movie.awards || null,
              mediaType: full.mediaType || movie.mediaType || null,
              backdropPath: full.backdropPath || movie.backdropPath,
              posterPath: full.posterPath || movie.posterPath,
              imdbId: full.imdbId || movie.imdbId,
              directorName: full.director?.name || movie.directorName,
              castNames: full.cast.length > 0 ? full.cast.slice(0, 6).map((c) => c.name) : movie.castNames,
            };
            knownMovieMapRef.current.set(movie.id, mergedSummary);
            setState((prev) => {
              const nextLists = prev.lists.map((l) => ({
                ...l,
                items: l.items.map((s) => (s.movieId === movie.id ? { ...s, movie: mergedSummary } : s)),
              }));
              return {
                ...prev,
                lists: nextLists,
                selection: syncActiveSelection(nextLists, prev.activeListId),
              };
            });
          })
          .catch(() => {});
      }
    },
    [pushToast, scheduleHomeRefillForMovie, syncListToCloud]
  );

  // IMPORTANT: Removing a movie from a list NEVER deletes movieUserStates or ratings!
  const executeRemoveFromList = useCallback(
    (movieId: string, listId: string) => {
      let removedTitle = '';
      let clearedPlannedState: MovieUserState | undefined;
      setState((prev) => {
        const nextLists = prev.lists.map((l) => {
          if (l.id !== listId) return l;
          const found = l.items.find((i) => i.movieId === movieId);
          if (found) removedTitle = found.movie.title;
          const filtered = l.items
            .filter((item) => item.movieId !== movieId)
            .map((item, idx) => ({ ...item, position: idx }));
          return {
            ...l,
            items: filtered,
            rankedIds: l.rankedIds.filter((id) => id !== movieId),
            finalWinnerId: l.finalWinnerId === movieId ? null : l.finalWinnerId,
            updatedAt: new Date().toISOString(),
          };
        });

        const stillInAnyList = nextLists.some((l) => l.items.some((i) => i.movieId === movieId));
        const curState = prev.movieUserStates[movieId];
        let nextMovieStates = prev.movieUserStates;
        if (
          !stillInAnyList &&
          curState &&
          curState.watchStatus === 'planned' &&
          curState.personalRating === null
        ) {
          clearedPlannedState = {
            ...curState,
            watchStatus: 'none',
            updatedAt: new Date().toISOString(),
          };
          nextMovieStates = {
            ...prev.movieUserStates,
            [movieId]: clearedPlannedState,
          };
        }

        return {
          ...prev,
          lists: nextLists,
          movieUserStates: nextMovieStates,
          selection: syncActiveSelection(nextLists, prev.activeListId),
          swipeHistory: prev.swipeHistory.filter((h) => h.movieId !== movieId),
        };
      });
      runCloudMutation(
        'remove-list-item',
        `${listId}:${movieId}`,
        { listId, movieId },
        () => removeCloudListItemApi(listId, movieId)
      );
      if (clearedPlannedState) {
        const st = clearedPlannedState;
        runCloudMutation('movie-state', st.movieId, st, () => upsertCloudMovieStateApi(st));
      }
      if (removedTitle) {
        pushToast(
          stateRef.current.language === 'uz' ? `"${removedTitle}" ro'yxatdan olib tashlandi` : `Removed "${removedTitle}" from list`,
          'info'
        );
      }
    },
    [pushToast, runCloudMutation]
  );

  const togglePlannedMovie = useCallback(
    (movie: MovieSummary) => {
      const cur = stateRef.current;
      const targetList = cur.lists.find((l) => l.id === cur.activeListId) ?? cur.lists[0];
      if (!targetList) return;
      const existsInActive = targetList.items.some((item) => item.movieId === movie.id);
      if (existsInActive) {
        executeRemoveFromList(movie.id, targetList.id);
      } else {
        addToSelection(movie, targetList.id);
      }
    },
    [addToSelection, executeRemoveFromList]
  );

  const executeClearList = useCallback(
    (listId: string) => {
      let clearedList: MovieList | undefined;
      let sortOrd = 0;
      setState((prev) => {
        const nextLists = prev.lists.map((l, idx) => {
          if (l.id !== listId) return l;
          sortOrd = idx;
          clearedList = {
            ...l,
            items: [],
            rankedIds: [],
            finalWinnerId: null,
            updatedAt: new Date().toISOString(),
          };
          return clearedList;
        });
        return {
          ...prev,
          lists: nextLists,
          selection: syncActiveSelection(nextLists, prev.activeListId),
          swipeHistory: [],
        };
      });
      if (clearedList) syncListToCloud(clearedList, sortOrd);
      pushToast(stateRef.current.language === 'uz' ? "Ro'yxat tozalandi" : 'Watchlist cleared', 'info');
    },
    [pushToast, syncListToCloud]
  );

  const requestRemoveFromSelection = useCallback((movieId: string, listId?: string) => {
    const cur = stateRef.current;
    const targetList = cur.lists.find((l) => l.id === (listId || cur.activeListId)) ?? cur.lists[0];
    if (!targetList) return;
    const item = targetList.items.find((i) => i.movieId === movieId);
    if (!item) return;
    setPendingConfirm({
      type: 'remove-movie',
      movieId,
      movieTitle: item.movie.title,
      listId: targetList.id,
      listName: targetList.name,
    });
  }, []);

  const requestClearList = useCallback((listId?: string) => {
    const cur = stateRef.current;
    const targetList = cur.lists.find((l) => l.id === (listId || cur.activeListId)) ?? cur.lists[0];
    if (!targetList || targetList.items.length === 0) return;
    setPendingConfirm({
      type: 'clear-list',
      listId: targetList.id,
      listName: targetList.name,
      count: targetList.items.length,
    });
  }, []);

  const requestDeleteList = useCallback((listId: string) => {
    const targetList = stateRef.current.lists.find((l) => l.id === listId);
    if (!targetList) return;
    setPendingConfirm({
      type: 'delete-list',
      listId: targetList.id,
      listName: targetList.name,
      count: targetList.items.length,
    });
  }, []);

  const confirmPendingAction = useCallback(() => {
    if (!pendingConfirm) return;
    if (pendingConfirm.type === 'remove-movie') {
      executeRemoveFromList(pendingConfirm.movieId, pendingConfirm.listId);
    } else if (pendingConfirm.type === 'clear-list') {
      executeClearList(pendingConfirm.listId);
    } else if (pendingConfirm.type === 'delete-list') {
      executeDeleteList(pendingConfirm.listId);
    }
    setPendingConfirm(null);
  }, [executeClearList, executeDeleteList, executeRemoveFromList, pendingConfirm]);

  const cancelPendingAction = useCallback(() => setPendingConfirm(null), []);

  const reorderSelection = useCallback(
    (fromIndex: number, toIndex: number) => {
      let updatedList: MovieList | undefined;
      let sortOrd = 0;
      setState((prev) => {
        const idx = prev.lists.findIndex((l) => l.id === prev.activeListId);
        if (idx === -1) return prev;
        sortOrd = idx;
        const current = prev.lists[idx];
        if (fromIndex < 0 || toIndex < 0 || fromIndex >= current.items.length || toIndex >= current.items.length) {
          return prev;
        }
        const copy = [...current.items];
        const [moved] = copy.splice(fromIndex, 1);
        copy.splice(toIndex, 0, moved);
        const reorderedItems = copy.map((item, i) => ({ ...item, position: i }));
        const hasRanked = current.rankedIds.length > 0;
        const nextRanked = hasRanked
          ? reorderedItems.map((i) => i.movieId)
          : current.rankedIds;
        updatedList = {
          ...current,
          items: reorderedItems,
          rankedIds: nextRanked,
          finalWinnerId: nextRanked.length > 0 ? nextRanked[0] : current.finalWinnerId,
          updatedAt: new Date().toISOString(),
        };
        const nextLists = prev.lists.map((l) => (l.id === current.id ? updatedList! : l));
        return {
          ...prev,
          lists: nextLists,
          selection: syncActiveSelection(nextLists, prev.activeListId),
        };
      });
      if (updatedList) syncListToCloud(updatedList, sortOrd);
    },
    [syncListToCloud]
  );

  // ==================== DUEL SESSIONS & RANKINGS ====================

  const saveActiveDuelProgress = useCallback(
    (listId: string, duelState: DuelSessionState, status: 'active' | 'paused' = 'active') => {
      setState((prev) => ({
        ...prev,
        activeDuelSession: { listId, state: duelState },
      }));
      const list = stateRef.current.lists.find((l) => l.id === listId);
      const sessionPayload = {
        id: `duel-active-${listId}`,
        listId,
        listName: list?.name || 'Watchlist',
        status,
        state: duelState as unknown as Record<string, unknown>,
        rankedIds: duelState.rankedIds,
        winnerId: duelState.rankedIds[0] || null,
        winnerTitle: getKnownMovie(duelState.rankedIds[0] || null)?.title || null,
        totalPicksDone: duelState.totalPicksDone,
      };
      runCloudMutation('duel-session', sessionPayload.id, sessionPayload, () =>
        saveCloudDuelSessionApi(sessionPayload)
      );
    },
    [getKnownMovie, runCloudMutation]
  );

  const saveListRanking = useCallback(
    (rankedIds: string[], _winnerId: string | null, listId?: string, totalPicksDone = 0) => {
      const targetId = listId || stateRef.current.activeListId;
      const rankPos = new Map(rankedIds.map((id, idx) => [id, idx]));
      const authoritativeWinner = rankedIds[0] ?? null;
      const listName = stateRef.current.lists.find((l) => l.id === targetId)?.name || 'Watchlist';
      const winnerTitle = getKnownMovie(authoritativeWinner)?.title || null;
      const now = new Date().toISOString();
      const historyId = `duel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      const historyRecord: DuelHistoryRecord = {
        id: historyId,
        listId: targetId,
        listName,
        status: 'completed',
        rankedIds,
        winnerId: authoritativeWinner,
        winnerTitle,
        totalPicksDone,
        createdAt: now,
        updatedAt: now,
        completedAt: now,
      };

      let updatedList: MovieList | undefined;
      let sortOrd = 0;

      setState((prev) => {
        const nextLists = prev.lists.map((l, idx) => {
          if (l.id !== targetId) return l;
          sortOrd = idx;
          const sortedItems = [...l.items]
            .sort((a, b) => (rankPos.get(a.movieId) ?? 9999) - (rankPos.get(b.movieId) ?? 9999))
            .map((item, i) => ({
              ...item,
              position: i,
              swipeStatus: 'keep' as SwipeStatus,
              isShortlisted: i < 3,
            }));
          updatedList = {
            ...l,
            items: sortedItems,
            rankedIds,
            finalWinnerId: authoritativeWinner,
            updatedAt: now,
          };
          return updatedList;
        });

        return {
          ...prev,
          lists: nextLists,
          selection: syncActiveSelection(nextLists, prev.activeListId),
          duelHistory: [historyRecord, ...prev.duelHistory].slice(0, 50),
          activeDuelSession: prev.activeDuelSession?.listId === targetId ? null : prev.activeDuelSession,
        };
      });

      if (updatedList) syncListToCloud(updatedList, sortOrd);
      const completedPayload = {
        id: historyId,
        listId: targetId,
        listName,
        status: 'completed' as const,
        state: { rankedIds },
        rankedIds,
        winnerId: authoritativeWinner,
        winnerTitle,
        totalPicksDone,
        completedAt: now,
      };
      runCloudMutation('duel-session', historyId, completedPayload, () =>
        saveCloudDuelSessionApi(completedPayload)
      );
    },
    [getKnownMovie, runCloudMutation, syncListToCloud]
  );

  const reorderListRanking = useCallback(
    (listId: string, nextRankedIds: string[]) => {
      const rankPos = new Map(nextRankedIds.map((id, idx) => [id, idx]));
      const authoritativeWinner = nextRankedIds[0] ?? null;
      let updatedList: MovieList | undefined;
      let sortOrd = 0;

      setState((prev) => {
        const nextLists = prev.lists.map((l, idx) => {
          if (l.id !== listId) return l;
          sortOrd = idx;
          const sortedItems = [...l.items]
            .sort((a, b) => (rankPos.get(a.movieId) ?? 9999) - (rankPos.get(b.movieId) ?? 9999))
            .map((item, i) => ({
              ...item,
              position: i,
              isShortlisted: i < 3,
            }));
          updatedList = {
            ...l,
            items: sortedItems,
            rankedIds: nextRankedIds,
            finalWinnerId: authoritativeWinner,
            updatedAt: new Date().toISOString(),
          };
          return updatedList;
        });

        return {
          ...prev,
          lists: nextLists,
          selection: syncActiveSelection(nextLists, prev.activeListId),
        };
      });

      if (updatedList) syncListToCloud(updatedList, sortOrd);
    },
    [syncListToCloud]
  );

  const setFinalWinnerId = useCallback(
    (winnerId: string | null) => {
      let updatedList: MovieList | undefined;
      let sortOrd = 0;
      setState((prev) => {
        const nextLists = prev.lists.map((l, idx) => {
          if (l.id !== prev.activeListId) return l;
          sortOrd = idx;
          const baseOrder =
            l.rankedIds.length > 0 ? l.rankedIds : l.items.map((item) => item.movieId);
          const nextRanked = winnerId
            ? [winnerId, ...baseOrder.filter((id) => id !== winnerId)]
            : l.rankedIds;
          const rankPos = new Map(nextRanked.map((id, pos) => [id, pos]));
          const sortedItems = winnerId
            ? [...l.items]
                .sort((a, b) => (rankPos.get(a.movieId) ?? 9999) - (rankPos.get(b.movieId) ?? 9999))
                .map((item, pos) => ({ ...item, position: pos, isShortlisted: pos < 3 }))
            : l.items;
          updatedList = {
            ...l,
            items: sortedItems,
            rankedIds: nextRanked,
            finalWinnerId: nextRanked[0] ?? winnerId ?? null,
            updatedAt: new Date().toISOString(),
          };
          return updatedList;
        });
        return {
          ...prev,
          lists: nextLists,
          selection: syncActiveSelection(nextLists, prev.activeListId),
        };
      });
      if (updatedList) syncListToCloud(updatedList, sortOrd);
    },
    [syncListToCloud]
  );

  const recordDuelTasteChoice = useCallback(
    (winner: MovieSummary, loser: MovieSummary) => {
      const event: DuelTasteEvent = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        winnerId: winner.id,
        winnerTitle: winner.title,
        winnerGenres: winner.genres.map((g) => g.name),
        winnerYear: winner.releaseYear,
        loserId: loser.id,
        loserTitle: loser.title,
        loserGenres: loser.genres.map((g) => g.name),
        loserYear: loser.releaseYear,
        timestamp: new Date().toISOString(),
      };

      setState((prev) => {
        const nextEvents = [event, ...prev.duelTasteEvents].slice(0, 80);
        const winScore = new Map<string, number>();
        for (const ev of nextEvents) {
          for (const g of ev.winnerGenres) winScore.set(g, (winScore.get(g) || 0) + 1);
          for (const g of ev.loserGenres) winScore.set(g, (winScore.get(g) || 0) - 0.5);
        }
        const autoTopGenres = Array.from(winScore.entries())
          .filter(([, score]) => score >= 3)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([g]) => g);

        const mergedFavGenres = Array.from(new Set([...prev.preferences.favoriteGenres, ...autoTopGenres]));
        return {
          ...prev,
          duelTasteEvents: nextEvents,
          preferences:
            mergedFavGenres.length > prev.preferences.favoriteGenres.length
              ? { ...prev.preferences, favoriteGenres: mergedFavGenres }
              : prev.preferences,
        };
      });

      runCloudMutation('duel-taste', event.id, event, () => recordCloudDuelTasteApi(event));
    },
    [runCloudMutation]
  );

  const importSharedRankingList = useCallback(
    (snapshot: SharedRankingSnapshot): string => {
      const now = new Date().toISOString();
      const baseItems: SelectionItem[] = snapshot.items.map((movie, idx) => ({
        movieId: movie.id,
        movie,
        addedAt: now,
        swipeStatus: 'keep',
        position: idx,
        isShortlisted: idx < 3,
      }));
      const rankedIds = snapshot.items.map((m) => m.id);
      const created = createMovieList(
        snapshot.title,
        undefined,
        baseItems,
        snapshot.creatorName ? `Shared by ${snapshot.creatorName}` : ''
      );
      created.rankedIds = rankedIds;
      created.finalWinnerId = snapshot.winnerId || rankedIds[0] || null;

      let sortOrd = 0;
      setState((prev) => {
        sortOrd = prev.lists.length;
        const nextLists = [...prev.lists, created];
        return {
          ...prev,
          lists: nextLists,
          activeListId: created.id,
          selection: syncActiveSelection(nextLists, created.id),
        };
      });
      syncListToCloud(created, sortOrd);
      syncSettingsToCloud({ activeListId: created.id });
      rememberMovies(snapshot.items);
      pushToast(COPY[stateRef.current.language].sharedModal.savedToLists, 'success');
      return created.id;
    },
    [pushToast, rememberMovies, syncListToCloud, syncSettingsToCloud]
  );

  // ==================== ASSISTANT CONVERSATIONS & SSE STREAMING ====================

  const createAssistantConversation = useCallback(
    (title?: string, listId?: string | null): string => {
      const convId = `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const now = new Date().toISOString();
      const conv: AssistantConversation = {
        id: convId,
        title: title?.trim() || (stateRef.current.language === 'uz' ? 'Yangi suhbat' : 'New Chat'),
        listId: listId ?? stateRef.current.activeListId,
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      setState((prev) => ({
        ...prev,
        assistantConversations: [conv, ...prev.assistantConversations],
        activeConversationId: convId,
      }));
      if (authUser) {
        void upsertCloudConversationApi({ id: conv.id, title: conv.title, listId: conv.listId }).catch(() => {});
      }
      return convId;
    },
    [authUser]
  );

  const selectAssistantConversation = useCallback((convId: string) => {
    setState((prev) => ({
      ...prev,
      activeConversationId: convId,
    }));
  }, []);

  const renameAssistantConversation = useCallback(
    (convId: string, newTitle: string) => {
      const clean = newTitle.trim();
      if (!clean) return;
      setState((prev) => ({
        ...prev,
        assistantConversations: prev.assistantConversations.map((c) =>
          c.id === convId ? { ...c, title: clean, updatedAt: new Date().toISOString() } : c
        ),
      }));
      if (authUser) {
        void upsertCloudConversationApi({ id: convId, title: clean }).catch(() => {});
      }
    },
    [authUser]
  );

  const deleteAssistantConversation = useCallback(
    (convId: string) => {
      setState((prev) => {
        const remaining = prev.assistantConversations.filter((c) => c.id !== convId);
        const nextActive =
          prev.activeConversationId === convId ? remaining[0]?.id || null : prev.activeConversationId;
        return {
          ...prev,
          assistantConversations: remaining,
          activeConversationId: nextActive,
        };
      });
      if (authUser) {
        void deleteCloudConversationApi(convId).catch(() => {});
      }
    },
    [authUser]
  );

  const stopAssistantGeneration = useCallback(() => {
    assistantAbortRef.current?.abort();
    assistantAbortRef.current = null;
    setAssistantStreamingConvId(null);
  }, []);

  const sendAssistantMessage = useCallback(
    async (
      promptText: string,
      options?: {
        conversationId?: string | null;
        allowNewSuggestions?: boolean;
        listId?: string | null;
        regenerateFromMessageId?: string;
      }
    ) => {
      const cleanPrompt = promptText.trim();
      if (!cleanPrompt || assistantStreamingConvId) return;

      const cur = stateRef.current;
      let convId = options?.conversationId || cur.activeConversationId;
      let isFirstTurn = false;

      if (!convId || !cur.assistantConversations.some((c) => c.id === convId)) {
        isFirstTurn = true;
        convId = createAssistantConversation(cleanPrompt.slice(0, 46), options?.listId ?? cur.activeListId);
      } else {
        const existingConv = cur.assistantConversations.find((c) => c.id === convId);
        isFirstTurn = (existingConv?.messages.length || 0) === 0;
      }

      const now = new Date().toISOString();
      const userMsg: AssistantMessage = {
        id: `msg-u-${Date.now()}`,
        conversationId: convId,
        role: 'user',
        content: cleanPrompt,
        createdAt: now,
      };
      const assistantMsgId = `msg-a-${Date.now() + 1}`;
      const placeholderAssistantMsg: AssistantMessage = {
        id: assistantMsgId,
        conversationId: convId,
        role: 'assistant',
        content: '',
        createdAt: now,
        streaming: true,
      };

      const prevConv = stateRef.current.assistantConversations.find((c) => c.id === convId);
      let baseMessages = prevConv?.messages || [];
      if (options?.regenerateFromMessageId) {
        const targetIdx = baseMessages.findIndex((m) => m.id === options.regenerateFromMessageId);
        if (targetIdx !== -1) {
          baseMessages = baseMessages.slice(0, targetIdx);
        }
      }

      const messagesForApi: AiChatMessage[] = baseMessages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        createdAt: m.createdAt,
        recommendedMovieIds: m.recommendedMovieIds,
      }));

      setState((prev) => ({
        ...prev,
        activeConversationId: convId,
        assistantConversations: prev.assistantConversations.map((c) =>
          c.id === convId
            ? {
                ...c,
                messages: [...baseMessages, ...(options?.regenerateFromMessageId ? [] : [userMsg]), placeholderAssistantMsg],
                updatedAt: now,
              }
            : c
        ),
      }));

      if (authUser && !options?.regenerateFromMessageId) {
        void saveCloudMessageApi(userMsg).catch(() => {});
      }

      const targetList =
        cur.lists.find((l) => l.id === (options?.listId ?? cur.activeListId)) ?? cur.lists[0];
      const candidates = targetList?.items.map((i) => i.movie) || [];
      const shortlistedIds =
        targetList?.items.filter((i) => i.isShortlisted).map((i) => i.movieId) || [];

      const controller = new AbortController();
      assistantAbortRef.current = controller;
      // Results of a stream started before a sign-out / account switch are dropped.
      const streamGen = authGenRef.current;
      const streamStale = () => streamGen !== authGenRef.current;
      setAssistantStreamingConvId(convId);

      let accumulatedText = '';

      try {
        await streamAssistantChatApi(
          {
            message: cleanPrompt,
            history: messagesForApi,
            candidates,
            shortlistedIds,
            preferences: cur.preferences,
            allowNewSuggestions: options?.allowNewSuggestions ?? true,
            spoilerFree,
            lang: cur.language,
            viewingHistory: Object.values(cur.movieUserStates).slice(0, 25).map((st) => ({
              title: st.movieSnapshot.title,
              releaseYear: st.movieSnapshot.releaseYear,
              status: st.liked
                ? 'liked'
                : st.disliked
                ? 'disliked'
                : st.watchStatus === 'planned'
                ? 'planned'
                : 'watched',
              userRating: st.personalRating,
              notes: st.notes,
            })),
            rankedLists: cur.lists
              .filter((l) => l.rankedIds.length > 0 || l.finalWinnerId)
              .map((l) => ({
                listName: l.name,
                winnerTitle: getKnownMovie(l.finalWinnerId)?.title || null,
                rankedTitles: l.rankedIds
                  .map((id) => getKnownMovie(id)?.title)
                  .filter((t): t is string => Boolean(t))
                  .slice(0, 12),
              })),
            duelTasteEvents: cur.duelTasteEvents,
            memoryNotes: cur.aiMemoryNotes,
            activeListName: targetList?.name,
            generateTitle: isFirstTurn,
          },
          {
            signal: controller.signal,
            onToken: (delta) => {
              if (streamStale()) return;
              accumulatedText += delta;
              setState((prev) => ({
                ...prev,
                assistantConversations: prev.assistantConversations.map((c) =>
                  c.id === convId
                    ? {
                        ...c,
                        messages: c.messages.map((m) =>
                          m.id === assistantMsgId ? { ...m, content: accumulatedText, streaming: true } : m
                        ),
                      }
                    : c
                ),
              }));
            },
            onDone: (res) => {
              if (streamStale()) return;
              const finalContent = res.reply || accumulatedText;
              const finalMsg: AssistantMessage = {
                id: assistantMsgId,
                conversationId: convId!,
                role: 'assistant',
                content: finalContent,
                recommendedMovieIds: res.recommendedMovieIds,
                modelUsed: res.modelUsed,
                createdAt: new Date().toISOString(),
                streaming: false,
              };

              setState((prev) => {
                let nextNotes = prev.aiMemoryNotes;
                if (res.learnedMemoryNote && !nextNotes.includes(res.learnedMemoryNote)) {
                  nextNotes = [res.learnedMemoryNote, ...nextNotes].slice(0, 25);
                }
                return {
                  ...prev,
                  aiMemoryNotes: nextNotes,
                  assistantConversations: prev.assistantConversations.map((c) =>
                    c.id === convId
                      ? {
                          ...c,
                          title: res.title || c.title,
                          updatedAt: new Date().toISOString(),
                          messages: c.messages.map((m) => (m.id === assistantMsgId ? finalMsg : m)),
                        }
                      : c
                  ),
                };
              });

              if (authUser) {
                if (res.title) {
                  void upsertCloudConversationApi({ id: convId!, title: res.title }).catch(() => {});
                }
                void saveCloudMessageApi(finalMsg).catch(() => {});
              }
            },
            onError: (errMsg) => {
              if (streamStale()) return;
              setState((prev) => ({
                ...prev,
                assistantConversations: prev.assistantConversations.map((c) =>
                  c.id === convId
                    ? {
                        ...c,
                        messages: c.messages.map((m) =>
                          m.id === assistantMsgId
                            ? {
                                ...m,
                                content: accumulatedText || errMsg,
                                streaming: false,
                                error: true,
                              }
                            : m
                        ),
                      }
                    : c
                ),
              }));
            },
          }
        );
      } catch (err) {
        if (streamStale()) return;
        const isAbort = err instanceof Error && err.name === 'AbortError';
        const fallbackErr = isAbort
          ? accumulatedText || (cur.language === 'uz' ? "To'xtatildi." : 'Generation stopped.')
          : err instanceof Error
          ? err.message
          : 'Failed to generate reply.';
        setState((prev) => ({
          ...prev,
          assistantConversations: prev.assistantConversations.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === assistantMsgId
                      ? {
                          ...m,
                          content: fallbackErr,
                          streaming: false,
                          error: !isAbort,
                        }
                      : m
                  ),
                }
              : c
          ),
        }));
      } finally {
        assistantAbortRef.current = null;
        setAssistantStreamingConvId(null);
      }
    },
    [assistantStreamingConvId, authUser, createAssistantConversation, getKnownMovie, spoilerFree]
  );

  // ==================== PROFILE, THEME, SETTINGS & BACKUP ====================

  const updateProfileFields = useCallback(
    async (patch: Partial<Pick<UserProfile, 'username' | 'firstName' | 'lastName' | 'avatarUrl' | 'bio'>>) => {
      if (authUser) {
        const uid = authUser.uid;
        const updated = await updateCloudProfileApi(patch);
        // Ignore the answer if the account changed while the request was in flight.
        if (authUserRef.current?.uid !== uid || (updated.uid && updated.uid !== uid)) return updated;
        setState((prev) => ({
          ...prev,
          userProfile: updated,
        }));
        pushToast(
          stateRef.current.language === 'uz' ? 'Profil saqlandi' : 'Profile updated',
          'success'
        );
        return updated;
      }

      let localUpdated!: UserProfile;
      setState((prev) => {
        localUpdated = {
          ...prev.userProfile,
          ...patch,
        };
        return {
          ...prev,
          userProfile: localUpdated,
        };
      });
      pushToast(
        stateRef.current.language === 'uz' ? 'Profil saqlandi' : 'Profile saved locally',
        'success'
      );
      return localUpdated;
    },
    [authUser, pushToast]
  );

  const setTheme = useCallback(
    (theme: ThemeMode) => {
      setState((prev) => ({ ...prev, theme }));
      applyThemeToDocument(theme);
      syncSettingsToCloud({ theme });
    },
    [syncSettingsToCloud]
  );

  const setLanguage = useCallback(
    async (targetLang: 'en' | 'uz') => {
      const cur = stateRef.current;
      if (cur.language === targetLang) return;

      // Switch the interface at once; localized content follows in the background.
      setState((prev) => {
        const onlyWelcome = prev.aiChatHistory.length === 1 && prev.aiChatHistory[0]?.id === 'welcome';
        return {
          ...prev,
          language: targetLang,
          aiChatHistory: onlyWelcome ? [getWelcomeAiMessage(targetLang)] : prev.aiChatHistory,
        };
      });
      if (typeof document !== 'undefined') {
        document.documentElement.lang = targetLang;
      }
      syncSettingsToCloud({ language: targetLang });

      setLanguageSwitching(true);
      try {
        const detailPromise =
          detailMovieId && !detailMovieId.startsWith('custom:')
            ? queryClient.prefetchQuery({
                queryKey: queryKeys.movieDetail(detailMovieId, targetLang),
                queryFn: () => {
                  const known = getKnownMovie(detailMovieId);
                  return fetchMovieDetailQueryFn(detailMovieId, targetLang, {
                    title: known?.title,
                    year: known?.releaseYear,
                  });
                },
              })
            : Promise.resolve();
        const [localizedRecs] = await Promise.all([
          refreshHomeRecommendations(false, targetLang, { commit: false }),
          detailPromise,
        ]);
        // Ignore a late answer if the user switched back meanwhile.
        if (stateRef.current.language === targetLang && localizedRecs && localizedRecs.length > 0) {
          setHomeRecommendations(localizedRecs);
          setHomeHasMore(localizedRecs.length >= 6);
        }
      } catch {
        pushToast(COPY[targetLang].langToggle.switchFailed, 'warning');
      } finally {
        setLanguageSwitching(false);
      }
    },
    [detailMovieId, getKnownMovie, pushToast, refreshHomeRecommendations, syncSettingsToCloud]
  );

  const setReduceMotion = useCallback(
    (reduceMotion: 'system' | 'on' | 'off') => {
      setState((prev) => ({ ...prev, reduceMotion }));
      syncSettingsToCloud({ reduceMotion });
    },
    [syncSettingsToCloud]
  );

  const updatePreferences = useCallback(
    (updater: (prev: UserPreferences) => UserPreferences) => {
      let nextPref!: UserPreferences;
      setState((prev) => {
        nextPref = updater(prev.preferences);
        return { ...prev, preferences: nextPref };
      });
      queueMicrotask(() => {
        syncSettingsToCloud({ preferences: nextPref });
        scheduleHomeRefillForMovie();
      });
    },
    [scheduleHomeRefillForMovie, syncSettingsToCloud]
  );

  const updateWeights = useCallback(
    (next: ScoringWeights) => {
      setState((prev) => ({ ...prev, weights: next }));
      syncSettingsToCloud({ weights: next });
    },
    [syncSettingsToCloud]
  );

  const addSearchHistory = useCallback(
    (query: string) => {
      const clean = query.trim();
      if (!clean) return;
      let nextArr: string[] = [];
      setState((prev) => {
        nextArr = [clean, ...prev.recentSearches.filter((q) => q.toLowerCase() !== clean.toLowerCase())].slice(0, 10);
        return { ...prev, recentSearches: nextArr };
      });
      queueMicrotask(() => syncSettingsToCloud({ recentSearches: nextArr }));
    },
    [syncSettingsToCloud]
  );

  const clearSearchHistory = useCallback(() => {
    setState((prev) => ({ ...prev, recentSearches: [] }));
    syncSettingsToCloud({ recentSearches: [] });
  }, [syncSettingsToCloud]);

  const toggleSavedMovie = useCallback(
    (movie: MovieSummary) => {
      let added = false;
      let nextSaved: MovieSummary[] = [];
      setState((prev) => {
        const exists = prev.savedMovies.some((m) => m.id === movie.id);
        if (exists) {
          nextSaved = prev.savedMovies.filter((m) => m.id !== movie.id);
        } else {
          added = true;
          nextSaved = [movie, ...prev.savedMovies];
        }
        return { ...prev, savedMovies: nextSaved };
      });
      queueMicrotask(() => syncSettingsToCloud({ savedMovies: nextSaved }));
      pushToast(
        added
          ? stateRef.current.language === 'uz'
            ? `"${movie.title}" saqlandi`
            : `Bookmarked "${movie.title}"`
          : stateRef.current.language === 'uz'
          ? `"${movie.title}" saqlanganlardan olindi`
          : `Removed "${movie.title}" from bookmarks`,
        added ? 'success' : 'info'
      );
    },
    [pushToast, syncSettingsToCloud]
  );

  const addAiMemoryNote = useCallback(
    (note: string) => {
      const clean = note.trim();
      if (!clean) return;
      let nextNotes: string[] = [];
      setState((prev) => {
        if (prev.aiMemoryNotes.some((n) => n.toLowerCase() === clean.toLowerCase())) {
          nextNotes = prev.aiMemoryNotes;
          return prev;
        }
        nextNotes = [clean, ...prev.aiMemoryNotes].slice(0, 25);
        return { ...prev, aiMemoryNotes: nextNotes };
      });
      queueMicrotask(() => syncSettingsToCloud({ aiMemoryNotes: nextNotes }));
    },
    [syncSettingsToCloud]
  );

  const removeAiMemoryNote = useCallback(
    (index: number) => {
      let nextNotes: string[] = [];
      setState((prev) => {
        nextNotes = prev.aiMemoryNotes.filter((_, i) => i !== index);
        return { ...prev, aiMemoryNotes: nextNotes };
      });
      queueMicrotask(() => syncSettingsToCloud({ aiMemoryNotes: nextNotes }));
    },
    [syncSettingsToCloud]
  );

  const recordSwipe = useCallback((movieId: string, newStatus: Exclude<SwipeStatus, 'pending'>) => {
    setState((prev) => {
      const current = prev.lists.find((l) => l.id === prev.activeListId);
      if (!current) return prev;
      const target = current.items.find((s) => s.movieId === movieId);
      if (!target) return prev;
      const action: SwipeActionRecord = {
        movieId,
        previousStatus: target.swipeStatus,
        newStatus,
        timestamp: new Date().toISOString(),
      };
      const nextLists = prev.lists.map((l) =>
        l.id === current.id
          ? {
              ...l,
              items: l.items.map((s) =>
                s.movieId === movieId
                  ? { ...s, swipeStatus: newStatus, isShortlisted: newStatus === 'keep' }
                  : s
              ),
              updatedAt: new Date().toISOString(),
            }
          : l
      );
      return {
        ...prev,
        lists: nextLists,
        selection: syncActiveSelection(nextLists, prev.activeListId),
        swipeHistory: [...prev.swipeHistory, action],
      };
    });
  }, []);

  const undoLastSwipe = useCallback(() => {
    setState((prev) => {
      if (prev.swipeHistory.length === 0) return prev;
      const last = prev.swipeHistory[prev.swipeHistory.length - 1];
      const nextLists = prev.lists.map((l) =>
        l.id === prev.activeListId
          ? {
              ...l,
              items: l.items.map((s) =>
                s.movieId === last.movieId
                  ? {
                      ...s,
                      swipeStatus: last.previousStatus,
                      isShortlisted: last.previousStatus === 'keep',
                    }
                  : s
              ),
            }
          : l
      );
      return {
        ...prev,
        lists: nextLists,
        selection: syncActiveSelection(nextLists, prev.activeListId),
        swipeHistory: prev.swipeHistory.slice(0, -1),
      };
    });
  }, []);

  const resetSwipeSession = useCallback(() => {
    setState((prev) => {
      const nextLists = prev.lists.map((l) =>
        l.id === prev.activeListId
          ? {
              ...l,
              items: l.items.map((s) => ({
                ...s,
                swipeStatus: 'pending' as SwipeStatus,
                isShortlisted: false,
              })),
              rankedIds: [],
              finalWinnerId: null,
              updatedAt: new Date().toISOString(),
            }
          : l
      );
      return {
        ...prev,
        lists: nextLists,
        selection: syncActiveSelection(nextLists, prev.activeListId),
        swipeHistory: [],
        activeDuelSession: prev.activeDuelSession?.listId === prev.activeListId ? null : prev.activeDuelSession,
      };
    });
    setSessionPaused(false);
  }, []);

  const enrichActiveListMovies = useCallback(
    (forceRelocalize = false, langOverride?: 'en' | 'uz') => {
      const targetLang = langOverride || stateRef.current.language;
      const candidates = activeSelection
        .map((s) => s.movie)
        .filter((m) => {
          if (m.sourceProvider === 'custom') return false;
          if (forceRelocalize) return true;
          const hasImdb = m.ratings.some((r) => r.providerId === 'imdb_omdb' && r.isAvailable);
          const hasRt = m.ratings.some((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable);
          return !hasImdb || !hasRt || !m.awards || m.runtime === null || !m.overview;
        });

      if (candidates.length === 0) return;

      Promise.allSettled(
        candidates.slice(0, 12).map(async (movie) => {
          const full = await queryClient.fetchQuery({
            queryKey: queryKeys.movieDetail(movie.id, targetLang),
            queryFn: () =>
              fetchMovieDetailQueryFn(
                movie.id,
                targetLang,
                { title: movie.title, year: movie.releaseYear }
              ),
          });
          const mergedSummary: MovieSummary = {
            ...movie,
            title: full.title || movie.title,
            runtime: full.runtime ?? movie.runtime,
            genres: full.genres.length > 0 ? full.genres : movie.genres,
            ratings: full.ratings.length > 0 ? full.ratings : movie.ratings,
            overview: full.overview || movie.overview,
            awards: full.awards || movie.awards || null,
            mediaType: full.mediaType || movie.mediaType || null,
            backdropPath: full.backdropPath || movie.backdropPath,
            posterPath: full.posterPath || movie.posterPath,
            imdbId: full.imdbId || movie.imdbId,
            directorName: full.director?.name || movie.directorName,
            castNames: full.cast.length > 0 ? full.cast.slice(0, 6).map((c) => c.name) : movie.castNames,
          };
          knownMovieMapRef.current.set(movie.id, mergedSummary);
          return mergedSummary;
        })
      ).then((results) => {
        const updatedMap = new Map<string, MovieSummary>();
        for (const r of results) {
          if (r.status === 'fulfilled') updatedMap.set(r.value.id, r.value);
        }
        if (updatedMap.size === 0) return;
        setState((prev) => {
          const nextLists = prev.lists.map((l) => ({
            ...l,
            items: l.items.map((item) => {
              const up = updatedMap.get(item.movieId);
              return up ? { ...item, movie: up } : item;
            }),
          }));
          return {
            ...prev,
            lists: nextLists,
            selection: syncActiveSelection(nextLists, prev.activeListId),
          };
        });
      });
    },
    [activeSelection]
  );

  const importBackupState = useCallback(
    async (imported: PersistedState) => {
      setState(imported);
      applyThemeToDocument(imported.theme);
      await savePersistedState(imported);
      if (authUser) {
        try {
          await importCloudBackupApi(imported, 'replace');
        } catch {
          // ignore
        }
      }
      pushToast(
        imported.language === 'uz' ? "Zaxira muvaffaqiyatli tiklandi!" : 'Backup restored successfully!',
        'success'
      );
    },
    [authUser, pushToast]
  );

  const resetAllStorage = useCallback(async () => {
    await clearPersistedState();
    setState(DEFAULT_PERSISTED_STATE);
    applyThemeToDocument(DEFAULT_PERSISTED_STATE.theme);
    pushToast('Local data reset to defaults', 'info');
  }, [pushToast]);

  const setDuelMode = useCallback((mode: DuelMode) => {
    setState((prev) => ({ ...prev, duelMode: mode }));
  }, []);

  const startDecisionSession = useCallback(
    (listId?: string, options?: { fresh?: boolean; mode?: DuelMode }) => {
      const target = listId
        ? stateRef.current.lists.find((l) => l.id === listId)
        : stateRef.current.lists.find((l) => l.id === stateRef.current.activeListId);

      if (listId && target) setActiveList(target.id);
      const items = target?.items || [];
      const chosenMode = options?.mode || stateRef.current.duelMode || 'full_ranking';

      if (options?.mode) {
        setState((prev) => ({ ...prev, duelMode: options.mode! }));
      }

      if (items.length === 0) {
        pushToast(
          stateRef.current.language === 'uz'
            ? `Avval "${target?.name || "Ro'yxat"}" ga kamida bitta film qo'shing`
            : `Add at least one title to "${target?.name || 'Watchlist'}" first`,
          'warning'
        );
        setActiveView('search');
        return;
      }
      if (items.length === 1) {
        saveListRanking([items[0].movieId], items[0].movieId, target?.id, 0);
        setActiveView('duel');
        setDuelStage('final');
        return;
      }

      const activeSess = stateRef.current.activeDuelSession;
      const modeMismatch =
        activeSess &&
        target &&
        activeSess.listId === target.id &&
        (activeSess.state.mode || 'full_ranking') !== chosenMode;

      if (options?.fresh || modeMismatch) {
        setState((prev) => ({
          ...prev,
          duelMode: chosenMode,
          activeDuelSession:
            prev.activeDuelSession?.listId === target?.id ? null : prev.activeDuelSession,
        }));
      }

      enrichActiveListMovies(false);
      setSessionPaused(false);
      setActiveView('duel');
      setDuelStage('swipe');
    },
    [enrichActiveListMovies, pushToast, saveListRanking, setActiveList]
  );

  const allListsMovies = useMemo(() => {
    const map = new Map<string, MovieSummary>();
    for (const l of state.lists) {
      for (const item of l.items) {
        map.set(item.movieId, item.movie);
      }
    }
    return Array.from(map.values());
  }, [state.lists]);

  return {
    hydrated,
    state,
    theme: state.theme,
    setTheme,
    language: state.language,
    setLanguage,
    languageSwitching,
    spoilerFree,
    setSpoilerFree,
    lists: state.lists,
    activeList,
    activeSelection,
    allListsMovies,
    movieUserStates: state.movieUserStates,
    getMovieUserState,
    setMovieWatchStatus,
    toggleMovieLiked,
    toggleMovieDisliked,
    setMovieDecimalRating,
    setMovieStarRating,
    markViewingHistory,
    userRatingMap,
    duelHistory: state.duelHistory,
    duelMode: state.duelMode,
    setDuelMode,
    activeDuelSession: state.activeDuelSession,
    saveActiveDuelProgress,
    activeView,
    setActiveView: navigateView,
    duelStage,
    setDuelStage,
    detailMovieId,
    setDetailMovieId,
    health,
    refreshHealth,
    homeRecommendations,
    homeRecsLoading,
    homeRecsLoadingMore,
    homeHasMore,
    refreshHomeRecommendations,
    loadMoreHomeRecommendations,
    toasts,
    pushToast,
    authUser,
    authReady,
    cloudSyncing,
    signInWithGoogleAccount,
    signOutAccount,
    updateProfileFields,
    selectionIds,
    savedIds,
    sessionPaused,
    setSessionPaused,
    finalWinnerId,
    setFinalWinnerId,
    pendingConfirm,
    confirmPendingAction,
    cancelPendingAction,
    setActiveList,
    createList,
    duplicateList,
    renameList,
    requestDeleteList,
    addToSelection,
    removeFromSelection: requestRemoveFromSelection,
    togglePlannedMovie,
    clearSelection: requestClearList,
    reorderSelection,
    reorderListRanking,
    saveListRanking,
    recordSwipe,
    undoLastSwipe,
    resetSwipeSession,
    toggleSavedMovie,
    addSearchHistory,
    clearSearchHistory,
    updatePreferences,
    updateWeights,
    setReduceMotion,
    assistantConversations: state.assistantConversations,
    activeConversationId: state.activeConversationId,
    assistantStreamingConvId,
    createAssistantConversation,
    selectAssistantConversation,
    renameAssistantConversation,
    deleteAssistantConversation,
    sendAssistantMessage,
    stopAssistantGeneration,
    addAiMemoryNote,
    removeAiMemoryNote,
    recordDuelTasteChoice,
    importSharedRankingList,
    enrichActiveListMovies,
    importBackupState,
    resetAllStorage,
    startDecisionSession,
    rememberMovies,
    getKnownMovie,
  };
}
