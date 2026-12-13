import { AlertTriangle, X } from 'lucide-react';
import { useEffect } from 'react';
import { type AppLanguage, COPY } from '../../lib/i18n';

interface ConfirmDialogProps {
  isOpen: boolean;
  lang?: AppLanguage;
  title: string;
  message: string;
  confirmLabel?: string;
  secondaryLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'amber';
  onConfirm: () => void;
  onSecondary?: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  isOpen,
  lang = 'en',
  title,
  message,
  confirmLabel,
  secondaryLabel,
  cancelLabel,
  tone = 'danger',
  onConfirm,
  onSecondary,
  onCancel,
}: ConfirmDialogProps) {
  const t = COPY[lang];
  const resolvedConfirm = confirmLabel || t.common.remove;
  const resolvedCancel = cancelLabel || t.common.cancel;

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  const isAmber = tone === 'amber';

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-desc"
      className="fixed inset-0 z-(--z-modal-top) flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="cp-surface w-full max-w-md rounded-2xl p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                isAmber
                  ? 'border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-red-500/35 bg-red-500/12 text-[var(--danger)]'
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div className="space-y-1">
              <h2 id="confirm-dialog-title" className="font-display text-lg font-semibold text-[var(--text-primary)]">
                {title}
              </h2>
              <p id="confirm-dialog-desc" className="text-sm leading-relaxed text-[var(--text-secondary)]">
                {message}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label={t.common.close}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
          >
            {resolvedCancel}
          </button>
          {secondaryLabel && onSecondary && (
            <button
              type="button"
              onClick={onSecondary}
              className="min-h-[40px] rounded-xl border border-red-500/35 bg-red-500/10 px-4 text-xs font-medium text-[var(--danger)] hover:bg-red-500/20"
            >
              {secondaryLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            className={`min-h-[40px] rounded-xl px-4 text-xs font-semibold ${
              isAmber
                ? 'bg-[var(--accent)] text-[#09090B] hover:brightness-110'
                : 'bg-red-600 text-white hover:bg-red-500'
            }`}
          >
            {resolvedConfirm}
          </button>
        </div>
      </div>
    </div>
  );
}
