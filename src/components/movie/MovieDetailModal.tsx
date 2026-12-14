import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  Award,
  Check,
  ExternalLink,
  Loader2,
  Maximize2,
  Play,
  Plus,
  Star,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatLanguageLabel,
  formatMoneyCompact,
  formatRuntimeEn,
  getPrimaryRating,
  getRottenTomatoesRating,
} from '../../lib/assets';
import {
  type AppLanguage,
  COPY,
  formatMediaTypeLocalized,
  translateAttributionNote,
  translateAwardSummary,
  translateCrewRole,
  translateFinancialLabel,
  translateGenreName,
  translateReleaseStatus,
  translateSentiment,
} from '../../lib/i18n';
import { fetchMovieDetailQueryFn, fetchPersonDetailQueryFn, queryKeys } from '../../lib/queries';
import type {
  Movie,
  MovieList,
  MovieSummary,
  MovieUserState,
  PersonProfileDetail,
  WatchStatus,
} from '../../types/movie';
import { ImdbRatingModal } from '../common/ImdbRatingModal';
import {
  ImdbBadge,
  RottenTomatoesCriticsBadge,
  RtFreshTomatoIcon,
  RtRottenSplatIcon,
  PopcornIcon,
} from '../common/StudioRatingBadges';
import { ImageLightboxModal, type LightboxImageItem } from './ImageLightboxModal';
import { MovieArtwork } from './MovieArtwork';

interface MovieDetailModalProps {
  movieId: string | null;
  lang: AppLanguage;
  lists: MovieList[];
  selectionIds: Set<string>;
  savedIds?: Set<string>;
  userState: MovieUserState | null;
  userRating: number | null;
  knownSummaries?: MovieSummary[];
  previewMovie?: MovieSummary | null;
  onClose: () => void;
  onOpenMovie: (movieId: string) => void;
  onAdd: (movie: MovieSummary, targetListId?: string) => void;
  onRemove: (movieId: string, listId?: string) => void;
  onToggleSave?: (movie: MovieSummary) => void;
  onSetWatchStatus: (movie: MovieSummary, status: WatchStatus) => void;
  onToggleLiked: (movie: MovieSummary) => void;
  onToggleDisliked: (movie: MovieSummary) => void;
  onRateDecimal: (movie: MovieSummary, rating: number | null) => void;
}

function buildFallbackMovie(localMatch: MovieSummary): Movie {
  return {
    ...localMatch,
    tagline: null,
    productionCountries: [],
    productionCompanies: [],
    director: localMatch.directorName
      ? { id: 1, name: localMatch.directorName, job: 'Director', department: 'Directing', profilePath: null }
      : null,
    writers: [],
    cast: (localMatch.castNames || []).map((name, i) => ({
      id: i + 10,
      name,
      character: '',
      profilePath: null,
    })),
    certification: null,
    releaseStatus: 'Released',
    budget: null,
    revenue: null,
    budgetInfo: null,
    revenueInfo: null,
    awards: localMatch.awards || null,
    keywords: [],
    videos: [],
    images: { backdrops: [], posters: [] },
    externalLinks: {
      homepage: null,
      imdbUrl: localMatch.imdbId ? `https://www.imdb.com/title/${localMatch.imdbId}/` : null,
      tmdbUrl: null,
      wikidataUrl: null,
      wikipediaUrl: null,
    },
    similar: [],
    recommendations: [],
    metadataUpdatedAt: new Date().toISOString(),
  };
}

export function MovieDetailModal({
  movieId,
  lang,
  lists,
  selectionIds,
  userState,
  userRating,
  knownSummaries = [],
  previewMovie = null,
  onClose,
  onOpenMovie,
  onAdd,
  onRemove,
  onToggleLiked,
  onToggleDisliked,
  onRateDecimal,
}: MovieDetailModalProps) {
  const t = COPY[lang];
  const [activeTrailerKey, setActiveTrailerKey] = useState<string | null>(null);
  const [selectedPerson, setSelectedPerson] = useState<{ identifier: string; name: string } | null>(null);
  const [showListPicker, setShowListPicker] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [ratingModalOpen, setRatingModalOpen] = useState(false);
  const listPickerRef = useRef<HTMLDivElement>(null);

  const localMatch = useMemo(
    () => (movieId ? previewMovie || knownSummaries.find((s) => s.id === movieId) || null : null),
    [knownSummaries, movieId, previewMovie]
  );

  const isCustom = Boolean(movieId?.startsWith('custom:'));

  const detailQuery = useQuery({
    queryKey: movieId ? queryKeys.movieDetail(movieId, lang) : ['movieDetail', 'none', lang],
    queryFn: () =>
      fetchMovieDetailQueryFn(movieId!, lang, {
        title: localMatch?.title,
        year: localMatch?.releaseYear,
      }),
    enabled: Boolean(movieId && !isCustom),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    retry: 1,
  });

  const personQuery = useQuery({
    queryKey: selectedPerson
      ? queryKeys.personDetail(selectedPerson.identifier, lang)
      : ['personDetail', 'none', lang],
    queryFn: () => fetchPersonDetailQueryFn(selectedPerson!.identifier, lang),
    enabled: Boolean(selectedPerson?.identifier),
    staleTime: 15 * 60_000,
    gcTime: 30 * 60_000,
    retry: 1,
  });

  useEffect(() => {
    setActiveTrailerKey(null);
    setSelectedPerson(null);
    setShowListPicker(false);
    setLightboxIndex(null);
  }, [movieId]);

  useEffect(() => {
    if (!showListPicker) return;
    const onPointerDown = (e: MouseEvent) => {
      if (listPickerRef.current && !listPickerRef.current.contains(e.target as Node)) {
        setShowListPicker(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [showListPicker]);

  useEffect(() => {
    if (detailQuery.data?.videos && detailQuery.data.videos.length > 0 && !activeTrailerKey) {
      setActiveTrailerKey(detailQuery.data.videos[0].key);
    }
  }, [detailQuery.data?.videos, activeTrailerKey]);

  const movie: Movie | null = useMemo(() => {
    if (!movieId) return null;
    if (isCustom && localMatch) return buildFallbackMovie(localMatch);
    if (detailQuery.data) return detailQuery.data;
    if (detailQuery.isError && localMatch) return buildFallbackMovie(localMatch);
    return null;
  }, [detailQuery.data, detailQuery.isError, isCustom, localMatch, movieId]);

  const personProfile: PersonProfileDetail | null = useMemo(() => {
    const raw = personQuery.data;
    if (!raw) return null;
    const filtered = raw.movies.filter((m) => m.id !== movie?.id);
    filtered.sort((a, b) => {
      const ra = getPrimaryRating(a)?.value ?? 0;
      const rb = getPrimaryRating(b)?.value ?? 0;
      if (rb !== ra) return rb - ra;
      return (b.popularity || 0) - (a.popularity || 0);
    });
    return {
      ...raw,
      movies: filtered.slice(0, 8),
    };
  }, [personQuery.data, movie?.id]);

  const loadingPerson = Boolean(selectedPerson && personQuery.isPending && !personProfile);

  const loading = Boolean(movieId && !isCustom && detailQuery.isPending && !movie);
  const error =
    detailQuery.isError && !movie
      ? detailQuery.error instanceof Error
        ? detailQuery.error.message
        : 'Could not load film details.'
      : null;

  useEffect(() => {
    if (!movieId || lightboxIndex !== null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showListPicker) {
          setShowListPicker(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIndex, movieId, onClose, showListPicker]);

  const lightboxImages: LightboxImageItem[] = useMemo(() => {
    if (!movie) return [];
    const seen = new Set<string>();
    const list: LightboxImageItem[] = [];
    const add = (url: string | null | undefined, alt: string) => {
      if (!url || seen.has(url)) return;
      seen.add(url);
      list.push({ url, alt });
    };
    add(movie.posterPath, `${movie.title} poster`);
    for (const b of movie.images.backdrops.slice(0, 8)) {
      add(b.filePath, `${movie.title} still`);
    }
    for (const p of movie.images.posters.slice(0, 4)) {
      add(p.filePath, `${movie.title} poster`);
    }
    return list;
  }, [movie]);

  const openLightboxForUrl = (url: string | null | undefined) => {
    if (!url || lightboxImages.length === 0) return;
    const idx = lightboxImages.findIndex((item) => item.url === url);
    setLightboxIndex(idx >= 0 ? idx : 0);
  };

  if (!movieId) return null;

  const handleLoadPerson = (id: number, name: string) => {
    const identifier = id > 100 && movie?.sourceProvider === 'tmdb' ? String(id) : name;
    setSelectedPerson({ identifier, name });
  };

  const toSummary = (m: Movie): MovieSummary => ({
    id: m.id,
    tmdbId: m.tmdbId,
    imdbId: m.imdbId,
    wikidataId: m.wikidataId,
    sourceProvider: m.sourceProvider,
    mediaType: m.mediaType,
    title: m.title,
    originalTitle: m.originalTitle,
    releaseDate: m.releaseDate,
    releaseYear: m.releaseYear,
    overview: m.overview,
    runtime: m.runtime,
    genres: m.genres,
    posterPath: m.posterPath,
    backdropPath: m.backdropPath,
    originalLanguage: m.originalLanguage,
    ratings: m.ratings,
    popularity: m.popularity,
    awards: m.awards,
    directorName: m.director?.name || m.directorName || null,
    castNames: m.cast.length > 0 ? m.cast.slice(0, 4).map((c) => c.name) : m.castNames,
  });

  const isSelected = movie ? selectionIds.has(movie.id) : false;
  const effectiveRating = userState?.personalRating ?? userRating;

  const budgetDisplay =
    movie?.budgetInfo?.formatted ||
    (movie?.budget ? formatMoneyCompact(movie.budget, lang) : null) ||
    (movie?.budgetAmount ? formatMoneyCompact(movie.budgetAmount, lang) : null) ||
    (movie?.budgetUndisclosed ? t.common.undisclosed : t.common.noData);
  const revenueDisplay =
    movie?.revenueInfo?.formatted ||
    (movie?.revenue ? formatMoneyCompact(movie.revenue, lang) : null) ||
    (movie?.boxOfficeAmount ? formatMoneyCompact(movie.boxOfficeAmount, lang) : null) ||
    t.common.noData;

  const translatedAwards = translateAwardSummary(movie?.awards, lang);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.detail.closeAria}
      className="fixed inset-0 z-(--z-modal) flex items-start justify-center overflow-y-auto bg-black/80 backdrop-blur-sm p-2 sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.98, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        className="cp-surface relative my-4 w-full max-w-5xl overflow-hidden rounded-2xl shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={t.detail.closeAria}
          className="absolute right-4 top-4 z-30 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/85 text-[var(--text-primary)] backdrop-blur-md hover:border-[var(--accent)]"
        >
          <X className="h-5 w-5" />
        </button>

        {loading && (
          <div className="flex min-h-[320px] flex-col items-center justify-center gap-4 p-8 text-center">
            {(localMatch?.posterPath || localMatch?.imdbId) && (
              <div className="h-32 w-24 overflow-hidden rounded-lg border border-[var(--border-subtle)] shadow-lg">
                <MovieArtwork src={localMatch.posterPath} imdbId={localMatch.imdbId} alt={localMatch.title} variant="poster" />
              </div>
            )}
            <div className="space-y-1.5">
              {localMatch?.title && (
                <p className="font-display text-lg font-semibold text-[var(--text-primary)]">
                  {localMatch.title}
                  {localMatch.releaseYear ? ` (${localMatch.releaseYear})` : ''}
                </p>
              )}
              <div className="inline-flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                <span>{t.detail.loadingDetails}</span>
              </div>
            </div>
          </div>
        )}

        {error && !loading && (
          <div className="p-10 text-center space-y-4">
            <p className="text-sm text-[var(--danger)]">{error}</p>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-2 text-xs text-[var(--text-primary)]"
            >
              {t.common.close}
            </button>
          </div>
        )}

        {movie && !loading && (
          <div>
            {/* Backdrop Header */}
            <div className="relative">
              {movie.backdropPath ? (
                <MovieArtwork
                  src={movie.backdropPath}
                  alt={`${movie.title} backdrop`}
                  title={movie.title}
                  variant="backdrop"
                  preferredWidth={1280}
                  priority={true}
                  className="w-full max-h-[260px]"
                />
              ) : (
                <div className="h-24 w-full bg-[var(--bg-inset)]" />
              )}
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[var(--bg-surface)] via-[var(--bg-surface)]/55 to-transparent"
              />
            </div>

            <div className={`relative space-y-7 px-5 pb-10 sm:px-8 ${movie.backdropPath ? '-mt-20' : '-mt-12'}`}>
              {/* Top Poster + Title + Optimistic Action Controls */}
              <div className="flex flex-col gap-5 sm:flex-row sm:items-end">
                <button
                  type="button"
                  onClick={() => openLightboxForUrl(movie.posterPath)}
                  aria-label={t.detail.expandImage}
                  className="group relative w-28 shrink-0 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] shadow-xl sm:w-36 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  <MovieArtwork
                    src={movie.posterPath}
                    imdbId={movie.imdbId}
                    alt={`${movie.title} poster`}
                    title={movie.title}
                    variant="poster"
                    preferredWidth={500}
                    compact={true}
                    priority={true}
                  />
                  {movie.posterPath && (
                    <span className="pointer-events-none absolute right-1.5 bottom-1.5 flex h-6 w-6 items-center justify-center rounded-md bg-black/65 text-white opacity-0 transition-opacity group-hover:opacity-100">
                      <Maximize2 className="h-3 w-3" />
                    </span>
                  )}
                </button>

                <div className="flex-1 space-y-3">
                  <div className="space-y-1">
                    <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl">
                      {movie.title}
                    </h2>
                    {movie.originalTitle && movie.originalTitle !== movie.title && (
                      <p className="text-sm text-[var(--text-muted)]">{movie.originalTitle}</p>
                    )}
                    {movie.tagline && <p className="text-xs italic text-[var(--text-secondary)]">{movie.tagline}</p>}
                  </div>

                  <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                    {[
                      formatMediaTypeLocalized(movie.mediaType, movie.genres, lang),
                      movie.releaseYear ? String(movie.releaseYear) : null,
                      movie.runtime ? formatRuntimeEn(movie.runtime) : null,
                      movie.genres.map((g) => translateGenreName(g.name, lang)).join(' / ') || null,
                      movie.certification ? `${lang === 'uz' ? 'Yosh' : 'Rated'}: ${movie.certification}` : null,
                      formatLanguageLabel(movie.originalLanguage),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <div className="relative" ref={listPickerRef}>
                      <button
                        type="button"
                        onClick={() => {
                          if (lists.length > 1) setShowListPicker((v) => !v);
                          else if (isSelected) onRemove(movie.id);
                          else onAdd(toSummary(movie));
                        }}
                        aria-expanded={showListPicker}
                        className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                          isSelected
                            ? 'border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'cp-accent-btn'
                        }`}
                      >
                        {isSelected ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                        <span>{isSelected ? t.common.added : t.common.addToList}</span>
                      </button>

                      {showListPicker && (
                        <div className="cp-surface cp-popover-in absolute left-0 top-12 z-30 w-56 rounded-xl p-1.5 shadow-2xl space-y-0.5">
                          {lists.map((l) => {
                            const inList = l.items.some((i) => i.movieId === movie.id);
                            return (
                              <button
                                key={l.id}
                                type="button"
                                onClick={() => {
                                  if (inList) onRemove(movie.id, l.id);
                                  else onAdd(toSummary(movie), l.id);
                                  setShowListPicker(false);
                                }}
                                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-inset)]"
                              >
                                <span className="truncate">{l.name}</span>
                                {inList && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onToggleLiked(toSummary(movie))}
                      aria-pressed={Boolean(userState?.liked)}
                      className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                        userState?.liked
                          ? 'border-[var(--success)] bg-emerald-500/12 text-[var(--success)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-primary)]'
                      }`}
                    >
                      <ThumbsUp className="h-3.5 w-3.5" />
                      <span>{t.common.liked}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleDisliked(toSummary(movie))}
                      aria-pressed={Boolean(userState?.disliked)}
                      className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                        userState?.disliked
                          ? 'border-[var(--danger)] bg-red-500/12 text-[var(--danger)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-primary)]'
                      }`}
                    >
                      <ThumbsDown className="h-3.5 w-3.5" />
                      <span>{t.common.disliked}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* IMDb-Style Personal Rating Trigger */}
              <section className="cp-inset flex flex-col gap-3 rounded-2xl border-[var(--accent)]/30 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div>
                  <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
                    {t.detail.yourStarTitle}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setRatingModalOpen(true)}
                  className={`inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
                    typeof effectiveRating === 'number'
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'cp-accent-btn border-transparent'
                  }`}
                >
                  <Star
                    className={`h-4 w-4 ${
                      typeof effectiveRating === 'number' ? 'fill-[var(--accent)] text-[var(--accent)]' : ''
                    }`}
                  />
                  <span className="font-mono-num">
                    {typeof effectiveRating === 'number'
                      ? `${effectiveRating.toFixed(1)} / 10`
                      : t.common.rateCta}
                  </span>
                </button>
              </section>

              {/* Attributed Ratings & Full Breakdown */}
              <section className="flex flex-col gap-3">
                {(() => {
                  const missing = Array.from(
                    new Set(
                      movie.ratings
                        .filter((r) => !r.isAvailable)
                        .map((r) =>
                          r.providerId.startsWith('rotten_tomatoes')
                            ? 'Rotten Tomatoes'
                            : r.providerId.startsWith('metacritic')
                            ? 'Metacritic'
                            : r.provider
                        )
                    )
                  );
                  return missing.length > 0 ? (
                    <p className="order-last text-xs text-[var(--text-muted)]">
                      {lang === 'uz' ? 'Mavjud emas' : 'Not available'}: {missing.join(', ')}
                    </p>
                  ) : null;
                })()}
                <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  {t.detail.ratingsTitle}
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {(() => {
                    const order = [
                      'imdb_omdb',
                      'rotten_tomatoes_critics',
                      'rotten_tomatoes_audience',
                      'metacritic_omdb',
                      'metacritic_user',
                      'tmdb',
                    ];
                    const ordered = [...movie.ratings].filter((r) => r.isAvailable).sort((a, b) => {
                      const ia = order.indexOf(a.providerId);
                      const ib = order.indexOf(b.providerId);
                      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
                    });
                    // Critics and audience are separate RT metrics: say plainly when the audience one is missing.
                    const criticIdx = ordered.findIndex((r) => r.providerId === 'rotten_tomatoes_critics');
                    if (criticIdx !== -1 && !ordered.some((r) => r.providerId === 'rotten_tomatoes_audience')) {
                      ordered.splice(criticIdx + 1, 0, {
                        provider: 'Rotten Tomatoes',
                        providerId: 'rotten_tomatoes_audience',
                        value: null,
                        displayValue: '',
                        scale: '100',
                        voteCount: null,
                        sourceUrl: null,
                        updatedAt: '',
                        isAvailable: false,
                        attributionNote:
                          lang === 'uz'
                            ? "Tomoshabinlar bahosi ochiq manbalarda topilmadi"
                            : 'Audience score not found in open sources',
                      });
                    }

                    return ordered.map((r) => {
                      const b = r.breakdown;
                      const isRtCritic = r.providerId === 'rotten_tomatoes_critics';
                      const isRtAudience = r.providerId === 'rotten_tomatoes_audience';
                      const isMcCritic = r.providerId === 'metacritic_omdb';
                      const isMcUser = r.providerId === 'metacritic_user';

                      const titleText =
                        isRtCritic || isRtAudience
                          ? 'Rotten Tomatoes'
                          : isMcCritic || isMcUser
                          ? 'Metacritic'
                          : r.provider;
                      const subtitleText = isRtCritic
                        ? t.detail.tomatometerSubtitle
                        : isRtAudience
                        ? t.detail.popcornSubtitle
                        : isMcCritic
                        ? t.detail.metascoreSubtitle
                        : isMcUser
                        ? t.detail.mcUserSubtitle
                        : null;

                      const rtFresh = (r.value ?? 0) >= 60;
                      const accentClass =
                        isRtCritic
                          ? rtFresh
                            ? 'text-[#fa320a]'
                            : 'text-[#2f9e44]'
                          : isRtAudience
                          ? rtFresh
                            ? 'text-amber-400'
                            : 'text-[var(--text-secondary)]'
                          : isMcCritic
                          ? 'text-sky-400'
                          : isMcUser
                          ? 'text-[var(--accent)]'
                          : 'text-[var(--text-primary)]';

                      const totalCounts =
                        (b?.positiveCount ?? 0) + (b?.neutralCount ?? 0) + (b?.negativeCount ?? 0);
                      const posPct = totalCounts > 0 ? ((b?.positiveCount ?? 0) / totalCounts) * 100 : 0;
                      const mixPct = totalCounts > 0 ? ((b?.neutralCount ?? 0) / totalCounts) * 100 : 0;
                      const negPct = totalCounts > 0 ? ((b?.negativeCount ?? 0) / totalCounts) * 100 : 0;

                      const countText =
                        isRtAudience && b?.bandedCountLabel
                          ? `${b.bandedCountLabel} ${t.detail.ratingsUnit}`
                          : (b?.reviewCount ?? r.voteCount)
                          ? `${(b?.reviewCount ?? r.voteCount)!.toLocaleString('en-US')} ${
                              isRtCritic
                                ? t.detail.criticsUnit
                                : isMcCritic
                                ? t.detail.reviewsUnit
                                : isMcUser
                                ? t.detail.usersUnit
                                : t.common.votesLabel
                            }`
                          : translateAttributionNote(r.attributionNote, lang) ||
                            (lang === 'uz' ? 'Manba tekshirilgan' : 'Verified source');

                      return (
                        <div
                          key={r.providerId}
                          className="cp-inset flex flex-col justify-between gap-2.5 rounded-xl p-3.5"
                        >
                          <div className="space-y-1">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex items-center gap-2">
                                {isRtCritic && (rtFresh ? <RtFreshTomatoIcon className="h-5 w-5" /> : <RtRottenSplatIcon className="h-5 w-5" />)}
                                {isRtAudience && r.isAvailable && <PopcornIcon upright={rtFresh} />}
                                <div>
                                  <span className="block text-xs font-semibold text-[var(--text-primary)]">
                                    {titleText}
                                  </span>
                                  {subtitleText && (
                                    <span className="block text-xs text-[var(--text-muted)]">
                                      {subtitleText}
                                    </span>
                                  )}
                                </div>
                              </div>
                              {r.sourceUrl && (
                                <a
                                  href={r.sourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label={r.provider}
                                  className="shrink-0 text-[var(--text-muted)] hover:text-[var(--accent)]"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                            </div>

                            <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1">
                              <p
                                className={`font-mono-num text-xl font-bold ${
                                  r.isAvailable ? accentClass : 'text-xs text-[var(--text-muted)]'
                                }`}
                              >
                                {r.isAvailable ? r.displayValue : t.common.unavailable}
                              </p>
                              {b?.certified && (
                                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--success)]">
                                  {t.detail.certifiedFresh}
                                </span>
                              )}
                              {b?.averageScore && (
                                <span className="font-mono-num text-xs text-[var(--text-secondary)]">
                                  {t.detail.avgScoreLabel}: {b.averageScore}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-secondary)]">
                              <span className="font-mono-num">{countText}</span>
                              {b?.sentiment && (
                                <span className="text-[var(--text-muted)]">
                                  {translateSentiment(b.sentiment, lang)}
                                </span>
                              )}
                            </div>

                            {totalCounts > 0 && (
                              <div className="space-y-1">
                                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]">
                                  {posPct > 0 && (
                                    <div
                                      style={{ width: `${posPct}%` }}
                                      className="h-full bg-[var(--success)]"
                                    />
                                  )}
                                  {mixPct > 0 && (
                                    <div
                                      style={{ width: `${mixPct}%` }}
                                      className="h-full bg-amber-400/80"
                                    />
                                  )}
                                  {negPct > 0 && (
                                    <div
                                      style={{ width: `${negPct}%` }}
                                      className="h-full bg-rose-500/80"
                                    />
                                  )}
                                </div>
                                <div className="font-mono-num flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[var(--text-muted)]">
                                  {typeof b?.positiveCount === 'number' && (
                                    <span className="text-[var(--success)]">
                                      {b.positiveCount.toLocaleString('en-US')}{' '}
                                      {isRtCritic ? t.detail.freshLabel : t.detail.positiveLabel}
                                    </span>
                                  )}
                                  {typeof b?.neutralCount === 'number' && (
                                    <span className="text-amber-300">
                                      {b.neutralCount.toLocaleString('en-US')} {t.detail.mixedLabel}
                                    </span>
                                  )}
                                  {typeof b?.negativeCount === 'number' && (
                                    <span className="text-rose-400">
                                      {b.negativeCount.toLocaleString('en-US')}{' '}
                                      {isRtCritic ? t.detail.rottenLabel : t.detail.negativeLabel}
                                    </span>
                                  )}
                                </div>
                              </div>
                            )}

                            {isRtCritic && b?.topCriticsScore != null && (
                              <p className="font-mono-num text-xs text-[var(--text-muted)]">
                                {t.detail.topCriticsLabel}: {b.topCriticsScore}%
                                {b.topCriticsCount ? ` (${b.topCriticsCount} ${t.detail.reviewsUnit})` : ''}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              </section>

              {/* Synopsis */}
              <section className="space-y-2">
                <h3 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                  {t.detail.synopsis}
                </h3>
                <p className="max-w-3xl text-sm leading-relaxed text-[var(--text-secondary)]">
                  {movie.overview || t.common.noData}
                </p>
              </section>

              {/* Key Facts, Credits & Verified Financials */}
              <section className="cp-inset grid grid-cols-1 gap-6 rounded-xl p-5 md:grid-cols-2">
                <div className="space-y-3 text-xs sm:text-sm">
                  <div className="flex justify-between gap-4 border-b border-[var(--border-subtle)] pb-2">
                    <span className="text-[var(--text-muted)]">{t.detail.director}</span>
                    {movie.director ? (
                      <button
                        type="button"
                        onClick={() => handleLoadPerson(movie.director!.id, movie.director!.name)}
                        className="font-semibold text-[var(--accent)] hover:underline text-right"
                      >
                        {movie.director.name}
                      </button>
                    ) : (
                      <span className="text-[var(--text-muted)]">{t.common.noData}</span>
                    )}
                  </div>

                  <div className="flex justify-between gap-4 border-b border-[var(--border-subtle)] pb-2">
                    <span className="text-[var(--text-muted)]">{t.detail.writers}</span>
                    <div className="text-right text-[var(--text-primary)]">
                      {movie.writers.length > 0
                        ? movie.writers
                            .slice(0, 4)
                            .map((w) => {
                              const role = w.roleCategory || w.job;
                              return role ? `${w.name} (${translateCrewRole(role, lang)})` : w.name;
                            })
                            .join(', ')
                        : t.common.noData}
                    </div>
                  </div>

                  <div className="flex justify-between gap-4 border-b border-[var(--border-subtle)] pb-2">
                    <span className="text-[var(--text-muted)]">{t.detail.countries}</span>
                    <span className="text-right text-[var(--text-primary)]">
                      {movie.productionCountries.length > 0 ? movie.productionCountries.join(', ') : t.common.noData}
                    </span>
                  </div>

                  <div className="flex justify-between gap-4">
                    <span className="text-[var(--text-muted)]">{t.detail.studios}</span>
                    <span className="text-right text-[var(--text-primary)]">
                      {movie.productionCompanies.slice(0, 3).join(', ') || t.common.noData}
                    </span>
                  </div>
                </div>

                <div className="space-y-3 text-xs sm:text-sm">
                  <div className="flex justify-between gap-4 border-b border-[var(--border-subtle)] pb-2">
                    <span className="text-[var(--text-muted)]">
                      {lang === 'uz' ? 'Chiqish sanasi' : 'Release Date'}
                    </span>
                    <span className="font-mono-num text-[var(--text-primary)]">
                      {movie.releaseDate || t.common.noData}
                    </span>
                  </div>

                  <div className="flex justify-between gap-4 border-b border-[var(--border-subtle)] pb-2">
                    <span className="text-[var(--text-muted)]">
                      {translateFinancialLabel(movie.budgetInfo?.metricType, 'budget', lang)}
                    </span>
                    <div className="text-right">
                      <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                        {budgetDisplay}
                      </span>
                      {movie.budgetInfo?.source && (
                        <p className="text-xs text-[var(--text-muted)]">{movie.budgetInfo.source}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex justify-between gap-4 border-b border-[var(--border-subtle)] pb-2">
                    <span className="text-[var(--text-muted)]">
                      {translateFinancialLabel(movie.revenueInfo?.metricType, 'revenue', lang)}
                    </span>
                    <div className="text-right">
                      <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                        {revenueDisplay}
                      </span>
                      {movie.revenueInfo?.source && (
                        <p className="text-xs text-[var(--text-muted)]">{movie.revenueInfo.source}</p>
                      )}
                    </div>
                  </div>

                  {movie.boxOfficeBreakdown?.domesticAmount && (
                    <div className="flex justify-between gap-4 border-b border-[var(--border-subtle)] pb-2">
                      <span className="text-[var(--text-muted)]">
                        {lang === 'uz' ? 'AQSh ichki kassa' : 'US Domestic Box Office'}
                      </span>
                      <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                        {formatMoneyCompact(movie.boxOfficeBreakdown.domesticAmount, lang)}
                      </span>
                    </div>
                  )}

                  {movie.boxOfficeBreakdown?.internationalAmount && (
                    <div className="flex justify-between gap-4 border-b border-[var(--border-subtle)] pb-2">
                      <span className="text-[var(--text-muted)]">
                        {lang === 'uz' ? 'Xalqaro kassa' : 'International Box Office'}
                      </span>
                      <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                        {formatMoneyCompact(movie.boxOfficeBreakdown.internationalAmount, lang)}
                      </span>
                    </div>
                  )}

                  {movie.boxOfficeBreakdown?.openingWeekendAmount && (
                    <div className="flex justify-between gap-4 border-b border-[var(--border-subtle)] pb-2">
                      <span className="text-[var(--text-muted)]">
                        {lang === 'uz' ? 'Ilk dam olish kunlari (AQSh)' : 'Opening Weekend (US)'}
                      </span>
                      <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                        {formatMoneyCompact(movie.boxOfficeBreakdown.openingWeekendAmount, lang)}
                      </span>
                    </div>
                  )}

                  {typeof movie.boxOfficeBreakdown?.grossToBudgetMultiple === 'number' && (
                    <div className="flex justify-between gap-4 border-b border-[var(--border-subtle)] pb-2">
                      <span className="text-[var(--text-muted)]">
                        {lang === 'uz' ? 'Kassa / Byudjet nisbati' : 'Gross-to-Budget Multiple'}
                      </span>
                      <span className="font-mono-num font-semibold text-[var(--accent)]">
                        {movie.boxOfficeBreakdown.grossToBudgetMultiple.toFixed(2)}x
                      </span>
                    </div>
                  )}

                  {movie.boxOfficeBreakdown?.inflationAdjustedDomestic && (
                    <div className="flex justify-between gap-4 border-b border-[var(--border-subtle)] pb-2">
                      <span className="text-[var(--text-muted)]">
                        {lang === 'uz'
                          ? `AQSh ichki (${movie.boxOfficeBreakdown.inflationAdjustedDomestic.referenceYear} inflyatsiya)`
                          : `US Domestic (${movie.boxOfficeBreakdown.inflationAdjustedDomestic.referenceYear} Adj.)`}
                      </span>
                      <div className="text-right">
                        <span className="font-mono-num font-semibold text-emerald-400">
                          {formatMoneyCompact(
                            movie.boxOfficeBreakdown.inflationAdjustedDomestic.adjustedAmount,
                            lang
                          )}
                        </span>
                        <p className="text-xs text-[var(--text-muted)]">
                          {lang === 'uz'
                            ? 'US BLS CPI-U · faqat AQSh ichki bozori'
                            : 'US BLS CPI-U · US Domestic market only'}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="flex justify-between gap-4">
                    <span className="text-[var(--text-muted)]">
                      {lang === 'uz' ? 'Holati' : 'Status'}
                    </span>
                    <span className="text-[var(--text-primary)]">
                      {movie.releaseStatus ? translateReleaseStatus(movie.releaseStatus, lang) : t.common.noData}
                    </span>
                  </div>
                </div>

                {translatedAwards && (
                  <div className="md:col-span-2 flex items-center gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--accent)]">
                    <Award className="h-4 w-4 shrink-0" />
                    <span>
                      {t.detail.awards}: {translatedAwards}
                    </span>
                  </div>
                )}
              </section>

              {/* Top Cast with Monogram Fallback */}
              {movie.cast.length > 0 && (
                <section className="space-y-3">
                  <h3 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                    {t.detail.cast}
                  </h3>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
                    {movie.cast.slice(0, 10).map((actor) => {
                      const initials = actor.name
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((w) => w[0]?.toUpperCase() || '')
                        .join('');
                      return (
                        <button
                          key={`${actor.id}-${actor.name}`}
                          type="button"
                          onClick={() => handleLoadPerson(actor.id, actor.name)}
                          className="cp-inset flex items-center gap-2.5 rounded-xl p-2.5 text-left transition-colors hover:border-[var(--accent)]"
                        >
                          <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-[var(--bg-surface)]">
                            {actor.profilePath ? (
                              <img
                                src={actor.profilePath}
                                alt={actor.name}
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center bg-[var(--accent-soft)] font-display text-xs font-bold text-[var(--accent)]">
                                {initials || '?'}
                              </div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                              {actor.name}
                            </p>
                            {actor.character && (
                              <p className="truncate text-xs text-[var(--text-muted)]">
                                {actor.character}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Person Bio & Filmography Panel */}
              {(loadingPerson || personProfile) && (
                <section className="cp-inset rounded-2xl border-[var(--accent)]/40 p-5 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-4">
                      {personProfile?.profilePath && (
                        <img
                          src={personProfile.profilePath}
                          alt={personProfile.name}
                          referrerPolicy="no-referrer"
                          className="h-16 w-16 rounded-xl object-cover shrink-0 border border-[var(--border-subtle)]"
                        />
                      )}
                      <div className="space-y-1">
                        <h3 className="font-display text-lg font-bold text-[var(--text-primary)]">
                          {loadingPerson ? selectedPerson?.name || t.common.loading : personProfile?.name}
                        </h3>
                        {personProfile && (personProfile.birthday || personProfile.placeOfBirth) && (
                          <p className="text-xs text-[var(--text-muted)]">
                            {[personProfile.birthday, personProfile.placeOfBirth].filter(Boolean).join(' · ')}
                          </p>
                        )}
                        {personProfile?.bio && (
                          <p className="text-xs leading-relaxed text-[var(--text-secondary)] line-clamp-4 max-w-2xl">
                            {personProfile.bio}
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedPerson(null)}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>{t.detail.backToMovie}</span>
                    </button>
                  </div>

                  {personProfile && personProfile.movies.length > 0 && (
                    <div className="space-y-2.5 pt-1">
                      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        {lang === 'uz' ? 'Eng yaxshi filmlari' : 'Top Rated Filmography'}
                      </p>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        {personProfile.movies.slice(0, 8).map((pm) => {
                          const pmImdb = getPrimaryRating(pm);
                          const pmRt = getRottenTomatoesRating(pm);
                          return (
                            <button
                              key={pm.id}
                              type="button"
                              onClick={() => onOpenMovie(pm.id)}
                              className="cp-surface group flex flex-col overflow-hidden rounded-xl text-left transition-colors hover:border-[var(--accent)]"
                            >
                              <div className="aspect-[2/3] w-full overflow-hidden bg-[var(--bg-inset)]">
                                <MovieArtwork
                                  src={pm.posterPath || pm.backdropPath}
                                  imdbId={pm.imdbId}
                                  alt={pm.title}
                                  title={pm.title}
                                  variant="poster"
                                  compact={true}
                                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                                />
                              </div>
                              <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
                                <div>
                                  <p className="line-clamp-2 text-xs font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                                    {pm.title}
                                  </p>
                                  {pm.releaseYear && (
                                    <p className="font-mono-num text-xs text-[var(--text-muted)]">
                                      {pm.releaseYear}
                                    </p>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {pmImdb?.value != null && (
                                    <ImdbBadge source={pmImdb.providerId} score={pmImdb.value} lang={lang} />
                                  )}
                                  {pmRt?.value != null && (
                                    <RottenTomatoesCriticsBadge
                                      score={pmRt.value}
                                      isCertified={Boolean(pmRt.breakdown?.certified)}
                                    />
                                  )}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* Trailers & Clickable Stills Gallery */}
              {(movie.videos.length > 0 || movie.images.backdrops.length > 0) && (
                <section className="space-y-4">
                  <h3 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                    {lang === 'uz' ? 'Treylerlar va media' : 'Trailers & Stills'}
                  </h3>

                  {movie.videos.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-2">
                        {movie.videos.map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => setActiveTrailerKey(v.key)}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                              activeTrailerKey === v.key
                                ? 'cp-accent-btn'
                                : 'border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)]'
                            }`}
                          >
                            <Play className="h-3 w-3" />
                            <span>{v.name}</span>
                          </button>
                        ))}
                      </div>

                      {activeTrailerKey && (
                        <div className="aspect-video w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-black">
                          <iframe
                            title={`${movie.title} trailer`}
                            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(activeTrailerKey)}`}
                            className="h-full w-full"
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {movie.images.backdrops.length > 0 && (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {movie.images.backdrops.slice(0, 6).map((still, idx) => (
                        <button
                          key={`${still.filePath}-${idx}`}
                          type="button"
                          onClick={() => openLightboxForUrl(still.filePath)}
                          aria-label={`${t.detail.expandImage} ${idx + 1}`}
                          className="group relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] hover:border-[var(--accent)]"
                        >
                          <MovieArtwork
                            src={still.filePath}
                            alt={`${movie.title} still ${idx + 1}`}
                            variant="backdrop"
                            preferredWidth={780}
                            className="w-full transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Similar & Recommended */}
              {(movie.recommendations.length > 0 || movie.similar.length > 0) && (
                <section className="space-y-3">
                  <h3 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                    {lang === 'uz' ? "O'xshash filmlar" : 'Similar & Recommended'}
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {(movie.recommendations.length > 0 ? movie.recommendations : movie.similar)
                      .slice(0, 6)
                      .map((rel) => {
                        const relSelected = selectionIds.has(rel.id);
                        return (
                          <div
                            key={rel.id}
                            className="cp-inset flex items-center justify-between gap-3 rounded-xl p-2.5"
                          >
                            <button
                              type="button"
                              onClick={() => onOpenMovie(rel.id)}
                              className="flex min-w-0 flex-1 items-center gap-3 text-left"
                            >
                              <div className="w-12 shrink-0 overflow-hidden rounded-md bg-[var(--bg-surface)]">
                                <MovieArtwork
                                  src={rel.posterPath || rel.backdropPath}
                                  imdbId={rel.imdbId}
                                  alt={rel.title}
                                  variant="poster"
                                  compact={true}
                                />
                              </div>
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]">
                                  {rel.title}
                                </p>
                                <p className="text-xs text-[var(--text-muted)]">{rel.releaseYear || ''}</p>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => (relSelected ? onRemove(rel.id) : onAdd(rel))}
                              className={`shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                                relSelected
                                  ? 'border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                                  : 'cp-surface text-[var(--text-primary)]'
                              }`}
                            >
                              {relSelected ? t.common.added : `+ ${t.common.add}`}
                            </button>
                          </div>
                        );
                      })}
                  </div>
                </section>
              )}

              {/* External Links */}
              <div className="flex flex-wrap gap-4 border-t border-[var(--border-subtle)] pt-4 text-xs text-[var(--text-muted)]">
                {movie.externalLinks.imdbUrl && (
                  <a
                    href={movie.externalLinks.imdbUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-[var(--accent)]"
                  >
                    <span>{t.common.openInImdb}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                {movie.externalLinks.tmdbUrl && (
                  <a
                    href={movie.externalLinks.tmdbUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-[var(--accent)]"
                  >
                    <span>TMDB</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                {movie.externalLinks.wikipediaUrl && (
                  <a
                    href={movie.externalLinks.wikipediaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-[var(--accent)]"
                  >
                    <span>Wikipedia</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>
          </div>
        )}
      </motion.div>

      {movie && (
        <ImdbRatingModal
          open={ratingModalOpen}
          title={movie.title}
          releaseYear={movie.releaseYear}
          initialRating={effectiveRating ?? null}
          lang={lang}
          onClose={() => setRatingModalOpen(false)}
          onCommit={(val) => onRateDecimal(toSummary(movie), val)}
        />
      )}

      {lightboxIndex !== null && lightboxImages.length > 0 && (
        <ImageLightboxModal
          images={lightboxImages}
          initialIndex={lightboxIndex}
          lang={lang}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </div>
  );
}
