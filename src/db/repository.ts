import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { db } from './index.ts';
import {
  assistantConversations,
  assistantMessages,
  customListItems,
  customLists,
  duelSessions,
  duelTasteEvents,
  enrichmentCache,
  localizedMovieCache,
  movieUserStates,
  sharedLists,
  users,
} from './schema.ts';
import type {
  AssistantConversation,
  AssistantMessage,
  DuelHistoryRecord,
  DuelTasteEvent,
  Genre,
  Movie,
  MovieBatchEnrichmentPatch,
  MovieBoxOfficeBreakdown,
  MovieList,
  MovieSummary,
  MovieUserState,
  PersonProfileDetail,
  Rating,
  ScoringWeights,
  SelectionItem,
  SharedRankingSnapshot,
  ThemeMode,
  UserPreferences,
  UserProfile,
  WatchStatus,
} from '../types/movie.ts';

export class ConflictError extends Error {
  status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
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

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  genrePreference: 20,
  moodMatch: 20,
  atmosphereAndPacing: 15,
  runtimeSuitability: 10,
  verifiedRatingQuality: 15,
  castAndDirector: 10,
  historyPreference: 10,
};

export function clampDecimalRating(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const clamped = Math.max(0, Math.min(10, value));
  return Math.round(clamped * 10) / 10;
}

function splitDisplayName(name?: string | null): { firstName: string; lastName: string } {
  const clean = (name || '').trim();
  if (!clean) return { firstName: '', lastName: '' };
  const parts = clean.split(/\s+/);
  return {
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' '),
  };
}

const userRecordMemo = new Map<string, { row: typeof users.$inferSelect; until: number }>();

export async function ensureUserRecord(decoded: DecodedIdToken) {
  try {
    const email = decoded.email || `${decoded.uid}@cinepick.local`;
    const { firstName, lastName } = splitDisplayName(decoded.name);
    const avatarUrl = typeof decoded.picture === 'string' ? decoded.picture : '';

    const memo = userRecordMemo.get(decoded.uid);
    if (memo && memo.until > Date.now() && memo.row.email === email) return memo.row;

    const [existing] = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);
    // Write only when something actually changed (this runs on every authenticated request).
    if (
      existing &&
      existing.email === email &&
      (existing.firstName || !firstName) &&
      (existing.lastName || !lastName) &&
      (existing.avatarUrl || !avatarUrl)
    ) {
      userRecordMemo.set(decoded.uid, { row: existing, until: Date.now() + 5 * 60_000 });
      return existing;
    }
    if (existing) {
      const [updated] = await db
        .update(users)
        .set({
          email,
          firstName: existing.firstName || firstName,
          lastName: existing.lastName || lastName,
          avatarUrl: existing.avatarUrl || avatarUrl,
          updatedAt: new Date(),
        })
        .where(eq(users.id, existing.id))
        .returning();
      return updated;
    }

    const baseHandle = (email.split('@')[0] || `user_${decoded.uid.slice(0, 6)}`)
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '')
      .slice(0, 18);

    const [created] = await db
      .insert(users)
      .values({
        uid: decoded.uid,
        email,
        username: `${baseHandle || 'cinephile'}_${decoded.uid.slice(0, 4).toLowerCase()}`,
        firstName,
        lastName,
        avatarUrl,
        bio: '',
        language: 'en',
        theme: 'dark',
        region: 'UZ',
        reduceMotion: 'system',
        activeListId: 'default-list',
        preferencesJson: DEFAULT_USER_PREFERENCES,
        weightsJson: DEFAULT_SCORING_WEIGHTS,
        memoryNotesJson: [],
        recentSearchesJson: [],
        savedMoviesJson: [],
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, updatedAt: new Date() },
      })
      .returning();

    await db
      .insert(customLists)
      .values({
        id: `default-${created.id}`,
        userId: created.id,
        name: 'Main Watchlist',
        description: '',
        sortOrder: 0,
        rankedIdsJson: [],
        finalWinnerId: null,
      })
      .onConflictDoNothing();

    await db
      .update(users)
      .set({ activeListId: `default-${created.id}` })
      .where(eq(users.id, created.id));

    return { ...created, activeListId: `default-${created.id}` };
  } catch (error) {
    throw new Error('Failed to ensure user record.', { cause: error });
  }
}

export interface UserBootstrapPayload {
  profile: UserProfile;
  language: 'en' | 'uz';
  theme: ThemeMode;
  region: string;
  reduceMotion: 'system' | 'on' | 'off';
  activeListId: string;
  lists: MovieList[];
  movieUserStates: Record<string, MovieUserState>;
  duelHistory: DuelHistoryRecord[];
  activeDuelState: { listId: string; state: Record<string, unknown> } | null;
  duelTasteEvents: DuelTasteEvent[];
  assistantConversations: AssistantConversation[];
  preferences: UserPreferences;
  weights: ScoringWeights;
  aiMemoryNotes: string[];
  recentSearches: string[];
  savedMovies: MovieSummary[];
}

export async function getUserBootstrap(userId: number): Promise<UserBootstrapPayload> {
  try {
    const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!userRow) throw new Error('User not found.');

    const [listRows, itemRows, stateRows, duelRows, tasteRows, convRows, msgRows] = await Promise.all([
      db.select().from(customLists).where(eq(customLists.userId, userId)).orderBy(asc(customLists.sortOrder), asc(customLists.createdAt)),
      db.select().from(customListItems).where(eq(customListItems.userId, userId)).orderBy(asc(customListItems.position), asc(customListItems.addedAt)),
      db.select().from(movieUserStates).where(eq(movieUserStates.userId, userId)).orderBy(desc(movieUserStates.updatedAt)),
      db.select().from(duelSessions).where(eq(duelSessions.userId, userId)).orderBy(desc(duelSessions.updatedAt)).limit(50),
      db.select().from(duelTasteEvents).where(eq(duelTasteEvents.userId, userId)).orderBy(desc(duelTasteEvents.createdAt)).limit(80),
      db.select().from(assistantConversations).where(eq(assistantConversations.userId, userId)).orderBy(desc(assistantConversations.updatedAt)),
      db.select().from(assistantMessages).where(eq(assistantMessages.userId, userId)).orderBy(asc(assistantMessages.createdAt)),
    ]);

    let ensureLists = listRows;
    if (ensureLists.length === 0) {
      const defId = `default-${userId}`;
      const [created] = await db
        .insert(customLists)
        .values({
          id: defId,
          userId,
          name: 'Main Watchlist',
          description: '',
          sortOrder: 0,
          rankedIdsJson: [],
          finalWinnerId: null,
        })
        .onConflictDoNothing()
        .returning();
      if (created) ensureLists = [created];
    }

    const itemsByList = new Map<string, SelectionItem[]>();
    for (const row of itemRows) {
      const arr = itemsByList.get(row.listId) || [];
      arr.push({
        movieId: row.movieId,
        movie: row.movieSnapshotJson,
        addedAt: row.addedAt.toISOString(),
        swipeStatus: (row.swipeStatus as SelectionItem['swipeStatus']) || 'pending',
        position: row.position,
        isShortlisted: row.isShortlisted,
      });
      itemsByList.set(row.listId, arr);
    }

    const lists: MovieList[] = ensureLists.map((l) => ({
      id: l.id,
      name: l.name,
      description: l.description || '',
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
      items: itemsByList.get(l.id) || [],
      rankedIds: l.rankedIdsJson || [],
      finalWinnerId: l.finalWinnerId || null,
    }));

    const activeListId = lists.some((l) => l.id === userRow.activeListId)
      ? userRow.activeListId
      : lists[0]?.id || 'default-list';

    const stateMap: Record<string, MovieUserState> = {};
    for (const s of stateRows) {
      stateMap[s.movieId] = {
        movieId: s.movieId,
        watchStatus: (s.watchStatus as WatchStatus) || 'none',
        liked: Boolean(s.liked),
        disliked: Boolean(s.disliked),
        personalRating: clampDecimalRating(s.personalRating),
        notes: s.notes || '',
        movieSnapshot: s.movieSnapshotJson,
        watchedAt: s.watchedAt ? s.watchedAt.toISOString() : null,
        updatedAt: s.updatedAt.toISOString(),
      };
    }

    const duelHistory: DuelHistoryRecord[] = duelRows.map((d) => ({
      id: d.id,
      listId: d.listId,
      listName: d.listName,
      status: (d.status as DuelHistoryRecord['status']) || 'completed',
      rankedIds: d.rankedIdsJson || [],
      winnerId: d.winnerId || null,
      winnerTitle: d.winnerTitle || null,
      totalPicksDone: d.totalPicksDone,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
      completedAt: d.completedAt ? d.completedAt.toISOString() : null,
    }));

    const activeSessionRow = duelRows.find((d) => d.status === 'active' || d.status === 'paused');
    const activeDuelState = activeSessionRow
      ? { listId: activeSessionRow.listId, state: activeSessionRow.stateJson }
      : null;

    const msgsByConv = new Map<string, AssistantMessage[]>();
    for (const m of msgRows) {
      const list = msgsByConv.get(m.conversationId) || [];
      list.push({
        id: m.id,
        conversationId: m.conversationId,
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.content,
        recommendedMovieIds: m.recommendedMovieIdsJson || [],
        modelUsed: m.modelUsed || null,
        createdAt: m.createdAt.toISOString(),
      });
      msgsByConv.set(m.conversationId, list);
    }

    const conversations: AssistantConversation[] = convRows.map((c) => ({
      id: c.id,
      title: c.title,
      listId: c.listId || null,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
      messages: msgsByConv.get(c.id) || [],
    }));

    const tasteEvents: DuelTasteEvent[] = tasteRows.map((t) => ({
      id: t.id,
      winnerId: t.winnerId,
      winnerTitle: t.winnerTitle,
      winnerGenres: t.winnerGenresJson || [],
      winnerYear: t.winnerYear ?? null,
      loserId: t.loserId,
      loserTitle: t.loserTitle,
      loserGenres: t.loserGenresJson || [],
      loserYear: t.loserYear ?? null,
      timestamp: t.createdAt.toISOString(),
    }));

    return {
      profile: {
        uid: userRow.uid,
        email: userRow.email,
        username: userRow.username,
        firstName: userRow.firstName,
        lastName: userRow.lastName,
        avatarUrl: userRow.avatarUrl,
        bio: userRow.bio,
        memberSince: userRow.createdAt.toISOString(),
      },
      language: userRow.language === 'uz' ? 'uz' : 'en',
      theme: userRow.theme === 'light' ? 'light' : 'dark',
      region: userRow.region || 'UZ',
      reduceMotion:
        userRow.reduceMotion === 'on' || userRow.reduceMotion === 'off' ? userRow.reduceMotion : 'system',
      activeListId,
      lists,
      movieUserStates: stateMap,
      duelHistory,
      activeDuelState,
      duelTasteEvents: tasteEvents,
      assistantConversations: conversations,
      preferences: { ...DEFAULT_USER_PREFERENCES, ...(userRow.preferencesJson || {}) },
      weights: { ...DEFAULT_SCORING_WEIGHTS, ...(userRow.weightsJson || {}) },
      aiMemoryNotes: userRow.memoryNotesJson || [],
      recentSearches: userRow.recentSearchesJson || [],
      savedMovies: userRow.savedMoviesJson || [],
    };
  } catch (error) {
    throw new Error('Failed to load user workspace.', { cause: error });
  }
}

export async function updateUserProfile(
  userId: number,
  patch: Partial<Pick<UserProfile, 'username' | 'firstName' | 'lastName' | 'avatarUrl' | 'bio'>>
): Promise<UserProfile> {
  try {
    let cleanUsername: string | undefined;
    if (typeof patch.username === 'string') {
      cleanUsername = patch.username.trim().toLowerCase().replace(/^@+/, '').replace(/[^a-z0-9_]/g, '').slice(0, 28);
      if (cleanUsername) {
        const [taken] = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.username, cleanUsername), ne(users.id, userId)))
          .limit(1);
        if (taken) {
          throw new ConflictError('Username is already taken.');
        }
      }
    }

    const updateSet: Record<string, unknown> = { updatedAt: new Date() };
    if (cleanUsername !== undefined) updateSet.username = cleanUsername;
    if (typeof patch.firstName === 'string') updateSet.firstName = patch.firstName.trim().slice(0, 60);
    if (typeof patch.lastName === 'string') updateSet.lastName = patch.lastName.trim().slice(0, 60);
    if (typeof patch.avatarUrl === 'string') updateSet.avatarUrl = patch.avatarUrl.slice(0, 350_000);
    if (typeof patch.bio === 'string') updateSet.bio = patch.bio.trim().slice(0, 300);

    const [updated] = await db.update(users).set(updateSet).where(eq(users.id, userId)).returning();
    userRecordMemo.clear();
    return {
      uid: updated.uid,
      email: updated.email,
      username: updated.username,
      firstName: updated.firstName,
      lastName: updated.lastName,
      avatarUrl: updated.avatarUrl,
      bio: updated.bio,
      memberSince: updated.createdAt.toISOString(),
    };
  } catch (error) {
    if (error instanceof ConflictError) throw error;
    throw new Error('Failed to update user profile.', { cause: error });
  }
}

export async function updateUserSettings(
  userId: number,
  patch: {
    language?: 'en' | 'uz';
    theme?: ThemeMode;
    region?: string;
    reduceMotion?: 'system' | 'on' | 'off';
    activeListId?: string;
    preferences?: UserPreferences;
    weights?: ScoringWeights;
    aiMemoryNotes?: string[];
    recentSearches?: string[];
    savedMovies?: MovieSummary[];
  }
): Promise<void> {
  try {
    const updateSet: Record<string, unknown> = { updatedAt: new Date() };
    if (patch.language) updateSet.language = patch.language;
    if (patch.theme) updateSet.theme = patch.theme;
    if (patch.region) updateSet.region = patch.region;
    if (patch.reduceMotion) updateSet.reduceMotion = patch.reduceMotion;
    if (patch.activeListId) updateSet.activeListId = patch.activeListId;
    if (patch.preferences) updateSet.preferencesJson = patch.preferences;
    if (patch.weights) updateSet.weightsJson = patch.weights;
    if (patch.aiMemoryNotes) updateSet.memoryNotesJson = patch.aiMemoryNotes.slice(0, 25);
    if (patch.recentSearches) updateSet.recentSearchesJson = patch.recentSearches.slice(0, 15);
    if (patch.savedMovies) updateSet.savedMoviesJson = patch.savedMovies.slice(0, 200);

    await db.update(users).set(updateSet).where(eq(users.id, userId));
    userRecordMemo.clear();
  } catch (error) {
    throw new Error('Failed to update user settings.', { cause: error });
  }
}

export async function upsertMovieUserState(
  userId: number,
  input: {
    movieId: string;
    watchStatus: WatchStatus;
    liked: boolean;
    disliked: boolean;
    personalRating: number | null;
    notes?: string;
    movieSnapshot: MovieSummary;
    watchedAt?: string | null;
    preserveRatingOnUnwatch?: boolean;
  }
): Promise<MovieUserState> {
  try {
    const rating = clampDecimalRating(input.personalRating);
    const effectiveWatchStatus: WatchStatus =
      rating !== null && !input.preserveRatingOnUnwatch ? 'watched' : input.watchStatus;
    const watchedAtDate =
      effectiveWatchStatus === 'watched'
        ? input.watchedAt
          ? new Date(input.watchedAt)
          : new Date()
        : null;

    const [row] = await db
      .insert(movieUserStates)
      .values({
        userId,
        movieId: input.movieId,
        watchStatus: effectiveWatchStatus,
        liked: input.liked,
        disliked: input.disliked,
        personalRating: rating,
        notes: input.notes || '',
        movieSnapshotJson: input.movieSnapshot,
        watchedAt: watchedAtDate,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [movieUserStates.userId, movieUserStates.movieId],
        set: {
          watchStatus: effectiveWatchStatus,
          liked: input.liked,
          disliked: input.disliked,
          personalRating: rating,
          notes: input.notes ?? '',
          movieSnapshotJson: input.movieSnapshot,
          watchedAt: watchedAtDate,
          updatedAt: new Date(),
        },
      })
      .returning();

    return {
      movieId: row.movieId,
      watchStatus: row.watchStatus as WatchStatus,
      liked: row.liked,
      disliked: row.disliked,
      personalRating: clampDecimalRating(row.personalRating),
      notes: row.notes,
      movieSnapshot: row.movieSnapshotJson,
      watchedAt: row.watchedAt ? row.watchedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  } catch (error) {
    throw new Error('Failed to save movie state.', { cause: error });
  }
}

export async function createOrUpdateList(
  userId: number,
  list: {
    id: string;
    name: string;
    description?: string;
    sortOrder?: number;
    rankedIds?: string[];
    finalWinnerId?: string | null;
    items?: SelectionItem[];
  }
): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ userId: customLists.userId })
        .from(customLists)
        .where(eq(customLists.id, list.id))
        .limit(1);

      if (existing && existing.userId !== userId) {
        throw new Error('Unauthorized watchlist update.');
      }

      const rankedIds = list.rankedIds || [];
      const authoritativeWinnerId = rankedIds.length > 0 ? rankedIds[0] : (list.finalWinnerId ?? null);

      if (existing) {
        await tx
          .update(customLists)
          .set({
            name: list.name.trim() || 'Untitled List',
            description: list.description ?? '',
            sortOrder: list.sortOrder ?? 0,
            rankedIdsJson: rankedIds,
            finalWinnerId: authoritativeWinnerId,
            updatedAt: new Date(),
          })
          .where(and(eq(customLists.id, list.id), eq(customLists.userId, userId)));
      } else {
        await tx.insert(customLists).values({
          id: list.id,
          userId,
          name: list.name.trim() || 'Untitled List',
          description: list.description || '',
          sortOrder: list.sortOrder ?? 0,
          rankedIdsJson: rankedIds,
          finalWinnerId: authoritativeWinnerId,
          updatedAt: new Date(),
        });
      }

      if (Array.isArray(list.items)) {
        await tx
          .delete(customListItems)
          .where(and(eq(customListItems.listId, list.id), eq(customListItems.userId, userId)));
        if (list.items.length > 0) {
          await tx.insert(customListItems).values(
            list.items.map((item, idx) => ({
              listId: list.id,
              userId,
              movieId: item.movieId,
              movieSnapshotJson: item.movie,
              position: idx,
              swipeStatus: item.swipeStatus || 'pending',
              isShortlisted: Boolean(item.isShortlisted),
              addedAt: item.addedAt ? new Date(item.addedAt) : new Date(),
            }))
          );
        }
      }
    });
  } catch (error) {
    throw new Error('Failed to save watchlist.', { cause: error });
  }
}

export async function deleteListForUser(userId: number, listId: string): Promise<void> {
  try {
    await db.delete(customLists).where(and(eq(customLists.id, listId), eq(customLists.userId, userId)));
  } catch (error) {
    throw new Error('Failed to delete watchlist.', { cause: error });
  }
}

export async function removeItemFromListOnly(userId: number, listId: string, movieId: string): Promise<void> {
  try {
    await db
      .delete(customListItems)
      .where(and(eq(customListItems.userId, userId), eq(customListItems.listId, listId), eq(customListItems.movieId, movieId)));
  } catch (error) {
    throw new Error('Failed to remove movie from list.', { cause: error });
  }
}

export async function saveDuelSessionRecord(
  userId: number,
  duel: {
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
  }
): Promise<void> {
  try {
    const authoritativeWinnerId = duel.rankedIds.length > 0 ? duel.rankedIds[0] : duel.winnerId;
    await db
      .insert(duelSessions)
      .values({
        id: duel.id,
        userId,
        listId: duel.listId,
        listName: duel.listName,
        status: duel.status,
        stateJson: duel.state,
        rankedIdsJson: duel.rankedIds,
        winnerId: authoritativeWinnerId,
        winnerTitle: duel.winnerTitle,
        totalPicksDone: duel.totalPicksDone,
        completedAt: duel.completedAt ? new Date(duel.completedAt) : duel.status === 'completed' ? new Date() : null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: duelSessions.id,
        set: {
          listName: duel.listName,
          status: duel.status,
          stateJson: duel.state,
          rankedIdsJson: duel.rankedIds,
          winnerId: authoritativeWinnerId,
          winnerTitle: duel.winnerTitle,
          totalPicksDone: duel.totalPicksDone,
          completedAt: duel.completedAt ? new Date(duel.completedAt) : duel.status === 'completed' ? new Date() : null,
          updatedAt: new Date(),
        },
        // Never let one user overwrite another user's duel row with a colliding id.
        setWhere: eq(duelSessions.userId, userId),
      });
  } catch (error) {
    throw new Error('Failed to save duel session.', { cause: error });
  }
}

export async function recordDuelTasteEvent(userId: number, event: DuelTasteEvent): Promise<void> {
  try {
    await db
      .insert(duelTasteEvents)
      .values({
        id: event.id,
        userId,
        winnerId: event.winnerId,
        winnerTitle: event.winnerTitle,
        winnerGenresJson: event.winnerGenres,
        winnerYear: event.winnerYear,
        loserId: event.loserId,
        loserTitle: event.loserTitle,
        loserGenresJson: event.loserGenres,
        loserYear: event.loserYear,
        createdAt: event.timestamp ? new Date(event.timestamp) : new Date(),
      })
      .onConflictDoNothing();
  } catch (error) {
    throw new Error('Failed to record duel taste signal.', { cause: error });
  }
}

export async function upsertAssistantConversation(
  userId: number,
  conv: { id: string; title: string; listId?: string | null }
): Promise<void> {
  try {
    const [existing] = await db
      .select({ userId: assistantConversations.userId })
      .from(assistantConversations)
      .where(eq(assistantConversations.id, conv.id))
      .limit(1);

    if (existing && existing.userId !== userId) {
      throw new Error('Unauthorized conversation update.');
    }

    if (existing) {
      await db
        .update(assistantConversations)
        .set({
          title: conv.title.trim() || 'New Film Chat',
          listId: conv.listId ?? null,
          updatedAt: new Date(),
        })
        .where(and(eq(assistantConversations.id, conv.id), eq(assistantConversations.userId, userId)));
    } else {
      await db.insert(assistantConversations).values({
        id: conv.id,
        userId,
        title: conv.title.trim() || 'New Film Chat',
        listId: conv.listId ?? null,
        updatedAt: new Date(),
      });
    }
  } catch (error) {
    throw new Error('Failed to save conversation.', { cause: error });
  }
}

export async function deleteAssistantConversation(userId: number, convId: string): Promise<void> {
  try {
    await db
      .delete(assistantConversations)
      .where(and(eq(assistantConversations.id, convId), eq(assistantConversations.userId, userId)));
  } catch (error) {
    throw new Error('Failed to delete conversation.', { cause: error });
  }
}

export async function saveAssistantMessage(userId: number, msg: AssistantMessage): Promise<void> {
  try {
    const [ownedConversation] = await db
      .select({ id: assistantConversations.id })
      .from(assistantConversations)
      .where(and(eq(assistantConversations.id, msg.conversationId), eq(assistantConversations.userId, userId)))
      .limit(1);
    if (!ownedConversation) {
      throw new Error('Conversation not found for this user.');
    }
    await db
      .insert(assistantMessages)
      .values({
        id: msg.id,
        conversationId: msg.conversationId,
        userId,
        role: msg.role,
        content: msg.content,
        recommendedMovieIdsJson: msg.recommendedMovieIds || [],
        modelUsed: msg.modelUsed || null,
        createdAt: msg.createdAt ? new Date(msg.createdAt) : new Date(),
      })
      .onConflictDoUpdate({
        target: assistantMessages.id,
        set: {
          content: msg.content,
          recommendedMovieIdsJson: msg.recommendedMovieIds || [],
          modelUsed: msg.modelUsed || null,
        },
        setWhere: eq(assistantMessages.userId, userId),
      });

    await db
      .update(assistantConversations)
      .set({ updatedAt: new Date() })
      .where(and(eq(assistantConversations.id, msg.conversationId), eq(assistantConversations.userId, userId)));
  } catch (error) {
    throw new Error('Failed to save assistant message.', { cause: error });
  }
}

export async function getLocalizedMovieFromDb(
  cacheKey: string,
  expectedTranslationVersion = 'v6'
): Promise<Movie | null> {
  try {
    const [row] = await db
      .select()
      .from(localizedMovieCache)
      .where(eq(localizedMovieCache.cacheKey, cacheKey))
      .limit(1);
    if (!row) return null;
    if (row.translationVersion !== expectedTranslationVersion) return null;
    const ageMs = Date.now() - row.updatedAt.getTime();
    if (ageMs > 1000 * 60 * 60 * 24 * 7) return null;
    return row.payloadJson;
  } catch {
    return null;
  }
}

export async function saveLocalizedMovieToDb(params: {
  cacheKey: string;
  movieId: string;
  lang: 'en' | 'uz';
  sourceLang?: string;
  sourceVersion?: string;
  translationVersion?: string;
  translationMethod?: string;
  movie: Movie;
}): Promise<void> {
  try {
    await db
      .insert(localizedMovieCache)
      .values({
        cacheKey: params.cacheKey,
        movieId: params.movieId,
        lang: params.lang,
        region: 'global',
        sourceLang: params.sourceLang || 'en',
        sourceVersion: params.sourceVersion || 'v6',
        translationVersion: params.translationVersion || 'v6',
        translationMethod: params.translationMethod || 'deterministic',
        title: params.movie.title,
        overview: params.movie.overview,
        awards: params.movie.awards || null,
        genresJson: params.movie.genres as Genre[],
        payloadJson: params.movie,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: localizedMovieCache.cacheKey,
        set: {
          sourceLang: params.sourceLang || 'en',
          sourceVersion: params.sourceVersion || 'v6',
          translationVersion: params.translationVersion || 'v6',
          translationMethod: params.translationMethod || 'deterministic',
          title: params.movie.title,
          overview: params.movie.overview,
          awards: params.movie.awards || null,
          genresJson: params.movie.genres as Genre[],
          payloadJson: params.movie,
          updatedAt: new Date(),
        },
      });
  } catch {
    // Non-fatal DB cache write error
  }
}

export async function importUserSnapshot(
  userId: number,
  snapshot: Partial<UserBootstrapPayload> & {
    viewingHistory?: Array<{
      movieId: string;
      title: string;
      posterPath: string | null;
      releaseYear: number | null;
      status: 'watched' | 'liked' | 'disliked' | 'planned';
      watchedAt: string;
      userRating: number | null;
      notes: string;
    }>;
  },
  mode: 'merge' | 'replace' = 'merge'
): Promise<UserBootstrapPayload> {
  try {
    await db.transaction(async (tx) => {
      if (mode === 'replace') {
        await tx.delete(customLists).where(eq(customLists.userId, userId));
        await tx.delete(movieUserStates).where(eq(movieUserStates.userId, userId));
        await tx.delete(duelSessions).where(eq(duelSessions.userId, userId));
        await tx.delete(duelTasteEvents).where(eq(duelTasteEvents.userId, userId));
        await tx.delete(assistantConversations).where(eq(assistantConversations.userId, userId));
      }

      const settingsSet: Record<string, unknown> = { updatedAt: new Date() };
      if (snapshot.language === 'en' || snapshot.language === 'uz') settingsSet.language = snapshot.language;
      if (snapshot.theme === 'dark' || snapshot.theme === 'light' || snapshot.theme === 'system') settingsSet.theme = snapshot.theme;
      if (typeof snapshot.region === 'string' && snapshot.region) settingsSet.region = snapshot.region;
      if (snapshot.reduceMotion) settingsSet.reduceMotion = snapshot.reduceMotion;
      if (snapshot.preferences) settingsSet.preferencesJson = snapshot.preferences;
      if (snapshot.weights) settingsSet.weightsJson = snapshot.weights;
      if (Array.isArray(snapshot.aiMemoryNotes)) settingsSet.memoryNotesJson = snapshot.aiMemoryNotes.slice(0, 25);
      if (Array.isArray(snapshot.recentSearches)) settingsSet.recentSearchesJson = snapshot.recentSearches.slice(0, 15);
      if (Array.isArray(snapshot.savedMovies)) settingsSet.savedMoviesJson = snapshot.savedMovies.slice(0, 200);
      if (snapshot.activeListId) settingsSet.activeListId = snapshot.activeListId;

      await tx.update(users).set(settingsSet).where(eq(users.id, userId));
      userRecordMemo.clear();

      if (Array.isArray(snapshot.lists)) {
        for (let idx = 0; idx < snapshot.lists.length; idx++) {
          const list = snapshot.lists[idx];
          if (!list?.id) continue;
          const dbListId = list.id === 'default-list' ? `default-${userId}` : list.id;
          const [existingList] = await tx
            .select({ userId: customLists.userId })
            .from(customLists)
            .where(eq(customLists.id, dbListId))
            .limit(1);
          if (existingList && existingList.userId !== userId) continue;
          await tx
            .insert(customLists)
            .values({
              id: dbListId,
              userId,
              name: list.name || 'Main Watchlist',
              description: list.description || '',
              sortOrder: idx,
              rankedIdsJson: list.rankedIds || [],
              finalWinnerId: list.finalWinnerId || null,
            })
            .onConflictDoUpdate({
              target: customLists.id,
              set: {
                name: list.name || 'Main Watchlist',
                description: list.description || '',
                sortOrder: idx,
                rankedIdsJson: list.rankedIds || [],
                finalWinnerId: list.finalWinnerId || null,
                updatedAt: new Date(),
              },
              setWhere: eq(customLists.userId, userId),
            });

          for (let i = 0; i < (list.items || []).length; i++) {
            const item = list.items[i];
            if (!item?.movieId || !item?.movie) continue;
            await tx
              .insert(customListItems)
              .values({
                listId: dbListId,
                userId,
                movieId: item.movieId,
                movieSnapshotJson: item.movie,
                position: i,
                swipeStatus: item.swipeStatus || 'pending',
                isShortlisted: Boolean(item.isShortlisted),
                addedAt: item.addedAt ? new Date(item.addedAt) : new Date(),
              })
              .onConflictDoNothing();
          }
        }
      }

      if (snapshot.movieUserStates && typeof snapshot.movieUserStates === 'object') {
        for (const [movieId, state] of Object.entries(snapshot.movieUserStates)) {
          if (!movieId || !state?.movieSnapshot) continue;
          await tx
            .insert(movieUserStates)
            .values({
              userId,
              movieId,
              watchStatus: state.watchStatus || 'none',
              liked: Boolean(state.liked),
              disliked: Boolean(state.disliked),
              personalRating: clampDecimalRating(state.personalRating),
              notes: state.notes || '',
              movieSnapshotJson: state.movieSnapshot,
              watchedAt: state.watchedAt ? new Date(state.watchedAt) : null,
              updatedAt: new Date(),
            })
            .onConflictDoNothing();
        }
      }

      if (Array.isArray(snapshot.viewingHistory)) {
        for (const v of snapshot.viewingHistory) {
          if (!v?.movieId) continue;
          const minimalSnapshot: MovieSummary = {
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
          await tx
            .insert(movieUserStates)
            .values({
              userId,
              movieId: v.movieId,
              watchStatus: v.status === 'watched' ? 'watched' : v.status === 'planned' ? 'planned' : 'none',
              liked: v.status === 'liked',
              disliked: v.status === 'disliked',
              personalRating: clampDecimalRating(v.userRating),
              notes: v.notes || '',
              movieSnapshotJson: minimalSnapshot,
              watchedAt: v.watchedAt ? new Date(v.watchedAt) : null,
              updatedAt: new Date(),
            })
            .onConflictDoNothing();
        }
      }

      if (Array.isArray(snapshot.duelTasteEvents)) {
        for (const ev of snapshot.duelTasteEvents) {
          if (!ev?.id) continue;
          await tx
            .insert(duelTasteEvents)
            .values({
              id: ev.id,
              userId,
              winnerId: ev.winnerId,
              winnerTitle: ev.winnerTitle,
              winnerGenresJson: ev.winnerGenres || [],
              winnerYear: ev.winnerYear ?? null,
              loserId: ev.loserId,
              loserTitle: ev.loserTitle,
              loserGenresJson: ev.loserGenres || [],
              loserYear: ev.loserYear ?? null,
            })
            .onConflictDoNothing();
        }
      }

      if (Array.isArray(snapshot.duelHistory)) {
        for (const dh of snapshot.duelHistory) {
          if (!dh?.id) continue;
          await tx
            .insert(duelSessions)
            .values({
              id: dh.id,
              userId,
              listId: dh.listId,
              listName: dh.listName,
              status: dh.status || 'completed',
              stateJson: {},
              rankedIdsJson: dh.rankedIds || [],
              winnerId: dh.winnerId || null,
              winnerTitle: dh.winnerTitle || null,
              totalPicksDone: dh.totalPicksDone || 0,
              completedAt: dh.completedAt ? new Date(dh.completedAt) : null,
            })
            .onConflictDoNothing();
        }
      }

      if (Array.isArray(snapshot.assistantConversations)) {
        for (const conv of snapshot.assistantConversations) {
          if (!conv?.id) continue;
          await tx
            .insert(assistantConversations)
            .values({
              id: conv.id,
              userId,
              title: conv.title || 'Film Chat',
              listId: conv.listId ?? null,
            })
            .onConflictDoNothing();

          for (const msg of conv.messages || []) {
            if (!msg?.id || !msg?.content) continue;
            await tx
              .insert(assistantMessages)
              .values({
                id: msg.id,
                conversationId: conv.id,
                userId,
                role: msg.role,
                content: msg.content,
                recommendedMovieIdsJson: msg.recommendedMovieIds || [],
                modelUsed: msg.modelUsed || null,
              })
              .onConflictDoNothing();
          }
        }
      }
    });

    return getUserBootstrap(userId);
  } catch (error) {
    throw new Error('Failed to import backup snapshot.', { cause: error });
  }
}

export function mergeCachedRatingsSafe(
  existing: Rating[] | undefined,
  incoming: Rating[] | undefined
): Rating[] {
  const map = new Map<string, Rating>();
  for (const r of existing || []) {
    if (!r?.providerId || !r.isAvailable) continue;
    map.set(r.providerId, r);
  }
  for (const r of incoming || []) {
    if (!r?.providerId || !r.isAvailable) continue;
    const prev = map.get(r.providerId);
    if (!prev) {
      map.set(r.providerId, r);
      continue;
    }
    const prevScore = prev.breakdown ? 1 : 0;
    const nextScore = r.breakdown ? 1 : 0;
    const nextNewer =
      Boolean(r.updatedAt && prev.updatedAt && Date.parse(r.updatedAt) >= Date.parse(prev.updatedAt));
    if (nextScore > prevScore || (nextScore === prevScore && nextNewer)) {
      map.set(r.providerId, r);
    }
  }
  return Array.from(map.values());
}

export interface EnrichmentCacheEntryInput {
  cacheKey: string;
  imdbId?: string | null;
  ratings: Rating[];
  boxOfficeAmount?: number | null;
  budgetAmount?: number | null;
  reviewSentiment?: string | null;
  awards?: string | null;
  runtime?: number | null;
  genres?: Genre[];
}

export async function getEnrichmentCacheBatch(
  cacheKeys: string[],
  maxAgeMs = 1000 * 60 * 60 * 24
): Promise<Map<string, MovieBatchEnrichmentPatch>> {
  const result = new Map<string, MovieBatchEnrichmentPatch>();
  const cleanKeys = Array.from(new Set(cacheKeys.filter(Boolean))).slice(0, 80);
  if (cleanKeys.length === 0) return result;

  try {
    const rows = await db
      .select()
      .from(enrichmentCache)
      .where(inArray(enrichmentCache.cacheKey, cleanKeys));

    const ratingsCutoff = Date.now() - maxAgeMs;
    const structuralCutoff = Date.now() - Math.max(maxAgeMs, 1000 * 60 * 60 * 24 * 7);

    for (const row of rows) {
      const updatedMs = row.updatedAt.getTime();
      if (updatedMs < structuralCutoff) continue;
      // Ratings stay fresh within maxAgeMs (default 24h) while financials/runtime/genres hold 7d
      const ratingsFresh = updatedMs >= ratingsCutoff;
      result.set(row.cacheKey, {
        ratings: ratingsFresh ? row.ratingsJson || [] : (row.ratingsJson || []).filter((r) => r.isAvailable),
        boxOfficeAmount: row.boxOfficeAmount ?? null,
        budgetAmount: row.budgetAmount ?? null,
        reviewSentiment: row.reviewSentiment ?? null,
        awards: row.awards ?? null,
        runtime: row.runtime ?? null,
        genres: row.genresJson || [],
      });
    }
  } catch {
    // Graceful no-op when Cloud SQL env vars are absent (e.g., standalone unit tests)
  }
  return result;
}

export async function saveEnrichmentCacheBatch(entries: EnrichmentCacheEntryInput[]): Promise<void> {
  if (entries.length === 0) return;
  const now = new Date();
  const deduped = new Map<string, EnrichmentCacheEntryInput>();
  for (const e of entries) {
    if (!e.cacheKey) continue;
    const prev = deduped.get(e.cacheKey);
    if (!prev) {
      deduped.set(e.cacheKey, e);
    } else {
      deduped.set(e.cacheKey, {
        cacheKey: e.cacheKey,
        imdbId: e.imdbId ?? prev.imdbId ?? null,
        ratings: mergeCachedRatingsSafe(prev.ratings, e.ratings),
        boxOfficeAmount: e.boxOfficeAmount ?? prev.boxOfficeAmount ?? null,
        budgetAmount: e.budgetAmount ?? prev.budgetAmount ?? null,
        reviewSentiment: e.reviewSentiment ?? prev.reviewSentiment ?? null,
        awards: e.awards ?? prev.awards ?? null,
        runtime: e.runtime ?? prev.runtime ?? null,
        genres: e.genres && e.genres.length > 0 ? e.genres : prev.genres || [],
      });
    }
  }
  if (deduped.size === 0) return;

  try {
    const keys = Array.from(deduped.keys());
    const existingRows = await db
      .select()
      .from(enrichmentCache)
      .where(inArray(enrichmentCache.cacheKey, keys));
    const existingMap = new Map(existingRows.map((row) => [row.cacheKey, row]));

    const valuesToUpsert = Array.from(deduped.values()).map((entry) => {
      const prev = existingMap.get(entry.cacheKey);
      return {
        cacheKey: entry.cacheKey,
        imdbId: entry.imdbId ?? prev?.imdbId ?? null,
        ratingsJson: mergeCachedRatingsSafe(prev?.ratingsJson, entry.ratings),
        boxOfficeAmount: entry.boxOfficeAmount ?? prev?.boxOfficeAmount ?? null,
        budgetAmount: entry.budgetAmount ?? prev?.budgetAmount ?? null,
        reviewSentiment: entry.reviewSentiment ?? prev?.reviewSentiment ?? null,
        awards: entry.awards ?? prev?.awards ?? null,
        runtime: entry.runtime ?? prev?.runtime ?? null,
        genresJson:
          entry.genres && entry.genres.length > 0 ? entry.genres : prev?.genresJson || [],
        updatedAt: now,
      };
    });

    await db
      .insert(enrichmentCache)
      .values(valuesToUpsert)
      .onConflictDoUpdate({
        target: enrichmentCache.cacheKey,
        set: {
          imdbId: sql`excluded.imdb_id`,
          ratingsJson: sql`excluded.ratings_json`,
          boxOfficeAmount: sql`excluded.box_office_amount`,
          budgetAmount: sql`excluded.budget_amount`,
          reviewSentiment: sql`excluded.review_sentiment`,
          awards: sql`excluded.awards`,
          runtime: sql`excluded.runtime`,
          genresJson: sql`excluded.genres_json`,
          updatedAt: sql`excluded.updated_at`,
        },
      });
  } catch {
    // Non-fatal L2 cache write failure
  }
}

export async function getFinancialBreakdownCacheBatch(
  imdbIds: string[],
  maxAgeMs = 1000 * 60 * 60 * 24 * 7
): Promise<Map<string, MovieBoxOfficeBreakdown>> {
  const map = new Map<string, MovieBoxOfficeBreakdown>();
  const cleanIds = Array.from(new Set(imdbIds.filter((id) => /^tt\d{5,}$/i.test(id)))).slice(0, 60);
  if (cleanIds.length === 0) return map;

  const keys = cleanIds.map((id) => `fin:v2:${id.toLowerCase()}`);
  try {
    const rows = await db
      .select()
      .from(localizedMovieCache)
      .where(inArray(localizedMovieCache.cacheKey, keys));
    const cutoff = Date.now() - maxAgeMs;
    for (const row of rows) {
      if (row.updatedAt.getTime() < cutoff) continue;
      const imdbId = row.movieId;
      const raw = row.payloadJson as unknown as { breakdown?: MovieBoxOfficeBreakdown } | null;
      if (imdbId && raw?.breakdown) {
        map.set(imdbId, raw.breakdown);
      }
    }
  } catch {
    // Graceful no-op when DB is unavailable
  }
  return map;
}

export async function saveFinancialBreakdownCacheBatch(
  entries: Array<{ imdbId: string; breakdown: MovieBoxOfficeBreakdown }>
): Promise<void> {
  const clean = entries.filter((e) => /^tt\d{5,}$/i.test(e.imdbId));
  if (clean.length === 0) return;

  const now = new Date();
  const deduped = new Map<string, { imdbId: string; breakdown: MovieBoxOfficeBreakdown }>();
  for (const e of clean) {
    deduped.set(e.imdbId.toLowerCase(), {
      imdbId: e.imdbId.toLowerCase(),
      breakdown: e.breakdown,
    });
  }

  try {
    const keys = Array.from(deduped.keys()).map((id) => `fin:v2:${id}`);
    const existingRows = await db
      .select()
      .from(localizedMovieCache)
      .where(inArray(localizedMovieCache.cacheKey, keys));
    const existingMap = new Map(existingRows.map((row) => [row.cacheKey, row]));

    const values = Array.from(deduped.values()).map(({ imdbId, breakdown }) => {
      const cacheKey = `fin:v2:${imdbId}`;
      const prevRaw = existingMap.get(cacheKey)?.payloadJson as unknown as
        | { breakdown?: MovieBoxOfficeBreakdown }
        | undefined;
      const prev = prevRaw?.breakdown;
      const merged: MovieBoxOfficeBreakdown = {
        worldwideAmount: breakdown.worldwideAmount ?? prev?.worldwideAmount ?? null,
        domesticAmount: breakdown.domesticAmount ?? prev?.domesticAmount ?? null,
        internationalAmount: breakdown.internationalAmount ?? prev?.internationalAmount ?? null,
        openingWeekendAmount: breakdown.openingWeekendAmount ?? prev?.openingWeekendAmount ?? null,
        budgetAmount: breakdown.budgetAmount ?? prev?.budgetAmount ?? null,
        grossToBudgetMultiple: breakdown.grossToBudgetMultiple ?? prev?.grossToBudgetMultiple ?? null,
        budgetUndisclosed: breakdown.budgetUndisclosed ?? prev?.budgetUndisclosed,
        inflationAdjustedDomestic: breakdown.inflationAdjustedDomestic ?? prev?.inflationAdjustedDomestic ?? null,
        inflationUnavailableReason: breakdown.inflationUnavailableReason ?? prev?.inflationUnavailableReason ?? null,
        sources: {
          worldwide: breakdown.sources.worldwide ?? prev?.sources?.worldwide ?? null,
          domestic: breakdown.sources.domestic ?? prev?.sources?.domestic ?? null,
          opening: breakdown.sources.opening ?? prev?.sources?.opening ?? null,
          budget: breakdown.sources.budget ?? prev?.sources?.budget ?? null,
        },
      };
      return {
        cacheKey,
        movieId: imdbId,
        lang: 'en',
        region: 'US',
        sourceLang: 'en',
        sourceVersion: 'fin_v2',
        translationVersion: 'fin_v2',
        translationMethod: 'provider_financials',
        title: imdbId,
        overview: '',
        awards: null,
        genresJson: [] as Genre[],
        payloadJson: { breakdown: merged } as unknown as Movie,
        updatedAt: now,
      };
    });

    await db
      .insert(localizedMovieCache)
      .values(values)
      .onConflictDoUpdate({
        target: localizedMovieCache.cacheKey,
        set: {
          payloadJson: sql`excluded.payload_json`,
          updatedAt: sql`excluded.updated_at`,
        },
      });
  } catch {
    // Non-fatal
  }
}

export async function getPersonProfileCache(
  cacheKey: string,
  maxAgeMs = 1000 * 60 * 60 * 24 * 7
): Promise<PersonProfileDetail | null> {
  try {
    const [row] = await db
      .select()
      .from(localizedMovieCache)
      .where(eq(localizedMovieCache.cacheKey, cacheKey))
      .limit(1);
    if (!row || row.updatedAt.getTime() < Date.now() - maxAgeMs) return null;
    const raw = row.payloadJson as unknown as { person?: PersonProfileDetail } | null;
    return raw?.person ?? null;
  } catch {
    return null;
  }
}

export async function savePersonProfileCache(
  cacheKey: string,
  lang: 'en' | 'uz',
  person: PersonProfileDetail
): Promise<void> {
  try {
    await db
      .insert(localizedMovieCache)
      .values({
        cacheKey,
        movieId: `person:${person.id || person.name}`,
        lang,
        region: 'US',
        sourceLang: 'en',
        sourceVersion: 'person_v1',
        translationVersion: 'person_v1',
        translationMethod: 'provider_person',
        title: person.name,
        overview: person.bio || '',
        awards: null,
        genresJson: [],
        payloadJson: { person } as unknown as Movie,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: localizedMovieCache.cacheKey,
        set: {
          payloadJson: sql`excluded.payload_json`,
          updatedAt: sql`excluded.updated_at`,
        },
      });
  } catch {
    // Non-fatal
  }
}

export async function createSharedRankingRecord(input: {
  slug: string;
  userId?: number | null;
  title: string;
  creatorName?: string;
  winnerId?: string | null;
  items: MovieSummary[];
  ratingsMap: Record<string, number>;
}): Promise<SharedRankingSnapshot> {
  const now = new Date();
  const snapshot: SharedRankingSnapshot = {
    slug: input.slug,
    title: input.title,
    creatorName: input.creatorName || '',
    winnerId: input.winnerId ?? null,
    items: input.items,
    ratingsMap: input.ratingsMap,
    viewCount: 0,
    createdAt: now.toISOString(),
  };

  try {
    await db.insert(sharedLists).values({
      slug: input.slug,
      userId: input.userId ?? null,
      title: input.title,
      creatorName: input.creatorName || '',
      winnerId: input.winnerId ?? null,
      itemsJson: input.items,
      ratingsMapJson: input.ratingsMap,
      viewCount: 0,
      createdAt: now,
    });
  } catch {
    // Allow fallback to in-memory cache if DB is unavailable
  }

  return snapshot;
}

export async function getSharedRankingRecord(slug: string): Promise<SharedRankingSnapshot | null> {
  try {
    const [row] = await db
      .select()
      .from(sharedLists)
      .where(eq(sharedLists.slug, slug))
      .limit(1);
    if (!row) return null;

    void db
      .update(sharedLists)
      .set({ viewCount: sql`${sharedLists.viewCount} + 1` })
      .where(eq(sharedLists.slug, slug))
      .catch(() => {});

    return {
      slug: row.slug,
      title: row.title,
      creatorName: row.creatorName,
      winnerId: row.winnerId ?? null,
      items: row.itemsJson || [],
      ratingsMap: row.ratingsMapJson || {},
      viewCount: row.viewCount + 1,
      createdAt: row.createdAt.toISOString(),
    };
  } catch {
    return null;
  }
}

