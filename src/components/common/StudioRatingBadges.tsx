import React from 'react';
import type { MovieSummary } from '../../types/movie';
import {
  formatVoteCountCompact,
  getMetacriticRating,
  getMetacriticUserRating,
  getImdbOnlyRating,
  getRottenTomatoesAudienceRating,
  getRottenTomatoesRating,
} from '../../lib/assets';

// Source-labelled rating chips. Every value is shown next to an explicit
// provider label; we never imitate third-party logos and never infer badges
// (e.g. "Certified Fresh") that the provider did not report.

type Lang = 'en' | 'uz';

const chipBase =
  'inline-flex items-baseline gap-1.5 rounded-md bg-[var(--bg-inset)] px-2 py-1 text-[13px] leading-none ring-1 ring-inset ring-[var(--border-subtle)]';

function SourceLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[11.5px] font-semibold tracking-wide text-[var(--text-muted)]">{children}</span>
  );
}

/** Compact IMDb source mark (text, not the trademarked logo). */
export function ImdbLogoIcon({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-[4px] bg-[#F5C518] px-1 text-[10.5px] font-extrabold leading-[1.35] text-black ${className}`}
      aria-hidden="true"
    >
      IMDb
    </span>
  );
}

/** Compact Rotten Tomatoes source mark. */
export function RtCertifiedFreshIcon({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-[4px] bg-[#FA320A] px-1 text-[10.5px] font-extrabold leading-[1.35] text-white ${className}`}
      aria-hidden="true"
    >
      RT
    </span>
  );
}

export function ImdbBadge({
  score,
  source = 'imdb_omdb',
  voteCount,
  lang = 'en',
  className = '',
}: {
  score: number | null | undefined;
  /** Provider id of the rating; TMDB fallbacks must never be labelled IMDb. */
  source?: string;
  voteCount?: number | null;
  lang?: Lang;
  className?: string;
}) {
  if (score == null || Number.isNaN(score)) return null;
  const label = source === 'tmdb' ? 'TMDB' : 'IMDb';
  const votes = voteCount ? formatVoteCountCompact(voteCount, lang) : null;
  return (
    <span
      className={`${chipBase} ${className}`}
      title={`${label} ${score.toFixed(1)}/10${votes ? ` · ${votes} ${lang === 'uz' ? 'ovoz' : 'votes'}` : ''}`}
    >
      <SourceLabel>{label}</SourceLabel>
      <span className="font-mono-num font-semibold text-[var(--text-primary)]">{score.toFixed(1)}</span>
      {votes && <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">{votes}</span>}
    </span>
  );
}

export function RottenTomatoesCriticsBadge({
  score,
  isCertified = false,
  reviewCount,
  lang = 'en',
  detailed = false,
  className = '',
}: {
  score: number | null | undefined;
  isCertified?: boolean;
  reviewCount?: number | null;
  lang?: Lang;
  detailed?: boolean;
  className?: string;
}) {
  if (score == null || Number.isNaN(score)) return null;
  const label = detailed ? (lang === 'uz' ? 'RT tanqidchilar' : 'RT Critics') : 'RT';
  return (
    <span
      className={`${chipBase} ${className}`}
      title={`Rotten Tomatoes Tomatometer (${lang === 'uz' ? 'tanqidchilar' : 'critics'}): ${Math.round(score)}%${
        reviewCount ? ` · ${reviewCount} ${lang === 'uz' ? 'taqriz' : 'reviews'}` : ''
      }${isCertified ? ' · Certified Fresh' : ''}`}
    >
      <SourceLabel>{label}</SourceLabel>
      <span className={`font-mono-num font-semibold ${score >= 60 ? 'text-[var(--rating-good)]' : 'text-[var(--rating-low)]'}`}>
        {Math.round(score)}%
      </span>
      {detailed && isCertified && (
        <span className="text-[11px] font-medium text-[var(--text-muted)]">Certified</span>
      )}
    </span>
  );
}

export function PopcornmeterBadge({
  score,
  lang = 'en',
  className = '',
}: {
  score: number | null | undefined;
  reviewCount?: number | null;
  lang?: Lang;
  className?: string;
}) {
  if (score == null || Number.isNaN(score)) return null;
  return (
    <span
      className={`${chipBase} ${className}`}
      title={`Rotten Tomatoes Popcornmeter (${lang === 'uz' ? 'tomoshabinlar' : 'audience'}): ${Math.round(score)}%`}
    >
      <SourceLabel>{lang === 'uz' ? 'RT tomoshabin' : 'RT Audience'}</SourceLabel>
      <span className="font-mono-num font-semibold text-[var(--text-primary)]">{Math.round(score)}%</span>
    </span>
  );
}

export function MetascoreBadge({
  score,
  userScore,
  reviewCount,
  lang = 'en',
  className = '',
}: {
  score: number | null | undefined;
  userScore?: number | null;
  reviewCount?: number | null;
  lang?: Lang;
  className?: string;
}) {
  if (score == null || Number.isNaN(score)) return null;
  const tone =
    score >= 61 ? 'text-[var(--rating-good)]' : score >= 40 ? 'text-[var(--rating-mid)]' : 'text-[var(--rating-low)]';
  return (
    <>
      <span
        className={`${chipBase} ${className}`}
        title={`Metascore ${Math.round(score)}/100${reviewCount ? ` · ${reviewCount} ${lang === 'uz' ? 'taqriz' : 'reviews'}` : ''}`}
      >
        <SourceLabel>Metascore</SourceLabel>
        <span className={`font-mono-num font-semibold ${tone}`}>{Math.round(score)}</span>
      </span>
      {userScore != null && (
        <span className={chipBase} title={`Metacritic user score ${userScore.toFixed(1)}/10`}>
          <SourceLabel>{lang === 'uz' ? 'MC foydalanuvchi' : 'MC Users'}</SourceLabel>
          <span className="font-mono-num font-semibold text-[var(--text-primary)]">{userScore.toFixed(1)}</span>
        </span>
      )}
    </>
  );
}

/** Personal rating chip: "Shaxsiy 8.7" / "Personal 8.7". */
export function PersonalRatingBadge({
  value,
  lang = 'en',
  className = '',
}: {
  value: number | null | undefined;
  lang?: Lang;
  className?: string;
}) {
  if (value == null || Number.isNaN(value)) return null;
  return (
    <span
      className={`inline-flex items-baseline gap-1.5 rounded-md bg-[var(--accent-soft)] px-2 py-1 text-[13px] leading-none ring-1 ring-inset ring-[var(--accent)]/35 ${className}`}
    >
      <span className="text-[11.5px] font-semibold tracking-wide text-[var(--accent)]">
        {lang === 'uz' ? 'Shaxsiy' : 'Personal'}
      </span>
      <span className="font-mono-num font-semibold text-[var(--accent)]">{value.toFixed(1)}</span>
    </span>
  );
}

export function StudioRatingStrip({
  movie,
  userRating = null,
  lang = 'en',
  className = '',
  showAll = false,
}: {
  movie: MovieSummary;
  userRating?: number | null;
  lang?: Lang;
  className?: string;
  showAll?: boolean;
}) {
  const imdb = getImdbOnlyRating(movie);
  const tmdb = imdb ? null : movie.ratings.find((r) => r.providerId === 'tmdb' && r.isAvailable) || null;
  const rt = getRottenTomatoesRating(movie);
  const rtAud = getRottenTomatoesAudienceRating(movie);
  const meta = getMetacriticRating(movie);
  const metaUser = getMetacriticUserRating(movie);

  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      <PersonalRatingBadge value={userRating} lang={lang} />
      {imdb?.value != null && (
        <ImdbBadge score={imdb.value} voteCount={showAll ? imdb.voteCount : null} lang={lang} />
      )}
      {tmdb?.value != null && (
        <span className={chipBase} title={`TMDB ${tmdb.value.toFixed(1)}/10`}>
          <SourceLabel>TMDB</SourceLabel>
          <span className="font-mono-num font-semibold text-[var(--text-primary)]">{tmdb.value.toFixed(1)}</span>
        </span>
      )}
      {rt?.value != null && (
        <RottenTomatoesCriticsBadge
          score={rt.value}
          isCertified={Boolean(rt.breakdown?.certified)}
          reviewCount={showAll ? rt.breakdown?.reviewCount : null}
          lang={lang}
          detailed={showAll}
        />
      )}
      {showAll && rtAud?.value != null && <PopcornmeterBadge score={rtAud.value} lang={lang} />}
      {meta?.value != null && (
        <MetascoreBadge
          score={meta.value}
          userScore={showAll ? metaUser?.value : null}
          reviewCount={showAll ? meta.breakdown?.reviewCount : null}
          lang={lang}
        />
      )}
    </div>
  );
}
