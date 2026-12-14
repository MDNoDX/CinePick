import type { FinancialMetric, Rating } from '../../src/types/movie.ts';
import { omdbCircuitBreaker } from '../lib/circuitBreaker.ts';
import { fetchJsonWithRetry, maskSecret, sanitizeErrorMessage } from '../lib/http.ts';
import { cachedProviderLoad } from '../lib/persistentCache.ts';

interface OmdbMovieResponse {
  Response: 'True' | 'False';
  Error?: string;
  imdbRating?: string;
  imdbVotes?: string;
  Metascore?: string;
  Awards?: string;
  BoxOffice?: string;
  Ratings?: Array<{ Source: string; Value: string }>;
  imdbID?: string;
}

export interface OmdbSupplementalData {
  ratings: Rating[];
  awards: string | null;
  revenueInfo: FinancialMetric | null;
}

const omdbState = {
  lastSuccessAt: null as string | null,
  lastError: null as string | null,
  recentFailures: 0,
  dailyLimitReached: false,
  dailyLimitDate: '' as string,
};

export function isOmdbConfigured(): boolean {
  return Boolean(process.env.OMDB_API_KEY?.trim());
}

export function getOmdbHealth() {
  const configured = isOmdbConfigured();
  const today = new Date().toISOString().slice(0, 10);
  const limitHit = omdbState.dailyLimitReached && omdbState.dailyLimitDate === today;
  const breaker = omdbCircuitBreaker.snapshot();

  return {
    id: 'omdb' as const,
    name: 'OMDb API (IMDb, Tomatometer, Metascore, Box Office)',
    configured,
    operational: configured && !limitHit && !breaker.open && omdbState.recentFailures < 5,
    mode: !configured
      ? 'Not configured'
      : limitHit
      ? 'Daily limit reached'
      : breaker.open
      ? 'Cooldown active'
      : 'Active (IMDb ID)',
    maskedKey: maskSecret(process.env.OMDB_API_KEY),
    lastSuccessAt: omdbState.lastSuccessAt,
    lastError: omdbState.lastError,
    recentFailures: omdbState.recentFailures,
    note: configured
      ? 'Fetches verified IMDb ratings, Rotten Tomatoes critics Tomatometer, Metascore, Awards, and Box Office.'
      : 'Add OMDB_API_KEY in Secrets to enable OMDb scores & Box Office.',
  };
}

function parseVoteCount(raw?: string): number | null {
  if (!raw || raw === 'N/A') return null;
  const cleaned = Number(raw.replace(/,/g, ''));
  return Number.isFinite(cleaned) ? cleaned : null;
}

function parseUsdBoxOffice(raw?: string): number | null {
  if (!raw || raw === 'N/A') return null;
  const numeric = Number(raw.replace(/[^0-9.]/g, ''));
  return Number.isFinite(numeric) && numeric > 0 ? Math.round(numeric) : null;
}

function parsePercentRating(raw?: string): number | null {
  if (!raw || raw === 'N/A') return null;
  const match = raw.match(/(\d+(?:\.\d+)?)\s*%/);
  if (!match) return null;
  const n = Math.round(Number(match[1]));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

export async function fetchOmdbSupplemental(imdbId: string | null): Promise<OmdbSupplementalData> {
  const now = new Date().toISOString();
  const emptyRatings: Rating[] = [
    {
      provider: 'IMDb',
      providerId: 'imdb_omdb',
      value: null,
      displayValue: 'Unavailable',
      scale: '10',
      voteCount: null,
      sourceUrl: imdbId ? `https://www.imdb.com/title/${imdbId}/` : null,
      updatedAt: now,
      isAvailable: false,
      attributionNote: isOmdbConfigured() ? 'Not found in OMDb' : 'OMDB_API_KEY not configured',
    },
    {
      provider: 'Metascore',
      providerId: 'metacritic_omdb',
      value: null,
      displayValue: 'Unavailable',
      scale: '100',
      voteCount: null,
      sourceUrl: null,
      updatedAt: now,
      isAvailable: false,
      attributionNote: isOmdbConfigured() ? 'Metascore unavailable' : 'OMDB_API_KEY not configured',
    },
  ];

  if (!isOmdbConfigured() || !imdbId) {
    return { ratings: emptyRatings, awards: null, revenueInfo: null };
  }

  const today = now.slice(0, 10);
  if ((omdbState.dailyLimitReached && omdbState.dailyLimitDate === today) || !omdbCircuitBreaker.canAttempt()) {
    return { ratings: emptyRatings, awards: null, revenueInfo: null };
  }

  const apiKey = process.env.OMDB_API_KEY!.trim();

  try {
    const value = await cachedProviderLoad<OmdbMovieResponse>({
      provider: 'omdb',
      entityId: imdbId,
      dataType: 'ratings',
      isValid: (d) => d.Response !== 'False',
      loader: async () => {
        const url = `https://www.omdbapi.com/?i=${encodeURIComponent(imdbId)}&apikey=${encodeURIComponent(apiKey)}`;
        const data = await fetchJsonWithRetry<OmdbMovieResponse>('OMDb', url, {}, { timeoutMs: 7000, retries: 1 });
        if (data.Response === 'False') {
          if (data.Error && /limit/i.test(data.Error)) {
            omdbState.dailyLimitReached = true;
            omdbState.dailyLimitDate = today;
          }
          throw new Error(data.Error || 'OMDb title not found');
        }
        omdbCircuitBreaker.recordSuccess();
        omdbState.lastSuccessAt = new Date().toISOString();
        omdbState.lastError = null;
        omdbState.recentFailures = 0;
        return data;
      },
    });

    const imdbNum = value.imdbRating && value.imdbRating !== 'N/A' ? Number(value.imdbRating) : null;
    const metascoreNum = value.Metascore && value.Metascore !== 'N/A' ? Number(value.Metascore) : null;
    const rtEntry = (value.Ratings || []).find((r) => /Rotten Tomatoes/i.test(r.Source));
    const rtPct = parsePercentRating(rtEntry?.Value);

    const ratings: Rating[] = [
      {
        provider: 'IMDb',
        providerId: 'imdb_omdb',
        value: imdbNum !== null && Number.isFinite(imdbNum) ? imdbNum : null,
        displayValue: imdbNum !== null && Number.isFinite(imdbNum) ? `${imdbNum.toFixed(1)}/10` : 'Unavailable',
        scale: '10',
        voteCount: parseVoteCount(value.imdbVotes),
        sourceUrl: `https://www.imdb.com/title/${imdbId}/`,
        updatedAt: now,
        isAvailable: imdbNum !== null && Number.isFinite(imdbNum),
        attributionNote: 'Source: OMDb API (IMDb)',
      },
      {
        provider: 'Metascore',
        providerId: 'metacritic_omdb',
        value: metascoreNum !== null && Number.isFinite(metascoreNum) ? metascoreNum : null,
        displayValue: metascoreNum !== null && Number.isFinite(metascoreNum) ? `${metascoreNum}/100` : 'Unavailable',
        scale: '100',
        voteCount: null,
        sourceUrl: null,
        updatedAt: now,
        isAvailable: metascoreNum !== null && Number.isFinite(metascoreNum),
        attributionNote: 'Source: OMDb API (Metacritic)',
      },
    ];

    if (rtPct !== null) {
      ratings.push({
        provider: 'Rotten Tomatoes Critics',
        providerId: 'rotten_tomatoes_critics',
        value: rtPct,
        displayValue: `${rtPct}%`,
        scale: '100%',
        voteCount: null,
        sourceUrl: null,
        updatedAt: now,
        isAvailable: true,
        attributionNote: 'Tomatometer via OMDb API',
      });
    }

    const boxAmount = parseUsdBoxOffice(value.BoxOffice);
    const revenueInfo: FinancialMetric | null =
      boxAmount !== null
        ? {
            amount: boxAmount,
            currency: 'USD',
            formatted: `$${boxAmount.toLocaleString('en-US')}`,
            source: 'OMDb API (Box Office)',
            updatedAt: now,
          }
        : null;

    const awards = value.Awards && value.Awards !== 'N/A' ? value.Awards : null;
    return { ratings, awards, revenueInfo };
  } catch (err) {
    omdbCircuitBreaker.recordFailure(err);
    omdbState.lastError = sanitizeErrorMessage(err);
    omdbState.recentFailures += 1;
    return { ratings: emptyRatings, awards: null, revenueInfo: null };
  }
}
