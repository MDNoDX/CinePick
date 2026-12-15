export type RatingProviderId =
  | 'tmdb'
  | 'imdb_omdb'
  | 'metacritic_omdb'
  | 'metacritic_user'
  | 'rotten_tomatoes_critics'
  | 'rotten_tomatoes_audience'
  | 'web_search';

export type ThemeMode = 'dark' | 'light';

export interface WebSourceLink {
  title: string;
  uri: string;
}

export interface RatingBreakdown {
  reviewCount?: number | null;
  bandedCountLabel?: string | null;
  positiveCount?: number | null;
  neutralCount?: number | null;
  negativeCount?: number | null;
  averageScore?: string | null;
  sentiment?: string | null;
  certified?: boolean;
  topCriticsScore?: number | null;
  topCriticsCount?: number | null;
  consensus?: string | null;
}

export interface Rating {
  provider: string;
  providerId: RatingProviderId;
  value: number | null;
  displayValue: string;
  scale: string;
  voteCount: number | null;
  sourceUrl: string | null;
  updatedAt: string;
  isAvailable: boolean;
  attributionNote?: string;
  breakdown?: RatingBreakdown;
}

export interface FinancialMetric {
  amount: number | null;
  currency: string;
  formatted: string;
  source: string;
  updatedAt: string | null;
  metricType?:
    | 'production_budget'
    | 'production_budget_estimate'
    | 'domestic_box_office'
    | 'international_box_office'
    | 'worldwide_box_office'
    | 'opening_weekend';
  notes?: string | null;
}

export interface Genre {
  id: number;
  name: string;
}

export interface CastMember {
  id: number;
  name: string;
  character: string;
  profilePath: string | null;
  wikidataId?: string | null;
}

export interface CrewMember {
  id: number;
  name: string;
  job: string;
  department: string;
  profilePath: string | null;
  roleCategory?: 'Director' | 'Screenplay' | 'Story' | 'Writer' | 'Producer' | string;
}

export interface VideoItem {
  id: string;
  key: string;
  name: string;
  site: string;
  type: string;
  official: boolean;
  url: string;
  embedUrl: string | null;
}

export interface ImageAsset {
  filePath: string;
  url: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  aspectRatio: number;
}


export type BoxOfficeResearchMode =
  | 'worldwide'
  | 'domestic'
  | 'inflation'
  | 'budget'
  | 'multiple'
  | 'opening'
  | 'decade';

export type BoxOfficeDecadeFilter = 'all' | '2020s' | '2010s' | '2000s' | '1990s' | 'classic';

export interface InflationAdjustmentInfo {
  nominalAmount: number;
  adjustedAmount: number;
  currency: 'USD';
  marketScope: 'US Domestic';
  releaseYear: number;
  referenceYear: number;
  indexSource: 'US BLS CPI-U Annual Average';
  cpiReleaseYear: number;
  cpiReferenceYear: number;
  note: string;
}

export interface MovieBoxOfficeBreakdown {
  worldwideAmount: number | null;
  domesticAmount: number | null;
  internationalAmount: number | null;
  openingWeekendAmount: number | null;
  budgetAmount: number | null;
  grossToBudgetMultiple: number | null;
  budgetUndisclosed?: boolean;
  inflationAdjustedDomestic?: InflationAdjustmentInfo | null;
  inflationUnavailableReason?: string | null;
  sources: {
    worldwide?: string | null;
    domestic?: string | null;
    opening?: string | null;
    budget?: string | null;
  };
}

export interface MovieSummary {
  id: string;
  tmdbId: number | null;
  imdbId: string | null;
  wikidataId: string | null;
  sourceProvider: 'tmdb' | 'wikidata' | 'google_search' | 'custom';
  title: string;
  originalTitle: string;
  releaseDate: string | null;
  releaseYear: number | null;
  overview: string;
  runtime: number | null;
  genres: Genre[];
  posterPath: string | null;
  backdropPath: string | null;
  originalLanguage: string;
  ratings: Rating[];
  popularity: number;
  matchScore?: number;
  mediaType?: 'movie' | 'series' | 'animation' | null;
  awards?: string | null;
  directorName?: string | null;
  castNames?: string[];
  webSources?: WebSourceLink[];
  chartRank?: number | null;
  boxOfficeAmount?: number | null;
  budgetAmount?: number | null;
  budgetUndisclosed?: boolean;
  boxOfficeBreakdown?: MovieBoxOfficeBreakdown | null;
  reviewSentiment?: string | null;
}

export interface BoxOfficeResearchResponse {
  mode: BoxOfficeResearchMode;
  decade: BoxOfficeDecadeFilter;
  results: MovieSummary[];
  totalPages: number;
  provider: 'tmdb' | 'wikidata' | 'google_search' | 'cinemeta';
  fallbackNotice: string | null;
  methodologyNote: string;
  referenceYear: number;
}

/** Rating-provider studio charts (Search -> Studio Charts). Box Office has its own research modes. */
export type StudioChartProvider = 'imdb' | 'rotten_tomatoes' | 'metascore';

export type StudioChartSection =
  | 'imdb_top_rated'
  | 'imdb_most_votes'
  | 'rt_tomatometer'
  | 'rt_most_reviewed'
  | 'mc_metascore'
  | 'mc_most_reviews';

export type StudioChartDecade = 'all' | '2020s' | '2010s' | '2000s' | '1990s' | '1980s' | '1970s' | 'classic';

export interface StudioChartResponse {
  provider: StudioChartProvider;
  section: StudioChartSection;
  decade: StudioChartDecade;
  results: MovieSummary[];
  totalPages: number;
  /** Plain statement of source, eligibility and sort order shown under the navigation. */
  methodologyNote: string;
  /** Set when the source could not be reached; results may be empty. */
  unavailableReason: string | null;
}

export interface Movie extends MovieSummary {
  tagline: string | null;
  productionCountries: string[];
  productionCompanies: string[];
  director: CrewMember | null;
  writers: CrewMember[];
  cast: CastMember[];
  certification: string | null;
  releaseStatus: string | null;
  budget: number | null;
  revenue: number | null;
  budgetInfo?: FinancialMetric | null;
  revenueInfo?: FinancialMetric | null;
  awards: string | null;
  keywords: string[];
  videos: VideoItem[];
  images: {
    backdrops: ImageAsset[];
    posters: ImageAsset[];
  };
  externalLinks: {
    homepage: string | null;
    imdbUrl: string | null;
    tmdbUrl: string | null;
    wikidataUrl: string | null;
    wikipediaUrl?: string | null;
  };
  similar: MovieSummary[];
  recommendations: MovieSummary[];
  metadataUpdatedAt: string;
  translationMeta?: {
    sourceLang: string;
    sourceVersion: string;
    translationVersion: string;
    translationMethod: string;
  };
}

export type WatchStatus = 'none' | 'planned' | 'watched';

export interface MovieUserState {
  movieId: string;
  watchStatus: WatchStatus;
  liked: boolean;
  disliked: boolean;
  personalRating: number | null; // Decimal 0.0 to 10.0
  notes: string;
  movieSnapshot: MovieSummary;
  watchedAt: string | null;
  updatedAt: string;
}

export interface PersonProfileDetail {
  id: number;
  name: string;
  bio: string | null;
  profilePath: string | null;
  knownForDepartment: string | null;
  birthday: string | null;
  placeOfBirth: string | null;
  imdbUrl: string | null;
  tmdbUrl: string | null;
  wikipediaUrl: string | null;
  movies: MovieSummary[];
}

export type SwipeStatus = 'pending' | 'keep' | 'skip';

export interface SelectionItem {
  movieId: string;
  movie: MovieSummary;
  addedAt: string;
  swipeStatus: SwipeStatus;
  position: number;
  isShortlisted: boolean;
}

export interface SwipeActionRecord {
  movieId: string;
  previousStatus: SwipeStatus;
  newStatus: SwipeStatus;
  timestamp: string;
}

export interface MovieList {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  items: SelectionItem[];
  rankedIds: string[];
  finalWinnerId: string | null;
}

export interface DuelHistoryRecord {
  id: string;
  listId: string;
  listName: string;
  status: 'active' | 'paused' | 'completed';
  rankedIds: string[];
  winnerId: string | null;
  winnerTitle: string | null;
  totalPicksDone: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface UserProfile {
  uid?: string;
  email?: string;
  username: string;
  firstName: string;
  lastName: string;
  avatarUrl: string;
  bio: string;
  memberSince: string;
}

export interface AssistantMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  recommendedMovieIds?: string[];
  recommendedMovies?: MovieSummary[];
  modelUsed?: string | null;
  streaming?: boolean;
  error?: boolean;
}

export interface AssistantConversation {
  id: string;
  title: string;
  listId: string | null;
  createdAt: string;
  updatedAt: string;
  messages: AssistantMessage[];
}

export interface HomeRecommendationItem {
  movie: MovieSummary;
  matchScore: number;
  reason: string;
  isStarterFallback: boolean;
  signals: string[];
}

export interface UserPreferences {
  favoriteGenres: string[];
  dislikedGenres: string[];
  favoriteActors: string[];
  favoriteDirectors: string[];
  preferredLanguages: string[];
  preferredRuntime: {
    min: number | null;
    max: number | null;
    label: 'short' | 'medium' | 'long' | 'any';
  };
  preferredDecades: string[];
  preferredPacing: 'fast' | 'balanced' | 'slow' | 'any';
  preferredAtmosphere: string[];
  contentRestrictions: string[];
}

export interface ScoringWeights {
  genrePreference: number;
  moodMatch: number;
  atmosphereAndPacing: number;
  runtimeSuitability: number;
  verifiedRatingQuality: number;
  castAndDirector: number;
  historyPreference: number;
}

export interface ViewingHistoryItem {
  movieId: string;
  title: string;
  posterPath: string | null;
  releaseYear: number | null;
  status: 'watched' | 'liked' | 'disliked' | 'planned';
  watchedAt: string;
  userRating: number | null;
  notes: string;
}

export type DiscoverMediaType = 'all' | 'movie' | 'series' | 'animation';

export interface DiscoverFilters {
  category:
    | 'trending'
    | 'popular'
    | 'top_rated'
    | 'imdb_top_100'
    | 'box_office_top_100'
    | 'rotten_tomatoes'
    | 'metascore_top_100'
    | 'now_playing'
    | 'hidden_gems'
    | 'plot_twist'
    | 'action'
    | 'scifi'
    | 'thriller'
    | 'mystery'
    | 'crime'
    | 'animation'
    | 'short'
    | 'long'
    | 'custom';
  mediaType?: DiscoverMediaType;
  genreId?: number | null;
  genreIds?: number[];
  minRating?: number | null;
  minImdbRating?: number | null;
  minRtRating?: number | null;
  minMetascore?: number | null;
  minBoxOffice?: number | null;
  yearFrom?: number | null;
  yearTo?: number | null;
  maxRuntime?: number | null;
  minRuntime?: number | null;
  runtimeTargetMinutes?: number | null;
  language?: string | null;
  sortBy?: 'popularity.desc' | 'vote_average.desc' | 'primary_release_date.desc' | 'revenue.desc';
  page?: number;
}

export interface RuntimeBoundsInfo {
  stepMinutes: number;
  minMinutes: number;
  maxMinutes: number;
  movieMaxMinutes: number;
  seriesEpisodeMaxMinutes: number;
  animationMaxMinutes: number;
}

export interface ProviderHealthStatus {
  id: 'tmdb' | 'omdb' | 'rotten_tomatoes' | 'wikidata' | 'gemini' | 'google_search' | 'cinemeta';
  name: string;
  configured: boolean;
  operational: boolean;
  mode: string;
  maskedKey: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  recentFailures: number;
  note: string;
}

export interface SystemHealthResponse {
  providers: ProviderHealthStatus[];
  gemini: {
    model: string;
    keyCount: number;
    keys: Array<{
      slot: string;
      masked: string;
      active: boolean;
      cooldownUntil: string | null;
      failures: number;
      lastSuccessAt: string | null;
    }>;
  };
  cache: {
    entries: number;
    hits: number;
    misses: number;
    aiCacheEntries: number;
  };
  languageDefault: 'en' | 'uz';
}

export interface AiRankedCandidate {
  movieId: string;
  title: string;
  matchScore: number;
  verdictUz: string;
  strengthsUz: string[];
  tradeoffsUz: string[];
  breakdown: {
    genre: number;
    mood: number;
    atmospherePacing: number;
    runtime: number;
    ratingQuality: number;
    castDirector: number;
    history: number;
  };
}

export interface AiRecommendationResult {
  topPickMovieId: string;
  summaryUz: string;
  rankings: AiRankedCandidate[];
  modelUsed: string;
  cached: boolean;
  generatedAt: string;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  recommendedMovieIds?: string[];
  error?: boolean;
}

export interface AiRankedListContext {
  listName: string;
  winnerTitle: string | null;
  rankedTitles: string[];
}

export interface AiMemoryViewingItem {
  title: string;
  releaseYear: number | null;
  status: 'watched' | 'liked' | 'disliked' | 'planned';
  userRating: number | null;
  notes: string;
}

export interface DuelTasteEvent {
  id: string;
  winnerId: string;
  winnerTitle: string;
  winnerGenres: string[];
  winnerYear: number | null;
  loserId: string;
  loserTitle: string;
  loserGenres: string[];
  loserYear: number | null;
  timestamp: string;
}

export interface MovieBatchEnrichmentPatch {
  ratings: Rating[];
  boxOfficeAmount?: number | null;
  budgetAmount?: number | null;
  budgetUndisclosed?: boolean;
  reviewSentiment?: string | null;
  awards?: string | null;
  runtime?: number | null;
  genres?: Genre[];
}

export interface AiParsedQueryResult {
  filters: Partial<DiscoverFilters>;
  explanation: string;
  modelUsed: string;
}

export interface SharedRankingSnapshot {
  slug: string;
  title: string;
  creatorName: string;
  winnerId: string | null;
  items: MovieSummary[];
  ratingsMap: Record<string, number>;
  viewCount: number;
  createdAt: string;
}

