import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Check, Compass, Loader2, Play, Plus, RefreshCw, Search, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AppView } from '../hooks/useCinePickStore';
import { fetchSuggestQueryFn, queryKeys } from '../lib/queries';
import { getPrimaryRating } from '../lib/assets';
import { type AppLanguage, COPY, getGenreLineLocalized } from '../lib/i18n';
import type {
  HomeRecommendationItem,
  MovieList,
  MovieSummary,
  MovieUserState,
  WatchStatus,
} from '../types/movie';
import { TargetListBar } from './common/TargetListBar';
import { MovieArtwork } from './movie/MovieArtwork';
import { MovieCard } from './movie/MovieCard';

interface HomeViewProps {
  lang: AppLanguage;
  lists: MovieList[];
  activeListId: string;
  selectionCount: number;
  movieUserStates: Record<string, MovieUserState>;
  homeRecommendations: HomeRecommendationItem[];
  homeRecsLoading: boolean;
  homeHasMore?: boolean;
  homeRecsLoadingMore?: boolean;
  selectionIds: Set<string>;
  savedIds: Set<string>;
  userRatingMap: Map<string, number>;
  onNavigate: (view: AppView) => void;
  onStartSession: () => void;
  onSelectList: (listId: string) => void;
  onCreateList: (name: string) => string;
  onQuickSearch: (query: string) => void;
  onQuickDiscover: (category: string) => void;
  onRefreshRecommendations: (force?: boolean) => void;
  onLoadMoreRecommendations?: () => void;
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

export function HomeView({
  lang,
  lists,
  activeListId,
  selectionCount,
  movieUserStates,
  homeRecommendations,
  homeRecsLoading,
  homeHasMore = false,
  homeRecsLoadingMore = false,
  selectionIds,
  savedIds,
  userRatingMap,
  onNavigate,
  onStartSession,
  onSelectList,
  onCreateList,
  onQuickSearch,
  onQuickDiscover,
  onRefreshRecommendations,
  onLoadMoreRecommendations,
  onAdd,
  onRemove,
  onTogglePlanned,
  onOpenDetails,
  onToggleSave,
  onSetWatchStatus,
  onRateDecimal,
  onOpenCustomAdd,
  onRememberMovies,
}: HomeViewProps) {
  const t = COPY[lang];
  const [heroQuery, setHeroQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  const isColdStart = homeRecommendations.some((r) => r.isStarterFallback);

  const quickShortcuts = [
    { id: 'trending', label: t.discover.categories.trending },
    { id: 'imdb_top_100', label: t.discover.categories.imdb_top_100 },
    { id: 'box_office_top_100', label: t.discover.categories.box_office_top_100 },
    { id: 'rotten_tomatoes', label: t.discover.categories.rotten_tomatoes },
    { id: 'metascore_top_100', label: t.discover.categories.metascore_top_100 },
    { id: 'hidden_gems', label: t.discover.categories.hidden_gems },
    { id: 'thriller', label: t.discover.categories.thriller },
  ];

  useEffect(() => {
    const trimmed = heroQuery.trim();
    if (!trimmed) {
      setDebouncedQuery('');
      setActiveIdx(-1);
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [heroQuery]);

  const suggestQuery = useQuery({
    queryKey: queryKeys.suggest(debouncedQuery, 'all'),
    queryFn: ({ signal }) => fetchSuggestQueryFn(debouncedQuery, 'all', signal),
    enabled: debouncedQuery.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 2 * 60_000,
    gcTime: 10 * 60_000,
  });

  const suggestions = debouncedQuery.length > 0 ? suggestQuery.data?.results ?? [] : [];
  const suggestLoading = debouncedQuery.length > 0 && suggestQuery.isFetching;

  useEffect(() => {
    if (suggestQuery.data?.results?.length) {
      onRememberMovies?.(suggestQuery.data.results);
      setActiveIdx(-1);
    }
  }, [suggestQuery.data, onRememberMovies]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (showDropdown && activeIdx >= 0 && suggestions[activeIdx]) {
      const picked = suggestions[activeIdx];
      setShowDropdown(false);
      onRememberMovies?.([picked]);
      onOpenDetails(picked.id);
      return;
    }
    if (!heroQuery.trim()) {
      onNavigate('search');
      return;
    }
    setShowDropdown(false);
    onQuickSearch(heroQuery.trim());
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown || suggestions.length === 0) return;
    const maxIdx = Math.min(suggestions.length, 6) - 1;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((prev) => (prev < maxIdx ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((prev) => (prev > 0 ? prev - 1 : maxIdx));
    } else if (e.key === 'Escape') {
      setShowDropdown(false);
      setActiveIdx(-1);
    }
  };

  return (
    <div className="space-y-9 pb-20">
      {/* Focused Editorial Cinema Header + Live Instant Search */}
      <section className="cp-surface cp-hero-glow rounded-2xl p-6 sm:p-8 space-y-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2 max-w-2xl">
            <p className="text-xs font-semibold tracking-wide text-[var(--accent)]">{t.home.badge}</p>
            <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl lg:leading-[1.12]">
              {t.home.headline}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onStartSession}
              disabled={selectionCount === 0}
              className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-5 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                selectionCount > 0
                  ? 'cp-accent-btn'
                  : 'cursor-not-allowed border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-muted)]'
              }`}
            >
              <Play className="h-4 w-4" />
              <span>{t.home.startDuel}</span>
              {selectionCount > 0 && (
                <span className="font-mono-num text-xs opacity-90">({selectionCount})</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onNavigate('assistant')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] whitespace-nowrap"
            >
              <Sparkles className="h-4 w-4 text-[var(--accent)]" />
              <span>{t.home.askAi}</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenCustomAdd(heroQuery.trim())}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] whitespace-nowrap"
            >
              <Plus className="h-4 w-4 text-[var(--accent)]" />
              <span>{t.search.addManualBtn}</span>
            </button>
          </div>
        </div>

        <TargetListBar
          lists={lists}
          activeListId={activeListId}
          lang={lang}
          onSelectList={onSelectList}
          onCreateList={onCreateList}
        />

        {/* Enter-to-Search Input with 1-char Live Autocomplete (No standalone Search CTA button) */}
        <div className="relative z-30">
          <form onSubmit={handleSearchSubmit}>
            <div className="relative">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                ref={inputRef}
                type="text"
                value={heroQuery}
                onFocus={() => setShowDropdown(true)}
                onBlur={() => window.setTimeout(() => setShowDropdown(false), 180)}
                onChange={(e) => {
                  setHeroQuery(e.target.value);
                  setShowDropdown(true);
                }}
                onKeyDown={handleKeyDown}
                placeholder={t.home.searchPlaceholder}
                aria-label={t.search.title}
                className="h-12 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] pl-11 pr-14 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/25"
              />
              <div className="absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
                {suggestLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />}
                {heroQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setHeroQuery('');
                      setDebouncedQuery('');
                      inputRef.current?.focus();
                    }}
                    aria-label={t.common.clear}
                    className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </form>

          {showDropdown && heroQuery.trim().length > 0 && (
            <div
              role="listbox"
              aria-label={t.search.title}
              className="cp-surface absolute left-0 right-0 top-[calc(100%+8px)] overflow-hidden rounded-xl shadow-2xl"
            >
              {suggestions.length === 0 && !suggestLoading ? (
                <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-[var(--text-secondary)]">
                  <span>{t.search.notFoundTitle}</span>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setShowDropdown(false);
                      onQuickSearch(heroQuery.trim());
                    }}
                    className="text-[var(--accent)] hover:underline whitespace-nowrap font-semibold"
                  >
                    {t.home.browseSearch} &rarr;
                  </button>
                </div>
              ) : (
                suggestions.slice(0, 6).map((item, idx) => {
                  const inList = selectionIds.has(item.id);
                  const rating = getPrimaryRating(item);
                  const isHighlighted = idx === activeIdx;
                  return (
                    <div
                      key={item.id}
                      role="option"
                      aria-selected={isHighlighted}
                      className={`flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-3.5 py-2.5 last:border-b-0 transition-colors ${
                        isHighlighted ? 'bg-[var(--bg-inset)]' : 'hover:bg-[var(--bg-inset)]/70'
                      }`}
                    >
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setShowDropdown(false);
                          onRememberMovies?.([item]);
                          onOpenDetails(item.id);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <div className="h-11 w-8 shrink-0 overflow-hidden rounded bg-[var(--bg-inset)]">
                          <MovieArtwork
                            src={item.posterPath}
                            imdbId={item.imdbId}
                            alt={item.title}
                            variant="poster"
                            compact={true}
                            preferredWidth={185}
                            className="h-full w-full"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                            <HighlightMatch text={item.title} query={heroQuery} />
                            {item.releaseYear ? ` (${item.releaseYear})` : ''}
                          </p>
                          <p className="truncate text-xs text-[var(--text-muted)]">
                            {[
                              item.castNames && item.castNames.length > 0
                                ? item.castNames.slice(0, 2).join(', ')
                                : getGenreLineLocalized(item.genres, lang, 2),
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
                            onRememberMovies?.([item]);
                            onAdd(item);
                          }
                        }}
                        className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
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
                })
              )}
            </div>
          )}
        </div>
      </section>

      {/* Personalized 6 Recommendations Tonight (3x2 desktop grid, strict real posters) */}
      <section className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <p className="text-xs font-semibold tracking-wide text-[var(--accent)]">{t.home.recsEyebrow}</p>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display text-xl font-bold text-[var(--text-primary)] sm:text-2xl">
                {t.home.recsTitle}
              </h2>
              {isColdStart && !homeRecsLoading && (
                <span className="text-xs font-medium text-[var(--text-muted)]">
                  {t.home.recsStarterBadge}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onRefreshRecommendations(true)}
              disabled={homeRecsLoading}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[var(--accent)] ${homeRecsLoading ? 'animate-spin' : ''}`} />
              <span>{t.home.recsRefresh}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('search')}
              className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline whitespace-nowrap"
            >
              <Compass className="h-3.5 w-3.5" />
              <span>{t.home.browseSearch}</span>
            </button>
          </div>
        </div>

        {homeRecsLoading && homeRecommendations.length === 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="cp-surface flex items-start gap-3.5 rounded-xl p-3.5">
                <div className="aspect-[2/3] w-20 shrink-0 rounded-lg bg-[var(--bg-inset)] animate-pulse" />
                <div className="flex-1 space-y-2.5 pt-1">
                  <div className="h-4 w-3/4 rounded bg-[var(--bg-inset)] animate-pulse" />
                  <div className="h-3 w-1/2 rounded bg-[var(--bg-inset)] animate-pulse" />
                  <div className="h-8 w-full rounded-lg bg-[var(--bg-inset)] animate-pulse" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {homeRecommendations.map((item, idx) => (
                <MovieCard
                  key={item.movie.id}
                  movie={item.movie}
                  lang={lang}
                  lists={lists}
                  strictPoster={true}
                  userState={movieUserStates[item.movie.id] ?? null}
                  userRating={userRatingMap.get(item.movie.id) ?? null}
                  isSelected={selectionIds.has(item.movie.id)}
                  isSaved={savedIds.has(item.movie.id)}
                  onAdd={onAdd}
                  onRemove={onRemove}
                  onTogglePlanned={onTogglePlanned}
                  onOpenDetails={onOpenDetails}
                  onToggleSave={onToggleSave}
                  onSetWatchStatus={onSetWatchStatus}
                  onRateDecimal={onRateDecimal}
                  rankBadge={idx + 1}
                  matchScoreBadge={item.matchScore}
                  reasonLine={item.reason}
                />
              ))}
            </div>

            {onLoadMoreRecommendations && homeHasMore && homeRecommendations.length > 0 && (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  onClick={onLoadMoreRecommendations}
                  disabled={homeRecsLoadingMore || homeRecsLoading}
                  className="cp-surface inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 whitespace-nowrap transition-colors"
                >
                  {homeRecsLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />}
                  <span>
                    {lang === 'uz' ? 'Yana tavsiyalar yuklash' : 'Load more picks'}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Curated Category Shortcuts */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
          {t.home.browseSearch}
        </h2>
        <div className="flex flex-wrap gap-2">
          {quickShortcuts.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onQuickDiscover(item.id)}
              className="cp-surface min-h-[38px] rounded-lg px-4 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors whitespace-nowrap"
            >
              {item.label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
