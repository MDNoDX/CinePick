import { InfoTip } from '../common/InfoTip';
import React, { useState } from 'react';
import { Check, Info, Plus, Star } from 'lucide-react';
import type {
  BoxOfficeResearchMode,
  DiscoverFilters,
  MovieList,
  MovieSummary,
  MovieUserState,
  StudioChartSection,
} from '../../types/movie';
import {
  formatMoneyCompact,
  formatRuntimeEn,
  getMetacriticRating,
  getMetacriticUserRating,
  getPrimaryRating,
  getRottenTomatoesAudienceRating,
  getRottenTomatoesRating,
} from '../../lib/assets';
import { type AppLanguage, boxOfficeHelp, COPY, getGenreLineLocalized } from '../../lib/i18n';
import {
  ImdbBadge,
  ImdbLogoIcon,
  MetascoreBox,
  RtFreshTomatoIcon,
  RtRottenSplatIcon,
  MetascoreBadge,
  PopcornmeterBadge,
  RottenTomatoesCriticsBadge,
} from '../common/StudioRatingBadges';
import { ImdbRatingModal } from '../common/ImdbRatingModal';
import { MovieArtwork } from './MovieArtwork';

interface MovieChartRowProps {
  movie: MovieSummary;
  rank: number;
  chartCategory: DiscoverFilters['category'];
  boxOfficeMode?: BoxOfficeResearchMode;
  /** Active rating-studio section; switches the row to that section's primary metric. */
  studioSection?: StudioChartSection;
  lang: AppLanguage;
  lists: MovieList[];
  userState: MovieUserState | null;
  userRating: number | null;
  isSelected: boolean;
  onAdd: (movie: MovieSummary, targetListId?: string) => void;
  onRemove: (movieId: string, listId?: string) => void;
  onTogglePlanned?: (movie: MovieSummary) => void;
  onOpenDetails: (movieId: string) => void;
  onRateDecimal: (movie: MovieSummary, rating: number | null) => void;
}

export function MovieChartRow({
  movie,
  rank,
  chartCategory,
  boxOfficeMode = 'worldwide',
  studioSection,
  lang,
  userState,
  userRating,
  isSelected,
  onAdd,
  onRemove,
  onTogglePlanned,
  onOpenDetails,
  onRateDecimal,
}: MovieChartRowProps) {
  const t = COPY[lang];
  const [ratingModalOpen, setRatingModalOpen] = useState(false);

  const effectiveRating = userState?.personalRating ?? userRating;
  const isPlanned = isSelected;

  const imdb = getPrimaryRating(movie);
  const rtCritics = getRottenTomatoesRating(movie);
  const rtAudience = getRottenTomatoesAudienceRating(movie);
  const metascore = getMetacriticRating(movie);
  const metaUser = getMetacriticUserRating(movie);

  const handleRibbonToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onTogglePlanned) {
      onTogglePlanned(movie);
      return;
    }
    if (isSelected && onRemove) {
      onRemove(movie.id);
    } else {
      onAdd(movie);
    }
  };

  const rankColorClass =
    rank === 1
      ? 'border-[#F5C518] bg-[#F5C518]/15 text-[#F5C518]'
      : rank === 2
      ? 'border-slate-300 bg-slate-300/15 text-slate-200'
      : rank === 3
      ? 'border-amber-600 bg-amber-600/15 text-amber-400'
      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]';

  const boBreakdown = movie.boxOfficeBreakdown ?? null;

  const budgetValue = boBreakdown?.budgetAmount ?? movie.budgetAmount ?? null;
  const budgetDisplay =
    typeof budgetValue === 'number' && budgetValue > 0
      ? formatMoneyCompact(budgetValue, lang)
      : movie.budgetUndisclosed || boBreakdown?.budgetUndisclosed
      ? t.common.undisclosed
      : null;

  const worldwideValue = boBreakdown?.worldwideAmount ?? movie.boxOfficeAmount ?? null;
  const worldwideDisplay =
    typeof worldwideValue === 'number' && worldwideValue > 0
      ? formatMoneyCompact(worldwideValue, lang)
      : null;

  const domesticValue = boBreakdown?.domesticAmount ?? null;
  const domesticDisplay =
    typeof domesticValue === 'number' && domesticValue > 0
      ? formatMoneyCompact(domesticValue, lang)
      : null;

  const openingValue = boBreakdown?.openingWeekendAmount ?? null;
  const openingDisplay =
    typeof openingValue === 'number' && openingValue > 0
      ? formatMoneyCompact(openingValue, lang)
      : null;

  const inflationUsd = boBreakdown?.inflationAdjustedDomestic?.adjustedAmount ?? null;
  const inflationDisplay =
    typeof inflationUsd === 'number' && inflationUsd > 0
      ? formatMoneyCompact(inflationUsd, lang)
      : null;

  const help = boxOfficeHelp(lang);
  const multipleDisplay =
    typeof boBreakdown?.grossToBudgetMultiple === 'number' && boBreakdown.grossToBudgetMultiple > 0
      ? `${boBreakdown.grossToBudgetMultiple.toFixed(2)}x`
      : null;

  return (
    <>
      <div className="cp-surface group relative flex flex-col gap-3 rounded-xl p-3.5 sm:flex-row sm:items-center sm:justify-between transition-all hover:border-[var(--border-strong)]">
        {/* Left Side: Rank + Poster Thumbnail + Film Details */}
        <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
          {/* Rank Badge */}
          <div
            className={`font-mono-num flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg border text-xs sm:text-sm font-black shadow-xs ${rankColorClass}`}
          >
            #{rank}
          </div>

          {/* Poster with Ribbon */}
          <div className="relative h-16 w-12 sm:h-20 sm:w-14 shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)]">
            <button
              type="button"
              onClick={() => onOpenDetails(movie.id)}
              className="block h-full w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              aria-label={movie.title}
            >
              <MovieArtwork
                src={movie.posterPath || movie.backdropPath}
                imdbId={movie.imdbId}
                alt={movie.title}
                variant="poster"
                compact={true}
                className="h-full w-full object-cover"
              />
            </button>

            {/* Corner Ribbon */}
            <button
              type="button"
              onClick={handleRibbonToggle}
              title={isPlanned ? t.common.removeFromPlannedTitle : t.common.addToPlannedTitle}
              className="absolute left-0 top-0 z-10 flex h-7 w-6 items-start justify-center pt-0.5 transition-transform hover:scale-110"
            >
              <svg viewBox="0 0 28 36" aria-hidden="true" className="absolute inset-0 h-full w-full">
                <path
                  d="M0 0 H28 V35 L14 27 L0 35 Z"
                  fill={isPlanned ? 'var(--accent)' : 'rgba(14, 15, 20, 0.88)'}
                  stroke="rgba(255,255,255,0.2)"
                  strokeWidth="1"
                />
              </svg>
              {isPlanned ? (
                <Check className="relative z-10 h-3 w-3 stroke-[3] text-[var(--accent-ink)]" />
              ) : (
                <Plus className="relative z-10 h-3 w-3 stroke-[2.5] text-white" />
              )}
            </button>
          </div>

          {/* Film Metadata & Dynamic Ratings */}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenDetails(movie.id)}
                className="truncate text-left font-display text-sm sm:text-base font-bold text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors"
              >
                {movie.title}
              </button>
              {movie.releaseYear && (
                <span className="font-mono-num text-xs text-[var(--text-muted)]">
                  ({movie.releaseYear})
                </span>
              )}
              {movie.runtime && (
                <span className="font-mono-num text-xs text-[var(--text-muted)]">
                  · {formatRuntimeEn(movie.runtime)}
                </span>
              )}
              {movie.genres.length > 0 && (
                <span className="hidden md:inline text-xs text-[var(--text-muted)]">
                  · {getGenreLineLocalized(movie.genres, lang, 2)}
                </span>
              )}
            </div>

            {/* Provider-specific details depending on chartCategory */}
            {studioSection ? (
              <StudioMetrics movie={movie} section={studioSection} lang={lang} />
            ) : chartCategory === 'metascore_top_100' ? (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {metascore?.value != null && (
                  <MetascoreBadge
                    score={metascore.value}
                    userScore={metaUser?.value}
                    reviewCount={metascore.breakdown?.reviewCount}
                  />
                )}
                {metascore?.breakdown?.sentiment && (
                  <span className="text-xs font-medium text-emerald-400">
                    {metascore.breakdown.sentiment}
                  </span>
                )}
                {imdb?.value != null && <ImdbBadge source={imdb.providerId} score={imdb.value} voteCount={imdb.voteCount} lang={lang} />}
                {rtCritics?.value != null && (
                  <RottenTomatoesCriticsBadge score={rtCritics.value} isCertified={Boolean(rtCritics.breakdown?.certified)} />
                )}
              </div>
            ) : chartCategory === 'rotten_tomatoes' ? (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {rtCritics?.value != null && (
                  <RottenTomatoesCriticsBadge
                    score={rtCritics.value}
                    isCertified={Boolean(rtCritics.breakdown?.certified)}
                    reviewCount={rtCritics.breakdown?.reviewCount}
                  />
                )}
                {rtAudience?.value != null && (
                  <PopcornmeterBadge score={rtAudience.value} reviewCount={rtAudience.voteCount} />
                )}
                {imdb?.value != null && <ImdbBadge source={imdb.providerId} score={imdb.value} voteCount={imdb.voteCount} lang={lang} />}
                {metascore?.value != null && <MetascoreBadge score={metascore.value} userScore={metaUser?.value} />}
              </div>
            ) : chartCategory === 'box_office_top_100' ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                {boxOfficeMode === 'domestic' && domesticDisplay ? (
                  <InfoTip tip={help.domestic} className="font-mono-num text-xs font-bold text-emerald-400">
                    {lang === 'uz' ? 'AQSh ichki:' : 'US Domestic:'} {domesticDisplay}
                  </InfoTip>
                ) : boxOfficeMode === 'inflation' && inflationDisplay ? (
                  <InfoTip tip={help.inflation} className="font-mono-num text-xs font-bold text-emerald-400">
                    {lang === 'uz'
                      ? `AQSh (2025 inflyatsiya): ${inflationDisplay}`
                      : `US Adj. (2025): ${inflationDisplay}`}
                  </InfoTip>
                ) : boxOfficeMode === 'budget' && budgetDisplay ? (
                  <InfoTip tip={help.budget} className="font-mono-num text-xs font-bold text-emerald-400">
                    {lang === 'uz' ? 'Byudjet:' : 'Budget:'} {budgetDisplay}
                  </InfoTip>
                ) : boxOfficeMode === 'opening' && openingDisplay ? (
                  <InfoTip tip={help.opening} className="font-mono-num text-xs font-bold text-emerald-400">
                    {lang === 'uz' ? 'Ilk hafta:' : 'Opening:'} {openingDisplay}
                  </InfoTip>
                ) : boxOfficeMode === 'multiple' && multipleDisplay ? (
                  <InfoTip tip={help.multiple(multipleDisplay)} className="font-mono-num text-xs font-bold text-emerald-400">
                    {lang === 'uz' ? 'Nisbat:' : 'Multiple:'} {multipleDisplay}
                  </InfoTip>
                ) : worldwideDisplay ? (
                  <InfoTip tip={help.worldwide} className="font-mono-num text-xs font-bold text-emerald-400">
                    {lang === 'uz' ? 'Kassa:' : 'Box Office:'} {worldwideDisplay}
                  </InfoTip>
                ) : null}

                {boxOfficeMode !== 'worldwide' && worldwideDisplay && (
                  <InfoTip tip={help.worldwide} className="font-mono-num text-xs text-[var(--text-secondary)]">
                    {lang === 'uz' ? 'Jahon:' : 'Worldwide:'} {worldwideDisplay}
                  </InfoTip>
                )}
                {boxOfficeMode === 'inflation' && domesticDisplay && (
                  <InfoTip tip={help.nominal} className="font-mono-num text-xs text-[var(--text-muted)]">
                    {lang === 'uz' ? 'Nominal AQSh:' : 'Nominal US:'} {domesticDisplay}
                  </InfoTip>
                )}
                {boxOfficeMode !== 'budget' && budgetDisplay && (
                  <InfoTip tip={help.budget} className="font-mono-num text-xs font-semibold text-[var(--text-primary)]">
                    {lang === 'uz' ? 'Byudjet:' : 'Budget:'} {budgetDisplay}
                  </InfoTip>
                )}
                {boxOfficeMode !== 'multiple' && multipleDisplay && (
                  <InfoTip tip={help.multiple(multipleDisplay)} className="font-mono-num text-xs text-[var(--accent)]">
                    {multipleDisplay}
                  </InfoTip>
                )}
                <div className="flex w-full flex-wrap items-center gap-1.5">
                  {imdb?.value != null && <ImdbBadge source={imdb.providerId} score={imdb.value} voteCount={imdb.voteCount} lang={lang} />}
                  {rtCritics?.value != null && (
                    <RottenTomatoesCriticsBadge score={rtCritics.value} isCertified={Boolean(rtCritics.breakdown?.certified)} lang={lang} />
                  )}
                  {metascore?.value != null && <MetascoreBadge score={metascore.value} lang={lang} />}
                </div>
              </div>
            ) : (
              /* IMDb / Top Rated: Show all authentic badges */
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {imdb?.value != null && <ImdbBadge source={imdb.providerId} score={imdb.value} voteCount={imdb.voteCount} lang={lang} />}
                {rtCritics?.value != null && (
                  <RottenTomatoesCriticsBadge
                    score={rtCritics.value}
                    isCertified={Boolean(rtCritics.breakdown?.certified)}
                    reviewCount={rtCritics.breakdown?.reviewCount}
                    lang={lang}
                  />
                )}
                {rtAudience?.value != null && <PopcornmeterBadge score={rtAudience.value} lang={lang} />}
                {metascore?.value != null && (
                  <MetascoreBadge
                    score={metascore.value}
                    userScore={metaUser?.value}
                    reviewCount={metascore.breakdown?.reviewCount}
                    lang={lang}
                  />
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Side: Interactive Rate, Watchlist, Details Buttons */}
        <div className="flex items-center gap-2 shrink-0 justify-end pt-2 sm:pt-0 border-t border-[var(--border-subtle)] sm:border-t-0">
          <button
            type="button"
            onClick={() => setRatingModalOpen(true)}
            aria-label={
              typeof effectiveRating === 'number'
                ? `${movie.title} — ${effectiveRating.toFixed(1)} / 10`
                : `${movie.title} — ${t.common.rateCta}`
            }
            title={t.common.rateCta}
            className={`font-mono-num inline-flex min-h-[44px] min-w-[44px] justify-center sm:min-h-[34px] sm:min-w-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
              typeof effectiveRating === 'number'
                ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Star
              className={`h-4 w-4 ${
                typeof effectiveRating === 'number' ? 'fill-[var(--accent)] text-[var(--accent)]' : 'text-[var(--accent)]'
              }`}
            />
            {typeof effectiveRating === 'number' && <span>{effectiveRating.toFixed(1)}/10</span>}
          </button>

          <button
            type="button"
            onClick={handleRibbonToggle}
            className={`inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
              isPlanned
                ? 'border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'cp-accent-btn'
            }`}
          >
            {isPlanned ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            <span className="hidden md:inline">{isPlanned ? t.common.added : t.common.add}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenDetails(movie.id)}
            className="inline-flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            aria-label={t.common.moreInfo}
          >
            <Info className="h-4 w-4" />
          </button>
        </div>
      </div>

      {ratingModalOpen && (
        <ImdbRatingModal
          open={ratingModalOpen}
          title={movie.title}
          releaseYear={movie.releaseYear}
          initialRating={effectiveRating}
          lang={lang}
          onClose={() => setRatingModalOpen(false)}
          onCommit={(score) => onRateDecimal(movie, score)}
        />
      )}
    </>
  );
}


function formatCount(n: number, lang: AppLanguage): string {
  return new Intl.NumberFormat(lang === 'uz' ? 'uz-UZ' : 'en-US', {
    notation: n >= 10_000 ? 'compact' : 'standard',
    maximumFractionDigits: 1,
  }).format(n);
}

function formatAsOf(iso: string, lang: AppLanguage): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 7);
  return d.toLocaleDateString(lang === 'uz' ? 'uz-UZ' : 'en-US', { year: 'numeric', month: 'short' });
}

/** Primary metric first, in the units of the selected section; secondary scores after it. */
function StudioMetrics({
  movie,
  section,
  lang,
}: {
  movie: MovieSummary;
  section: StudioChartSection;
  lang: AppLanguage;
}) {
  const t = COPY[lang].search.studio;
  const imdb = movie.ratings.find((r) => r.providerId === 'imdb_omdb' && r.isAvailable) ?? null;
  const rt = movie.ratings.find((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable) ?? null;
  const mc = movie.ratings.find((r) => r.providerId === 'metacritic_omdb' && r.isAvailable) ?? null;
  const strong = 'font-mono-num text-sm font-bold text-[var(--text-primary)]';
  const soft = 'font-mono-num text-xs text-[var(--text-secondary)]';
  const chip = 'font-mono-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-xs text-[var(--text-secondary)]';

  const imdbVotes =
    imdb?.voteCount != null ? (
      <span className={section === 'imdb_most_votes' ? strong : soft} title={imdb.voteCount.toLocaleString('en-US')}>
        {formatCount(imdb.voteCount, lang)} {t.votes}
      </span>
    ) : null;
  const imdbScore =
    imdb?.value != null ? (
      <span className={`inline-flex items-center gap-1.5 ${section === 'imdb_top_rated' ? strong : soft}`}>
        <ImdbLogoIcon />
        <span className="sr-only">IMDb</span>
        {imdb.value.toFixed(1)}
      </span>
    ) : null;

  if (section === 'imdb_top_rated' || section === 'imdb_most_votes') {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
        {section === 'imdb_top_rated' ? (
          <>
            {imdbScore}
            {imdbVotes}
          </>
        ) : (
          <>
            {imdbVotes}
            {imdbScore}
          </>
        )}
      </div>
    );
  }

  const primary = section.startsWith('rt_') ? rt : mc;
  const reviewCount = primary?.breakdown?.reviewCount ?? null;
  const byCount = section === 'rt_most_reviewed' || section === 'mc_most_reviews';
  const isRt = section.startsWith('rt_');
  const scoreText =
    primary?.value == null ? null : (
      <span className="inline-flex items-center gap-1.5" title={isRt ? `${t.tomatometer} ${Math.round(primary.value)}%` : `Metascore ${Math.round(primary.value)}`}>
        {isRt ? (
          primary.value >= 60 ? <RtFreshTomatoIcon /> : <RtRottenSplatIcon />
        ) : (
          <MetascoreBox score={primary.value} />
        )}
        {isRt ? `${Math.round(primary.value)}%` : null}
        <span className="sr-only">{isRt ? t.tomatometer : 'Metascore'}</span>
      </span>
    );
  const countText = reviewCount != null ? `${reviewCount.toLocaleString('en-US')} ${t.criticReviews}` : null;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
      {byCount ? (
        <>
          {countText && <span className={strong}>{countText}</span>}
          {scoreText && <span className={soft}>{scoreText}</span>}
        </>
      ) : (
        <>
          {scoreText && <span className={strong}>{scoreText}</span>}
          {countText && <span className={soft}>{countText}</span>}
        </>
      )}
      {primary?.updatedAt && (
        <span className="text-xs text-[var(--text-muted)]">
          {t.asOf} {formatAsOf(primary.updatedAt, lang)}
        </span>
      )}
      {imdb?.value != null && (
        <span className={`inline-flex items-center gap-1.5 ${chip}`}>
          <ImdbLogoIcon className="h-3.5 w-[31px]" />
          <span className="sr-only">IMDb</span>
          {imdb.value.toFixed(1)}
          {imdb.voteCount != null ? ` · ${formatCount(imdb.voteCount, lang)}` : ''}
        </span>
      )}
    </div>
  );
}
