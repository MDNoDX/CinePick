import { Minus, Plus, Star, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { type AppLanguage, COPY } from '../../lib/i18n';

interface ImdbRatingModalProps {
  open: boolean;
  title: string;
  releaseYear?: number | null;
  initialRating: number | null;
  lang: AppLanguage;
  onClose: () => void;
  onCommit: (rating: number | null) => void;
}

export function ImdbRatingModal({
  open,
  title,
  releaseYear,
  initialRating,
  lang,
  onClose,
  onCommit,
}: ImdbRatingModalProps) {
  const t = COPY[lang];
  const [draftRating, setDraftRating] = useState<number | null>(initialRating);
  const [hoverStar, setHoverStar] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraftRating(initialRating);
    setHoverStar(null);
  }, [open, initialRating]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const displayScore = hoverStar ?? draftRating;
  const formattedHero =
    displayScore === null
      ? '?'
      : Math.abs(displayScore - Math.round(displayScore)) < 0.01
      ? String(Math.round(displayScore))
      : displayScore.toFixed(1);

  const filledStars = Math.round(displayScore ?? 0);
  const hasChanged =
    draftRating !== null &&
    (initialRating === null || Math.abs(draftRating - initialRating) >= 0.05);
  const canRate = draftRating !== null && (hasChanged || initialRating === null);

  const adjustDecimal = (delta: number) => {
    const base = draftRating ?? 7.0;
    const next = Math.max(0, Math.min(10, Math.round((base + delta) * 10) / 10));
    setDraftRating(next);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-(--z-modal-top) flex items-center justify-center bg-black/75 px-4 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${t.common.rateThis}: ${title}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="cp-surface-solid relative w-full max-w-md rounded-2xl border border-[var(--border-strong)] px-6 pb-6 pt-12 text-center shadow-[0_28px_80px_-18px_rgba(0,0,0,0.78)]"
      >
        {/* Top perched IMDb-style hero star with live score */}
        <div className="pointer-events-none absolute -top-11 left-1/2 -translate-x-1/2">
          <div className="relative flex h-20 w-20 items-center justify-center transition-transform duration-150">
            <svg
              viewBox="0 0 24 24"
              className="h-20 w-20 drop-shadow-[0_10px_22px_rgba(232,155,60,0.42)] transition-transform duration-150"
              style={{ transform: hoverStar !== null ? 'scale(1.08)' : 'scale(1)' }}
            >
              <path
                d="M12 1.8l3.09 6.26 6.91 1-5 4.87 1.18 6.88L12 17.56l-6.18 3.25L7 13.93 2 9.06l6.91-1L12 1.8z"
                fill={displayScore !== null ? 'var(--accent)' : '#3b4f7a'}
                stroke="rgba(255,255,255,0.22)"
                strokeWidth="0.6"
                strokeLinejoin="round"
              />
            </svg>
            <span
              className={`font-mono-num absolute inset-0 flex items-center justify-center pt-1 text-lg font-extrabold tracking-tight ${
                displayScore !== null ? 'text-[var(--accent-ink)]' : 'text-white'
              }`}
            >
              {formattedHero}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={t.common.close}
          className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" />
        </button>

        <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--accent)]">
          {t.common.rateThis}
        </p>

        <h3 className="mt-1.5 font-display text-lg font-bold leading-snug text-[var(--text-primary)] line-clamp-2">
          {title}
          {releaseYear ? (
            <span className="ml-1.5 text-sm font-normal text-[var(--text-muted)]">({releaseYear})</span>
          ) : null}
        </h3>

        {/* 10 Interactive Stars */}
        <div
          className="mt-5 flex items-center justify-center gap-1 sm:gap-1.5"
          onMouseLeave={() => setHoverStar(null)}
        >
          {Array.from({ length: 10 }, (_, idx) => {
            const starVal = idx + 1;
            const active = starVal <= filledStars;
            return (
              <button
                key={starVal}
                type="button"
                onMouseEnter={() => setHoverStar(starVal)}
                onClick={() => setDraftRating(starVal)}
                aria-label={`${starVal} / 10`}
                className="group rounded-md p-1 transition-transform duration-100 hover:scale-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Star
                  className={`h-6 w-6 transition-colors duration-100 sm:h-7 sm:w-7 ${
                    active
                      ? 'fill-[var(--accent)] text-[var(--accent)] drop-shadow-[0_0_8px_rgba(232,155,60,0.4)]'
                      : 'text-[var(--text-muted)]/60 group-hover:text-[var(--accent)]'
                  }`}
                />
              </button>
            );
          })}
        </div>

        {/* Decimal 0.1 Fine-tune control */}
        <div className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2.5">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--text-secondary)]">{t.common.fineTuneDecimal}</span>
            <span className="font-mono-num font-bold text-[var(--accent)]">
              {draftRating !== null ? `${draftRating.toFixed(1)} / 10` : '— / 10'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => adjustDecimal(-0.1)}
              aria-label="-0.1"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <input
              type="range"
              min={0}
              max={10}
              step={0.1}
              value={draftRating ?? 0}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                if (Number.isFinite(parsed)) {
                  setDraftRating(Math.round(parsed * 10) / 10);
                }
              }}
              aria-label={t.common.fineTuneDecimal}
              className="h-1.5 w-full cursor-pointer accent-[var(--accent)]"
            />
            <button
              type="button"
              onClick={() => adjustDecimal(0.1)}
              aria-label="+0.1"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Explicit Rate Commit + Remove Rating */}
        <div className="mt-5 space-y-2">
          <button
            type="button"
            disabled={!canRate}
            onClick={() => {
              if (draftRating !== null) {
                onCommit(Math.round(draftRating * 10) / 10);
                onClose();
              }
            }}
            className={`w-full rounded-full py-2.5 text-sm font-bold transition-all ${
              canRate
                ? 'cp-accent-btn shadow-[0_8px_22px_-8px_rgba(232,155,60,0.6)]'
                : 'cursor-not-allowed bg-[var(--bg-inset)] text-[var(--text-muted)] opacity-60'
            }`}
          >
            {t.common.rateSubmit}
          </button>

          {initialRating !== null && (
            <button
              type="button"
              onClick={() => {
                onCommit(null);
                onClose();
              }}
              className="w-full rounded-full py-2 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-red-500/10 hover:text-[var(--danger)]"
            >
              {t.common.removeRating}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
