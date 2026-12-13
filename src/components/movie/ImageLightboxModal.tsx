import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getTmdbSizedUrl } from '../../lib/assets';
import { type AppLanguage, COPY } from '../../lib/i18n';

export interface LightboxImageItem {
  url: string;
  alt: string;
}

interface ImageLightboxModalProps {
  images: LightboxImageItem[];
  initialIndex: number;
  lang: AppLanguage;
  onClose: () => void;
}

export function ImageLightboxModal({
  images,
  initialIndex,
  lang,
  onClose,
}: ImageLightboxModalProps) {
  const t = COPY[lang];
  const [index, setIndex] = useState(initialIndex);
  const [fullLoaded, setFullLoaded] = useState(false);

  useEffect(() => {
    setIndex(initialIndex);
    setFullLoaded(false);
  }, [initialIndex]);

  useEffect(() => {
    setFullLoaded(false);
  }, [index]);

  useEffect(() => {
    if (images.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowLeft' && images.length > 1) {
        e.preventDefault();
        setIndex((i) => (i > 0 ? i - 1 : images.length - 1));
      } else if (e.key === 'ArrowRight' && images.length > 1) {
        e.preventDefault();
        setIndex((i) => (i < images.length - 1 ? i + 1 : 0));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [images.length, onClose]);

  if (images.length === 0) return null;
  const current = images[index] || images[0];
  const previewSrc = getTmdbSizedUrl(current.url, 780) || current.url;
  const highResSrc = getTmdbSizedUrl(current.url, 'original') || current.url;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.alt}
      className="fixed inset-0 z-(--z-lightbox) flex items-center justify-center bg-black/92 backdrop-blur-md p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={t.detail.closeLightbox}
        className="fixed right-4 top-4 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white hover:border-[var(--accent)] hover:text-[var(--accent)]"
      >
        <X className="h-5 w-5" />
      </button>

      {images.length > 1 && (
        <>
          <button
            type="button"
            onClick={() => setIndex((i) => (i > 0 ? i - 1 : images.length - 1))}
            aria-label="Previous image"
            className="fixed left-4 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white hover:border-[var(--accent)]"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => setIndex((i) => (i < images.length - 1 ? i + 1 : 0))}
            aria-label="Next image"
            className="fixed right-4 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white hover:border-[var(--accent)]"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </>
      )}

      <div className="relative flex max-h-[90vh] max-w-[92vw] items-center justify-center">
        {!fullLoaded && (
          <img
            src={previewSrc}
            alt={current.alt}
            referrerPolicy="no-referrer"
            className="max-h-[88vh] max-w-full rounded-xl object-contain blur-[1px] opacity-85"
          />
        )}
        <img
          src={highResSrc}
          alt={current.alt}
          referrerPolicy="no-referrer"
          onLoad={() => setFullLoaded(true)}
          className={`max-h-[88vh] max-w-full rounded-xl object-contain shadow-2xl transition-opacity duration-200 ${
            fullLoaded ? 'opacity-100' : 'absolute inset-0 opacity-0'
          }`}
        />
        {images.length > 1 && (
          <span className="font-mono-num fixed bottom-5 left-1/2 -translate-x-1/2 rounded-full border border-white/15 bg-black/75 px-3 py-1 text-xs text-zinc-200">
            {index + 1} / {images.length}
          </span>
        )}
      </div>
    </div>
  );
}
