import { BookmarkPlus, Check, Eye, Info, Loader2, Star, Trophy, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatRuntimeEn, getPrimaryRating } from '../../lib/assets';
import { type AppLanguage, COPY, getGenreLineLocalized } from '../../lib/i18n';
import type { SharedRankingSnapshot } from '../../types/movie';
import { MovieArtwork } from '../movie/MovieArtwork';

interface SharedRankingModalProps {
  isOpen: boolean;
  lang: AppLanguage;
  snapshot: SharedRankingSnapshot | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onSaveAsWatchlist: (snapshot: SharedRankingSnapshot) => void;
  onOpenDetails: (movieId: string) => void;
}

export function SharedRankingModal({
  isOpen,
  lang,
  snapshot,
  loading,
  error,
  onClose,
  onSaveAsWatchlist,
  onOpenDetails,
}: SharedRankingModalProps) {
  const t = COPY[lang];
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setSaved(false);
  }, [snapshot?.slug]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const winnerMovie = snapshot
    ? (snapshot.winnerId ? snapshot.items.find((m) => m.id === snapshot.winnerId) : null) ||
      snapshot.items[0] ||
      null
    : null;

  const handleSave = () => {
    if (!snapshot || saved) return;
    onSaveAsWatchlist(snapshot);
    setSaved(true);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={snapshot?.title || t.sharedModal.eyebrow}
      className="fixed inset-0 z-(--z-modal-top) flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="cp-surface-solid flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-[var(--border-subtle)] shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
              {t.sharedModal.eyebrow}
            </p>
            <h2 className="truncate font-display text-lg font-bold text-[var(--text-primary)] sm:text-xl">
              {snapshot?.title || t.sharedModal.eyebrow}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-[var(--accent)]" />
              <p className="text-sm text-[var(--text-secondary)]">{t.sharedModal.loading}</p>
            </div>
          ) : error || !snapshot ? (
            <div className="cp-inset rounded-xl p-6 text-center space-y-3">
              <p className="text-sm font-medium text-[var(--danger)]">
                {error || t.sharedModal.notFound}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="cp-accent-btn min-h-[44px] rounded-xl px-5 py-2 text-xs font-semibold"
              >
                {t.common.close}
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-secondary)]">
                <div className="flex flex-wrap items-center gap-2">
                  {snapshot.creatorName && (
                    <span>
                      {t.sharedModal.creatorPrefix}{' '}
                      <strong className="text-[var(--text-primary)]">{snapshot.creatorName}</strong>
                    </span>
                  )}
                  {snapshot.creatorName && <span aria-hidden="true">·</span>}
                  <span className="inline-flex items-center gap-1 font-mono-num tabular-nums">
                    <Eye className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    {t.sharedModal.viewsCount.replace('{count}', String(snapshot.viewCount))}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saved}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                    saved
                      ? 'border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'cp-accent-btn'
                  }`}
                >
                  {saved ? <Check className="h-4 w-4" /> : <BookmarkPlus className="h-4 w-4" />}
                  <span>{saved ? t.sharedModal.savedToLists : t.sharedModal.saveAsWatchlist}</span>
                </button>
              </div>

              {winnerMovie && (
                <div className="cp-inset rounded-2xl border border-[var(--accent)]/40 p-4 flex flex-col gap-4 sm:flex-row sm:items-center">
                  <button
                    type="button"
                    onClick={() => onOpenDetails(winnerMovie.id)}
                    className="w-20 shrink-0 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                  >
                    <MovieArtwork
                      src={winnerMovie.posterPath || winnerMovie.backdropPath}
                      imdbId={winnerMovie.imdbId}
                      alt={winnerMovie.title}
                      variant="poster"
                      compact={true}
                    />
                  </button>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--accent)]">
                      <Trophy className="h-4 w-4" />
                      <span>{t.sharedModal.winnerBadge}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenDetails(winnerMovie.id)}
                      className="block truncate text-left font-display text-lg font-bold text-[var(--text-primary)] hover:text-[var(--accent)]"
                    >
                      {winnerMovie.title}
                    </button>
                    <p className="truncate text-xs text-[var(--text-secondary)]">
                      {[
                        winnerMovie.releaseYear ? String(winnerMovie.releaseYear) : null,
                        winnerMovie.runtime ? formatRuntimeEn(winnerMovie.runtime) : null,
                        getGenreLineLocalized(winnerMovie.genres, lang, 2),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <div className="font-mono-num flex flex-wrap items-center gap-3 text-xs">
                      {getPrimaryRating(winnerMovie)?.value != null && (
                        <span className="font-semibold text-[var(--text-primary)]">
                          IMDb {getPrimaryRating(winnerMovie)!.value!.toFixed(1)}
                        </span>
                      )}
                      {typeof snapshot.ratingsMap[winnerMovie.id] === 'number' && (
                        <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent)]">
                          <Star className="h-3.5 w-3.5 fill-[var(--accent)] text-[var(--accent)]" />
                          <span>{snapshot.ratingsMap[winnerMovie.id].toFixed(1)}/10</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                {snapshot.items.map((movie, idx) => {
                  const imdbScore = getPrimaryRating(movie)?.value;
                  const sharedScore = snapshot.ratingsMap[movie.id];
                  const isWinner = winnerMovie?.id === movie.id;
                  return (
                    <div
                      key={movie.id}
                      className={`cp-surface flex items-center justify-between gap-3 rounded-xl p-3 ${
                        isWinner ? 'border-[var(--accent)]/60' : ''
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span
                          className={`font-mono-num w-8 shrink-0 text-center text-sm font-bold ${
                            idx < 3 ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenDetails(movie.id)}
                          className="w-11 shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)]"
                        >
                          <MovieArtwork
                            src={movie.posterPath || movie.backdropPath}
                            imdbId={movie.imdbId}
                            alt={movie.title}
                            variant="poster"
                            compact={true}
                          />
                        </button>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <button
                            type="button"
                            onClick={() => onOpenDetails(movie.id)}
                            className="block truncate text-left font-display text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]"
                          >
                            {movie.title}
                          </button>
                          <div className="font-mono-num flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                            {movie.releaseYear && <span>{movie.releaseYear}</span>}
                            {imdbScore != null && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>IMDb {imdbScore.toFixed(1)}</span>
                              </>
                            )}
                            {typeof sharedScore === 'number' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent)]">
                                  <Star className="h-3 w-3 fill-[var(--accent)] text-[var(--accent)]" />
                                  {sharedScore.toFixed(1)}/10
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenDetails(movie.id)}
                        aria-label={`${movie.title} ${t.sharedModal.viewDetails}`}
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                      >
                        <Info className="h-3.5 w-3.5 text-[var(--accent)]" />
                        <span className="hidden sm:inline">{t.sharedModal.viewDetails}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
