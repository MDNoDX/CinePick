import {
  Check,
  Info,
  Loader2,
  RotateCcw,
  Share2,
  Sparkles,
  Star,
  Swords,
  ThumbsUp,
  Trophy,
} from 'lucide-react';
import { useState } from 'react';
import { createSharedRankingApi } from '../../lib/api/client';
import {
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
import type { MovieList, MovieSummary, MovieUserState, WatchStatus } from '../../types/movie';
import { ImdbRatingModal } from '../common/ImdbRatingModal';
import { MovieArtwork } from '../movie/MovieArtwork';

interface FinalSelectionViewProps {
  lang: AppLanguage;
  activeList: MovieList;
  creatorName?: string;
  movieUserStates: Record<string, MovieUserState>;
  userRatingMap: Map<string, number>;
  onSelectWinner: (movieId: string | null) => void;
  onOpenDetails: (movieId: string) => void;
  onRestartSession: () => void;
  onBackToList: () => void;
  onSetWatchStatus: (movie: MovieSummary, status: WatchStatus) => void;
  onToggleLiked: (movie: MovieSummary) => void;
  onRateDecimal: (movie: MovieSummary, rating: number | null) => void;
  onCompareWithAssistant: (prompt: string) => void;
}

export function FinalSelectionView({
  lang,
  activeList,
  creatorName = '',
  movieUserStates,
  userRatingMap,
  onSelectWinner,
  onOpenDetails,
  onRestartSession,
  onBackToList,
  onToggleLiked,
  onRateDecimal,
  onCompareWithAssistant,
}: FinalSelectionViewProps) {
  const t = COPY[lang];
  const [ratingTargetMovie, setRatingTargetMovie] = useState<MovieSummary | null>(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const itemMap = new Map(activeList.items.map((item) => [item.movieId, item.movie]));
  const orderedIds =
    activeList.rankedIds.length > 0
      ? [
          ...activeList.rankedIds.filter((id) => itemMap.has(id)),
          ...activeList.items.map((i) => i.movieId).filter((id) => !activeList.rankedIds.includes(id)),
        ]
      : activeList.items.map((i) => i.movieId);

  const rankedMovies = orderedIds
    .map((id) => itemMap.get(id))
    .filter((m): m is MovieSummary => Boolean(m));

  const winnerMovie =
    (activeList.finalWinnerId ? itemMap.get(activeList.finalWinnerId) : null) ||
    rankedMovies[0] ||
    null;

  if (rankedMovies.length === 0) {
    return (
      <div className="cp-surface mx-auto max-w-2xl rounded-2xl p-8 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold text-[var(--text-primary)]">{t.final.emptyTitle}</h1>
        <p className="text-sm text-[var(--text-secondary)]">{t.final.emptyDesc}</p>
        <button
          type="button"
          onClick={onBackToList}
          className="cp-accent-btn min-h-[44px] rounded-xl px-5 py-2.5 text-sm font-semibold"
        >
          {t.final.backToLists}
        </button>
      </div>
    );
  }

  const winnerUserRating = winnerMovie ? userRatingMap.get(winnerMovie.id) ?? null : null;
  const winnerUserState = winnerMovie ? movieUserStates[winnerMovie.id] : undefined;
  const winnerScoreParts = winnerMovie
    ? formatRatingStrip({ personalRating: winnerUserRating, movie: winnerMovie, lang })
    : [];
  const winnerAwardsText = translateAwardSummary(winnerMovie?.awards, lang);

  const comparePrompt =
    lang === 'uz'
      ? `"${activeList.name}" ro'yxatimdagi duel natijalarini (#1 ${winnerMovie?.title || ''}) mening baholarim va didim asosida tahlil qilib ber.`
      : `Compare my duel ranking for "${activeList.name}" (winner: ${winnerMovie?.title || ''}) against my taste profile and 0.0–10.0 ratings.`;

  const handleShareRanking = async () => {
    if (shareLoading) return;
    setShareLoading(true);
    setShareError(null);
    setShareCopied(false);
    try {
      const itemsToShare = rankedMovies.slice(0, 50);
      const ratingsPayload: Record<string, number> = {};
      for (const m of itemsToShare) {
        const val = userRatingMap.get(m.id);
        if (typeof val === 'number' && Number.isFinite(val)) {
          ratingsPayload[m.id] = val;
        }
      }
      const { slug } = await createSharedRankingApi({
        title: activeList.name,
        creatorName,
        winnerId: winnerMovie?.id ?? null,
        items: itemsToShare,
        ratingsMap: ratingsPayload,
      });
      const builtUrl = `${window.location.origin}/?share=${encodeURIComponent(slug)}`;
      setShareUrl(builtUrl);
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(builtUrl);
          setShareCopied(true);
        } catch {
          setShareCopied(false);
        }
      }
    } catch {
      setShareError(t.final.shareFailed);
    } finally {
      setShareLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-8 pb-20">
      {/* Winner Spotlight */}
      {winnerMovie && (
        <section className="cp-surface cp-hero-glow cp-arena-glow rounded-2xl border-[var(--accent)]/50 p-5 sm:p-7 space-y-5 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5">
            <div className="inline-flex items-center gap-2 text-xs font-bold tracking-wide text-[var(--accent)]">
              <Trophy className="h-4 w-4" />
              <span>
                {activeList.name} · {t.final.winnerBanner}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={shareLoading}
                onClick={() => void handleShareRanking()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-60"
              >
                {shareLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                ) : shareCopied ? (
                  <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                ) : (
                  <Share2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                )}
                <span>
                  {shareLoading
                    ? t.final.sharing
                    : shareCopied
                    ? t.final.shareCopied
                    : t.final.shareRanking}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onCompareWithAssistant(comparePrompt)}
                className="cp-accent-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{t.final.askAi}</span>
              </button>
              <button
                type="button"
                onClick={onRestartSession}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
              >
                <Swords className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>{t.final.rerunDuel}</span>
              </button>
              <button
                type="button"
                onClick={onBackToList}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{t.final.backToLists}</span>
              </button>
            </div>
          </div>

          {(shareUrl || shareError) && (
            <div className="cp-inset flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-xs">
              {shareError ? (
                <span className="text-[var(--danger)]">{shareError}</span>
              ) : shareUrl ? (
                <>
                  <span className="font-medium text-[var(--text-secondary)]">{t.final.shareLinkLabel}</span>
                  <input
                    type="text"
                    readOnly
                    value={shareUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label={t.final.shareLinkLabel}
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </>
              ) : null}
            </div>
          )}

          <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
            <button
              type="button"
              onClick={() => onOpenDetails(winnerMovie.id)}
              className="w-28 shrink-0 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] shadow-lg sm:w-32"
            >
              <MovieArtwork
                src={winnerMovie.posterPath}
                imdbId={winnerMovie.imdbId}
                alt={winnerMovie.title}
                variant="poster"
                compact={true}
                priority={true}
              />
            </button>

            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-[var(--text-primary)] sm:text-3xl">
                  {winnerMovie.title}
                </h1>
                {winnerMovie.originalTitle && winnerMovie.originalTitle !== winnerMovie.title && (
                  <p className="text-xs text-[var(--text-muted)]">{winnerMovie.originalTitle}</p>
                )}
              </div>

              {winnerScoreParts.length > 0 && (
                <div className="font-mono-num flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--accent)]">
                  <Star className="h-3.5 w-3.5 fill-[var(--accent)] text-[var(--accent)]" />
                  <span>{winnerScoreParts.join(' · ')}</span>
                </div>
              )}

              <p className="text-xs text-[var(--text-secondary)]">
                {[
                  formatMediaTypeLocalized(winnerMovie.mediaType, winnerMovie.genres, lang),
                  winnerMovie.releaseYear ? String(winnerMovie.releaseYear) : null,
                  winnerMovie.runtime ? formatRuntimeEn(winnerMovie.runtime) : null,
                  getGenreLineLocalized(winnerMovie.genres, lang, 3),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>

              {(winnerMovie.budgetAmount || winnerMovie.boxOfficeAmount) && (
                <p className="font-mono-num text-xs text-[var(--text-secondary)]">
                  {winnerMovie.budgetAmount
                    ? `${t.common.budgetLabel}: ${formatMoneyCompact(winnerMovie.budgetAmount, lang)}`
                    : ''}
                  {winnerMovie.budgetAmount && winnerMovie.boxOfficeAmount ? ' · ' : ''}
                  {winnerMovie.boxOfficeAmount
                    ? `${t.common.boxOfficeLabel}: ${formatMoneyCompact(winnerMovie.boxOfficeAmount, lang)}`
                    : ''}
                </p>
              )}

              {winnerAwardsText && (
                <p className="text-xs font-medium text-[var(--accent)]">
                  {t.detail.awards}: {winnerAwardsText}
                </p>
              )}

              {winnerMovie.overview && (
                <p className="max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)] line-clamp-3">
                  {winnerMovie.overview}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRatingTargetMovie(winnerMovie)}
                  className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
                    winnerUserRating !== null
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                  }`}
                >
                  <Star
                    className={`h-4 w-4 text-[var(--accent)] ${
                      winnerUserRating !== null ? 'fill-[var(--accent)]' : ''
                    }`}
                  />
                  <span className="font-mono-num">
                    {winnerUserRating !== null ? `${winnerUserRating.toFixed(1)} / 10` : t.common.rateCta}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleLiked(winnerMovie)}
                  className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-4 py-2 text-xs font-medium ${
                    winnerUserState?.liked
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-primary)]'
                  }`}
                >
                  <ThumbsUp className="h-4 w-4" />
                  <span>{t.final.markLiked}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenDetails(winnerMovie.id)}
                  className="cp-accent-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  <Info className="h-4 w-4" />
                  <span>{t.common.moreInfo}</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Full Ordered Ranking Leaderboard (#1 .. #N) */}
      <section className="space-y-4">
        <div>
          <p className="text-xs font-semibold text-[var(--accent)]">{t.final.eyebrow}</p>
          <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
            {t.final.title} ({rankedMovies.length})
          </h2>
        </div>

        <div className="space-y-2.5">
          {rankedMovies.map((m, idx) => {
            const rank = idx + 1;
            const myRating = userRatingMap.get(m.id) ?? null;
            const scoreParts = formatRatingStrip({ personalRating: myRating, movie: m, lang });
            const isWinner = winnerMovie?.id === m.id;

            return (
              <div
                key={m.id}
                className={`cp-surface cp-card-glow rounded-xl p-3.5 transition-colors ${
                  isWinner ? 'border-[var(--accent)]' : ''
                }`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-1 items-center gap-3.5">
                    <div className="w-10 shrink-0 text-center">
                      <span
                        className={`font-mono-num text-sm font-bold ${
                          rank <= 3 ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        #{rank}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenDetails(m.id)}
                      className="w-14 shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)]"
                    >
                      <MovieArtwork
                        src={m.posterPath}
                        imdbId={m.imdbId}
                        alt={m.title}
                        variant="poster"
                        compact={true}
                      />
                    </button>

                    <div className="min-w-0 flex-1 space-y-1">
                      <button
                        type="button"
                        onClick={() => onOpenDetails(m.id)}
                        className="block truncate text-left font-display text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent)] sm:text-base"
                      >
                        {m.title}
                      </button>
                      <p className="truncate text-xs text-[var(--text-secondary)]">
                        {[
                          formatMediaTypeLocalized(m.mediaType, m.genres, lang),
                          m.releaseYear ? String(m.releaseYear) : null,
                          m.runtime ? formatRuntimeEn(m.runtime) : null,
                          getGenreLineLocalized(m.genres, lang, 2),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {scoreParts.length > 0 && (
                        <p className="font-mono-num flex flex-wrap items-center gap-1.5 text-xs font-medium text-[var(--accent)]">
                          <Star className="h-3 w-3 fill-[var(--accent)] text-[var(--accent)]" />
                          <span>{scoreParts.join(' · ')}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setRatingTargetMovie(m)}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                        myRating !== null
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                      }`}
                    >
                      <Star
                        className={`h-3.5 w-3.5 text-[var(--accent)] ${
                          myRating !== null ? 'fill-[var(--accent)]' : ''
                        }`}
                      />
                      {myRating !== null && (
                        <span className="font-mono-num">{myRating.toFixed(1)}</span>
                      )}
                    </button>

                    {!isWinner && (
                      <button
                        type="button"
                        onClick={() => onSelectWinner(m.id)}
                        className="min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                      >
                        {t.final.makeWinner}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenDetails(m.id)}
                      aria-label={`${m.title} ${t.common.moreInfo}`}
                      className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <Info className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <ImdbRatingModal
        open={Boolean(ratingTargetMovie)}
        title={ratingTargetMovie?.title || ''}
        releaseYear={ratingTargetMovie?.releaseYear}
        initialRating={ratingTargetMovie ? userRatingMap.get(ratingTargetMovie.id) ?? null : null}
        lang={lang}
        onClose={() => setRatingTargetMovie(null)}
        onCommit={(val) => {
          if (ratingTargetMovie) {
            onRateDecimal(ratingTargetMovie, val);
          }
        }}
      />
    </div>
  );
}
