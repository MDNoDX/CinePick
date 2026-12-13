import type { Rating } from '../../src/types/movie.ts';
import { fetchJsonWithRetry, maskSecret, sanitizeErrorMessage } from '../lib/http.ts';
import { movieCache } from '../lib/cache.ts';

interface LicensedRtResponse {
  criticsScore?: number | null;
  audienceScore?: number | null;
  url?: string | null;
}

const rtState = {
  lastSuccessAt: null as string | null,
  lastError: null as string | null,
  recentFailures: 0,
};

export function isRottenTomatoesConfigured(): boolean {
  return Boolean(process.env.ROTTEN_TOMATOES_API_KEY?.trim() && process.env.ROTTEN_TOMATOES_API_URL?.trim());
}

export function getRottenTomatoesHealth() {
  const configured = isRottenTomatoesConfigured();
  return {
    id: 'rotten_tomatoes' as const,
    name: 'Rotten Tomatoes (Licensed API + OMDb)',
    configured,
    operational: configured && rtState.recentFailures < 3,
    mode: configured ? 'Licensed RT API connected' : 'Critics via OMDb/Wikidata; Audience requires licensed feed',
    maskedKey: maskSecret(process.env.ROTTEN_TOMATOES_API_KEY),
    lastSuccessAt: rtState.lastSuccessAt,
    lastError: rtState.lastError,
    recentFailures: rtState.recentFailures,
    note: configured
      ? 'Official licensed Rotten Tomatoes feed active.'
      : 'Never fabricated or scraped; Tomatometer comes from OMDb/Wikidata when available.',
  };
}

export async function fetchRottenTomatoesRatings(imdbId: string | null): Promise<Rating[]> {
  const now = new Date().toISOString();
  const unavailable: Rating[] = [
    {
      provider: 'Rotten Tomatoes Critics',
      providerId: 'rotten_tomatoes_critics',
      value: null,
      displayValue: 'Unavailable',
      scale: '100%',
      voteCount: null,
      sourceUrl: null,
      updatedAt: now,
      isAvailable: false,
      attributionNote: 'Licensed Rotten Tomatoes feed not configured',
    },
    {
      provider: 'Rotten Tomatoes Audience',
      providerId: 'rotten_tomatoes_audience',
      value: null,
      displayValue: 'Unavailable',
      scale: '100%',
      voteCount: null,
      sourceUrl: null,
      updatedAt: now,
      isAvailable: false,
      attributionNote: 'Requires licensed Rotten Tomatoes feed',
    },
  ];

  if (!isRottenTomatoesConfigured() || !imdbId) {
    return unavailable;
  }

  const baseUrl = process.env.ROTTEN_TOMATOES_API_URL!.trim().replace(/\/$/, '');
  const apiKey = process.env.ROTTEN_TOMATOES_API_KEY!.trim();

  try {
    const { value } = await movieCache.getOrLoad<LicensedRtResponse>(
      `rt:licensed:${imdbId}`,
      1000 * 60 * 60 * 12,
      async () => {
        const res = await fetchJsonWithRetry<LicensedRtResponse>(
          'Rotten Tomatoes',
          `${baseUrl}/movies?imdbId=${encodeURIComponent(imdbId)}`,
          {
            headers: {
              Authorization: `Bearer ${apiKey}`,
              Accept: 'application/json',
            },
          }
        );
        rtState.lastSuccessAt = new Date().toISOString();
        rtState.lastError = null;
        rtState.recentFailures = 0;
        return res;
      }
    );

    return [
      {
        provider: 'Rotten Tomatoes Critics',
        providerId: 'rotten_tomatoes_critics',
        value: typeof value.criticsScore === 'number' ? value.criticsScore : null,
        displayValue: typeof value.criticsScore === 'number' ? `${value.criticsScore}%` : 'Unavailable',
        scale: '100%',
        voteCount: null,
        sourceUrl: value.url ?? null,
        updatedAt: now,
        isAvailable: typeof value.criticsScore === 'number',
        attributionNote: 'Rotten Tomatoes Critics (Licensed API)',
      },
      {
        provider: 'Rotten Tomatoes Audience',
        providerId: 'rotten_tomatoes_audience',
        value: typeof value.audienceScore === 'number' ? value.audienceScore : null,
        displayValue: typeof value.audienceScore === 'number' ? `${value.audienceScore}%` : 'Unavailable',
        scale: '100%',
        voteCount: null,
        sourceUrl: value.url ?? null,
        updatedAt: now,
        isAvailable: typeof value.audienceScore === 'number',
        attributionNote: 'Rotten Tomatoes Audience (Licensed API)',
      },
    ];
  } catch (err) {
    rtState.lastError = sanitizeErrorMessage(err);
    rtState.recentFailures += 1;
    return unavailable;
  }
}
