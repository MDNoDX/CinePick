import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown,
  ArrowLeft,
  Check,
  ArrowRight,
  ArrowUp,
  Award,
  Crown,
  Flag,
  Info,
  ListOrdered,
  Pause,
  Play,
  RotateCcw,
  Star,
  Swords,
  Trophy,
  Undo2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatLanguageLabel,
  formatMoneyCompact,
  formatRatingStrip,
  formatRuntimeEn,
} from '../../lib/assets';
import {
  type AppLanguage,
  COPY,
  formatMediaTypeLocalized,
  getGenreLineLocalized,
  translateAwardSummary,
} from '../../lib/i18n';
import {
  createDuelSession,
  type DuelMode,
  type DuelSessionState,
  estimateRemainingDuelPicks,
  finalizePartialDuelRanking,
  getWorstCasePicksForCount,
  pickDuelWinner,
  undoDuelPick,
} from '../../lib/duelRanking';
import type { MovieSummary, SelectionItem } from '../../types/movie';
import { MovieArtwork } from '../movie/MovieArtwork';

interface SwipeDeckViewProps {
  listId: string;
  listName: string;
  selection: SelectionItem[];
  duelMode: DuelMode;
  initialSession?: DuelSessionState | null;
  isPaused: boolean;
  reduceMotion: boolean;
  lang: AppLanguage;
  userRatingMap?: Map<string, number>;
  onChangeDuelMode: (mode: DuelMode) => void;
  onTogglePause: () => void;
  onSaveProgress?: (listId: string, state: DuelSessionState, status?: 'active' | 'paused') => void;
  onOpenDetails: (movieId: string) => void;
  onRecordTasteChoice?: (winner: MovieSummary, loser: MovieSummary) => void;
  onCompleteRanking: (rankedIds: string[], winnerId: string | null, totalPicksDone: number) => void;
  onExit: () => void;
}

const PICK_DWELL_MS = 80;

export function SwipeDeckView({
  listId,
  listName,
  selection,
  duelMode,
  initialSession = null,
  isPaused,
  reduceMotion,
  lang,
  userRatingMap,
  onChangeDuelMode,
  onTogglePause,
  onSaveProgress,
  onOpenDetails,
  onRecordTasteChoice,
  onCompleteRanking,
  onExit,
}: SwipeDeckViewProps) {
  const t = COPY[lang];
  const movieIdsKey = useMemo(() => selection.map((s) => s.movieId).join('|'), [selection]);
  const movieIds = useMemo(() => selection.map((s) => s.movieId), [selection]);
  const movieMap = useMemo(
    () => new Map<string, MovieSummary>(selection.map((s) => [s.movieId, s.movie])),
    [selection]
  );

  const [session, setSession] = useState<DuelSessionState>(() => {
    if (
      initialSession &&
      !initialSession.completed &&
      initialSession.leftMovieId &&
      initialSession.rightMovieId &&
      movieIds.includes(initialSession.leftMovieId) &&
      movieIds.includes(initialSession.rightMovieId)
    ) {
      return {
        ...initialSession,
        mode: initialSession.mode || duelMode,
        championId: initialSession.championId || '',
        eliminatedIds: initialSession.eliminatedIds || [],
      };
    }
    return createDuelSession(movieIds, duelMode);
  });

  const [pickingSide, setPickingSide] = useState<'left' | 'right' | null>(null);
  const [mobileDrawer, setMobileDrawer] = useState<'none' | 'queue' | 'leaderboard'>('none');
  const completedSentRef = useRef(false);
  const pickTimerRef = useRef<number | null>(null);
  const stagePointerRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    completedSentRef.current = false;
    if (pickTimerRef.current) {
      window.clearTimeout(pickTimerRef.current);
      pickTimerRef.current = null;
    }
    if (
      initialSession &&
      !initialSession.completed &&
      initialSession.leftMovieId &&
      initialSession.rightMovieId &&
      movieIds.includes(initialSession.leftMovieId) &&
      movieIds.includes(initialSession.rightMovieId)
    ) {
      setSession({
        ...initialSession,
        mode: initialSession.mode || duelMode,
        championId: initialSession.championId || '',
        eliminatedIds: initialSession.eliminatedIds || [],
      });
    } else {
      setSession(createDuelSession(movieIds, duelMode));
    }
    setPickingSide(null);
  }, [movieIdsKey, listId]);

  useEffect(() => {
    return () => {
      if (pickTimerRef.current) {
        window.clearTimeout(pickTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (session.completed && session.rankedIds.length > 0 && !completedSentRef.current) {
      completedSentRef.current = true;
      const timer = window.setTimeout(() => {
        onCompleteRanking(session.rankedIds, session.rankedIds[0] ?? null, session.totalPicksDone);
      }, 110);
      return () => window.clearTimeout(timer);
    }
  }, [session.completed, session.rankedIds, session.totalPicksDone, onCompleteRanking]);

  const sessionRef = useRef(session);
  sessionRef.current = session;

  const handleChooseSide = useCallback(
    (side: 'left' | 'right') => {
      const cur = sessionRef.current;
      if (isPaused || cur.completed || pickingSide !== null) return;

      const leftMovie = movieMap.get(cur.leftMovieId);
      const rightMovie = movieMap.get(cur.rightMovieId);
      if (leftMovie && rightMovie && onRecordTasteChoice) {
        const winner = side === 'left' ? leftMovie : rightMovie;
        const loser = side === 'left' ? rightMovie : leftMovie;
        onRecordTasteChoice(winner, loser);
      }

      if (reduceMotion) {
        const next = pickDuelWinner(cur, side);
        setSession(next);
        onSaveProgress?.(listId, next, 'active');
        return;
      }

      setPickingSide(side);
      pickTimerRef.current = window.setTimeout(() => {
        const latest = sessionRef.current;
        const next = pickDuelWinner(latest, side);
        setSession(next);
        onSaveProgress?.(listId, next, 'active');
        setPickingSide(null);
        pickTimerRef.current = null;
      }, PICK_DWELL_MS);
    },
    [isPaused, listId, movieMap, onRecordTasteChoice, onSaveProgress, pickingSide, reduceMotion]
  );

  const handleMoveSortedRank = useCallback(
    (fromIndex: number, toIndex: number) => {
      const prev = sessionRef.current;
      if (isPaused || pickingSide !== null) return;
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.sortedIds.length ||
        toIndex >= prev.sortedIds.length
      ) {
        return;
      }
      const nextSorted = [...prev.sortedIds];
      const [moved] = nextSorted.splice(fromIndex, 1);
      nextSorted.splice(toIndex, 0, moved);

      const nextLow = Math.min(prev.low, Math.max(0, nextSorted.length - 1));
      const nextHigh = Math.min(prev.high, Math.max(0, nextSorted.length - 1));
      const safeMid = nextSorted.length > 0 ? Math.floor((nextLow + nextHigh) / 2) : 0;
      const pivotId = nextSorted[safeMid] || prev.leftMovieId;
      const nextLeft =
        prev.challengerSide === 'left' ? prev.currentCandidateId || prev.leftMovieId : pivotId;
      const nextRight =
        prev.challengerSide === 'right' ? prev.currentCandidateId || prev.rightMovieId : pivotId;

      const next: DuelSessionState = {
        ...prev,
        sortedIds: nextSorted,
        rankedIds: nextSorted,
        low: nextLow,
        high: nextHigh,
        mid: safeMid,
        leftMovieId: prev.completed ? '' : nextLeft,
        rightMovieId: prev.completed ? '' : nextRight,
      };
      setSession(next);
      onSaveProgress?.(listId, next, 'active');
    },
    [isPaused, listId, onSaveProgress, pickingSide]
  );

  const handleUndo = useCallback(() => {
    const prev = sessionRef.current;
    if (isPaused || pickingSide !== null) return;
    const next = undoDuelPick(prev);
    setSession(next);
    onSaveProgress?.(listId, next, 'active');
  }, [isPaused, listId, onSaveProgress, pickingSide]);

  const handleRestart = useCallback(() => {
    completedSentRef.current = false;
    if (pickTimerRef.current) {
      window.clearTimeout(pickTimerRef.current);
      pickTimerRef.current = null;
    }
    const activeMode: DuelMode = sessionRef.current.mode || duelMode;
    const fresh = createDuelSession(movieIds, activeMode);
    setSession(fresh);
    setPickingSide(null);
    onSaveProgress?.(listId, fresh, 'active');
  }, [duelMode, listId, movieIds, onSaveProgress]);

  const handleSwitchMode = useCallback(
    (nextMode: DuelMode) => {
      const currentMode: DuelMode = sessionRef.current.mode || duelMode;
      if (currentMode === nextMode) return;
      completedSentRef.current = false;
      if (pickTimerRef.current) {
        window.clearTimeout(pickTimerRef.current);
        pickTimerRef.current = null;
      }
      onChangeDuelMode(nextMode);
      const fresh = createDuelSession(movieIds, nextMode);
      setSession(fresh);
      setPickingSide(null);
      onSaveProgress?.(listId, fresh, 'active');
    },
    [duelMode, listId, movieIds, onChangeDuelMode, onSaveProgress]
  );

  const handleFinishEarly = useCallback(() => {
    if (movieIds.length === 0) return;
    const finalRanking = finalizePartialDuelRanking(session, movieIds, movieMap);
    completedSentRef.current = true;
    onCompleteRanking(finalRanking, finalRanking[0] ?? null, session.totalPicksDone);
  }, [movieIds, movieMap, onCompleteRanking, session]);

  const handlePauseAndSave = () => {
    onSaveProgress?.(listId, session, 'paused');
    onExit();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleChooseSide('left');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleChooseSide('right');
      } else if (e.key === 'Backspace' || (e.key === 'z' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        handleUndo();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onExit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleChooseSide, handleUndo, onExit]);

  const activeMode: DuelMode = session.mode || duelMode || 'full_ranking';
  const isWinnerOnly = activeMode === 'winner_only';
  const leftMovie = movieMap.get(session.leftMovieId) ?? null;
  const rightMovie = movieMap.get(session.rightMovieId) ?? null;
  const estimatedRemaining = estimateRemainingDuelPicks(session);
  const totalEstimatedBudget = isWinnerOnly
    ? Math.max(1, selection.length - 1)
    : Math.max(
        1,
        session.totalPicksDone + estimatedRemaining,
        getWorstCasePicksForCount(selection.length, 'full_ranking')
      );
  const progressPct = session.completed
    ? 100
    : isWinnerOnly
    ? Math.min(99, Math.round((session.totalPicksDone / Math.max(1, selection.length - 1)) * 100))
    : Math.min(
        98,
        Math.round((session.totalPicksDone / Math.max(1, session.totalPicksDone + estimatedRemaining)) * 100)
      );

  if (selection.length < 2) {
    return (
      <div className="cp-surface mx-auto max-w-xl rounded-2xl p-8 text-center space-y-4">
        <p className="font-display text-xl font-semibold text-[var(--text-primary)]">{t.swipe.emptyTitle}</p>
        <p className="text-sm text-[var(--text-secondary)]">{t.swipe.emptyDesc.replace('{name}', listName)}</p>
        <button
          type="button"
          onClick={onExit}
          className="cp-accent-btn min-h-[44px] rounded-xl px-5 py-2.5 text-sm font-semibold"
        >
          {t.final.backToLists}
        </button>
      </div>
    );
  }

  if (session.completed || !leftMovie || !rightMovie) {
    return (
      <div className="cp-surface mx-auto max-w-xl rounded-2xl p-8 text-center space-y-4">
        <Trophy className="mx-auto h-9 w-9 text-[var(--accent)]" />
        <p className="font-display text-xl font-semibold text-[var(--text-primary)]">
          {t.swipe.duelCompleteTitle}
        </p>
        <p className="text-sm text-[var(--text-secondary)]">
          {isWinnerOnly
            ? t.swipe.unlockingWinner
            : lang === 'uz'
            ? "Yakuniy reyting jadvaliga o'tilmoqda..."
            : 'Preparing your final ranked lineup...'}
        </p>
        <button
          type="button"
          onClick={() =>
            onCompleteRanking(session.rankedIds, session.rankedIds[0] ?? null, session.totalPicksDone)
          }
          className="cp-accent-btn min-h-[44px] rounded-xl px-5 py-2.5 text-sm font-semibold"
        >
          {t.mylist.viewRanking}
        </button>
      </div>
    );
  }

  const renderDuelCard = (movie: MovieSummary, side: 'left' | 'right') => {
    const wins = session.winsCount[movie.id] ?? 0;
    const myRating = userRatingMap?.get(movie.id) ?? null;
    const scoreParts = formatRatingStrip({ personalRating: myRating, movie, lang });
    const awardsText = translateAwardSummary(movie.awards, lang);
    const isChosen = pickingSide === side;
    const isOtherChosen = pickingSide !== null && pickingSide !== side;
    const mediaLabel = formatMediaTypeLocalized(movie.mediaType, movie.genres, lang);
    const meta = [
      mediaLabel,
      movie.releaseYear ? String(movie.releaseYear) : null,
      movie.runtime ? formatRuntimeEn(movie.runtime) : null,
      getGenreLineLocalized(movie.genres, lang, 3),
      formatLanguageLabel(movie.originalLanguage),
    ]
      .filter(Boolean)
      .join(' · ');

    return (
      <motion.div
        key={`${side}-${movie.id}`}
        role="button"
        tabIndex={isPaused ? -1 : 0}
        aria-label={`${movie.title} (${side === 'left' ? '←' : '→'})`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleChooseSide(side);
          }
        }}
        onClick={() => handleChooseSide(side)}
        drag={!isPaused && !reduceMotion && pickingSide === null ? 'x' : false}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.24}
        onDragEnd={(_e, info) => {
          if (isPaused || pickingSide !== null) return;
          if (info.offset.x < -65 || info.velocity.x < -380) {
            handleChooseSide('left');
          } else if (info.offset.x > 65 || info.velocity.x > 380) {
            handleChooseSide('right');
          }
        }}
        initial={
          reduceMotion
            ? false
            : {
                opacity: 0.45,
                scale: 0.992,
              }
        }
        animate={
          reduceMotion
            ? { opacity: 1 }
            : isChosen
            ? {
                opacity: 1,
                scale: 1.008,
              }
            : isOtherChosen
            ? {
                opacity: 0.32,
                scale: 0.985,
              }
            : { opacity: 1, scale: 1 }
        }
        whileHover={!reduceMotion && !isPaused && pickingSide === null ? { y: -2 } : undefined}
        whileTap={!reduceMotion && !isPaused && pickingSide === null ? { scale: 0.99 } : undefined}
        transition={{
          duration: reduceMotion ? 0 : 0.08,
          ease: 'easeOut',
        }}
        className={`cp-surface cp-card-glow group relative flex cursor-pointer select-none flex-col justify-between overflow-hidden rounded-2xl p-2 sm:p-4 transition-colors duration-75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
          isChosen
            ? 'border-[var(--accent)] ring-1 ring-[var(--accent)] shadow-2xl'
            : 'hover:border-[var(--accent)]'
        }`}
      >
        <AnimatePresence>
          {isChosen && (
            <motion.div
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.08, ease: 'easeOut' }}
              className={`pointer-events-none absolute top-4 z-20 rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-bold tracking-wider text-[var(--accent-ink)] shadow-lg ${
                side === 'left' ? 'right-4' : 'left-4'
              }`}
            >
              <span className="inline-flex items-center gap-1"><Check className="h-3.5 w-3.5" aria-hidden="true" />{t.swipe.chosenBadge}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Tall Side-by-Side Poster */}
        <div className="space-y-3.5">
          <div className="relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] shadow-lg">
            <MovieArtwork
              src={movie.posterPath}
              imdbId={movie.imdbId}
              alt={`${movie.title} poster`}
              title={movie.title}
              variant="poster"
              preferredWidth={500}
              sizes="(max-width: 640px) 46vw, 320px"
              priority={true}
              className="w-full"
            />
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-2 bg-gradient-to-b from-black/75 via-black/30 to-transparent p-2.5 text-xs font-semibold text-white">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/20 bg-black/55 backdrop-blur-xs">
                {side === 'left' ? (
                  <ArrowLeft className="h-3.5 w-3.5 text-[var(--accent)]" />
                ) : (
                  <ArrowRight className="h-3.5 w-3.5 text-[var(--accent)]" />
                )}
              </span>
              <div className="flex items-center gap-1.5">
                {isWinnerOnly && session.totalPicksDone > 0 && movie.id === session.championId && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)]/90 px-2 py-0.5 text-xs font-bold text-[var(--accent-ink)] shadow">
                    <Crown className="h-3 w-3" />
                    <span>{t.swipe.championBadge}</span>
                  </span>
                )}
                {wins > 0 && (
                  <span className="font-mono-num rounded-md bg-black/65 px-2 py-0.5 text-xs text-emerald-300 backdrop-blur-xs">
                    {wins} {lang === 'uz' ? "g'alaba" : wins === 1 ? 'win' : 'wins'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Essential Metadata Below Poster */}
          <div className="space-y-2 px-0.5">
            <div>
              <h2 className="font-display text-[15px] font-bold leading-snug text-[var(--text-primary)] line-clamp-2 sm:text-lg">
                {movie.title}
              </h2>
              {movie.originalTitle && movie.originalTitle !== movie.title && (
                <p className="truncate text-xs text-[var(--text-muted)]">{movie.originalTitle}</p>
              )}
            </div>

            {scoreParts.length > 0 && (
              <p className="font-mono-num flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-[var(--text-secondary)]">
                <span>{scoreParts.join(' · ')}</span>
              </p>
            )}

            {meta && <p className="hidden text-xs leading-relaxed text-[var(--text-secondary)] sm:block">{meta}</p>}

            {awardsText && (
              <p className="hidden items-start gap-1.5 text-xs leading-snug text-[var(--accent)] sm:flex">
                <Award className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="line-clamp-2">{awardsText}</span>
              </p>
            )}

            {movie.directorName && (
              <p className="hidden truncate text-xs text-[var(--text-muted)] sm:block">
                {t.detail.director}: <span className="text-[var(--text-primary)]">{movie.directorName}</span>
              </p>
            )}

            {(movie.budgetAmount || movie.boxOfficeAmount || movie.budgetUndisclosed) && (
              <div className="cp-inset hidden flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2.5 py-1.5 text-xs sm:flex">
                {(movie.budgetAmount || movie.budgetUndisclosed) && (
                  <span className="font-mono-num text-[var(--text-secondary)]">
                    {t.common.budgetLabel}:{' '}
                    <strong className="text-[var(--text-primary)]">
                      {movie.budgetAmount
                        ? formatMoneyCompact(movie.budgetAmount, lang)
                        : t.common.undisclosed}
                    </strong>
                  </span>
                )}
                {movie.boxOfficeAmount && (
                  <span className="font-mono-num text-[var(--text-secondary)]">
                    {t.common.boxOfficeLabel}:{' '}
                    <strong className="text-[var(--accent)]">
                      {formatMoneyCompact(movie.boxOfficeAmount, lang)}
                    </strong>
                  </span>
                )}
              </div>
            )}

            <p className="text-xs leading-relaxed text-[var(--text-secondary)] line-clamp-3">
              {movie.overview || t.swipe.synopsisFallback}
            </p>
          </div>
        </div>

        {/* Dedicated Bottom Info Action (No "Choose Left/Right" text button) */}
        <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3">
          <span className="font-mono-num text-xs text-[var(--text-muted)]">
            {side === 'left' ? '←' : '→'}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenDetails(movie.id);
            }}
            aria-label={`${movie.title} ${t.common.moreInfo}`}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
          >
            <Info className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>{t.common.moreInfo}</span>
          </button>
        </div>
      </motion.div>
    );
  };

  const currentCandidateMovie = movieMap.get(session.currentCandidateId);

  const renderQueuePanel = () => (
    <div className="cp-surface rounded-2xl p-4 space-y-3 h-full">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <ListOrdered className="h-4 w-4 text-[var(--accent)]" />
          <span>{t.swipe.queueTitle}</span>
        </div>
        <span className="font-mono-num text-xs text-[var(--text-muted)]">
          {session.pendingInsertIds.length + (currentCandidateMovie ? 1 : 0)}
        </span>
      </div>

      <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-0.5">
        {currentCandidateMovie && (
          <div className="rounded-xl border border-[var(--accent)]/50 bg-[var(--accent-soft)] p-2.5 flex items-center gap-2.5">
            <div className="w-10 shrink-0 overflow-hidden rounded-md border border-[var(--border-subtle)]">
              <MovieArtwork
                src={currentCandidateMovie.posterPath}
                imdbId={currentCandidateMovie.imdbId}
                alt={currentCandidateMovie.title}
                variant="poster"
                compact={true}
              />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                {isWinnerOnly
                  ? t.swipe.challengerBadge
                  : lang === 'uz'
                  ? 'Hozir solishtirilmoqda'
                  : 'Placing now'}
              </p>
              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {currentCandidateMovie.title}
              </p>
              <p className="font-mono-num text-xs text-[var(--text-muted)]">
                {currentCandidateMovie.releaseYear || ''}
              </p>
            </div>
          </div>
        )}

        {session.pendingInsertIds.length === 0 ? (
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            {isWinnerOnly
              ? lang === 'uz'
                ? 'Ushbu hal qiluvchi bellashuvdan keyin bosh g‘olib e’lon qilinadi.'
                : 'Winner Spotlight unlocks right after this final matchup.'
              : lang === 'uz'
              ? "Oxirgi film o'rni aniqlangach, yakuniy jadval ochiladi."
              : 'Final leaderboard unlocks once this last contender is placed.'}
          </p>
        ) : (
          session.pendingInsertIds.map((id, idx) => {
            const m = movieMap.get(id);
            if (!m) return null;
            return (
              <div
                key={`queue-${id}`}
                className="cp-inset flex items-center gap-2.5 rounded-xl p-2"
              >
                <span className="font-mono-num w-4 shrink-0 text-xs text-[var(--text-muted)]">
                  {idx + 1}
                </span>
                <div className="w-9 shrink-0 overflow-hidden rounded border border-[var(--border-subtle)]">
                  <MovieArtwork src={m.posterPath} imdbId={m.imdbId} alt={m.title} variant="poster" compact={true} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-[var(--text-primary)]">{m.title}</p>
                  <p className="font-mono-num text-xs text-[var(--text-muted)]">{m.releaseYear || ''}</p>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  const renderLeaderboardPanel = () => (
    <div className="cp-surface rounded-2xl p-4 space-y-3 h-full">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Trophy className="h-4 w-4 text-[var(--accent)]" />
          <span>{isWinnerOnly ? t.swipe.eliminatedTitle : t.swipe.liveLeaderboard}</span>
        </div>
        <span className="font-mono-num text-xs text-[var(--accent)]">
          {session.sortedIds.length}/{selection.length}
        </span>
      </div>

      <div className="space-y-2 max-h-[540px] overflow-y-auto pr-0.5">
        {session.sortedIds.map((id, i) => {
          const m = movieMap.get(id);
          if (!m) return null;
          const isTop = i === 0;
          return (
            <div
              key={id}
              className={`flex items-center justify-between gap-2 rounded-xl p-2 text-xs ${
                isTop
                  ? 'border border-[var(--accent)]/50 bg-[var(--accent-soft)]'
                  : 'cp-inset'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span
                  className={`font-mono-num w-5 shrink-0 font-bold ${
                    isTop ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  #{i + 1}
                </span>
                <div className="w-8 shrink-0 overflow-hidden rounded border border-[var(--border-subtle)]">
                  <MovieArtwork src={m.posterPath} imdbId={m.imdbId} alt={m.title} variant="poster" compact={true} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-[var(--text-primary)]">{m.title}</p>
                  {isTop && (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--accent)]">
                      <Crown className="h-3 w-3" />
                      {isWinnerOnly ? t.swipe.championBadge : t.final.currentWinner}
                    </span>
                  )}
                </div>
              </div>

              {!isWinnerOnly && session.sortedIds.length > 1 && (
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    disabled={i === 0 || isPaused}
                    onClick={() => handleMoveSortedRank(i, i - 1)}
                    aria-label={t.mylist.moveUp}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={i === session.sortedIds.length - 1 || isPaused}
                    onClick={() => handleMoveSortedRank(i, i + 1)}
                    aria-label={t.mylist.moveDown}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-5 pb-20">
      {/* Top Session Control Bar */}
      <div className="cp-surface space-y-3 rounded-2xl px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Swords className="h-4 w-4 text-[var(--accent)]" />
              <h1 className="font-display text-sm font-bold text-[var(--text-primary)] sm:text-base">
                {isWinnerOnly
                  ? `${listName} · ${t.swipe.modeWinnerOnly}`
                  : `${listName} · ${t.swipe.roundBadge.replace('{rank}', String(session.sortedIds.length + 1))} (${session.sortedIds.length + 1}/${selection.length})`}
              </h1>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              {isWinnerOnly ? (
                <span>
                  {t.swipe.winnerProgressLabel
                    .replace('{done}', String(Math.min(session.totalPicksDone + 1, totalEstimatedBudget)))
                    .replace('{total}', String(totalEstimatedBudget))}
                </span>
              ) : (
                <>
                  {t.swipe.progressLabel
                    .replace('{done}', String(session.totalPicksDone))
                    .replace('{total}', String(totalEstimatedBudget))}{' '}
                  ·{' '}
                  <span className="font-mono-num text-[var(--text-primary)]">
                    {t.swipe.sortedLabel
                      .replace('{sorted}', String(session.sortedIds.length))
                      .replace('{total}', String(selection.length))}
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Active Session Mode Switcher */}
            <div
              role="group"
              aria-label={t.nav.duel}
              className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5 mr-1"
            >
              <button
                type="button"
                onClick={() => handleSwitchMode('full_ranking')}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeMode === 'full_ranking'
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.swipe.modeFullRanking}
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMode('winner_only')}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeMode === 'winner_only'
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.swipe.modeWinnerOnly}
              </button>
            </div>

            <button
              type="button"
              onClick={handleUndo}
              disabled={session.history.length === 0 || isPaused}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span>{t.swipe.undo}</span>
            </button>

            {session.totalPicksDone > 0 && (
              <button
                type="button"
                onClick={handleFinishEarly}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--success)]/40 bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-[var(--success)]"
              >
                <Flag className="h-3.5 w-3.5" />
                <span>{t.swipe.finishNow}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handlePauseAndSave}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-1 text-xs font-medium text-[var(--text-primary)]"
            >
              <Pause className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>{t.swipe.pause}</span>
            </button>

            <button
              type="button"
              onClick={handleRestart}
              aria-label={t.swipe.restart}
              title={t.swipe.restart}
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onExit}
              className="inline-flex min-h-[36px] items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {t.common.back}
            </button>
          </div>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-inset)]">
          <motion.div
            className="h-full rounded-full bg-[var(--accent)]"
            initial={false}
            animate={{ width: `${progressPct}%` }}
            transition={{ duration: reduceMotion ? 0 : 0.12, ease: 'easeOut' }}
          />
        </div>
      </div>

      {/* 3-Column Desktop Arena (~22% Queue | ~56% Center Arena | ~22% Live Leaderboard) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* Left: Queue (Desktop) */}
        <aside className="hidden lg:block lg:col-span-3">{renderQueuePanel()}</aside>

        {/* Center: Expanded Side-by-Side Duel Arena */}
        <div className="lg:col-span-6 space-y-3">
          <div
            className="cp-arena-glow relative rounded-3xl p-1 sm:p-2"
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest('button')) return;
              stagePointerRef.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerUp={(e) => {
              const start = stagePointerRef.current;
              stagePointerRef.current = null;
              if (!start || isPaused || pickingSide !== null) return;
              const dx = e.clientX - start.x;
              const dy = Math.abs(e.clientY - start.y);
              if (Math.abs(dx) > 75 && dy < 75) {
                handleChooseSide(dx < 0 ? 'left' : 'right');
              }
            }}
          >
            <div className="grid grid-cols-2 gap-2.5 sm:gap-5">
              {renderDuelCard(leftMovie, 'left')}
              {renderDuelCard(rightMovie, 'right')}
            </div>

            {isPaused && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 rounded-2xl bg-[var(--bg-canvas)]/92 backdrop-blur-md p-6 text-center">
                <p className="font-display text-2xl font-bold text-[var(--text-primary)]">
                  {lang === 'uz' ? 'Duel pauzada' : 'Duel Paused'}
                </p>
                <button
                  type="button"
                  onClick={onTogglePause}
                  className="cp-accent-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-semibold"
                >
                  <Play className="h-4 w-4" />
                  <span>{lang === 'uz' ? 'Davom ettirish' : 'Resume Duel'}</span>
                </button>
              </div>
            )}
          </div>

          <p className="text-center text-xs text-[var(--text-muted)]">{t.swipe.pickHint}</p>

          {/* Mobile Queue / Leaderboard Toggle */}
          <div className="flex items-center justify-center gap-2 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileDrawer((d) => (d === 'queue' ? 'none' : 'queue'))}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-medium ${
                mobileDrawer === 'queue'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'cp-surface text-[var(--text-secondary)]'
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5" />
              <span>
                {t.swipe.queueTitle} ({session.pendingInsertIds.length + (currentCandidateMovie ? 1 : 0)})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setMobileDrawer((d) => (d === 'leaderboard' ? 'none' : 'leaderboard'))}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-medium ${
                mobileDrawer === 'leaderboard'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'cp-surface text-[var(--text-secondary)]'
              }`}
            >
              <Trophy className="h-3.5 w-3.5" />
              <span>
                {t.swipe.liveLeaderboard} ({session.sortedIds.length})
              </span>
            </button>
          </div>

          {mobileDrawer === 'queue' && <div className="lg:hidden">{renderQueuePanel()}</div>}
          {mobileDrawer === 'leaderboard' && <div className="lg:hidden">{renderLeaderboardPanel()}</div>}
        </div>

        {/* Right: Live Leaderboard (Desktop) */}
        <aside className="hidden lg:block lg:col-span-3">{renderLeaderboardPanel()}</aside>
      </div>
    </div>
  );
}
