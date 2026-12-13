import React from 'react';
import type { MovieSummary, Rating } from '../../types/movie';
import {
  formatVoteCountCompact,
  getMetacriticRating,
  getMetacriticUserRating,
  getPrimaryRating,
  getRottenTomatoesAudienceRating,
  getRottenTomatoesRating,
} from '../../lib/assets';

// ---------------------------------------------------------------------------
// SVG Icons: Authentic Studio Logos & Badges
// ---------------------------------------------------------------------------

/**
 * Official IMDb Yellow Logo Box
 */
export function ImdbLogoIcon({ className = 'h-3.5 w-7' }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-[3px] bg-[#F5C518] px-1 py-0.2 text-[10px] font-black tracking-tight text-black select-none shrink-0 ${className}`}
      title="IMDb"
    >
      IMDb
    </span>
  );
}

/**
 * Rotten Tomatoes Certified Fresh Emblem
 */
export function RtCertifiedFreshIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} fill="none" aria-label="Certified Fresh">
      {/* Outer yellow/orange burst */}
      <circle cx="16" cy="16" r="15" fill="#FA320A" stroke="#FFD000" strokeWidth="2" />
      {/* Tomato Leaves */}
      <path
        d="M16 6 C13 4 10 5 11 8 C13 9 15 8 16 9 C17 8 19 9 21 8 C22 5 19 4 16 6 Z"
        fill="#00B020"
      />
      {/* Banner */}
      <rect x="3" y="13" width="26" height="8" rx="2" fill="#FFD000" />
      <text
        x="16"
        y="19"
        textAnchor="middle"
        fontSize="6"
        fontWeight="900"
        fill="#FA320A"
        fontFamily="sans-serif"
      >
        CERTIFIED
      </text>
    </svg>
  );
}

/**
 * Rotten Tomatoes Fresh Red Tomato (>= 60%)
 */
export function RtFreshTomatoIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} fill="none" aria-label="Fresh Tomato">
      {/* Leaves */}
      <path
        d="M16 5 C14 2 11 3 12 7 C14 8 15 7 16 8 C17 7 18 8 20 7 C21 3 18 2 16 5 Z"
        fill="#00B020"
      />
      {/* Ripe Tomato Body */}
      <path
        d="M8 12 C5 17 6 25 12 28 C15 29 17 29 20 28 C26 25 27 17 24 12 C21 9 11 9 8 12 Z"
        fill="#FA320A"
      />
      {/* Subtle shine highlight */}
      <path
        d="M10 14 C9 17 10 20 12 22"
        stroke="rgba(255,255,255,0.4)"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Rotten Tomatoes Green Splat (< 60%)
 */
export function RtRottenSplatIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} fill="none" aria-label="Rotten Splat">
      {/* 5-lobed green splat matching official RT Rotten emblem */}
      <path
        d="M16 11 C16 7 13 4 11 6 C9 8 12 11 10 13 C7 11 3 12 4 15 C5 18 9 17 11 20 C8 22 7 26 10 27 C13 28 15 24 16 23 C17 24 19 28 22 27 C25 26 24 22 21 20 C23 17 27 18 28 15 C29 12 25 11 22 13 C20 11 23 8 21 6 C19 4 16 7 16 11 Z"
        fill="#00CE7A"
      />
    </svg>
  );
}

/**
 * Popcornmeter Fresh Bucket (>= 60%)
 * Red & White striped cup with golden popcorn
 */
export function PopcornmeterFreshIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} fill="none" aria-label="Popcornmeter Fresh">
      {/* Popcorn puffs */}
      <ellipse cx="16" cy="11" rx="8" ry="4" fill="#FFC800" />
      <circle cx="12" cy="9" r="3" fill="#FFD700" />
      <circle cx="16" cy="7" r="3.2" fill="#FFE14C" />
      <circle cx="20" cy="9" r="3" fill="#FFD700" />
      {/* Bucket base */}
      <path d="M10 12 L12 28 L20 28 L22 12 Z" fill="#E52D27" />
      {/* White Stripes */}
      <path d="M13 12 L14.5 28 L15.5 28 L14.2 12 Z" fill="#FFFFFF" />
      <path d="M17.8 12 L16.5 28 L17.5 28 L19 12 Z" fill="#FFFFFF" />
    </svg>
  );
}

/**
 * Popcornmeter Spilled/Tipped Bucket (< 60%)
 */
export function PopcornmeterSpilledIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} fill="none" aria-label="Popcornmeter Tipped">
      {/* Tipped bucket */}
      <g transform="rotate(-25 16 16)">
        <ellipse cx="14" cy="11" rx="7" ry="3.5" fill="#65A30D" />
        <circle cx="10" cy="9" r="2.8" fill="#84CC16" />
        <circle cx="18" cy="9" r="2.5" fill="#84CC16" />
        <path d="M10 12 L12 26 L18 26 L20 12 Z" fill="#4B5563" />
        <path d="M12.5 12 L14 26 L15 26 L13.8 12 Z" fill="#D1D5DB" />
        <path d="M16.5 12 L15.5 26 L16.5 26 L17.5 12 Z" fill="#D1D5DB" />
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Individual Studio Badges
// ---------------------------------------------------------------------------

interface ImdbBadgeProps {
  score: number | null | undefined;
  voteCount?: number | null;
  lang?: 'en' | 'uz';
  className?: string;
}

export function ImdbBadge({ score, voteCount, lang = 'en', className = '' }: ImdbBadgeProps) {
  if (score == null || Number.isNaN(score)) return null;

  const scoreFormatted = score.toFixed(1);
  const voteStr = voteCount ? formatVoteCountCompact(voteCount, lang) : null;

  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[#F5C518]/50 ${className}`}
      title={`IMDb: ${scoreFormatted}/10${voteStr ? ` (${voteStr} ovoz)` : ''}`}
    >
      <ImdbLogoIcon className="h-3 w-6 text-[9px]" />
      <span className="font-mono-num font-bold text-[#F5C518]">{scoreFormatted}</span>
      {voteStr && (
        <span className="font-mono-num text-[10px] text-[var(--text-muted)]">({voteStr})</span>
      )}
    </div>
  );
}

interface RottenTomatoesBadgeProps {
  score: number | null | undefined;
  isCertified?: boolean;
  reviewCount?: number | null;
  className?: string;
}

export function RottenTomatoesCriticsBadge({
  score,
  isCertified = false,
  reviewCount,
  className = '',
}: RottenTomatoesBadgeProps) {
  if (score == null || Number.isNaN(score)) return null;

  const isFresh = score >= 60;
  const isCertifiedFresh = isCertified || score >= 75;

  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)] transition-colors ${className}`}
      title={`Tomatometer: ${score}%${reviewCount ? ` (${reviewCount} ta taqriz)` : ''}`}
    >
      {isCertifiedFresh ? (
        <RtCertifiedFreshIcon className="h-3.5 w-3.5" />
      ) : isFresh ? (
        <RtFreshTomatoIcon className="h-3.5 w-3.5" />
      ) : (
        <RtRottenSplatIcon className="h-3.5 w-3.5" />
      )}
      <span
        className={`font-mono-num font-bold ${
          isFresh ? 'text-emerald-400' : 'text-emerald-500'
        }`}
      >
        {Math.round(score)}%
      </span>
      {reviewCount && (
        <span className="font-mono-num text-[10px] text-[var(--text-muted)]">({reviewCount})</span>
      )}
    </div>
  );
}

export function PopcornmeterBadge({
  score,
  reviewCount,
  className = '',
}: {
  score: number | null | undefined;
  reviewCount?: number | null;
  className?: string;
}) {
  if (score == null || Number.isNaN(score)) return null;
  const isFresh = score >= 60;

  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)] transition-colors ${className}`}
      title={`Popcornmeter: ${score}%`}
    >
      {isFresh ? (
        <PopcornmeterFreshIcon className="h-3.5 w-3.5" />
      ) : (
        <PopcornmeterSpilledIcon className="h-3.5 w-3.5" />
      )}
      <span className="font-mono-num font-bold text-amber-400">{Math.round(score)}%</span>
      {reviewCount && (
        <span className="font-mono-num text-[10px] text-[var(--text-muted)]">({reviewCount})</span>
      )}
    </div>
  );
}

interface MetascoreBadgeProps {
  score: number | null | undefined;
  userScore?: number | null;
  reviewCount?: number | null;
  className?: string;
}

export function MetascoreBadge({
  score,
  userScore,
  reviewCount,
  className = '',
}: MetascoreBadgeProps) {
  if (score == null || Number.isNaN(score)) return null;

  // Metascore official rating colors:
  // 61-100: Green (#00CE7A / #66CC33)
  // 40-60: Yellow (#FFCC33)
  // 0-39: Red (#FF0000)
  const metaBg =
    score >= 61
      ? 'bg-[#00CE7A] text-black font-extrabold'
      : score >= 40
      ? 'bg-[#FFCC33] text-black font-bold'
      : 'bg-[#FF0000] text-white font-bold';

  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)] transition-colors ${className}`}
      title={`Metascore: ${score}/100${userScore ? ` · User Score: ${userScore.toFixed(1)}/10` : ''}`}
    >
      <span
        className={`flex h-4 w-4 items-center justify-center rounded-[3px] text-[10px] ${metaBg} shrink-0`}
      >
        M
      </span>
      <span className="font-mono-num font-bold text-[var(--text-primary)]">{Math.round(score)}</span>
      {userScore != null && (
        <span className="font-mono-num text-[10px] text-sky-400">
          U:{userScore.toFixed(1)}
        </span>
      )}
      {reviewCount && (
        <span className="font-mono-num text-[10px] text-[var(--text-muted)]">({reviewCount})</span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Combined Studio Rating Strip for Movie Cards, Rows, and Modals
// ---------------------------------------------------------------------------

export function StudioRatingStrip({
  movie,
  userRating = null,
  lang = 'en',
  className = '',
  showAll = false,
}: {
  movie: MovieSummary;
  userRating?: number | null;
  lang?: 'en' | 'uz';
  className?: string;
  showAll?: boolean;
}) {
  const imdb = getPrimaryRating(movie);
  const rt = getRottenTomatoesRating(movie);
  const rtAud = getRottenTomatoesAudienceRating(movie);
  const meta = getMetacriticRating(movie);
  const metaUser = getMetacriticUserRating(movie);

  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      {userRating != null && (
        <div className="inline-flex items-center gap-1 rounded-md border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-bold text-[var(--accent)]">
          <span className="text-[10px]">★</span>
          <span className="font-mono-num">{userRating.toFixed(1)}</span>
        </div>
      )}

      {imdb?.value != null && (
        <ImdbBadge score={imdb.value} voteCount={showAll ? imdb.voteCount : null} lang={lang} />
      )}

      {rt?.value != null && (
        <RottenTomatoesCriticsBadge
          score={rt.value}
          isCertified={Boolean(rt.breakdown?.certified)}
          reviewCount={showAll ? rt.breakdown?.reviewCount : null}
        />
      )}

      {rtAud?.value != null && showAll && (
        <PopcornmeterBadge score={rtAud.value} />
      )}

      {meta?.value != null && (
        <MetascoreBadge
          score={meta.value}
          userScore={showAll ? metaUser?.value : null}
          reviewCount={showAll ? meta.breakdown?.reviewCount : null}
        />
      )}
    </div>
  );
}
