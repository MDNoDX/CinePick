import { Film } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildTmdbSrcSet,
  CINEMA_ASSETS,
  getTmdbSizedUrl,
  type TmdbWidth,
} from '../../lib/assets';

interface MovieArtworkProps {
  src: string | null | undefined;
  imdbId?: string | null;
  alt: string;
  title?: string;
  variant: 'backdrop' | 'poster';
  className?: string;
  priority?: boolean;
  compact?: boolean;
  preferredWidth?: TmdbWidth;
  sizes?: string;
}

export function MovieArtwork({
  src,
  imdbId = null,
  alt,
  title,
  variant,
  className = '',
  priority = false,
  compact = false,
  preferredWidth,
  sizes,
}: MovieArtworkProps) {
  const fallbackSrc =
    variant === 'backdrop' ? CINEMA_ASSETS.fallbackBackdrop : CINEMA_ASSETS.fallbackPoster;
  const targetWidth: TmdbWidth =
    preferredWidth ?? (variant === 'backdrop' ? 780 : compact ? 342 : 500);

  const candidates = useMemo(() => {
    const urls: string[] = [];
    const primary = getTmdbSizedUrl(src, targetWidth);
    if (primary) urls.push(primary);
    if (imdbId && /^tt\d{5,}$/.test(imdbId)) {
      const metahubUrl =
        variant === 'backdrop'
          ? `https://images.metahub.space/background/medium/${imdbId}/img`
          : `https://images.metahub.space/poster/${compact ? 'small' : 'medium'}/${imdbId}/img`;
      if (!urls.includes(metahubUrl)) {
        urls.push(metahubUrl);
      }
    }
    return urls;
  }, [src, imdbId, targetWidth, variant, compact]);

  const [candidateIndex, setCandidateIndex] = useState(0);

  useEffect(() => {
    setCandidateIndex(0);
  }, [src, imdbId, targetWidth, variant]);

  const activeCandidate = candidates[candidateIndex] || null;
  const isFallback = !activeCandidate;
  const effectiveSrc = activeCandidate || fallbackSrc;

  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoadedSrc(effectiveSrc);
      return;
    }
    const safetyTimer = window.setTimeout(() => {
      setLoadedSrc((prev) => prev || effectiveSrc);
    }, 3200);
    return () => window.clearTimeout(safetyTimer);
  }, [effectiveSrc]);

  const isLoaded = isFallback || loadedSrc === effectiveSrc;

  const srcSet =
    !isFallback && activeCandidate
      ? buildTmdbSrcSet(
          activeCandidate,
          variant === 'backdrop' ? [780, 1280] : [185, 342, 500, 780]
        )
      : undefined;

  const resolvedSizes =
    sizes ||
    (variant === 'backdrop'
      ? '(max-width: 768px) 100vw, 780px'
      : compact
      ? '96px'
      : '(max-width: 640px) 50vw, 342px');

  return (
    <div
      className={`relative overflow-hidden bg-[var(--bg-inset)] ${
        variant === 'backdrop' ? 'aspect-video' : 'aspect-[2/3]'
      } ${className}`}
    >
      {!isLoaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[var(--bg-inset)] animate-pulse"
        />
      )}
      <img
        ref={imgRef}
        src={effectiveSrc}
        srcSet={srcSet}
        sizes={srcSet ? resolvedSizes : undefined}
        alt={alt}
        referrerPolicy="no-referrer"
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        decoding="async"
        onLoad={() => setLoadedSrc(effectiveSrc)}
        onError={() => {
          if (candidateIndex < candidates.length - 1) {
            setCandidateIndex((prev) => prev + 1);
          } else if (candidateIndex < candidates.length) {
            setCandidateIndex(candidates.length);
            setLoadedSrc(fallbackSrc);
          }
        }}
        className={`h-full w-full object-cover object-center transition-opacity duration-200 ${
          isLoaded ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {isFallback && title && !compact && (
        <div className="absolute inset-0 flex flex-col justify-between bg-gradient-to-t from-black/90 via-black/45 to-black/25 p-2.5">
          <div className="flex items-center gap-1 text-xs font-medium text-zinc-300/90">
            <Film className="h-3 w-3 text-[var(--accent)] shrink-0" />
            <span className="truncate">CinePick</span>
          </div>
          <p className="font-display text-xs font-semibold leading-snug text-zinc-100 line-clamp-2">
            {title}
          </p>
        </div>
      )}
      {isFallback && compact && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/55">
          <Film className="h-5 w-5 text-[var(--accent)]" />
        </div>
      )}
    </div>
  );
}
