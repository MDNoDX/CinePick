import type { MovieSummary, Rating } from '../types/movie';

export const CINEMA_ASSETS = {
  fallbackBackdrop: '/src/assets/images/fallback_backdrop_noir_1796662743964.jpg',
  fallbackPoster: '/src/assets/images/fallback_poster_cinema_1796662744128.jpg',
  discoverySpotlight: '/src/assets/images/discovery_spotlight_frame_1796662744084.jpg',
  curatorLounge: '/src/assets/images/curator_lounge_mood_1796662745652.jpg',
} as const;

export type TmdbWidth = 185 | 342 | 500 | 780 | 1280 | 'original';

export function getTmdbSizedUrl(
  url: string | null | undefined,
  width: TmdbWidth
): string | null {
  if (!url) return null;
  const match = url.match(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:w\d+|original)(\/.+)$/i);
  if (!match) return url;
  const seg = width === 'original' ? 'original' : `w${width}`;
  return `${match[1]}${seg}${match[2]}`;
}

export function buildTmdbSrcSet(
  url: string | null | undefined,
  widths: Array<185 | 342 | 500 | 780 | 1280> = [342, 500, 780]
): string | undefined {
  if (!url || !/^https:\/\/image\.tmdb\.org\/t\/p\//i.test(url)) return undefined;
  return widths
    .map((w) => `${getTmdbSizedUrl(url, w)} ${w}w`)
    .join(', ');
}

export function formatRuntimeEn(minutes: number | null | undefined): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    return 'Runtime N/A';
  }
  const normalized = minutes > 600 && minutes < 36000 ? Math.round(minutes / 60) : Math.round(minutes);
  if (normalized <= 0 || normalized > 600) return 'Runtime N/A';
  const hrs = Math.floor(normalized / 60);
  const mins = normalized % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export const formatRuntimeUz = formatRuntimeEn;

export function formatMediaTypeUz(
  mediaType?: MovieSummary['mediaType'],
  genres?: MovieSummary['genres']
): string {
  const isAnim =
    mediaType === 'animation' ||
    Boolean(genres?.some((g) => /animat|anime|cartoon/i.test(g.name)));
  if (isAnim) return 'Multfilm';
  if (mediaType === 'series') return 'Serial';
  return 'Film';
}

export function formatMoneyCompact(amount: number | null | undefined, lang: 'en' | 'uz' = 'en'): string {
  if (!amount || amount <= 0) return lang === 'uz' ? "Ma'lumot mavjud emas" : 'Not available';
  if (amount >= 1_000_000_000) {
    return lang === 'uz' ? `$${(amount / 1_000_000_000).toFixed(2)} mlrd` : `$${(amount / 1_000_000_000).toFixed(2)}B`;
  }
  if (amount >= 1_000_000) {
    return lang === 'uz' ? `$${(amount / 1_000_000).toFixed(1)} mln` : `$${(amount / 1_000_000).toFixed(1)}M`;
  }
  return `$${amount.toLocaleString('en-US')}`;
}

export function getPrimaryRating(movie: MovieSummary): Rating | null {
  const imdb = movie.ratings.find((r) => r.providerId === 'imdb_omdb' && r.isAvailable);
  if (imdb) return imdb;
  const tmdb = movie.ratings.find((r) => r.providerId === 'tmdb' && r.isAvailable);
  return tmdb || null;
}

export function getImdbOnlyRating(movie: MovieSummary): Rating | null {
  return movie.ratings.find((r) => r.providerId === 'imdb_omdb' && r.isAvailable) || null;
}

export function getRottenTomatoesRating(movie: MovieSummary): Rating | null {
  const rt = movie.ratings.find((r) => r.providerId === 'rotten_tomatoes_critics' && r.isAvailable);
  return rt || null;
}

export function getRottenTomatoesAudienceRating(movie: MovieSummary): Rating | null {
  const rt = movie.ratings.find((r) => r.providerId === 'rotten_tomatoes_audience' && r.isAvailable);
  return rt || null;
}

export function getMetacriticRating(movie: MovieSummary): Rating | null {
  const mc = movie.ratings.find((r) => r.providerId === 'metacritic_omdb' && r.isAvailable);
  return mc || null;
}

export function getMetacriticUserRating(movie: MovieSummary): Rating | null {
  const mc = movie.ratings.find((r) => r.providerId === 'metacritic_user' && r.isAvailable);
  return mc || null;
}

export function formatVoteCountCompact(
  count: number | null | undefined,
  lang: 'en' | 'uz' = 'en'
): string | null {
  if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) return null;
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1)}M`;
  }
  if (count >= 1_000) {
    return `${Math.round(count / 1_000)}${lang === 'uz' ? 'K' : 'K'}`;
  }
  return String(Math.round(count));
}

export function getGenreLine(movie: MovieSummary, limit = 2): string {
  if (!movie.genres || movie.genres.length === 0) return 'Cinema';
  return movie.genres
    .slice(0, limit)
    .map((g) => g.name)
    .join(' · ');
}

export function formatLanguageLabel(code: string): string {
  const map: Record<string, string> = {
    en: 'EN',
    uz: 'UZ',
    ru: 'RU',
    fr: 'FR',
    de: 'DE',
    ko: 'KO',
    ja: 'JA',
    es: 'ES',
    it: 'IT',
    tr: 'TR',
    hi: 'HI',
  };
  return map[code.toLowerCase()] || code.toUpperCase();
}

export function formatRatingStrip(params: {
  personalRating?: number | null;
  movie: MovieSummary;
  lang: 'en' | 'uz';
}): string[] {
  const parts: string[] = [];
  if (typeof params.personalRating === 'number' && Number.isFinite(params.personalRating)) {
    const label = params.lang === 'uz' ? 'Shaxsiy' : 'Personal';
    parts.push(`${label} ${params.personalRating.toFixed(1)}`);
  }
  const imdb = getPrimaryRating(params.movie);
  if (imdb && imdb.value !== null) {
    const lbl = imdb.providerId === 'tmdb' ? 'TMDB' : 'IMDb';
    parts.push(`${lbl} ${imdb.value.toFixed(1)}`);
  }
  const rt = getRottenTomatoesRating(params.movie);
  if (rt && rt.value !== null) {
    parts.push(`RT ${Math.round(rt.value)}%`);
  }
  const mc = getMetacriticRating(params.movie);
  if (mc && mc.value !== null) {
    parts.push(`M ${Math.round(mc.value)}`);
  }
  return parts;
}

const AUTO_AVATAR_GRADIENTS = [
  'linear-gradient(135deg, #d9821e 0%, #9f4316 55%, #4a1c28 100%)',
  'linear-gradient(135deg, #e29b38 0%, #b45309 52%, #291c3a 100%)',
  'linear-gradient(135deg, #c76238 0%, #8f324c 55%, #24192e 100%)',
  'linear-gradient(135deg, #b87c2a 0%, #5c4b8a 58%, #1e1b2e 100%)',
  'linear-gradient(135deg, #cf7028 0%, #7d4e2d 55%, #232533 100%)',
  'linear-gradient(135deg, #d48935 0%, #9b3d3d 55%, #301a28 100%)',
] as const;

export function getUserInitial(name: string | null | undefined): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return 'C';
  return trimmed.charAt(0).toUpperCase();
}

export function getAutoAvatarStyle(seed: string | null | undefined): {
  backgroundImage: string;
  color: string;
  initial: string;
} {
  const clean = (seed || 'cinepick').trim();
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  const backgroundImage = AUTO_AVATAR_GRADIENTS[hash % AUTO_AVATAR_GRADIENTS.length];
  return {
    backgroundImage,
    color: '#fff9ef',
    initial: getUserInitial(clean),
  };
}
