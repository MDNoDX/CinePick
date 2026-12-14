import type { MovieSummary, Rating, RatingProviderId } from '../../src/types/movie.ts';

/**
 * Shared rankings are public pages built from client-supplied movie snapshots. Before storing
 * them we keep only fields we can vouch for: known rating providers with in-range values,
 * provider links on their own domains, and artwork from known image hosts.
 */

const RATING_RULES: Record<string, { max: number; hosts: string[] }> = {
  imdb_omdb: { max: 10, hosts: ['imdb.com'] },
  tmdb: { max: 10, hosts: ['themoviedb.org'] },
  rotten_tomatoes_critics: { max: 100, hosts: ['rottentomatoes.com'] },
  rotten_tomatoes_audience: { max: 100, hosts: ['rottentomatoes.com'] },
  metacritic_omdb: { max: 100, hosts: ['metacritic.com'] },
  metacritic_user: { max: 10, hosts: ['metacritic.com'] },
};

const IMAGE_HOSTS = ['image.tmdb.org', 'images.metahub.space', 'm.media-amazon.com', 'upload.wikimedia.org'];
const TMDB_PATH = /^\/[A-Za-z0-9_-]{4,64}\.(?:jpg|jpeg|png|webp)$/;

const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

function hostAllowed(raw: unknown, hosts: string[]): string | null {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return null;
    return hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`)) ? u.toString() : null;
  } catch {
    return null;
  }
}

export function sanitizeImagePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (TMDB_PATH.test(raw)) return raw;
  return hostAllowed(raw, IMAGE_HOSTS);
}

const finiteOrNull = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null;

export function sanitizeRatings(list: unknown): Rating[] {
  if (!Array.isArray(list)) return [];
  const out: Rating[] = [];
  const seen = new Set<string>();
  for (const raw of list.slice(0, 12)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const id = typeof r.providerId === 'string' ? r.providerId : '';
    const rule = RATING_RULES[id];
    if (!rule || seen.has(id)) continue;
    const value = finiteOrNull(r.value, 0, rule.max);
    if (value === null) continue;
    seen.add(id);
    const breakdown = r.breakdown && typeof r.breakdown === 'object' ? (r.breakdown as Record<string, unknown>) : null;
    const reviewCount = breakdown ? finiteOrNull(breakdown.reviewCount, 0, 1e7) : null;
    out.push({
      provider: clip(r.provider, 40),
      providerId: id as RatingProviderId,
      value,
      displayValue: rule.max === 100 ? `${Math.round(value)}${id.startsWith('rotten') ? '%' : ''}` : value.toFixed(1),
      scale: rule.max === 100 ? '100' : '10',
      voteCount: finiteOrNull(r.voteCount, 0, 1e8),
      sourceUrl: hostAllowed(r.sourceUrl, rule.hosts),
      updatedAt: clip(r.updatedAt, 40) || new Date().toISOString(),
      isAvailable: true,
      attributionNote: clip(r.attributionNote, 120) || undefined,
      // "Certified Fresh" is never accepted from a client snapshot.
      breakdown: reviewCount !== null ? { reviewCount } : undefined,
    });
  }
  return out;
}

/** Returns a copy of a client snapshot with only checked, size-limited fields. */
export function sanitizeSharedMovie(m: MovieSummary): MovieSummary {
  return {
    ...m,
    id: clip(m.id, 160),
    imdbId: typeof m.imdbId === 'string' && /^tt\d{5,10}$/.test(m.imdbId) ? m.imdbId : null,
    wikidataId: typeof m.wikidataId === 'string' && /^Q\d{1,12}$/.test(m.wikidataId) ? m.wikidataId : null,
    title: clip(m.title, 200),
    originalTitle: clip(m.originalTitle, 200),
    overview: clip(m.overview, 1200),
    releaseDate: m.releaseDate ? clip(m.releaseDate, 10) : null,
    genres: (m.genres || []).slice(0, 8).map((g) => ({ id: g.id, name: clip(g.name, 40) })),
    posterPath: sanitizeImagePath(m.posterPath),
    backdropPath: sanitizeImagePath(m.backdropPath),
    originalLanguage: clip(m.originalLanguage, 8),
    ratings: sanitizeRatings(m.ratings),
    awards: m.awards ? clip(m.awards, 300) : null,
    directorName: m.directorName ? clip(m.directorName, 120) : null,
    castNames: (m.castNames || []).slice(0, 8).map((c) => clip(c, 80)),
    reviewSentiment: null,
  };
}
