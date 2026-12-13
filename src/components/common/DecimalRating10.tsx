import { Check, RotateCcw, Star, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { clampDecimalRating } from '../../lib/storage/persistence';
import { type AppLanguage, COPY } from '../../lib/i18n';

interface DecimalRating10Props {
  value: number | null;
  onChange: (rating: number | null) => void;
  lang?: AppLanguage;
  size?: 'sm' | 'md';
  label?: string;
  compact?: boolean;
  /** When true, edits stay local in a draft state until the user clicks Save. */
  requireSave?: boolean;
  onDraftCancel?: () => void;
  onDragStateChange?: (dragging: boolean) => void;
}

function ratingsEqual(a: number | null, b: number | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return Math.abs(a - b) < 0.05;
}

export function DecimalRating10({
  value,
  onChange,
  lang = 'en',
  size = 'md',
  label,
  compact = false,
  requireSave = false,
  onDraftCancel,
  onDragStateChange,
}: DecimalRating10Props) {
  const t = COPY[lang];
  const [draftVal, setDraftVal] = useState<number | null>(value);
  const [draftText, setDraftText] = useState(value !== null ? value.toFixed(1) : '');

  useEffect(() => {
    setDraftVal(value);
    setDraftText(value !== null ? value.toFixed(1) : '');
  }, [value]);

  const activeValue = requireSave ? draftVal : value;
  const isDirty = requireSave && !ratingsEqual(draftVal, value);

  const applyValue = (nextVal: number | null) => {
    if (requireSave) {
      setDraftVal(nextVal);
      setDraftText(nextVal !== null ? nextVal.toFixed(1) : '');
      return;
    }
    const unchanged = ratingsEqual(value, nextVal);
    if (!unchanged) {
      onChange(nextVal);
    }
  };

  const commitDraftText = (raw: string) => {
    const normalized = raw.replace(',', '.').trim();
    if (!normalized) {
      applyValue(null);
      return;
    }
    const num = Number(normalized);
    if (!Number.isFinite(num)) {
      setDraftText(activeValue !== null ? activeValue.toFixed(1) : '');
      return;
    }
    const clamped = clampDecimalRating(num);
    applyValue(clamped);
    setDraftText(clamped !== null ? clamped.toFixed(1) : '');
  };

  const handleSaveManual = () => {
    if (!requireSave) return;
    // Also flush text input if user typed without blurring
    const normalized = draftText.replace(',', '.').trim();
    let finalVal = draftVal;
    if (!normalized) {
      finalVal = null;
    } else {
      const parsed = Number(normalized);
      if (Number.isFinite(parsed)) {
        finalVal = clampDecimalRating(parsed);
      }
    }
    setDraftVal(finalVal);
    setDraftText(finalVal !== null ? finalVal.toFixed(1) : '');
    onChange(finalVal);
  };

  const handleCancelManual = () => {
    setDraftVal(value);
    setDraftText(value !== null ? value.toFixed(1) : '');
    onDraftCancel?.();
  };

  const sliderVal = activeValue ?? 0;

  return (
    <div className={`flex flex-col gap-2 ${compact ? 'w-full' : ''}`}>
      {label && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--text-secondary)]">{label}</span>
          <span className="font-mono-num text-xs font-semibold text-[var(--accent)]">
            {activeValue !== null ? `${activeValue.toFixed(1)} / 10` : t.common.unrated}
          </span>
        </div>
      )}

      <div
        className={`flex flex-wrap items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] ${
          size === 'sm' ? 'px-2.5 py-2' : 'px-3.5 py-2.5'
        }`}
      >
        <div className="flex items-center gap-1.5 shrink-0">
          <Star
            className={`${size === 'sm' ? 'h-4 w-4' : 'h-4.5 w-4.5'} ${
              activeValue !== null
                ? 'fill-[var(--accent)] text-[var(--accent)]'
                : 'text-[var(--text-muted)]'
            }`}
          />
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            min={0}
            max={10}
            aria-label={t.common.rateOutOf10}
            placeholder="0.0"
            value={draftText}
            onChange={(e) => {
              const next = e.target.value;
              setDraftText(next);
              const parsed = Number(next.replace(',', '.'));
              if (next.trim() !== '' && Number.isFinite(parsed) && parsed >= 0 && parsed <= 10) {
                if (/^\d+(\.\d)?$/.test(next.trim())) {
                  applyValue(clampDecimalRating(parsed));
                }
              }
            }}
            onBlur={() => commitDraftText(draftText)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (requireSave) {
                  handleSaveManual();
                } else {
                  commitDraftText(draftText);
                }
              }
            }}
            className={`font-mono-num rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-center font-bold text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none ${
              size === 'sm' ? 'h-8 w-16 text-xs' : 'h-9 w-[68px] text-sm'
            }`}
          />
          <span className="font-mono-num text-xs text-[var(--text-muted)]">/ 10</span>
        </div>

        <input
          type="range"
          min={0}
          max={10}
          step={0.1}
          aria-label={t.common.rateOutOf10}
          value={sliderVal}
          onPointerDown={() => onDragStateChange?.(true)}
          onPointerUp={() => onDragStateChange?.(false)}
          onPointerCancel={() => onDragStateChange?.(false)}
          onChange={(e) => {
            const v = clampDecimalRating(Number(e.target.value));
            setDraftText(v !== null ? v.toFixed(1) : '');
            applyValue(v);
          }}
          className="h-2 min-w-[120px] flex-1 cursor-pointer accent-[var(--accent)]"
        />

        {activeValue !== null && (
          <button
            type="button"
            onClick={() => {
              setDraftText('');
              applyValue(null);
            }}
            aria-label={t.common.ratingCleared}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Quick preset decimal anchors for rapid tap on mobile/desktop */}
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[5.0, 6.5, 7.5, 8.0, 8.5, 9.0, 9.5, 10.0].map((preset) => {
              const active = activeValue !== null && Math.abs(activeValue - preset) < 0.05;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setDraftText(preset.toFixed(1));
                    applyValue(preset);
                  }}
                  className={`font-mono-num rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    active
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {preset.toFixed(1)}
                </button>
              );
            })}
          </div>

          {requireSave && (
            <div className="flex items-center gap-2 ml-auto">
              {isDirty && value !== null && activeValue !== null && (
                <span className="font-mono-num text-[11px] font-semibold text-[var(--text-muted)]">
                  {value.toFixed(1)} → <span className="text-[var(--accent)]">{activeValue.toFixed(1)}</span>
                </span>
              )}
              {isDirty && (
                <button
                  type="button"
                  onClick={handleCancelManual}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{t.common.cancel}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveManual}
                disabled={!isDirty}
                className="cp-accent-btn inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold disabled:opacity-45"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{t.common.save}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
