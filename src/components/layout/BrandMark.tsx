import { useId } from 'react';

/** CinePick symbol: a "C" ring cradling a play glyph. Decorative unless `title` is given. */
export function BrandMark({ className = 'h-7 w-7', title }: { className?: string; title?: string }) {
  const gid = useId().replace(/:/g, '');
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <defs>
        <linearGradient id={gid} x1="10" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F4AE4A" />
          <stop offset=".55" stopColor="#EC7A4C" />
          <stop offset="1" stopColor="#D8607E" />
        </linearGradient>
      </defs>
      <path d="M45.8 20.4A18 18 0 1 0 45.8 43.6" stroke={`url(#${gid})`} strokeWidth="9" strokeLinecap="round" />
      <path
        d="M28.5 24.2v15.6c0 1.2 1.3 1.9 2.3 1.3l12.4-7.8c.9-.6.9-2 0-2.6l-12.4-7.8c-1-.6-2.3.1-2.3 1.3z"
        fill={`url(#${gid})`}
      />
    </svg>
  );
}

/** Wordmark: symbol + "CinePick" set in Outfit. */
export function BrandWordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <BrandMark className="h-7 w-7 shrink-0" />
      <span className="font-display text-[1.2rem] font-bold tracking-[-0.03em] text-[var(--text-primary)]">
        Cine<span className="cp-grad-text">Pick</span>
      </span>
    </span>
  );
}
