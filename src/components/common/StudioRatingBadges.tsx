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

// Source-labelled rating chips. Each chip leads with the provider's mark (IMDb box, tomato or
// splat, Metascore box) and carries the provider name as its accessible label and tooltip.
// We never infer badges (e.g. "Certified Fresh") that the provider did not report.

type Lang = 'en' | 'uz';

const chipBase =
  'inline-flex h-[26px] items-center gap-1.5 rounded-md bg-[var(--bg-surface)] px-1.5 text-[13px] leading-none ring-1 ring-inset ring-[var(--border-subtle)]';

const valueText = 'font-mono-num font-semibold text-[var(--text-primary)]';

function SourceLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[11.5px] font-semibold tracking-wide text-[var(--text-muted)]">{children}</span>
  );
}

/** IMDb mark: black "IMDb" on the IMDb yellow box. */
export function ImdbLogoIcon({ className = 'h-4 w-[35px]' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 44 20"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="44" height="20" rx="3.5" fill="#F5C518" />
      <text
        x="22"
        y="14.6"
        textAnchor="middle"
        fontFamily="Impact, 'Arial Black', 'Helvetica Neue', Arial, sans-serif"
        fontSize="13.5"
        fontWeight="900"
        letterSpacing="-0.3"
        fill="#000"
      >
        IMDb
      </text>
    </svg>
  );
}

/** Tomatometer "fresh" mark (>= 60%): red tomato with a green star-shaped calyx. */
export function RtFreshTomatoIcon({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`h-4 w-4 shrink-0 ${className}`} aria-hidden="true" focusable="false">
      <path
        d="M16 9.5c-6.9 0-12 4.4-12 10.4C4 26 9.4 30 16 30s12-4 12-10.1c0-6-5.1-10.4-12-10.4Z"
        fill="#FA320A"
      />
      <path
        d="M16 4.2l1.4 3.4 3.7-1.5-1.6 3.5 4.2.6-3.6 2.1 1.9 2.6-3.6-.6-.6 1.9-1.8-2.5-1.8 2.5-.6-1.9-3.6.6 1.9-2.6-3.6-2.1 4.2-.6-1.6-3.5 3.7 1.5Z"
        fill="#00912D"
      />
      <path d="M8.6 17.5c.4-2.1 1.8-3.6 3.6-4.3" stroke="#fff" strokeOpacity=".45" strokeWidth="1.6" strokeLinecap="round" fill="none" />
    </svg>
  );
}

/** Tomatometer "rotten" mark (< 60%): green splat. */
export function RtRottenSplatIcon({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`h-4 w-4 shrink-0 ${className}`} aria-hidden="true" focusable="false">
      <path
        d="M15.6 3.5c1.6 0 2 2.4 1.5 4.9 1.7-2.3 4.4-3.6 5.4-2.3 1 1.3-.9 3.4-2.8 4.9 2.8-.6 6.5-.1 6.6 1.8.1 1.6-2.4 2.3-4.6 2.5 2.6.8 5.7 2.6 5 4.3-.7 1.7-3.8.7-6.1-.7 1.6 2.3 2.4 5.6.6 6.3-1.8.7-3.3-2.4-4-5-.4 2.9-1.6 6.4-3.6 6-2-.4-1.4-3.8-.2-6.2-2.1 1.8-5.4 3.1-6.3 1.6-.9-1.5 1.7-3.6 4.2-4.7-2.9.2-6.4-.6-6.3-2.4.1-1.8 3.6-1.9 6.4-1.3-2.2-1.7-3.9-4.3-2.6-5.4 1.3-1.1 3.8.7 5.4 2.7-.5-2.6-.2-5 1.4-5Z"
        fill="#0AC855"
      />
    </svg>
  );
}

/** Kept for existing imports: Tomatometer mark chosen by score. */
export function RtCertifiedFreshIcon({ className = '' }: { className?: string }) {
  return <RtFreshTomatoIcon className={className} />;
}

/** Metascore mark: the score inside a box coloured by Metacritic's bands (61+ / 40–60 / <40). */
export function MetascoreBox({ score, className = '' }: { score: number | null; className?: string }) {
  const bg = score == null ? '#00CE7A' : score >= 61 ? '#00CE7A' : score >= 40 ? '#FFBD3F' : '#FF6874';
  return (
    <span
      className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] px-1 font-sans text-[11.5px] font-black leading-none tabular-nums text-[#111] ${className}`}
      style={{ backgroundColor: bg }}
      aria-hidden="true"
    >
      {score == null ? 'M' : Math.round(score)}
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
  const isTmdb = source === 'tmdb';
  const label = isTmdb ? 'TMDB' : 'IMDb';
  const votes = voteCount ? formatVoteCountCompact(voteCount, lang) : null;
  const title = `${label} ${score.toFixed(1)}/10${votes ? ` · ${votes} ${lang === 'uz' ? 'ovoz' : 'votes'}` : ''}`;
  return (
    <span className={`${chipBase} ${className}`} title={title} aria-label={title} role="img">
      {isTmdb ? <SourceLabel>TMDB</SourceLabel> : <ImdbLogoIcon />}
      <span className={valueText}>{score.toFixed(1)}</span>
      {votes && <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">{votes}</span>}
    </span>
  );
}

export function RottenTomatoesCriticsBadge({
  score,
  isCertified = false,
  reviewCount,
  averageScore,
  lang = 'en',
  detailed = false,
  className = '',
}: {
  score: number | null | undefined;
  isCertified?: boolean;
  reviewCount?: number | null;
  averageScore?: string | null;
  lang?: Lang;
  detailed?: boolean;
  className?: string;
}) {
  if (score == null || Number.isNaN(score)) return null;
  const fresh = score >= 60;
  const uz = lang === 'uz';
  const title = [
    `Rotten Tomatoes Tomatometer (${uz ? 'tanqidchilar' : 'critics'}): ${Math.round(score)}% — ${
      uz ? 'ijobiy professional taqrizlar ulushi' : 'share of positive professional reviews'
    } (${fresh ? (uz ? 'Fresh, 60%+' : 'Fresh, 60%+') : uz ? 'Rotten, 60% dan past' : 'Rotten, below 60%'})`,
    reviewCount ? `${reviewCount.toLocaleString('en-US')} ${uz ? 'taqriz' : 'reviews'}` : null,
    averageScore ? `${uz ? "Tanqidchilarning o'rtacha bahosi" : "Critics' average rating"}: ${averageScore}` : null,
    isCertified ? 'Certified Fresh' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <span className={`${chipBase} ${className}`} title={title} aria-label={title} role="img">
      {fresh ? <RtFreshTomatoIcon /> : <RtRottenSplatIcon />}
      {detailed && <SourceLabel>{lang === 'uz' ? 'Tanqidchilar' : 'Critics'}</SourceLabel>}
      <span className={valueText}>{Math.round(score)}%</span>
      {reviewCount ? (
        <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
          {formatVoteCountCompact(reviewCount, lang)} {lang === 'uz' ? 'taqriz' : 'reviews'}
        </span>
      ) : null}
      {detailed && isCertified && (
        <span className="text-[11px] font-medium text-[var(--text-muted)]">Certified Fresh</span>
      )}
    </span>
  );
}

/** Popcornmeter mark: popcorn bucket (upright when >= 60%, tipped otherwise). */
export function PopcornIcon({ upright }: { upright: boolean }) {
  return (
    <svg viewBox="0 0 32 32" className="h-4 w-4 shrink-0" aria-hidden="true" focusable="false">
      <g transform={upright ? undefined : 'rotate(-28 16 18)'}>
        <circle cx="11.5" cy="10" r="3.6" fill={upright ? '#FFD23F' : '#B5C99A'} />
        <circle cx="16" cy="7.6" r="4" fill={upright ? '#FFE27A' : '#C7D6AE'} />
        <circle cx="20.5" cy="10" r="3.6" fill={upright ? '#FFD23F' : '#B5C99A'} />
        <path d="M8.5 11.5h15l-2.2 17.5h-10.6Z" fill={upright ? '#FA320A' : '#6B7280'} />
        <path d="M13.3 11.5l.9 17.5h1.7l-.6-17.5ZM17.7 11.5l-.6 17.5h1.7l.9-17.5Z" fill="#fff" />
      </g>
    </svg>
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
  const title = `Rotten Tomatoes Popcornmeter (${lang === 'uz' ? 'tomoshabinlar' : 'audience'}): ${Math.round(score)}% — ${
    lang === 'uz' ? 'filmni ijobiy baholagan tomoshabinlar ulushi' : 'share of audience ratings that are positive'
  }`;
  return (
    <span className={`${chipBase} ${className}`} title={title} aria-label={title} role="img">
      <PopcornIcon upright={score >= 60} />
      <span className={valueText}>{Math.round(score)}%</span>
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
  const title = `Metascore ${Math.round(score)}/100${reviewCount ? ` · ${reviewCount} ${lang === 'uz' ? 'taqriz' : 'reviews'}` : ''}`;
  return (
    <>
      <span className={`${chipBase} ${userScore != null || reviewCount ? 'pr-2' : ''} ${className}`} title={title} aria-label={title} role="img">
        <MetascoreBox score={score} />
        {userScore != null && <SourceLabel>Metascore</SourceLabel>}
        {reviewCount ? (
          <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
            {formatVoteCountCompact(reviewCount, lang)} {lang === 'uz' ? 'taqriz' : 'reviews'}
          </span>
        ) : null}
      </span>
      {userScore != null && (
        <span
          className={chipBase}
          title={`Metacritic user score ${userScore.toFixed(1)}/10`}
          aria-label={`Metacritic user score ${userScore.toFixed(1)}/10`}
          role="img"
        >
          <SourceLabel>{lang === 'uz' ? 'MC foydalanuvchi' : 'MC Users'}</SourceLabel>
          <span className={valueText}>{userScore.toFixed(1)}</span>
        </span>
      )}
    </>
  );
}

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

/**
 * Muted placeholder for a score that open sources do not provide for this title.
 * Says why on hover/focus instead of silently leaving the slot out.
 */
export function MissingScoreChip({
  kind,
  isSeries = false,
  lang = 'en',
}: {
  kind: 'rt' | 'mc';
  isSeries?: boolean;
  lang?: Lang;
}) {
  const uz = lang === 'uz';
  const name = kind === 'rt' ? 'Rotten Tomatoes Tomatometer' : 'Metascore';
  const reason = isSeries
    ? uz
      ? `${name}: bu serial uchun ochiq manbalarda baho yo'q (RT va Metacritic seriallarni ko'pincha mavsum bo'yicha baholaydi, ochiq API bermaydi).`
      : `${name}: no open-source score for this series (RT and Metacritic often score series per season and offer no public API).`
    : uz
    ? `${name}: bu film uchun ochiq manbalarda baho topilmadi.`
    : `${name}: no score found in open sources for this title.`;
  return (
    <span
      tabIndex={0}
      role="img"
      aria-label={reason}
      title={reason}
      className={`${chipBase} cursor-help opacity-55 grayscale focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]`}
    >
      {kind === 'rt' ? <RtFreshTomatoIcon /> : <MetascoreBox score={null} />}
      <span className="font-mono-num text-[var(--text-muted)]">—</span>
    </span>
  );
}
