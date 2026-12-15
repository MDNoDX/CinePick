import { motion } from 'motion/react';
import {
  Award,
  Check,
  Info,
  MoreVertical,
  Plus,
  Star,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  DiscoverFilters,
  MovieList,
  MovieSummary,
  MovieUserState,
  WatchStatus,
} from '../../types/movie';
import {
  formatMoneyCompact,
  formatRuntimeEn,
  formatVoteCountCompact,
  getMetacriticRating,
  getMetacriticUserRating,
  getPrimaryRating,
  getRottenTomatoesAudienceRating,
  getRottenTomatoesRating,
} from '../../lib/assets';
import {
  type AppLanguage,
  COPY,
  getGenreLineLocalized,
  translateAwardSummary,
} from '../../lib/i18n';
import { ImdbRatingModal } from '../common/ImdbRatingModal';
import {
  ImdbBadge,
  MetascoreBadge,
  MissingScoreChip,
  PopcornmeterBadge,
  PersonalRatingBadge,
  RottenTomatoesCriticsBadge,
} from '../common/StudioRatingBadges';
import { MovieArtwork } from './MovieArtwork';

interface MovieCardProps {
  movie: MovieSummary;
  lang?: AppLanguage;
  userRating?: number | null;
  userState?: MovieUserState | null;
  lists?: MovieList[];
  isSelected: boolean;
  isSaved?: boolean;
  strictPoster?: boolean;
  chartMode?: DiscoverFilters['category'];
  onAdd: (movie: MovieSummary, targetListId?: string) => void;
  onRemove?: (movieId: string, listId?: string) => void;
  onTogglePlanned?: (movie: MovieSummary) => void;
  onOpenDetails: (movieId: string) => void;
  onToggleSave?: (movie: MovieSummary) => void;
  onSetWatchStatus?: (movie: MovieSummary, status: WatchStatus) => void;
  onRateDecimal?: (movie: MovieSummary, rating: number | null) => void;
  rankBadge?: number | null;
  reasonLine?: string | null;
  matchScoreBadge?: number | null;
  extraMetaTag?: string | null;
}

export function MovieCard({
  movie,
  lang = 'en',
  userRating = null,
  userState = null,
  lists = [],
  isSelected,
  strictPoster = false,
  chartMode,
  onAdd,
  onRemove,
  onTogglePlanned,
  onOpenDetails,
  onSetWatchStatus,
  onRateDecimal,
  rankBadge = null,
  reasonLine = null,
  matchScoreBadge = null,
  extraMetaTag = null,
}: MovieCardProps) {
  const t = COPY[lang];
  const [menuOpen, setMenuOpen] = useState(false);
  const [ratingModalOpen, setRatingModalOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const portalMenuRef = useRef<HTMLDivElement>(null);

  const updateMenuPosition = useCallback(() => {
    const btn = menuBtnRef.current;
    if (!btn || typeof window === 'undefined') return;
    const rect = btn.getBoundingClientRect();
    const menuWidth = 224;
    const estimatedHeight = 240;
    const padding = 12;
    const left = Math.max(
      padding,
      Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - padding)
    );
    const fitsBelow = rect.bottom + 6 + estimatedHeight <= window.innerHeight - padding;
    const top = fitsBelow
      ? rect.bottom + 6
      : Math.max(padding, rect.top - estimatedHeight - 6);
    setMenuPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!menuOpen) {
      setMenuPos(null);
      return;
    }
    updateMenuPosition();
  }, [menuOpen, updateMenuPosition]);

  useEffect(() => {
    if (!menuOpen) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuBtnRef.current?.contains(target) ||
        portalMenuRef.current?.contains(target)
      ) {
        return;
      }
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    const onViewportChange = () => updateMenuPosition();

    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [menuOpen, updateMenuPosition]);

  const effectiveRating = userState?.personalRating ?? userRating;
  const hasPersonalScore = typeof effectiveRating === 'number' && Number.isFinite(effectiveRating);
  const isPlanned = isSelected;

  const primaryRating = getPrimaryRating(movie);
  const rtRating = getRottenTomatoesRating(movie);
  const rtAudienceRating = movie.ratings.find((r) => r.providerId === 'rotten_tomatoes_audience' && r.isAvailable);
  const rtAudience = getRottenTomatoesAudienceRating(movie);
  const metascoreRating = getMetacriticRating(movie);
  const metascoreUser = getMetacriticUserRating(movie);

  const voteCompact =
    chartMode === 'imdb_top_100' && primaryRating?.voteCount
      ? formatVoteCountCompact(primaryRating.voteCount, lang)
      : null;

  // Regular cards: Year · Runtime · 1 Primary Genre (no Film/Serial prefix)
  const metaParts = [
    movie.releaseYear ? String(movie.releaseYear) : null,
    movie.runtime ? formatRuntimeEn(movie.runtime) : null,
    getGenreLineLocalized(movie.genres, lang, 1),
    chartMode !== 'box_office_top_100' && extraMetaTag ? extraMetaTag : null,
  ].filter(Boolean);

  const artworkSrc = strictPoster ? movie.posterPath : movie.posterPath || movie.backdropPath;

  const handleRibbonToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onTogglePlanned) {
      onTogglePlanned(movie);
      return;
    }
    if (isSelected && onRemove) {
      onRemove(movie.id);
    } else {
      onAdd(movie);
    }
  };

  const budgetDisplay =
    typeof movie.budgetAmount === 'number' && movie.budgetAmount > 0
      ? formatMoneyCompact(movie.budgetAmount, lang)
      : movie.budgetUndisclosed
      ? t.common.undisclosed
      : t.common.noData;

  const boxOfficeDisplay =
    typeof movie.boxOfficeAmount === 'number' && movie.boxOfficeAmount > 0
      ? formatMoneyCompact(movie.boxOfficeAmount, lang)
      : t.common.noData;

  return (
    <>
      <motion.article
        whileHover={{ y: -2 }}
        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        className="cp-surface cp-card-glow group relative flex flex-col justify-between gap-2.5 rounded-xl p-3.5"
      >
        <div className="flex items-start gap-3.5">
          {/* Poster Container with IMDb-style Top-Left + / Check Ribbon */}
          <div className="relative w-20 shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] shadow-sm">
            <button
              type="button"
              onClick={() => onOpenDetails(movie.id)}
              className="block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              aria-label={`${movie.title} ${t.common.moreInfo}`}
            >
              <MovieArtwork
                src={artworkSrc}
                imdbId={movie.imdbId}
                alt={`${movie.title} poster`}
                title={movie.title}
                variant="poster"
                compact={true}
                preferredWidth={342}
                className="w-full"
              />
            </button>

            <button
              type="button"
              onClick={handleRibbonToggle}
              aria-label={isPlanned ? t.common.removeFromPlannedTitle : t.common.addToPlannedTitle}
              title={isPlanned ? t.common.removeFromPlannedTitle : t.common.addToPlannedTitle}
              aria-pressed={isPlanned}
              className="group/ribbon absolute left-0 top-0 z-10 flex h-9 w-7 items-start justify-center pt-1.5 transition-transform duration-150 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <svg
                viewBox="0 0 28 36"
                aria-hidden="true"
                className="absolute inset-0 h-full w-full drop-shadow-[0_2px_6px_rgba(0,0,0,0.55)]"
              >
                <path
                  d="M0 0 H28 V35 L14 27 L0 35 Z"
                  fill={isPlanned ? 'var(--accent)' : 'rgba(14, 15, 20, 0.84)'}
                  stroke={isPlanned ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.22)'}
                  strokeWidth="1"
                />
              </svg>
              {isPlanned ? (
                <Check className="relative z-10 h-3.5 w-3.5 stroke-[2.75] text-[var(--accent-ink)]" />
              ) : (
                <Plus className="relative z-10 h-3.5 w-3.5 stroke-[2.5] text-white transition-colors group-hover/ribbon:text-[var(--accent)]" />
              )}
            </button>

            {rankBadge !== null && (
              <span className="font-mono-num pointer-events-none absolute bottom-1 left-1 z-10 rounded bg-black/80 px-1.5 py-0.5 text-xs font-bold text-[var(--accent)] border border-[var(--accent)]/40 backdrop-blur-xs shadow">
                #{rankBadge}
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => onOpenDetails(movie.id)}
                className="text-left font-display text-sm font-semibold leading-snug text-[var(--text-primary)] transition-colors hover:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] line-clamp-2 sm:text-base"
              >
                {movie.title}
              </button>

              <div className="relative shrink-0">
                <button
                  ref={menuBtnRef}
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label={t.common.moreInfo}
                  aria-expanded={menuOpen}
                  className="flex h-11 w-11 sm:h-7 sm:w-7 -mr-2 sm:mr-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]"
                >
                  <MoreVertical className="h-4 w-4" />
                </button>

                {menuOpen &&
                  menuPos &&
                  typeof document !== 'undefined' &&
                  createPortal(
                    <div
                      ref={portalMenuRef}
                      style={{
                        position: 'fixed',
                        top: menuPos.top,
                        left: menuPos.left,
                      }}
                      className="cp-surface-solid cp-popover-in z-(--z-popover) w-56 rounded-xl p-1.5 shadow-2xl space-y-1"
                    >
                      {onRateDecimal && (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            setRatingModalOpen(true);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-inset)]"
                        >
                          <Star className="h-3.5 w-3.5 text-[var(--accent)]" />
                          <span>{t.common.rateOutOf10}</span>
                        </button>
                      )}

                      {lists.length > 0 && (
                        <div className="border-t border-[var(--border-subtle)] pt-1 mt-1">
                          <p className="px-2.5 py-1 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                            {t.common.addToList}
                          </p>
                          <div className="max-h-36 overflow-y-auto space-y-0.5">
                            {lists.map((l) => {
                              const inThisList = l.items.some((i) => i.movieId === movie.id);
                              return (
                                <button
                                  key={l.id}
                                  type="button"
                                  onClick={() => {
                                    if (inThisList && onRemove) {
                                      onRemove(movie.id, l.id);
                                    } else {
                                      onAdd(movie, l.id);
                                    }
                                    setMenuOpen(false);
                                  }}
                                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]"
                                >
                                  <span className="truncate">{l.name}</span>
                                  {inThisList && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="border-t border-[var(--border-subtle)] pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            onOpenDetails(movie.id);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-inset)]"
                        >
                          <Info className="h-3.5 w-3.5 text-[var(--accent)]" />
                          <span>{t.common.moreInfo}</span>
                        </button>
                      </div>
                    </div>,
                    document.body
                  )}
              </div>
            </div>

            {movie.originalTitle && movie.originalTitle !== movie.title && (
              <p className="truncate text-xs text-[var(--text-muted)]">{movie.originalTitle}</p>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              {primaryRating?.value != null && (
                <ImdbBadge source={primaryRating.providerId} score={primaryRating.value} voteCount={voteCompact ? primaryRating.voteCount : null} lang={lang} />
              )}
              {rtRating?.value != null && (
                <RottenTomatoesCriticsBadge
                  score={rtRating.value}
                  isCertified={Boolean(rtRating.breakdown?.certified)}
                  averageScore={rtRating.breakdown?.averageScore}
                  lang={lang}
                />
              )}
              {rtAudienceRating?.value != null && <PopcornmeterBadge score={rtAudienceRating.value} lang={lang} />}
              {rtRating?.value == null && primaryRating?.value != null && (
                <MissingScoreChip kind="rt" isSeries={movie.mediaType === 'series'} lang={lang} />
              )}
              {metascoreRating?.value != null && <MetascoreBadge score={metascoreRating.value} lang={lang} />}
              {metascoreRating?.value == null && primaryRating?.value != null && (
                <MissingScoreChip kind="mc" isSeries={movie.mediaType === 'series'} lang={lang} />
              )}

              {onRateDecimal ? (
                <button
                  type="button"
                  onClick={() => setRatingModalOpen(true)}
                  aria-label={
                    hasPersonalScore
                      ? `${movie.title} — ${effectiveRating.toFixed(1)} / 10`
                      : `${movie.title} — ${t.common.rateCta}`
                  }
                  className="rounded-md transition-opacity hover:opacity-85"
                >
                  {hasPersonalScore ? (
                    <PersonalRatingBadge value={effectiveRating} lang={lang} />
                  ) : (
                    <span
                      className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-md text-[var(--accent)] transition-colors hover:bg-[var(--accent-soft)]"
                      title={t.common.rateCta}
                    >
                      <Star className="h-[18px] w-[18px]" strokeWidth={1.8} />
                    </span>
                  )}
                </button>
              ) : (
                <PersonalRatingBadge value={hasPersonalScore ? effectiveRating : null} lang={lang} />
              )}
              {matchScoreBadge !== null && (
                <span
                  className="ml-auto text-xs font-medium text-[var(--text-muted)]"
                  title={lang === 'uz' ? 'Didingizga mosligi' : 'Match with your taste'}
                >
                  {lang === 'uz' ? 'Mos' : 'Match'} <span className="font-mono-num text-[var(--text-secondary)]">{matchScoreBadge}%</span>
                </span>
              )}
            </div>

            {/* Metadata Line: Year • Runtime • Primary Genre */}
            {metaParts.length > 0 && (
              <p className="truncate text-xs text-[var(--text-secondary)]">{metaParts.join(' · ')}</p>
            )}

            {/* Chart-Native Card Body */}
            {chartMode === 'box_office_top_100' ? (
              <div className="cp-inset grid grid-cols-2 gap-2 rounded-lg px-2.5 py-2 text-xs">
                <div className="min-w-0">
                  <p className="text-xs text-[var(--text-muted)]">{t.common.budgetLabel}</p>
                  <p className="font-mono-num truncate font-semibold text-[var(--text-primary)]">
                    {budgetDisplay}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-[var(--text-muted)]">{t.common.boxOfficeLabel}</p>
                  <p className="font-mono-num truncate font-semibold text-[var(--accent)]">
                    {boxOfficeDisplay}
                  </p>
                </div>
              </div>
            ) : chartMode === 'rotten_tomatoes' ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 font-semibold text-[var(--success)]">
                    {t.common.criticsLabel}: {rtRating?.value != null ? `${Math.round(rtRating.value)}%` : '—'}
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  <span className="font-mono-num font-semibold text-amber-400">
                    {t.common.audienceLabel}: {rtAudience?.value != null ? `${Math.round(rtAudience.value)}%` : '—'}
                  </span>
                </div>
                {movie.overview && (
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)] line-clamp-2">
                    {movie.overview}
                  </p>
                )}
              </div>
            ) : chartMode === 'metascore_top_100' ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 font-semibold text-sky-400">
                    {t.common.criticsLabel}:{' '}
                    {metascoreRating?.value != null ? `${Math.round(metascoreRating.value)}/100` : '—'}
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  <span className="font-mono-num font-semibold text-[var(--accent)]">
                    {t.common.userScoreLabel}:{' '}
                    {metascoreUser?.value != null ? `${metascoreUser.value.toFixed(1)}/10` : '—'}
                  </span>
                  {movie.reviewSentiment && (
                    <span className="truncate text-xs text-[var(--text-muted)]">
                      {movie.reviewSentiment}
                    </span>
                  )}
                </div>
                {movie.overview && (
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)] line-clamp-2">
                    {movie.overview}
                  </p>
                )}
              </div>
            ) : (
              <>
                {reasonLine && (
                  <p className="text-xs leading-snug text-[var(--text-secondary)] line-clamp-2">
                    {reasonLine}
                  </p>
                )}

                {!reasonLine && movie.awards && (
                  <p className="flex items-start gap-1 text-xs leading-snug text-[var(--accent)]">
                    <Award className="mt-px h-3 w-3 shrink-0" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{translateAwardSummary(movie.awards, lang)}</span>
                  </p>
                )}

                {!reasonLine && movie.overview && (
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)] line-clamp-2">
                    {movie.overview}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </motion.article>

      {onRateDecimal && ratingModalOpen && (
        <ImdbRatingModal
          open={ratingModalOpen}
          title={movie.title}
          releaseYear={movie.releaseYear}
          initialRating={effectiveRating ?? null}
          lang={lang}
          onClose={() => setRatingModalOpen(false)}
          onCommit={(val) => onRateDecimal(movie, val)}
        />
      )}
    </>
  );
}
