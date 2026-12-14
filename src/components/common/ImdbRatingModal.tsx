import { Check, Star, X } from 'lucide-react';
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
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

const MIN_RATING = 0.5;
const MAX_RATING = 10;
const CLOSE_AFTER_SAVE_MS = 450;

const clampRating = (v: number) =>
  Math.min(MAX_RATING, Math.max(MIN_RATING, Math.round(v * 10) / 10));

/** Score colour that moves from red (low) through amber to green (high). */
export function ratingColor(value: number | null): string {
  if (value == null) return 'var(--text-muted)';
  const hue = Math.round((Math.min(10, Math.max(0, value)) / 10) * 125);
  return `hsl(${hue} 78% 46%)`;
}

const formatScore = (v: number | null) =>
  v === null ? '?' : Math.abs(v - Math.round(v)) < 0.01 ? String(Math.round(v)) : v.toFixed(1);

/**
 * Personal rating dialog. The ten stars are a single slider: drag or tap anywhere on them to set
 * a 0.1-precision score (5.5 fills five and a half stars); releasing the pointer saves it.
 * Keyboard: arrows ±0.1, Page Up/Down ±1, digits set whole scores, Enter saves.
 */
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
  const [draft, setDraft] = useState<number | null>(initialRating);
  const [hover, setHover] = useState<number | null>(null);
  const [saved, setSaved] = useState(false);
  const draggingRef = useRef(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  // Reset only when the dialog opens; saving changes initialRating and must not cancel the close.
  const initialRef = useRef(initialRating);
  initialRef.current = initialRating;
  useEffect(() => {
    if (!open) return;
    setDraft(initialRef.current);
    setHover(null);
    setSaved(false);
    requestAnimationFrame(() => trackRef.current?.focus());
  }, [open]);

  useEffect(
    () => () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const valueFromPointer = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return null;
    return clampRating(((clientX - rect.left) / rect.width) * MAX_RATING);
  };

  const commit = (value: number | null) => {
    if (value === null) return;
    onCommit(value);
    setSaved(true);
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(onClose, CLOSE_AFTER_SAVE_MS);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const v = valueFromPointer(e.clientX);
    if (v !== null) setDraft(v);
    setSaved(false);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const v = valueFromPointer(e.clientX);
    if (v === null) return;
    if (draggingRef.current) setDraft(v);
    else if (e.pointerType === 'mouse') setHover(v);
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const v = valueFromPointer(e.clientX) ?? draft;
    setDraft(v);
    setHover(null);
    commit(v);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const base = draft ?? 7;
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = base + 0.1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = base - 0.1;
    else if (e.key === 'PageUp') next = base + 1;
    else if (e.key === 'PageDown') next = base - 1;
    else if (e.key === 'Home') next = MIN_RATING;
    else if (e.key === 'End') next = MAX_RATING;
    else if (/^[0-9]$/.test(e.key)) next = e.key === '0' ? 10 : Number(e.key);
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      commit(draft);
      return;
    }
    if (next === null) return;
    e.preventDefault();
    setSaved(false);
    setDraft(clampRating(next));
  };

  const shown = hover ?? draft;
  const color = ratingColor(shown);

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
        className="cp-surface-solid relative w-full max-w-md rounded-2xl border border-[var(--border-strong)] px-6 pb-6 pt-6 text-center shadow-[0_28px_80px_-18px_rgba(0,0,0,0.78)]"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={t.common.close}
          className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" />
        </button>

        <p className="text-xs font-semibold text-[var(--accent)]">{t.common.rateThis}</p>

        <h3 className="mt-1.5 font-display text-lg font-bold leading-snug text-[var(--text-primary)] line-clamp-2">
          {title}
          {releaseYear ? (
            <span className="ml-1.5 text-sm font-normal text-[var(--text-muted)]">({releaseYear})</span>
          ) : null}
        </h3>

        <p
          className="font-mono-num mt-4 text-5xl font-bold tracking-tight transition-colors duration-150"
          style={{ color }}
          aria-hidden="true"
        >
          {formatScore(shown)}
          <span className="ml-1 text-lg font-semibold text-[var(--text-muted)]">/10</span>
        </p>

        {/* Ten stars acting as one 0.1-step slider */}
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label={`${t.common.rateThis}: ${title}`}
          aria-valuemin={MIN_RATING}
          aria-valuemax={MAX_RATING}
          aria-valuenow={draft ?? undefined}
          aria-valuetext={draft === null ? '—' : `${draft.toFixed(1)} / 10`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            draggingRef.current = false;
          }}
          onPointerLeave={() => setHover(null)}
          onKeyDown={onKeyDown}
          className="mx-auto mt-5 inline-flex cursor-pointer py-1 touch-none select-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-4 focus-visible:ring-offset-[var(--bg-surface)]"
        >
          {Array.from({ length: 10 }, (_, i) => {
            // Each cell is exactly one star wide, so the pointer position maps 1:1 to the fill.
            const fill = Math.min(1, Math.max(0, (shown ?? 0) - i));
            return (
              <span key={i} className="relative block h-7 w-7 shrink-0 sm:h-9 sm:w-9" aria-hidden="true">
                <Star className="absolute inset-0 h-full w-full text-[var(--text-muted)]/45" strokeWidth={1.5} />
                <span
                  className="absolute inset-y-0 left-0 overflow-hidden"
                  style={{ width: `${fill * 100}%` }}
                >
                  <Star className="h-7 w-7 max-w-none sm:h-9 sm:w-9" strokeWidth={1.5} style={{ color, fill: color }} />
                </span>
              </span>
            );
          })}
        </div>

        <p className="mt-3 min-h-[18px] text-xs text-[var(--text-muted)]" aria-live="polite">
          {saved ? (
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--rating-good)]">
              <Check className="h-3.5 w-3.5" />
              {t.common.rateSaved} · {draft?.toFixed(1)}
            </span>
          ) : (
            t.common.rateHint
          )}
        </p>

        {initialRating !== null && (
          <button
            type="button"
            onClick={() => {
              onCommit(null);
              onClose();
            }}
            className="mt-3 w-full rounded-full py-2 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-red-500/10 hover:text-[var(--danger)]"
          >
            {t.common.removeRating}
          </button>
        )}
      </div>
    </div>,
    document.body
  );
}
