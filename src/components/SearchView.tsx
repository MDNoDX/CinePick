import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  Loader2,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  discoverMoviesApi,
  enrichMoviesBatchApi,
  fetchStudioChartApi,
  parseNaturalSearchQueryApi,
} from '../lib/api/client';
import {
  fetchBoxOfficeResearchQueryFn,
  fetchGenresQueryFn,
  fetchRuntimeBoundsQueryFn,
  fetchSearchQueryFn,
  fetchSuggestQueryFn,
  queryKeys,
  serializeDiscoverFiltersKey,
} from '../lib/queries';
import { formatLanguageLabel, formatMoneyCompact, getPrimaryRating } from '../lib/assets';
import { type AppLanguage, boxOfficeHelp, COPY, getGenreLineLocalized, translateGenreName } from '../lib/i18n';
import type {
  BoxOfficeDecadeFilter,
  BoxOfficeResearchMode,
  DiscoverFilters,
  DiscoverMediaType,
  MovieBatchEnrichmentPatch,
  MovieList,
  MovieSummary,
  MovieUserState,
  Rating,
  RuntimeBoundsInfo,
  StudioChartDecade,
  StudioChartProvider,
  StudioChartSection,
  WatchStatus,
} from '../types/movie';
import { STUDIO_CHARTS, studioProviderForCategory } from '../lib/studioCharts';
import { ImdbLogoIcon, MetascoreBox, RtFreshTomatoIcon } from './common/StudioRatingBadges';
import { StudioChartNav } from './search/StudioChartNav';
import { StyledSelect } from './common/StyledSelect';
import { TargetListBar } from './common/TargetListBar';
import { MovieArtwork } from './movie/MovieArtwork';
import { MovieCard } from './movie/MovieCard';
import { MovieChartRow } from './movie/MovieChartRow';

interface SearchViewProps {
  lang: AppLanguage;
  initialQuery?: string;
  initialCategory?: DiscoverFilters['category'];
  lists: MovieList[];
  activeListId: string;
  recentSearches: string[];
  movieUserStates: Record<string, MovieUserState>;
  selectionIds: Set<string>;
  savedIds: Set<string>;
  userRatingMap: Map<string, number>;
  onSelectList: (listId: string) => void;
  onCreateList: (name: string) => string;
  onAddSearchHistory: (query: string) => void;
  onClearSearchHistory: () => void;
  onAdd: (movie: MovieSummary, targetListId?: string) => void;
  onRemove: (movieId: string, listId?: string) => void;
  onTogglePlanned?: (movie: MovieSummary) => void;
  onOpenDetails: (movieId: string) => void;
  onToggleSave?: (movie: MovieSummary) => void;
  onSetWatchStatus?: (movie: MovieSummary, status: WatchStatus) => void;
  onRateDecimal: (movie: MovieSummary, rating: number | null) => void;
  onOpenCustomAdd: (prefill?: string) => void;
  onRememberMovies?: (movies: MovieSummary[]) => void;
}

const MEDIA_TYPES: DiscoverMediaType[] = ['all', 'movie', 'series', 'animation'];

const CHART_KEYS: DiscoverFilters['category'][] = [
  'top_rated',
  'imdb_top_100',
  'metascore_top_100',
  'rotten_tomatoes',
  'box_office_top_100',
];

const DISCOVERY_CATEGORIES: DiscoverFilters['category'][] = [
  'trending',
  'popular',
  'now_playing',
  'hidden_gems',
  'plot_twist',
];

const CATEGORY_KEYS: DiscoverFilters['category'][] = [
  ...DISCOVERY_CATEGORIES,
  ...CHART_KEYS,
  'action',
  'scifi',
  'thriller',
  'mystery',
  'crime',
];

const BOX_OFFICE_MODES: BoxOfficeResearchMode[] = [
  'worldwide',
  'domestic',
  'inflation',
  'budget',
  'multiple',
  'opening',
  'decade',
];

const BOX_OFFICE_DECADES: BoxOfficeDecadeFilter[] = [
  'all',
  '2020s',
  '2010s',
  '2000s',
  '1990s',
  'classic',
];

const DEFAULT_RUNTIME_BOUNDS: RuntimeBoundsInfo = {
  stepMinutes: 30,
  minMinutes: 30,
  maxMinutes: 240,
  movieMaxMinutes: 240,
  seriesEpisodeMaxMinutes: 90,
  animationMaxMinutes: 150,
};

function mapInitialCategoryToFilters(
  initialCategory: DiscoverFilters['category']
): Pick<DiscoverFilters, 'category' | 'mediaType' | 'runtimeTargetMinutes'> {
  if (initialCategory === 'animation') {
    return { category: 'trending', mediaType: 'animation', runtimeTargetMinutes: null };
  }
  if (initialCategory === 'short') {
    return { category: 'trending', mediaType: 'all', runtimeTargetMinutes: 90 };
  }
  if (initialCategory === 'long') {
    return { category: 'trending', mediaType: 'all', runtimeTargetMinutes: 150 };
  }
  return { category: initialCategory, mediaType: 'all', runtimeTargetMinutes: null };
}

function readFiltersFromUrl(initialCategory: DiscoverFilters['category']): {
  urlQuery: string;
  filters: DiscoverFilters;
} {
  const mapped = mapInitialCategoryToFilters(initialCategory);
  if (typeof window === 'undefined') {
    return {
      urlQuery: '',
      filters: {
        ...mapped,
        genreId: null,
        minRating: null,
        yearFrom: null,
        yearTo: null,
        maxRuntime: null,
        language: null,
        sortBy: 'popularity.desc',
        page: 1,
      },
    };
  }
  const sp = new URLSearchParams(window.location.search);
  const mtParam = sp.get('type') as DiscoverMediaType | null;
  const catParam = sp.get('cat') as DiscoverFilters['category'] | null;
  const rtParam = sp.get('rt') ? Number(sp.get('rt')) : null;
  const genreParam = sp.get('genre') ? Number(sp.get('genre')) : null;
  const ratingParam = sp.get('rating') ? Number(sp.get('rating')) : null;
  const sortParam = sp.get('sort') as DiscoverFilters['sortBy'] | null;

  return {
    urlQuery: sp.get('q') || '',
    filters: {
      category:
        catParam && (CATEGORY_KEYS.includes(catParam) || catParam === 'custom')
          ? catParam
          : mapped.category,
      mediaType:
        mtParam && MEDIA_TYPES.includes(mtParam) ? mtParam : mapped.mediaType,
      genreId: genreParam && Number.isFinite(genreParam) ? genreParam : null,
      minRating: ratingParam && Number.isFinite(ratingParam) ? ratingParam : null,
      yearFrom: null,
      yearTo: null,
      maxRuntime: null,
      runtimeTargetMinutes:
        rtParam && Number.isFinite(rtParam) && rtParam >= 30 ? rtParam : mapped.runtimeTargetMinutes,
      language: null,
      sortBy:
        sortParam &&
        ['popularity.desc', 'vote_average.desc', 'primary_release_date.desc', 'revenue.desc'].includes(sortParam)
          ? sortParam
          : 'popularity.desc',
      page: 1,
    },
  };
}

function mergeRatingsWithPatch(existing: Rating[], incoming: Rating[]): Rating[] {
  const byProvider = new Map<string, Rating>();
  for (const r of existing) {
    byProvider.set(r.providerId, r);
  }
  for (const r of incoming) {
    const prev = byProvider.get(r.providerId);
    if (!prev || (!prev.isAvailable && r.isAvailable) || (r.breakdown?.reviewCount && !prev.breakdown?.reviewCount)) {
      byProvider.set(r.providerId, r);
    }
  }
  return Array.from(byProvider.values());
}

function mergeMovieWithPatch(movie: MovieSummary, patch?: MovieBatchEnrichmentPatch): MovieSummary {
  if (!patch) return movie;
  return {
    ...movie,
    ratings: patch.ratings?.length ? mergeRatingsWithPatch(movie.ratings, patch.ratings) : movie.ratings,
    boxOfficeAmount: movie.boxOfficeAmount ?? patch.boxOfficeAmount ?? null,
    budgetAmount: movie.budgetAmount ?? patch.budgetAmount ?? null,
    budgetUndisclosed: movie.budgetUndisclosed ?? patch.budgetUndisclosed,
    reviewSentiment: movie.reviewSentiment ?? patch.reviewSentiment ?? null,
    awards: movie.awards ?? patch.awards ?? null,
    runtime: movie.runtime ?? patch.runtime ?? null,
    genres: movie.genres.length > 0 ? movie.genres : patch.genres ?? [],
  };
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const clean = query.trim();
  if (!clean) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(clean.toLowerCase());
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <span className="text-[var(--accent)] font-semibold">{text.slice(idx, idx + clean.length)}</span>
      {text.slice(idx + clean.length)}
    </>
  );
}

export function SearchView({
  lang,
  initialQuery = '',
  initialCategory = 'trending',
  lists,
  activeListId,
  recentSearches,
  movieUserStates,
  selectionIds,
  savedIds,
  userRatingMap,
  onSelectList,
  onCreateList,
  onAddSearchHistory,
  onClearSearchHistory,
  onAdd,
  onRemove,
  onTogglePlanned,
  onOpenDetails,
  onToggleSave,
  onSetWatchStatus,
  onRateDecimal,
  onOpenCustomAdd,
  onRememberMovies,
}: SearchViewProps) {
  const t = COPY[lang];
  const initialFromUrl = useMemo(() => readFiltersFromUrl(initialCategory), []);

  // Search state
  const [query, setQuery] = useState(initialQuery || initialFromUrl.urlQuery);
  const [debouncedQuery, setDebouncedQuery] = useState((initialQuery || initialFromUrl.urlQuery).trim());
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);
  const [showDropdown, setShowDropdown] = useState(false);

  // Curated Discovery & Filters state
  const [filters, setFilters] = useState<DiscoverFilters>(initialFromUrl.filters);
  const [boMode, setBoMode] = useState<BoxOfficeResearchMode>('worldwide');
  const [boDecade, setBoDecade] = useState<BoxOfficeDecadeFilter>('all');
  // Rating-provider studios keep their own section; the decade follows the user across studios.
  const [studioSections, setStudioSections] = useState<Record<StudioChartProvider, StudioChartSection>>({
    imdb: STUDIO_CHARTS.imdb.sections[0],
    rotten_tomatoes: STUDIO_CHARTS.rotten_tomatoes.sections[0],
    metascore: STUDIO_CHARTS.metascore.sections[0],
  });
  const [studioDecade, setStudioDecade] = useState<StudioChartDecade>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [showGenresDrawer, setShowGenresDrawer] = useState(false);
  const [enrichmentPatches, setEnrichmentPatches] = useState<Record<string, MovieBatchEnrichmentPatch>>({});
  const [aiFilterLoading, setAiFilterLoading] = useState(false);
  const [aiFilterBanner, setAiFilterBanner] = useState<string | null>(null);
  const [aiFilterError, setAiFilterError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const requestedEnrichIdsRef = useRef<Set<string>>(new Set());
  const prevInitialCategoryRef = useRef<DiscoverFilters['category']>(initialCategory);

  const genresQuery = useQuery({
    queryKey: queryKeys.genres(),
    queryFn: fetchGenresQueryFn,
    staleTime: 60 * 60_000,
  });
  const genres = genresQuery.data ?? [];

  const runtimeBoundsQuery = useQuery({
    queryKey: queryKeys.runtimeBounds(),
    queryFn: fetchRuntimeBoundsQueryFn,
    staleTime: 60 * 60_000,
  });
  const runtimeBounds = runtimeBoundsQuery.data ?? DEFAULT_RUNTIME_BOUNDS;

  const trimmedQuery = query.trim();
  const isSearchMode = trimmedQuery.length > 0;
  const activeMediaType: DiscoverMediaType = filters.mediaType || 'all';
  const isBoxOfficeMode = !isSearchMode && filters.category === 'box_office_top_100';
  const studioProvider = isSearchMode ? null : studioProviderForCategory(filters.category);
  const studioSection = studioProvider ? studioSections[studioProvider] : null;
  const queryClient = useQueryClient();
  const serializedFilters = useMemo(() => serializeDiscoverFiltersKey(filters), [filters]);

  const discoverQuery = useInfiniteQuery({
    queryKey: queryKeys.discover(lang, serializedFilters),
    queryFn: ({ pageParam, signal }) =>
      discoverMoviesApi({ ...filters, page: pageParam }, signal, lang, { fast: true }),
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) =>
      allPages.length < (lastPage.totalPages || 1) ? allPages.length + 1 : undefined,
    placeholderData: keepPreviousData,
    enabled: !isSearchMode && !isBoxOfficeMode && !studioProvider,
    staleTime: 5 * 60_000,
  });

  const discoverOptionsFor = (category: DiscoverFilters['category']) => {
    const next: DiscoverFilters = { ...filters, category, genreId: null, genreIds: [], page: 1 };
    return {
      queryKey: queryKeys.discover(lang, serializeDiscoverFiltersKey(next)),
      queryFn: ({ pageParam, signal }: { pageParam: number; signal: AbortSignal }) =>
        discoverMoviesApi({ ...next, page: pageParam }, signal, lang, { fast: true }),
      initialPageParam: 1,
      getNextPageParam: (lastPage: { totalPages: number }, allPages: unknown[]) =>
        allPages.length < (lastPage.totalPages || 1) ? allPages.length + 1 : undefined,
      staleTime: 5 * 60_000,
    };
  };
  const prefetchDiscoverCategory = (category: DiscoverFilters['category']) => {
    if (category === filters.category) return;
    void queryClient.prefetchInfiniteQuery(discoverOptionsFor(category));
  };

  // Once the visible list has loaded, quietly load the other quick sections so switching is instant.
  const discoverReady = discoverQuery.isSuccess && !discoverQuery.isPlaceholderData;
  useEffect(() => {
    if (!discoverReady || isSearchMode) return;
    const handle = window.setTimeout(() => DISCOVERY_CATEGORIES.forEach((c) => prefetchDiscoverCategory(c)), 700);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discoverReady, lang, filters.mediaType, isSearchMode]);

  const studioQueryOptions = (provider: StudioChartProvider, section: StudioChartSection) => ({
    queryKey: queryKeys.studioChart(lang, provider, section, studioDecade, activeMediaType),
    queryFn: ({ pageParam, signal }: { pageParam: number; signal: AbortSignal }) =>
      fetchStudioChartApi(
        { provider, section, decade: studioDecade, mediaType: activeMediaType, page: pageParam },
        signal,
        lang
      ),
    initialPageParam: 1,
    getNextPageParam: (lastPage: { totalPages: number }, allPages: unknown[]) =>
      allPages.length < (lastPage.totalPages || 1) ? allPages.length + 1 : undefined,
    staleTime: 30 * 60_000,
  });

  const studioQuery = useInfiniteQuery({
    ...studioQueryOptions(studioProvider ?? 'imdb', studioSection ?? 'imdb_top_rated'),
    placeholderData: keepPreviousData,
    enabled: Boolean(studioProvider && studioSection),
  });

  const prefetchStudioSection = (section: StudioChartSection) => {
    if (!studioProvider) return;
    void queryClient.prefetchInfiniteQuery(studioQueryOptions(studioProvider, section));
  };

  const boxOfficeQuery = useInfiniteQuery({
    queryKey: queryKeys.boxOffice(lang, boMode, boDecade, activeMediaType),
    queryFn: ({ pageParam, signal }) =>
      fetchBoxOfficeResearchQueryFn(
        {
          mode: boMode,
          decade: boDecade,
          mediaType: activeMediaType,
          page: pageParam,
          fast: true,
        },
        lang,
        signal
      ),
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) =>
      allPages.length < (lastPage.totalPages || 1) ? allPages.length + 1 : undefined,
    placeholderData: keepPreviousData,
    enabled: isBoxOfficeMode,
    staleTime: 5 * 60_000,
    // A cold server answers before budgets are loaded; ask again shortly until they arrive.
    refetchInterval: (query) => {
      const first = query.state.data?.pages?.[0]?.results;
      const partial = Array.isArray(first) && first.length > 0 && !first.some((m) => m.budgetAmount);
      return partial && query.state.dataUpdateCount < 6 ? 4000 : false;
    },
  });

  const activeCuratedPages = studioProvider
    ? studioQuery.data?.pages ?? []
    : isBoxOfficeMode
    ? boxOfficeQuery.data?.pages ?? []
    : discoverQuery.data?.pages ?? [];
  const studioFirstPage = studioProvider ? studioQuery.data?.pages?.[0] ?? null : null;
  const boMethodologyNote = isBoxOfficeMode
    ? boxOfficeQuery.data?.pages?.[0]?.methodologyNote ?? null
    : null;

  const rawDiscoverMovies = useMemo(() => {
    const seen = new Set<string>();
    const combined: MovieSummary[] = [];
    for (const page of activeCuratedPages) {
      for (const m of page.results) {
        if (!seen.has(m.id)) {
          seen.add(m.id);
          combined.push(m);
        }
      }
    }
    return combined;
  }, [activeCuratedPages]);

  const discoverMovies = useMemo(
    () => rawDiscoverMovies.map((m) => mergeMovieWithPatch(m, enrichmentPatches[m.id])),
    [rawDiscoverMovies, enrichmentPatches]
  );

  const isDiscoverInitialLoading = studioProvider
    ? studioQuery.isLoading ||
      (studioQuery.isFetching && !studioQuery.isFetchingNextPage && rawDiscoverMovies.length === 0)
    : isBoxOfficeMode
    ? boxOfficeQuery.isLoading ||
      (boxOfficeQuery.isFetching && !boxOfficeQuery.isFetchingNextPage && rawDiscoverMovies.length === 0)
    : discoverQuery.isLoading ||
      (discoverQuery.isFetching && !discoverQuery.isFetchingNextPage && rawDiscoverMovies.length === 0);
  const discoverLoadingMore = studioProvider
    ? studioQuery.isFetchingNextPage
    : isBoxOfficeMode
    ? boxOfficeQuery.isFetchingNextPage
    : discoverQuery.isFetchingNextPage;
  const discoverHasNextPage = studioProvider
    ? studioQuery.hasNextPage
    : isBoxOfficeMode
    ? boxOfficeQuery.hasNextPage
    : discoverQuery.hasNextPage;
  const fetchNextDiscoverPage = studioProvider
    ? studioQuery.fetchNextPage
    : isBoxOfficeMode
    ? boxOfficeQuery.fetchNextPage
    : discoverQuery.fetchNextPage;
  // A studio section change keeps the previous rows visible (placeholder) but dims them.
  const studioShowingStale = Boolean(studioProvider && studioQuery.isPlaceholderData);
  const activeRuntimeCeiling = useMemo(() => {
    if (activeMediaType === 'series') return runtimeBounds.seriesEpisodeMaxMinutes;
    if (activeMediaType === 'animation') return runtimeBounds.animationMaxMinutes;
    return runtimeBounds.movieMaxMinutes;
  }, [activeMediaType, runtimeBounds]);

  const runtimeSteps = useMemo(() => {
    const step = runtimeBounds.stepMinutes || 30;
    const steps: number[] = [];
    for (let m = step; m <= activeRuntimeCeiling; m += step) {
      steps.push(m);
    }
    return steps.length > 0 ? steps : [30, 60, 90, 120, 150, 180];
  }, [activeRuntimeCeiling, runtimeBounds.stepMinutes]);

  const filteredGenres = useMemo(
    () => genres.filter((g) => g.id !== 16 && !/^animat/i.test(g.name)),
    [genres]
  );

  const selectedGenreIds = useMemo(
    () => filters.genreIds ?? (filters.genreId ? [filters.genreId] : []),
    [filters.genreIds, filters.genreId]
  );

  const handleToggleGenre = (gId: number) => {
    const current = filters.genreIds ?? (filters.genreId ? [filters.genreId] : []);
    let next: number[];
    if (current.includes(gId)) {
      next = current.filter((id) => id !== gId);
    } else {
      next = [...current, gId];
    }

    setFilters((prev) => ({
      ...prev,
      category: next.length > 0 ? 'custom' : 'trending',
      genreId: next[0] ?? null,
      genreIds: next,
      page: 1,
    }));
  };

  const handleClearGenres = () => {
    setFilters((prev) => ({
      ...prev,
      category: 'trending',
      genreId: null,
      genreIds: [],
      page: 1,
    }));
  };

  useEffect(() => {
    if (initialQuery && initialQuery !== query) {
      setQuery(initialQuery);
    }
  }, [initialQuery]);

  useEffect(() => {
    if (prevInitialCategoryRef.current === initialCategory) return;
    prevInitialCategoryRef.current = initialCategory;
    const mapped = mapInitialCategoryToFilters(initialCategory);
    setFilters((prev) => ({ ...prev, ...mapped, page: 1 }));
  }, [initialCategory]);

  useEffect(() => {
    if (!showFilters && !showGenresDrawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowFilters(false);
        setShowGenresDrawer(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showFilters, showGenresDrawer]);

  // Sync active filters & search query to URL parameters cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams();
    const cleanQ = query.trim();
    if (cleanQ) sp.set('q', cleanQ);
    if (filters.mediaType && filters.mediaType !== 'all') sp.set('type', filters.mediaType);
    if (filters.category && filters.category !== 'trending') sp.set('cat', filters.category);
    if (filters.genreId) sp.set('genre', String(filters.genreId));
    if (filters.minRating) sp.set('rating', String(filters.minRating));
    if (filters.runtimeTargetMinutes) sp.set('rt', String(filters.runtimeTargetMinutes));
    if (filters.sortBy && filters.sortBy !== 'popularity.desc') sp.set('sort', filters.sortBy);
    const nextSearch = sp.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  }, [filters, query]);

  // Remember discovered items & run non-blocking background batch enrichment
  useEffect(() => {
    if (isSearchMode || studioProvider || rawDiscoverMovies.length === 0) return;
    onRememberMovies?.(discoverMovies);

    const needsEnrichment = discoverMovies.filter((m) => {
      if (requestedEnrichIdsRef.current.has(m.id)) return false;
      const hasRt = m.ratings.some((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable);
      const hasMc = m.ratings.some((r) => r.providerId === 'metacritic_omdb' && r.isAvailable);
      const needsBox = filters.category === 'box_office_top_100' && !m.boxOfficeAmount;
      return !hasRt || !hasMc || needsBox;
    });

    if (needsEnrichment.length === 0) return;

    const batch = needsEnrichment.slice(0, 24);
    for (const item of batch) {
      requestedEnrichIdsRef.current.add(item.id);
    }

    const controller = new AbortController();
    enrichMoviesBatchApi(
      batch.map((m) => ({
        id: m.id,
        imdbId: m.imdbId,
        title: m.originalTitle || m.title,
        releaseYear: m.releaseYear,
        mediaType: m.mediaType ?? null,
      })),
      controller.signal
    )
      .then((patches) => {
        if (!patches || Object.keys(patches).length === 0) return;
        setEnrichmentPatches((prev) => ({ ...prev, ...patches }));
        const patchedList = batch
          .filter((m) => patches[m.id])
          .map((m) => mergeMovieWithPatch(m, patches[m.id]));
        if (patchedList.length > 0) {
          onRememberMovies?.(patchedList);
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, [isSearchMode, studioProvider, rawDiscoverMovies, discoverMovies, filters.category, onRememberMovies]);

  // Debounce autocomplete query cleanly for TanStack Query
  useEffect(() => {
    if (!trimmedQuery) {
      setDebouncedQuery('');
      setSubmittedQuery('');
      setActiveSuggestionIdx(-1);
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmedQuery);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [trimmedQuery]);

  const isSubmittedActive = submittedQuery.length > 0 && submittedQuery === trimmedQuery;

  const suggestQuery = useQuery({
    queryKey: queryKeys.suggest(debouncedQuery, activeMediaType),
    queryFn: ({ signal }) => fetchSuggestQueryFn(debouncedQuery, activeMediaType, signal),
    enabled: debouncedQuery.length > 0 && !isSubmittedActive,
    placeholderData: keepPreviousData,
    staleTime: 2 * 60_000,
  });

  const fullSearchQuery = useQuery({
    queryKey: queryKeys.search(lang, activeMediaType, submittedQuery),
    queryFn: ({ signal }) => fetchSearchQueryFn(submittedQuery, 1, lang, activeMediaType, signal),
    enabled: isSubmittedActive,
    placeholderData: keepPreviousData,
    staleTime: 3 * 60_000,
  });

  const activeSearchQuery = isSubmittedActive ? fullSearchQuery : suggestQuery;
  const searchResults = useMemo(
    () => (trimmedQuery ? activeSearchQuery.data?.results ?? [] : []),
    [trimmedQuery, activeSearchQuery.data?.results]
  );
  const totalResults = trimmedQuery ? activeSearchQuery.data?.totalResults ?? 0 : 0;
  const searchLoading =
    Boolean(trimmedQuery) &&
    (debouncedQuery !== trimmedQuery || activeSearchQuery.isFetching);
  const searchError =
    trimmedQuery && activeSearchQuery.error
      ? activeSearchQuery.error instanceof Error
        ? activeSearchQuery.error.message
        : 'Search error.'
      : null;
  const hasSearched = Boolean(trimmedQuery) && activeSearchQuery.isFetched && debouncedQuery === trimmedQuery;

  useEffect(() => {
    if (searchResults.length > 0) {
      setActiveSuggestionIdx(-1);
      onRememberMovies?.(searchResults);
    }
  }, [searchResults, onRememberMovies]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedQuery) return;
    setShowDropdown(false);
    onAddSearchHistory(trimmedQuery);
    if (activeSuggestionIdx >= 0 && searchResults[activeSuggestionIdx]) {
      onRememberMovies?.([searchResults[activeSuggestionIdx]]);
      onOpenDetails(searchResults[activeSuggestionIdx].id);
      return;
    }
    setDebouncedQuery(trimmedQuery);
    setSubmittedQuery(trimmedQuery);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown || searchResults.length === 0) return;
    const maxIdx = Math.min(searchResults.length, 7) - 1;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev < maxIdx ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev > 0 ? prev - 1 : maxIdx));
    } else if (e.key === 'Escape') {
      setShowDropdown(false);
      setActiveSuggestionIdx(-1);
    }
  };

  const handlePickSuggestion = (movie: MovieSummary) => {
    onAddSearchHistory(trimmedQuery || movie.title);
    setShowDropdown(false);
    onRememberMovies?.([movie]);
    onOpenDetails(movie.id);
  };

  const handleApplyAiFilter = async () => {
    if (trimmedQuery.length < 3 || aiFilterLoading) return;
    setAiFilterLoading(true);
    setAiFilterError(null);
    setShowDropdown(false);
    try {
      const parsed = await parseNaturalSearchQueryApi(trimmedQuery, lang);
      onAddSearchHistory(trimmedQuery);
      setFilters({
        category: parsed.filters.category || 'custom',
        mediaType: parsed.filters.mediaType || 'all',
        genreId: parsed.filters.genreId ?? parsed.filters.genreIds?.[0] ?? null,
        genreIds: parsed.filters.genreIds ?? [],
        minRating: null,
        minImdbRating: parsed.filters.minImdbRating ?? null,
        minRtRating: parsed.filters.minRtRating ?? null,
        minMetascore: parsed.filters.minMetascore ?? null,
        minBoxOffice: parsed.filters.minBoxOffice ?? null,
        yearFrom: parsed.filters.yearFrom ?? null,
        yearTo: parsed.filters.yearTo ?? null,
        minRuntime: null,
        maxRuntime: null,
        runtimeTargetMinutes: parsed.filters.runtimeTargetMinutes ?? null,
        language: null,
        sortBy: parsed.filters.sortBy || 'popularity.desc',
        page: 1,
      });
      setAiFilterBanner(parsed.explanation);
      setDebouncedQuery('');
      setSubmittedQuery('');
      setQuery('');
    } catch (err) {
      setAiFilterError(err instanceof Error ? err.message : 'Unable to parse filter.');
    } finally {
      setAiFilterLoading(false);
    }
  };

  const handleClearAiFilter = () => {
    setAiFilterBanner(null);
    setAiFilterError(null);
    setFilters({
      category: 'trending',
      mediaType: 'all',
      genreId: null,
      genreIds: [],
      minRating: null,
      minImdbRating: null,
      minRtRating: null,
      minMetascore: null,
      minBoxOffice: null,
      yearFrom: null,
      yearTo: null,
      minRuntime: null,
      maxRuntime: null,
      runtimeTargetMinutes: null,
      language: null,
      sortBy: 'popularity.desc',
      page: 1,
    });
  };

  const handleSelectMediaType = (nextType: DiscoverMediaType) => {
    const nextCeiling =
      nextType === 'series'
        ? runtimeBounds.seriesEpisodeMaxMinutes
        : nextType === 'animation'
        ? runtimeBounds.animationMaxMinutes
        : runtimeBounds.movieMaxMinutes;
    setFilters((prev) => ({
      ...prev,
      mediaType: nextType,
      runtimeTargetMinutes:
        prev.runtimeTargetMinutes && prev.runtimeTargetMinutes > nextCeiling
          ? null
          : prev.runtimeTargetMinutes,
      page: 1,
    }));
  };

  return (
    <div className="space-y-6 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          {t.search.title}
        </h1>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isSearchMode && (
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                showFilters
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span>{lang === 'uz' ? 'Filtrlar' : 'Filters'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenCustomAdd(query.trim())}
            className="cp-surface inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
          >
            <Plus className="h-4 w-4 text-[var(--accent)]" />
            <span>{t.search.addManualBtn}</span>
          </button>
        </div>
      </div>

      {/* Top Segmented Controls: Media Types (left) & Studio Charts (right) */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Media Types */}
        <div
          role="tablist"
          aria-label={t.search.contentTypeAria}
          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-1 shrink-0"
        >
          {MEDIA_TYPES.map((mt) => {
            const active = activeMediaType === mt;
            return (
              <button
                key={mt}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectMediaType(mt)}
                className={`min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                  active
                    ? 'cp-accent-btn shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.search.mediaTypes[mt]}
              </button>
            );
          })}
        </div>

        {/* Studio Charts */}
        <div
          role="tablist"
          aria-label={t.search.studioChartsAria}
          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-1"
        >
          {CHART_KEYS.map((ck) => {
            const active = filters.category === ck;
            return (
              <button
                key={ck}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    category: ck,
                    genreId: null,
                    genreIds: [],
                    page: 1,
                  }))
                }
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                  active
                    ? 'cp-accent-btn shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
                }`}
              >
                {ck === 'top_rated' && <Star className="h-3.5 w-3.5 fill-[#F5C518] text-[#F5C518]" aria-hidden="true" />}
                {ck === 'imdb_top_100' && <ImdbLogoIcon />}
                {ck === 'metascore_top_100' && <MetascoreBox score={null} />}
                {ck === 'rotten_tomatoes' && <RtFreshTomatoIcon />}
                {ck === 'box_office_top_100' && (
                  <span className="font-mono-num text-sm font-bold text-emerald-500" aria-hidden="true">$</span>
                )}
                <span className={ck === 'imdb_top_100' ? 'sr-only' : undefined}>{t.discover.categories[ck]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <TargetListBar
        lists={lists}
        activeListId={activeListId}
        lang={lang}
        onSelectList={onSelectList}
        onCreateList={onCreateList}
      />

      {/* Search Box */}
      <div className="relative z-20">
        <form onSubmit={handleSubmit} className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onFocus={() => setShowDropdown(true)}
            onBlur={() => window.setTimeout(() => setShowDropdown(false), 180)}
            onChange={(e) => {
              setSubmittedQuery('');
              setQuery(e.target.value);
              setShowDropdown(true);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t.search.placeholder}
            aria-label={t.search.title}
            className={`h-13 w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-12 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/25 ${
              query.trim().length >= 3 ? 'pr-40' : 'pr-20'
            }`}
          />
          <div className="absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
            {searchLoading && <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />}
            {query.trim().length >= 3 && (
              <button
                type="button"
                disabled={aiFilterLoading}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void handleApplyAiFilter()}
                className="cp-accent-btn inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-semibold whitespace-nowrap disabled:opacity-60"
              >
                {aiFilterLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>{aiFilterLoading ? t.search.aiFilterApplying : t.search.aiFilter}</span>
              </button>
            )}
            {query && (
              <button
                type="button"
                onClick={() => {
                  setSubmittedQuery('');
                  setDebouncedQuery('');
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label={t.common.clear}
                className="flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </form>

        {aiFilterError && (
          <p className="mt-2 text-xs text-[var(--danger)]">{aiFilterError}</p>
        )}

        {/* Live 1-Char Autocomplete Dropdown */}
        {showDropdown && isSearchMode && searchResults.length > 0 && (
          <div
            role="listbox"
            aria-label={t.search.title}
            className="cp-surface absolute left-0 right-0 top-[calc(100%+8px)] overflow-hidden rounded-xl shadow-2xl"
          >
            {searchResults.slice(0, 7).map((item, idx) => {
              const inList = selectionIds.has(item.id);
              const rating = getPrimaryRating(item);
              const isHighlighted = idx === activeSuggestionIdx;
              return (
                <div
                  key={item.id}
                  role="option"
                  aria-selected={isHighlighted}
                  className={`flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-2.5 last:border-b-0 transition-colors ${
                    isHighlighted ? 'bg-[var(--bg-inset)]' : 'hover:bg-[var(--bg-inset)]/70'
                  }`}
                >
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handlePickSuggestion(item);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <div className="h-12 w-9 shrink-0 overflow-hidden rounded bg-[var(--bg-inset)]">
                      <MovieArtwork
                        src={item.posterPath || item.backdropPath}
                        imdbId={item.imdbId}
                        alt={item.title}
                        variant="poster"
                        className="h-full w-full"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                        <HighlightMatch text={item.title} query={query} />
                        {item.releaseYear ? ` (${item.releaseYear})` : ''}
                      </p>
                      <p className="truncate text-xs text-[var(--text-muted)]">
                        {[
                          item.castNames && item.castNames.length > 0
                            ? item.castNames.slice(0, 2).join(', ')
                            : null,
                          item.genres.length > 0 ? getGenreLineLocalized(item.genres, lang, 2) : null,
                          formatLanguageLabel(item.originalLanguage),
                          rating ? `IMDb ${rating.value?.toFixed(1)}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (inList) onRemove(item.id);
                      else {
                        onAddSearchHistory(query.trim());
                        onRememberMovies?.([item]);
                        onAdd(item);
                      }
                    }}
                    className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                      inList
                        ? 'border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'cp-accent-btn'
                    }`}
                  >
                    {inList ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                    <span>{inList ? t.common.added : t.common.add}</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Searches */}
      {recentSearches.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] mr-1">
            <Clock className="h-3.5 w-3.5" />
            <span>{t.search.recentTitle}:</span>
          </span>
          {recentSearches.map((term) => (
            <button
              key={term}
              type="button"
              onClick={() => {
                setDebouncedQuery(term);
                setSubmittedQuery(term);
                setQuery(term);
              }}
              className="cp-surface min-h-[32px] rounded-lg px-3 py-1 text-xs text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              {term}
            </button>
          ))}
          <button
            type="button"
            onClick={onClearSearchHistory}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 py-1 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <Trash2 className="h-3 w-3" />
            <span>{t.common.clear}</span>
          </button>
        </div>
      )}

      {/* Search Results Mode */}
      {isSearchMode ? (
        <div className="space-y-4">
          {searchError && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-[var(--danger)]">
              {searchError}
            </div>
          )}

          {hasSearched && !searchLoading && searchResults.length === 0 && !searchError ? (
            <div className="cp-surface rounded-2xl p-8 text-center space-y-4">
              <p className="font-display text-lg font-semibold text-[var(--text-primary)]">
                {t.search.notFoundTitle}
              </p>
              <p className="text-sm text-[var(--text-secondary)]">{t.search.notFoundDesc}</p>
              <button
                type="button"
                onClick={() => onOpenCustomAdd(query.trim())}
                className="cp-accent-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl px-5 py-2 text-xs font-semibold"
              >
                <Plus className="h-4 w-4" />
                <span>{t.search.addManualBtn}</span>
              </button>
            </div>
          ) : searchResults.length > 0 ? (
            <>
              <p className="text-xs text-[var(--text-muted)]">
                {t.search.resultsCount.replace('{count}', String(totalResults))}
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {searchResults.map((movie) => (
                  <MovieCard
                    key={movie.id}
                    movie={movie}
                    lang={lang}
                    lists={lists}
                    userState={movieUserStates[movie.id] ?? null}
                    userRating={userRatingMap.get(movie.id) ?? null}
                    isSelected={selectionIds.has(movie.id)}
                    isSaved={savedIds.has(movie.id)}
                    rankBadge={movie.chartRank ?? null}
                    extraMetaTag={movie.boxOfficeAmount ? formatMoneyCompact(movie.boxOfficeAmount, lang) : null}
                    onAdd={(m, listId) => {
                      onAddSearchHistory(query.trim());
                      onAdd(m, listId);
                    }}
                    onRemove={onRemove}
                    onTogglePlanned={onTogglePlanned}
                    onOpenDetails={onOpenDetails}
                    onToggleSave={onToggleSave}
                    onSetWatchStatus={onSetWatchStatus}
                    onRateDecimal={onRateDecimal}
                  />
                ))}
              </div>
            </>
          ) : null}
        </div>
      ) : (
        /* Curated Discovery & Filters Mode */
        <div className="space-y-5">
          {aiFilterBanner && (
            <div className="cp-surface flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--accent)]/40 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                    {t.search.aiFilterBannerTitle}
                  </p>
                  <p className="text-xs text-[var(--text-primary)]">{aiFilterBanner}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClearAiFilter}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
                <span>{t.search.aiFilterClear}</span>
              </button>
            </div>
          )}

          {/* Primary Category Chips & Dedicated Genres Drawer Trigger (not for rating studios) */}
          {!studioProvider && (
          <div className="flex flex-wrap items-center gap-2">
            {DISCOVERY_CATEGORIES.map((catId) => {
              const active = filters.category === catId && selectedGenreIds.length === 0;
              return (
                <button
                  key={catId}
                  type="button"
                  onPointerEnter={() => prefetchDiscoverCategory(catId)}
                  onFocus={() => prefetchDiscoverCategory(catId)}
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      category: catId,
                      genreId: null,
                      genreIds: [],
                      page: 1,
                    }))
                  }
                  className={`min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'cp-accent-btn'
                      : 'cp-surface text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t.discover.categories[catId]}
                </button>
              );
            })}

            {/* Dedicated Genres Drawer Toggle Button */}
            <button
              type="button"
              onClick={() => setShowGenresDrawer((v) => !v)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                showGenresDrawer || selectedGenreIds.length > 0
                  ? 'border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'cp-surface text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Tags className="h-3.5 w-3.5" />
              <span>{t.search.genresLabel}</span>
              {selectedGenreIds.length > 0 && (
                <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-xs font-bold text-[var(--accent-ink)]">
                  {selectedGenreIds.length}
                </span>
              )}
              {showGenresDrawer ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
          )}

          {/* Dedicated Genres Multi-Select Drawer / Mobile Bottom Sheet */}
          {showGenresDrawer && !studioProvider && (
            <>
              <div
                aria-hidden="true"
                onClick={() => setShowGenresDrawer(false)}
                className="fixed inset-0 z-(--z-modal) bg-black/55 backdrop-blur-xs sm:hidden"
              />
              <div
                role="dialog"
                aria-label={lang === 'uz' ? 'Janrlar' : 'Genres'}
                className="cp-surface fixed inset-x-0 bottom-0 z-(--z-modal) flex max-h-[82dvh] flex-col rounded-t-3xl border border-[var(--border-subtle)] shadow-2xl sm:static sm:inset-auto sm:z-auto sm:max-h-none sm:rounded-xl sm:shadow-sm"
              >
                <div
                  aria-hidden="true"
                  className="mx-auto my-2.5 h-1.5 w-10 shrink-0 rounded-full bg-[var(--border-strong)] sm:hidden"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 pb-3 pt-1 sm:p-4 sm:pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {lang === 'uz' ? "Janrlar bo'yicha saralash" : 'Filter by genres'}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                      {selectedGenreIds.length} {lang === 'uz' ? 'tanlandi' : 'selected'}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    {selectedGenreIds.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearGenres}
                        className="min-h-[36px] text-xs text-[var(--accent)] hover:underline"
                      >
                        {lang === 'uz' ? 'Tozalash' : 'Clear all'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowGenresDrawer(false)}
                      aria-label={t.common.close}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)] sm:hidden"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 overflow-y-auto p-4 sm:gap-1.5 sm:pt-3">
                  {filteredGenres.map((g) => {
                    const isSel = selectedGenreIds.includes(g.id);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => handleToggleGenre(g.id)}
                        className={`inline-flex min-h-[44px] sm:min-h-[32px] items-center gap-1.5 rounded-lg px-3 py-1.5 sm:px-2.5 sm:py-1 text-xs font-medium transition-colors ${
                          isSel
                            ? 'cp-accent-btn font-semibold shadow-xs'
                            : 'border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {isSel && <Check className="h-3 w-3 stroke-[3]" />}
                        <span>{translateGenreName(g.name, lang)}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 sm:hidden">
                  <button
                    type="button"
                    onClick={() => setShowGenresDrawer(false)}
                    className="cp-accent-btn min-h-[44px] w-full rounded-xl text-xs font-semibold"
                  >
                    {t.search.doneBtn}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Expandable Multi-Provider Rating & Range Filters / Mobile Bottom Sheet */}
          {showFilters && (
            <>
              <div
                aria-hidden="true"
                onClick={() => setShowFilters(false)}
                className="fixed inset-0 z-(--z-modal) bg-black/55 backdrop-blur-xs sm:hidden"
              />
              <div
                role="dialog"
                aria-label={lang === 'uz' ? 'Filtrlar' : 'Filters'}
                className="cp-surface fixed inset-x-0 bottom-0 z-(--z-modal) flex max-h-[82dvh] flex-col rounded-t-3xl border border-[var(--border-subtle)] shadow-2xl sm:static sm:inset-auto sm:z-auto sm:max-h-none sm:rounded-xl sm:shadow-none"
              >
                <div
                  aria-hidden="true"
                  className="mx-auto my-2.5 h-1.5 w-10 shrink-0 rounded-full bg-[var(--border-strong)] sm:hidden"
                />
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 pb-3 pt-1 sm:hidden">
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    {lang === 'uz' ? 'Filtrlar' : 'Filters'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowFilters(false)}
                    aria-label={t.common.close}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 overflow-y-auto p-4 sm:p-5 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1.5">
                    <label htmlFor="disc-imdb-rating" className="block text-xs font-medium text-[var(--text-secondary)]">
                      IMDb {lang === 'uz' ? 'min ball' : 'Min Rating'}
                    </label>
                    <StyledSelect
                      id="disc-imdb-rating"
                      value={filters.minImdbRating ?? ''}
                      onChange={(e) =>
                        setFilters((prev) => ({
                          ...prev,
                          category: 'custom',
                          minImdbRating: e.target.value ? Number(e.target.value) : null,
                          page: 1,
                        }))
                      }
                      className="h-11 sm:h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    >
                      <option value="">{t.discover.anyScore}</option>
                      <option value="6.5">6.5+</option>
                      <option value="7">7.0+</option>
                      <option value="7.5">7.5+</option>
                      <option value="8">8.0+</option>
                      <option value="8.5">8.5+</option>
                    </StyledSelect>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="disc-rt-rating" className="block text-xs font-medium text-[var(--text-secondary)]">
                      Rotten Tomatoes {lang === 'uz' ? 'min foiz' : 'Min %'}
                    </label>
                    <StyledSelect
                      id="disc-rt-rating"
                      value={filters.minRtRating ?? ''}
                      onChange={(e) =>
                        setFilters((prev) => ({
                          ...prev,
                          category: 'custom',
                          minRtRating: e.target.value ? Number(e.target.value) : null,
                          page: 1,
                        }))
                      }
                      className="h-11 sm:h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    >
                      <option value="">{t.discover.anyScore}</option>
                      <option value="60">60%+</option>
                      <option value="70">70%+</option>
                      <option value="80">80%+</option>
                      <option value="90">90%+</option>
                    </StyledSelect>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="disc-meta-rating" className="block text-xs font-medium text-[var(--text-secondary)]">
                      Metascore {lang === 'uz' ? 'min ball' : 'Min Metascore'}
                    </label>
                    <StyledSelect
                      id="disc-meta-rating"
                      value={filters.minMetascore ?? ''}
                      onChange={(e) =>
                        setFilters((prev) => ({
                          ...prev,
                          category: 'custom',
                          minMetascore: e.target.value ? Number(e.target.value) : null,
                          page: 1,
                        }))
                      }
                      className="h-11 sm:h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    >
                      <option value="">{t.discover.anyScore}</option>
                      <option value="60">60+</option>
                      <option value="70">70+</option>
                      <option value="80">80+</option>
                    </StyledSelect>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="disc-boxoffice" className="block text-xs font-medium text-[var(--text-secondary)]">
                      {lang === 'uz' ? 'Kassa daromadi' : 'Box Office Gross'}
                    </label>
                    <StyledSelect
                      id="disc-boxoffice"
                      value={filters.minBoxOffice ?? ''}
                      onChange={(e) =>
                        setFilters((prev) => ({
                          ...prev,
                          category: 'custom',
                          minBoxOffice: e.target.value ? Number(e.target.value) : null,
                          page: 1,
                        }))
                      }
                      className="h-11 sm:h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    >
                      <option value="">{lang === 'uz' ? 'Istalgan' : 'Any'}</option>
                      <option value="100000000">$100M+</option>
                      <option value="300000000">$300M+</option>
                      <option value="500000000">$500M+</option>
                      <option value="1000000000">$1B+</option>
                    </StyledSelect>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="disc-year-from" className="block text-xs font-medium text-[var(--text-secondary)]">
                      {lang === 'uz' ? "Yil oralig'i" : 'Release Year Range'}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="disc-year-from"
                        type="number"
                        min={1920}
                        max={2027}
                        placeholder="1990"
                        value={filters.yearFrom ?? ''}
                        onChange={(e) =>
                          setFilters((prev) => ({
                            ...prev,
                            category: 'custom',
                            yearFrom: e.target.value ? Number(e.target.value) : null,
                            page: 1,
                          }))
                        }
                        className="h-11 sm:h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs font-mono tabular-nums text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                      <input
                        type="number"
                        min={1920}
                        max={2027}
                        placeholder="2026"
                        aria-label={t.search.yearToAria}
                        value={filters.yearTo ?? ''}
                        onChange={(e) =>
                          setFilters((prev) => ({
                            ...prev,
                            category: 'custom',
                            yearTo: e.target.value ? Number(e.target.value) : null,
                            page: 1,
                          }))
                        }
                        className="h-11 sm:h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs font-mono tabular-nums text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="disc-sort" className="block text-xs font-medium text-[var(--text-secondary)]">
                      {lang === 'uz' ? 'Saralash tartibi' : 'Sort By'}
                    </label>
                    <StyledSelect
                      id="disc-sort"
                      value={filters.sortBy ?? 'popularity.desc'}
                      onChange={(e) =>
                        setFilters((prev) => ({
                          ...prev,
                          category: 'custom',
                          sortBy: e.target.value as DiscoverFilters['sortBy'],
                          page: 1,
                        }))
                      }
                      className="h-11 sm:h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    >
                      <option value="popularity.desc">{t.discover.sortPopularity}</option>
                      <option value="vote_average.desc">{t.discover.sortRating}</option>
                      <option value="primary_release_date.desc">{t.discover.sortNewest}</option>
                      <option value="revenue.desc">{t.discover.sortRevenue}</option>
                    </StyledSelect>
                  </div>

                  <div className="space-y-1.5 sm:col-span-2 lg:col-span-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--text-secondary)]">
                        {t.discover.runtimeTarget}
                      </span>
                      {filters.runtimeTargetMinutes && (
                        <span className="font-mono text-xs text-[var(--accent)] tabular-nums">
                          {t.discover.runtimeWindow
                            .replace('{target}', String(filters.runtimeTargetMinutes))
                            .replace('{min}', String(Math.max(15, filters.runtimeTargetMinutes - 15)))
                            .replace('{max}', String(filters.runtimeTargetMinutes + 15))}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setFilters((prev) => ({
                            ...prev,
                            runtimeTargetMinutes: null,
                            page: 1,
                          }))
                        }
                        className={`min-h-[44px] sm:min-h-[34px] rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                          !filters.runtimeTargetMinutes
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {t.discover.runtimeAny}
                      </button>
                      {runtimeSteps.map((stepMin) => {
                        const active = filters.runtimeTargetMinutes === stepMin;
                        return (
                          <button
                            key={stepMin}
                            type="button"
                            onClick={() =>
                              setFilters((prev) => ({
                                ...prev,
                                runtimeTargetMinutes: active ? null : stepMin,
                                page: 1,
                              }))
                            }
                            className={`min-h-[44px] sm:min-h-[34px] rounded-lg border px-2.5 py-1 font-mono text-xs font-medium tabular-nums transition-colors whitespace-nowrap ${
                              active
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {stepMin}m
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-end sm:col-span-2 lg:col-span-4">
                    <button
                      type="button"
                      onClick={() =>
                        setFilters({
                          category: 'trending',
                          mediaType: 'all',
                          genreId: null,
                          genreIds: [],
                          minRating: null,
                          minImdbRating: null,
                          minRtRating: null,
                          minMetascore: null,
                          minBoxOffice: null,
                          yearFrom: null,
                          yearTo: null,
                          maxRuntime: null,
                          runtimeTargetMinutes: null,
                          language: null,
                          sortBy: 'popularity.desc',
                          page: 1,
                        })
                      }
                      className="h-11 sm:h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                    >
                      {t.profile.weightsReset}
                    </button>
                  </div>
                </div>

                <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 sm:hidden">
                  <button
                    type="button"
                    onClick={() => setShowFilters(false)}
                    className="cp-accent-btn min-h-[44px] w-full rounded-xl text-xs font-semibold"
                  >
                    {t.search.doneBtn}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Rating-provider studio navigation (IMDb / Rotten Tomatoes / Metascore) */}
          {studioProvider && studioSection && (
            <StudioChartNav<StudioChartSection, StudioChartDecade>
              sections={STUDIO_CHARTS[studioProvider].sections.map((id) => ({
                id,
                label: t.search.studio.sections[id],
              }))}
              activeSection={studioSection}
              onSectionChange={(id) => setStudioSections((prev) => ({ ...prev, [studioProvider]: id }))}
              onSectionIntent={prefetchStudioSection}
              sectionAria={`${t.discover.categories[filters.category]} · ${t.search.studio.sectionAria}`}
              decades={STUDIO_CHARTS[studioProvider].decades.map((id) => ({
                id,
                label: t.search.studio.decades[id],
              }))}
              activeDecade={studioDecade}
              onDecadeChange={setStudioDecade}
              decadeAria={t.search.studio.decadeAria}
              methodologyNote={studioFirstPage?.methodologyNote ?? null}
              unsupportedLabel={t.search.studio.unsupportedLabel}
              unsupported={STUDIO_CHARTS[studioProvider].unsupported.map((id) => t.search.studio.unsupported[id])}
            />
          )}

          {/* Box Office Research Mode Controls */}
          {isBoxOfficeMode && (
            <div className="cp-surface space-y-3 rounded-xl p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label={t.search.boxOfficeModeAria}
                  className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-1"
                >
                  {BOX_OFFICE_MODES.map((mode) => {
                    const active = boMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setBoMode(mode)}
                        title={(() => {
                          const h = boxOfficeHelp(lang);
                          if (mode === 'multiple') return h.multiple('2.5x');
                          return mode in h ? String(h[mode as keyof typeof h]) : undefined;
                        })()}
                        className={`min-h-[38px] sm:min-h-[32px] rounded-lg px-2.5 py-1 text-xs font-semibold transition-all whitespace-nowrap ${
                          active
                            ? 'cp-accent-btn shadow-xs'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {t.search.boxOfficeModes[mode]}
                      </button>
                    );
                  })}
                </div>

                <div
                  role="tablist"
                  aria-label={t.search.boxOfficeDecadeAria}
                  className="inline-flex flex-wrap items-center gap-1"
                >
                  {BOX_OFFICE_DECADES.map((dec) => {
                    const active = boDecade === dec;
                    return (
                      <button
                        key={dec}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setBoDecade(dec)}
                        className={`min-h-[36px] sm:min-h-[30px] rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {t.search.boxOfficeDecades[dec]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {boMethodologyNote && (
                <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)]/60 px-3 py-2 text-xs text-[var(--text-secondary)]">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                  <span>{boMethodologyNote}</span>
                </div>
              )}
            </div>
          )}

          {isDiscoverInitialLoading ? (
            CHART_KEYS.includes(filters.category) ? (
              <div className="space-y-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="cp-surface flex flex-col gap-3 rounded-xl p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
                      <div className="h-8 w-8 sm:h-9 sm:w-9 shrink-0 rounded-lg bg-[var(--bg-inset)] animate-pulse" />
                      <div className="h-16 w-12 sm:h-20 sm:w-14 shrink-0 rounded-lg bg-[var(--bg-inset)] animate-pulse" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="h-4 w-2/3 max-w-xs rounded bg-[var(--bg-inset)] animate-pulse" />
                        <div className="h-3 w-1/2 max-w-[200px] rounded bg-[var(--bg-inset)] animate-pulse" />
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 shrink-0">
                      <div className="h-8 w-16 rounded-lg bg-[var(--bg-inset)] animate-pulse" />
                      <div className="h-8 w-16 rounded-lg bg-[var(--bg-inset)] animate-pulse" />
                      <div className="h-8 w-8 rounded-lg bg-[var(--bg-inset)] animate-pulse" />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="cp-surface flex items-start gap-3.5 rounded-xl p-3.5">
                    <div className="aspect-[2/3] w-20 shrink-0 rounded-lg bg-[var(--bg-inset)] animate-pulse" />
                    <div className="flex-1 space-y-2.5 pt-1">
                      <div className="h-4 w-3/4 rounded bg-[var(--bg-inset)] animate-pulse" />
                      <div className="h-3 w-1/2 rounded bg-[var(--bg-inset)] animate-pulse" />
                      <div className="h-8 w-full rounded-lg bg-[var(--bg-inset)] animate-pulse" />
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : discoverMovies.length === 0 ? (
            <div className="cp-surface rounded-2xl p-8 text-center">
              <p className="text-sm text-[var(--text-secondary)]">
                {studioFirstPage?.unavailableReason || t.discover.empty}
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* If active category is a studio chart, render in Vertical List Rows */}
              {CHART_KEYS.includes(filters.category) ? (
                <div
                  className={`space-y-3 transition-opacity duration-150 ${studioShowingStale ? 'opacity-60' : ''}`}
                  aria-busy={studioShowingStale || undefined}
                >
                  {discoverMovies.map((movie, idx) => (
                    <MovieChartRow
                      key={movie.id}
                      movie={movie}
                      rank={movie.chartRank ?? idx + 1}
                      chartCategory={filters.category}
                      studioSection={studioSection ?? undefined}
                      boxOfficeMode={boMode}
                      lang={lang}
                      lists={lists}
                      userState={movieUserStates[movie.id] ?? null}
                      userRating={userRatingMap.get(movie.id) ?? null}
                      isSelected={selectionIds.has(movie.id)}
                      onAdd={onAdd}
                      onRemove={onRemove}
                      onTogglePlanned={onTogglePlanned}
                      onOpenDetails={onOpenDetails}
                      onRateDecimal={onRateDecimal}
                    />
                  ))}
                </div>
              ) : (
                /* Otherwise render responsive 3-column MovieCard grid */
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {discoverMovies.map((movie) => (
                    <MovieCard
                      key={movie.id}
                      movie={movie}
                      lang={lang}
                      lists={lists}
                      chartMode={filters.category}
                      userState={movieUserStates[movie.id] ?? null}
                      userRating={userRatingMap.get(movie.id) ?? null}
                      isSelected={selectionIds.has(movie.id)}
                      isSaved={savedIds.has(movie.id)}
                      rankBadge={movie.chartRank ?? null}
                      extraMetaTag={
                        movie.boxOfficeAmount
                          ? formatMoneyCompact(movie.boxOfficeAmount, lang)
                          : null
                      }
                      onAdd={onAdd}
                      onRemove={onRemove}
                      onTogglePlanned={onTogglePlanned}
                      onOpenDetails={onOpenDetails}
                      onToggleSave={onToggleSave}
                      onSetWatchStatus={onSetWatchStatus}
                      onRateDecimal={onRateDecimal}
                    />
                  ))}
                </div>
              )}

              {discoverHasNextPage && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={discoverLoadingMore}
                    onClick={() => void fetchNextDiscoverPage()}
                    className="cp-surface inline-flex min-h-[44px] items-center gap-2 rounded-xl px-6 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
                  >
                    {discoverLoadingMore && <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />}
                    <span>{t.search.loadMore}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
