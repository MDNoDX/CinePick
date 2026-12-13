import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Film,
  Loader2,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  discoverMoviesApi,
  fetchGenresApi,
  fetchRuntimeBoundsApi,
  searchMoviesApi,
  suggestMoviesApi,
} from '../lib/api/client';
import { formatLanguageLabel, formatMoneyCompact, getPrimaryRating } from '../lib/assets';
import { type AppLanguage, COPY, getGenreLineLocalized, translateGenreName } from '../lib/i18n';
import type {
  DiscoverFilters,
  DiscoverMediaType,
  Genre,
  MovieList,
  MovieSummary,
  MovieUserState,
  RuntimeBoundsInfo,
  WatchStatus,
} from '../types/movie';
import { ImdbLogoIcon, RtCertifiedFreshIcon } from './common/StudioRatingBadges';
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
  const [searchResults, setSearchResults] = useState<MovieSummary[]>([]);
  const [totalResults, setTotalResults] = useState(0);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);
  const [showDropdown, setShowDropdown] = useState(false);

  // Curated Discovery & Filters state
  const [filters, setFilters] = useState<DiscoverFilters>(initialFromUrl.filters);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [runtimeBounds, setRuntimeBounds] = useState<RuntimeBoundsInfo>(DEFAULT_RUNTIME_BOUNDS);
  const [discoverMovies, setDiscoverMovies] = useState<MovieSummary[]>([]);
  const [discoverTotalPages, setDiscoverTotalPages] = useState(1);
  const [discoverLoading, setDiscoverLoading] = useState(true);
  const [discoverLoadingMore, setDiscoverLoadingMore] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showGenresDrawer, setShowGenresDrawer] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const lastExecutedRef = useRef<string>('');
  const prevInitialCategoryRef = useRef<DiscoverFilters['category']>(initialCategory);

  const activeMediaType: DiscoverMediaType = filters.mediaType || 'all';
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
      if (current.length >= 3) {
        next = [...current.slice(1), gId];
      } else {
        next = [...current, gId];
      }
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
    fetchGenresApi().then(setGenres).catch(() => {});
    fetchRuntimeBoundsApi().then(setRuntimeBounds).catch(() => {});
  }, []);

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

  // Live 1-character debounced autocomplete search
  useEffect(() => {
    const trimmed = query.trim();
    const searchSig = `${trimmed}|${activeMediaType}`;
    if (!trimmed) {
      setSearchResults([]);
      setTotalResults(0);
      setSearchError(null);
      setHasSearched(false);
      setSearchLoading(false);
      return;
    }

    if (searchSig === lastExecutedRef.current) return;

    const controller = new AbortController();
    setSearchLoading(true);
    setSearchError(null);

    const timer = window.setTimeout(async () => {
      try {
        const res = await suggestMoviesApi(trimmed, controller.signal, activeMediaType);
        lastExecutedRef.current = searchSig;
        setSearchResults(res.results);
        setTotalResults(res.totalResults);
        setHasSearched(true);
        setActiveSuggestionIdx(-1);
        onRememberMovies?.(res.results);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setSearchError(err instanceof Error ? err.message : 'Search error.');
        setHasSearched(true);
      } finally {
        setSearchLoading(false);
      }
    }, 140);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, activeMediaType, onRememberMovies]);

  // Curated Discovery loader (replaces page=1 or appends page > 1)
  useEffect(() => {
    if (query.trim().length > 0) return;

    const controller = new AbortController();
    const isAppend = (filters.page ?? 1) > 1;
    if (isAppend) setDiscoverLoadingMore(true);
    else setDiscoverLoading(true);

    discoverMoviesApi(filters, controller.signal, lang)
      .then((res) => {
        setDiscoverTotalPages(res.totalPages || 1);
        setDiscoverMovies((prev) => {
          if (!isAppend) return res.results;
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...res.results.filter((m) => !seen.has(m.id))];
        });
        onRememberMovies?.(res.results);
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
      })
      .finally(() => {
        setDiscoverLoading(false);
        setDiscoverLoadingMore(false);
      });

    return () => controller.abort();
  }, [filters, lang, query, onRememberMovies]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    setShowDropdown(false);
    onAddSearchHistory(trimmed);
    if (activeSuggestionIdx >= 0 && searchResults[activeSuggestionIdx]) {
      onRememberMovies?.([searchResults[activeSuggestionIdx]]);
      onOpenDetails(searchResults[activeSuggestionIdx].id);
      return;
    }
    setSearchLoading(true);
    setSearchError(null);
    try {
      const res = await searchMoviesApi(trimmed, 1, undefined, lang, activeMediaType);
      setSearchResults(res.results);
      setTotalResults(res.totalResults);
      setHasSearched(true);
      onRememberMovies?.(res.results);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search error.');
    } finally {
      setSearchLoading(false);
    }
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
    onAddSearchHistory(query.trim() || movie.title);
    setShowDropdown(false);
    onRememberMovies?.([movie]);
    onOpenDetails(movie.id);
  };

  const isSearchMode = query.trim().length > 0;

  const handleSelectMediaType = (nextType: DiscoverMediaType) => {
    lastExecutedRef.current = '';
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
          aria-label="Content type"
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
          aria-label="Studio charts"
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
                {ck === 'top_rated' && <Star className="h-3.5 w-3.5 text-[#F5C518] fill-[#F5C518]" />}
                {ck === 'imdb_top_100' && <ImdbLogoIcon className="h-3 w-6 inline-block" />}
                {ck === 'metascore_top_100' && (
                  <span className="flex h-3.5 w-3.5 items-center justify-center rounded-[2px] bg-[#00CE7A] text-[9px] font-black text-black">
                    M
                  </span>
                )}
                {ck === 'rotten_tomatoes' && <RtCertifiedFreshIcon className="h-3.5 w-3.5 inline-block" />}
                {ck === 'box_office_top_100' && (
                  <span className="font-mono text-xs font-bold text-emerald-400">$</span>
                )}
                <span>{t.discover.categories[ck]}</span>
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
              lastExecutedRef.current = '';
              setQuery(e.target.value);
              setShowDropdown(true);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t.search.placeholder}
            aria-label={t.search.title}
            className="h-13 w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-12 pr-20 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/25"
          />
          <div className="absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
            {searchLoading && <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />}
            {query && (
              <button
                type="button"
                onClick={() => {
                  lastExecutedRef.current = '';
                  setQuery('');
                  setSearchResults([]);
                  setHasSearched(false);
                  inputRef.current?.focus();
                }}
                aria-label={t.common.clear}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </form>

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
                lastExecutedRef.current = '';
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
          {/* Primary Category Chips & Dedicated Genres Drawer Trigger */}
          <div className="flex flex-wrap items-center gap-2">
            {DISCOVERY_CATEGORIES.map((catId) => {
              const active = filters.category === catId && selectedGenreIds.length === 0;
              return (
                <button
                  key={catId}
                  type="button"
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
              <span>🎭 {lang === 'uz' ? 'Janrlar' : 'Genres'}</span>
              {selectedGenreIds.length > 0 && (
                <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-bold text-[var(--accent-ink)]">
                  {selectedGenreIds.length}
                </span>
              )}
              {showGenresDrawer ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>

          {/* Dedicated Genres Multi-Select Drawer */}
          {showGenresDrawer && (
            <div className="cp-surface space-y-3 rounded-xl border border-[var(--border-subtle)] p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {lang === 'uz' ? "Janrlar bo'yicha saralash (maksimal 3 ta)" : 'Filter by genres (up to 3)'}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {selectedGenreIds.length}/3 {lang === 'uz' ? 'tanlandi' : 'selected'}
                  </span>
                </div>
                {selectedGenreIds.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearGenres}
                    className="text-xs text-[var(--accent)] hover:underline"
                  >
                    {lang === 'uz' ? 'Tozalash' : 'Clear all'}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {filteredGenres.map((g) => {
                  const isSel = selectedGenreIds.includes(g.id);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => handleToggleGenre(g.id)}
                      className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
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
            </div>
          )}

          {/* Expandable Multi-Provider Rating & Range Filters */}
          {showFilters && (
            <div className="cp-surface grid grid-cols-1 gap-4 rounded-xl p-5 sm:grid-cols-2 lg:grid-cols-4">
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
                  className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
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
                  className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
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
                  className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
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
                  className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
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
                    className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <input
                    type="number"
                    min={1920}
                    max={2027}
                    placeholder="2026"
                    aria-label="Year to"
                    value={filters.yearTo ?? ''}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        category: 'custom',
                        yearTo: e.target.value ? Number(e.target.value) : null,
                        page: 1,
                      }))
                    }
                    className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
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
                  className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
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
                    <span className="font-mono text-[11px] text-[var(--accent)] tabular-nums">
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
                    className={`min-h-[34px] rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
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
                        className={`min-h-[34px] rounded-lg border px-2.5 py-1 font-mono text-xs font-medium tabular-nums transition-colors whitespace-nowrap ${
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
                  className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                >
                  {t.profile.weightsReset}
                </button>
              </div>
            </div>
          )}

          {discoverLoading ? (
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
          ) : discoverMovies.length === 0 ? (
            <div className="cp-surface rounded-2xl p-8 text-center">
              <p className="text-sm text-[var(--text-secondary)]">{t.discover.empty}</p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* If active category is a studio chart, render in Vertical List Rows */}
              {CHART_KEYS.includes(filters.category) ? (
                <div className="space-y-3">
                  {discoverMovies.map((movie, idx) => (
                    <MovieChartRow
                      key={movie.id}
                      movie={movie}
                      rank={(filters.page ? (filters.page - 1) * 20 : 0) + idx + 1}
                      chartCategory={filters.category}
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

              {(filters.page ?? 1) < discoverTotalPages && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={discoverLoadingMore}
                    onClick={() =>
                      setFilters((prev) => ({
                        ...prev,
                        page: (prev.page ?? 1) + 1,
                      }))
                    }
                    className="cp-surface inline-flex min-h-[42px] items-center gap-2 rounded-xl px-6 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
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
