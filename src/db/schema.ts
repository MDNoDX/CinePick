import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  Genre,
  Movie,
  MovieSummary,
  Rating,
  ScoringWeights,
  UserPreferences,
} from '../types/movie.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  username: text('username').notNull().default(''),
  firstName: text('first_name').notNull().default(''),
  lastName: text('last_name').notNull().default(''),
  avatarUrl: text('avatar_url').notNull().default(''),
  bio: text('bio').notNull().default(''),
  language: text('language').notNull().default('en'),
  theme: text('theme').notNull().default('dark'),
  region: text('region').notNull().default('UZ'),
  reduceMotion: text('reduce_motion').notNull().default('system'),
  activeListId: text('active_list_id').notNull().default('default-list'),
  preferencesJson: jsonb('preferences_json').$type<UserPreferences>().notNull(),
  weightsJson: jsonb('weights_json').$type<ScoringWeights>().notNull(),
  memoryNotesJson: jsonb('memory_notes_json').$type<string[]>().notNull(),
  recentSearchesJson: jsonb('recent_searches_json').$type<string[]>().notNull(),
  savedMoviesJson: jsonb('saved_movies_json').$type<MovieSummary[]>().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const movieUserStates = pgTable(
  'movie_user_states',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    movieId: text('movie_id').notNull(),
    watchStatus: text('watch_status').notNull().default('none'), // 'none' | 'planned' | 'watched'
    liked: boolean('liked').notNull().default(false),
    disliked: boolean('disliked').notNull().default(false),
    personalRating: real('personal_rating'), // nullable 0.0..10.0 decimal
    notes: text('notes').notNull().default(''),
    movieSnapshotJson: jsonb('movie_snapshot_json').$type<MovieSummary>().notNull(),
    watchedAt: timestamp('watched_at'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('movie_user_states_user_movie_idx').on(table.userId, table.movieId)]
);

export const customLists = pgTable('custom_lists', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  sortOrder: integer('sort_order').notNull().default(0),
  rankedIdsJson: jsonb('ranked_ids_json').$type<string[]>().notNull(),
  finalWinnerId: text('final_winner_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const customListItems = pgTable(
  'custom_list_items',
  {
    id: serial('id').primaryKey(),
    listId: text('list_id')
      .references(() => customLists.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    movieId: text('movie_id').notNull(),
    movieSnapshotJson: jsonb('movie_snapshot_json').$type<MovieSummary>().notNull(),
    position: integer('position').notNull().default(0),
    swipeStatus: text('swipe_status').notNull().default('pending'),
    isShortlisted: boolean('is_shortlisted').notNull().default(false),
    addedAt: timestamp('added_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('custom_list_items_list_movie_idx').on(table.listId, table.movieId)]
);

export const duelSessions = pgTable('duel_sessions', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  listId: text('list_id').notNull(),
  listName: text('list_name').notNull(),
  status: text('status').notNull().default('completed'), // 'active' | 'paused' | 'completed'
  stateJson: jsonb('state_json').$type<Record<string, unknown>>().notNull(),
  rankedIdsJson: jsonb('ranked_ids_json').$type<string[]>().notNull(),
  winnerId: text('winner_id'),
  winnerTitle: text('winner_title'),
  totalPicksDone: integer('total_picks_done').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  completedAt: timestamp('completed_at'),
});

export const duelTasteEvents = pgTable('duel_taste_events', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  winnerId: text('winner_id').notNull(),
  winnerTitle: text('winner_title').notNull(),
  winnerGenresJson: jsonb('winner_genres_json').$type<string[]>().notNull(),
  winnerYear: integer('winner_year'),
  loserId: text('loser_id').notNull(),
  loserTitle: text('loser_title').notNull(),
  loserGenresJson: jsonb('loser_genres_json').$type<string[]>().notNull(),
  loserYear: integer('loser_year'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assistantConversations = pgTable('assistant_conversations', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  listId: text('list_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const assistantMessages = pgTable('assistant_messages', {
  id: text('id').primaryKey(),
  conversationId: text('conversation_id')
    .references(() => assistantConversations.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  role: text('role').notNull(), // 'user' | 'assistant'
  content: text('content').notNull(),
  recommendedMovieIdsJson: jsonb('recommended_movie_ids_json').$type<string[]>().notNull(),
  modelUsed: text('model_used'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const localizedMovieCache = pgTable('localized_movie_cache', {
  cacheKey: text('cache_key').primaryKey(),
  movieId: text('movie_id').notNull(),
  lang: text('lang').notNull(),
  region: text('region').notNull(),
  sourceLang: text('source_lang').notNull().default('en'),
  sourceVersion: text('source_version').notNull().default('v1'),
  translationVersion: text('translation_version').notNull().default('v1'),
  translationMethod: text('translation_method').notNull().default('deterministic'),
  title: text('title').notNull(),
  overview: text('overview').notNull(),
  awards: text('awards'),
  genresJson: jsonb('genres_json').$type<Genre[]>().notNull(),
  payloadJson: jsonb('payload_json').$type<Movie>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/** L2 provider cache (see server/lib/persistentCache.ts, which also creates it if missing). */
export const providerCache = pgTable(
  'provider_cache',
  {
    cacheKey: text('cache_key').primaryKey(),
    provider: text('provider').notNull(),
    entityId: text('entity_id').notNull(),
    dataType: text('data_type').notNull(),
    locale: text('locale').notNull().default('en'),
    payload: jsonb('payload').notNull(),
    retrievedAt: timestamp('retrieved_at', { withTimezone: true }).defaultNow().notNull(),
    freshUntil: timestamp('fresh_until', { withTimezone: true }).notNull(),
    staleUntil: timestamp('stale_until', { withTimezone: true }).notNull(),
    sourceVersion: text('source_version').notNull().default('v1'),
    validationState: text('validation_state').notNull().default('valid'),
  },
  (table) => [index('provider_cache_entity_idx').on(table.provider, table.entityId)]
);
export const enrichmentCache = pgTable('enrichment_cache', {
  cacheKey: text('cache_key').primaryKey(),
  imdbId: text('imdb_id'),
  ratingsJson: jsonb('ratings_json').$type<Rating[]>().notNull(),
  boxOfficeAmount: doublePrecision('box_office_amount'),
  budgetAmount: doublePrecision('budget_amount'),
  reviewSentiment: text('review_sentiment'),
  awards: text('awards'),
  runtime: integer('runtime'),
  genresJson: jsonb('genres_json').$type<Genre[]>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const sharedLists = pgTable('shared_lists', {
  slug: text('slug').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  creatorName: text('creator_name').notNull().default(''),
  winnerId: text('winner_id'),
  itemsJson: jsonb('items_json').$type<MovieSummary[]>().notNull(),
  ratingsMapJson: jsonb('ratings_map_json').$type<Record<string, number>>().notNull(),
  viewCount: integer('view_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

