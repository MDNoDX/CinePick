import { getGeminiModelChain } from '../ai/models.ts';
import { GoogleGenAI } from '@google/genai';
import { createHash } from 'node:crypto';
import type { Movie, MovieSummary, Rating, WebSourceLink } from '../../src/types/movie.ts';
import { movieCache } from '../lib/cache.ts';
import { fetchJsonWithRetry, sanitizeErrorMessage } from '../lib/http.ts';
import { lookupImdbRatingSync } from './imdbRatings.ts';
import { imdbRating, lookupReviewScores } from './studioCharts.ts';

interface GroundedSearchMovieRaw {
  title?: string;
  originalTitle?: string;
  releaseYear?: number | null;
  releaseDate?: string | null;
  runtimeMinutes?: number | null;
  genres?: string[];
  originalLanguage?: string;
  countries?: string[];
  studios?: string[];
  certification?: string | null;
  director?: string | null;
  writers?: string[];
  mainCast?: string[];
  imdbId?: string | null;
  imdbRating?: number | null;
  imdbVotes?: number | null;
  rottenTomatoesCritics?: number | null;
  rottenTomatoesAudience?: number | null;
  metascore?: number | null;
  overview?: string;
  overviewUz?: string;
  awards?: string | null;
  wikipediaTitle?: string | null;
}

interface WikipediaSummary {
  thumbnail?: { source: string };
  originalimage?: { source: string };
  extract?: string;
}

const googleMovieStore = new Map<string, Movie>();

const googleSearchState = {
  lastSuccessAt: null as string | null,
  lastError: null as string | null,
  recentFailures: 0,
  cooldownUntil: 0,
};

export function isGoogleSearchMoviesEnabled(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim()) && Date.now() >= googleSearchState.cooldownUntil;
}

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) return fenced[1].trim();
  const arrStart = trimmed.indexOf('[');
  const arrEnd = trimmed.lastIndexOf(']');
  const objStart = trimmed.indexOf('{');
  const objEnd = trimmed.lastIndexOf('}');
  if (arrStart !== -1 && (objStart === -1 || arrStart < objStart) && arrEnd > arrStart) {
    return trimmed.slice(arrStart, arrEnd + 1);
  }
  if (objStart !== -1 && objEnd > objStart) {
    return trimmed.slice(objStart, objEnd + 1);
  }
  return trimmed;
}

async function fetchWikipediaSummary(wikiTitleOrMovieTitle: string): Promise<WikipediaSummary | null> {
  try {
    const slug = encodeURIComponent(wikiTitleOrMovieTitle.trim().replace(/ /g, '_'));
    return await fetchJsonWithRetry<WikipediaSummary>(
      'Wikipedia',
      `https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`,
      { headers: { 'User-Agent': 'CinePickApp/1.0' } },
      { timeoutMs: 2800, retries: 0 }
    );
  } catch {
    return null;
  }
}

function makeStableId(title: string, year: number | null | undefined, imdbId?: string | null): string {
  if (imdbId && /^tt\d{5,}$/.test(imdbId)) {
    return `imdb:${imdbId}`;
  }
  const hash = createHash('sha1')
    .update(`${title.toLowerCase().trim()}:${year ?? ''}`)
    .digest('hex')
    .slice(0, 12);
  return `gs:${hash}`;
}

async function runFastGroundedSearch(prompt: string): Promise<{ text: string; sources: WebSourceLink[] }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY sozlanmagan');
  }
  if (Date.now() < googleSearchState.cooldownUntil) {
    throw new Error('Gemini Search vaqtinchalik kutish rejimida (429)');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const modelsToTry = getGeminiModelChain(true);
  let lastErr: unknown;

  for (const model of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          // A hung model must not hold the whole request until the platform timeout.
          abortSignal: AbortSignal.timeout(15_000),
        },
      });

      const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const sources: WebSourceLink[] = rawChunks
        .map((c) => c.web)
        .filter((w): w is { uri: string; title: string } => Boolean(w?.uri && w?.title))
        .slice(0, 6);

      googleSearchState.lastSuccessAt = new Date().toISOString();
      googleSearchState.lastError = null;
      googleSearchState.recentFailures = 0;
      googleSearchState.cooldownUntil = 0;

      return {
        text: response.text || '',
        sources,
      };
    } catch (err) {
      lastErr = err;
      const msg = sanitizeErrorMessage(err);
      googleSearchState.lastError = `${model}: ${msg}`;
      googleSearchState.recentFailures += 1;
      if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
        googleSearchState.cooldownUntil = Date.now() + 60_000;
        break;
      }
    }
  }

  throw lastErr;
}

function parseScoreNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/,/g, '').replace(/\/10$|\/100$|%$/g, '').trim();
    const match = cleaned.match(/^(\d+(?:\.\d+)?)/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

/** Replaces web-search scores with the official IMDb dataset and the Wikidata review index when known. */
function preferOfficialRatings(ratings: Rating[], imdbId: string | null): Rating[] {
  if (!imdbId) return ratings;
  const official: Rating[] = [...lookupReviewScores(imdbId)];
  const hit = lookupImdbRatingSync(imdbId);
  if (hit) official.push(imdbRating(imdbId, hit.rating, hit.votes));
  if (!official.length) return ratings;
  return ratings.map((r) => official.find((o) => o.providerId === r.providerId && o.isAvailable) ?? r);
}

function buildRatingsFromGrounded(
  raw: GroundedSearchMovieRaw,
  imdbId: string | null,
  sources: WebSourceLink[],
  lang: 'en' | 'uz' = 'en'
): Rating[] {
  const now = new Date().toISOString();
  const imdbSourceUrl = imdbId
    ? `https://www.imdb.com/title/${imdbId}/`
    : sources.find((s) => s.uri.includes('imdb.com'))?.uri || sources[0]?.uri || null;
  const rtSourceUrl = sources.find((s) => s.uri.includes('rottentomatoes.com'))?.uri || sources[0]?.uri || null;
  const metaSourceUrl = sources.find((s) => s.uri.includes('metacritic.com'))?.uri || sources[0]?.uri || null;

  const parsedImdb = parseScoreNumber(raw.imdbRating);
  const parsedImdbVotes = parseScoreNumber(raw.imdbVotes);
  const parsedRtCritics = parseScoreNumber(raw.rottenTomatoesCritics);
  const parsedRtAudience = parseScoreNumber(raw.rottenTomatoesAudience);
  const parsedMeta = parseScoreNumber(raw.metascore);

  // A model-extracted score is shown only when the search cited that provider's own site.
  const cited = (domain: string) => sources.some((s) => s.uri.includes(domain));
  const hasImdb = parsedImdb !== null && parsedImdb > 0 && parsedImdb <= 10 && cited('imdb.com');
  const hasRtCritics = parsedRtCritics !== null && parsedRtCritics >= 0 && parsedRtCritics <= 100 && cited('rottentomatoes.com');
  const hasRtAudience = parsedRtAudience !== null && parsedRtAudience >= 0 && parsedRtAudience <= 100 && cited('rottentomatoes.com');
  const hasMeta = parsedMeta !== null && parsedMeta >= 0 && parsedMeta <= 100 && cited('metacritic.com');

  const unavailableLabel = lang === 'uz' ? "Ma'lumot mavjud emas" : 'Unavailable';
  const missLabel = lang === 'uz' ? 'Qidiruvda topilmadi' : 'Not found in web search';

  return [
    {
      provider: 'IMDb',
      providerId: 'imdb_omdb',
      value: hasImdb ? Number(parsedImdb!.toFixed(1)) : null,
      displayValue: hasImdb ? `${parsedImdb!.toFixed(1)}/10` : unavailableLabel,
      scale: '10',
      voteCount: parsedImdbVotes !== null && parsedImdbVotes > 0 ? Math.round(parsedImdbVotes) : null,
      sourceUrl: imdbSourceUrl,
      updatedAt: now,
      isAvailable: hasImdb,
      attributionNote: hasImdb
        ? lang === 'uz'
          ? 'Google Web Qidiruv orqali tekshirilgan'
          : 'Verified via Google Web Search'
        : missLabel,
    },
    {
      provider: 'Rotten Tomatoes Critics',
      providerId: 'rotten_tomatoes_critics',
      value: hasRtCritics ? Math.round(parsedRtCritics!) : null,
      displayValue: hasRtCritics ? `${Math.round(parsedRtCritics!)}%` : unavailableLabel,
      scale: '100%',
      voteCount: null,
      sourceUrl: rtSourceUrl,
      updatedAt: now,
      isAvailable: hasRtCritics,
      attributionNote: hasRtCritics
        ? lang === 'uz'
          ? 'Tomatometer (Google Qidiruv orqali)'
          : 'Tomatometer (via Google Web Search)'
        : missLabel,
    },
    {
      provider: 'Rotten Tomatoes Audience',
      providerId: 'rotten_tomatoes_audience',
      value: hasRtAudience ? Math.round(parsedRtAudience!) : null,
      displayValue: hasRtAudience ? `${Math.round(parsedRtAudience!)}%` : unavailableLabel,
      scale: '100%',
      voteCount: null,
      sourceUrl: rtSourceUrl,
      updatedAt: now,
      isAvailable: hasRtAudience,
      attributionNote: hasRtAudience
        ? lang === 'uz'
          ? 'Popcornmeter (Google Qidiruv orqali)'
          : 'Popcornmeter (via Google Web Search)'
        : missLabel,
    },
    {
      provider: 'Metascore',
      providerId: 'metacritic_omdb',
      value: hasMeta ? Math.round(parsedMeta!) : null,
      displayValue: hasMeta ? `${Math.round(parsedMeta!)}/100` : unavailableLabel,
      scale: '100',
      voteCount: null,
      sourceUrl: metaSourceUrl,
      updatedAt: now,
      isAvailable: hasMeta,
      attributionNote: hasMeta
        ? lang === 'uz'
          ? 'Metacritic (Google Qidiruv orqali)'
          : 'Metacritic (via Google Web Search)'
        : missLabel,
    },
  ];
}

export async function enrichSingleMovieWithGoogle(params: {
  id: string;
  title: string;
  year?: number | null;
  imdbId?: string | null;
  existingPoster?: string | null;
  lang?: 'en' | 'uz';
}): Promise<Movie> {
  const lang = params.lang === 'uz' ? 'uz' : 'en';
  const cleanTitleHint = params.title.trim();
  const cacheKey = `gs:detail:v2:${lang}:${params.imdbId || params.id}:${cleanTitleHint.toLowerCase()}`;
  const { value } = await movieCache.getOrLoad<Movie>(cacheKey, 1000 * 60 * 60 * 12, async () => {
    const queryDesc = [cleanTitleHint, params.year ? `(${params.year})` : '', params.imdbId || '']
      .filter(Boolean)
      .join(' ');

    const prompt = `Using Google Search, find verified facts and ratings for the movie: ${queryDesc}.
Look up:
1. Exact IMDb rating (out of 10) and IMDb vote count.
2. Exact Rotten Tomatoes Tomatometer (critics %) and Audience/Popcornmeter (%).
3. Exact Metacritic Metascore (out of 100).
4. Release date, runtime in minutes, genres, age certification (e.g. PG-13, R), director, writers, main cast (top 8), countries, production companies, awards, and Wikipedia English article title.
5. Write a concise 3-sentence spoiler-free overview in natural ${lang === 'uz' ? 'Uzbek (Latin)' : 'English'}.

Return ONLY valid JSON matching this schema (use null when a score/fact is NOT found in search results, NEVER guess or fabricate a score):
{
  "title": "Movie title",
  "originalTitle": "Original title",
  "releaseYear": 2022,
  "releaseDate": "2022-03-04",
  "runtimeMinutes": 176,
  "genres": ["Action", "Crime", "Drama"],
  "originalLanguage": "en",
  "countries": ["United States"],
  "studios": ["Warner Bros."],
  "certification": "PG-13",
  "director": "Matt Reeves",
  "writers": ["Matt Reeves", "Peter Craig"],
  "mainCast": ["Robert Pattinson", "Zoë Kravitz", "Paul Dano"],
  "imdbId": "tt1877830",
  "imdbRating": 7.8,
  "imdbVotes": 810000,
  "rottenTomatoesCritics": 85,
  "rottenTomatoesAudience": 87,
  "metascore": 72,
  "awards": "Nominated for 3 Oscars",
  "overview": "...",
  "wikipediaTitle": "The_Batman_(film)"
}`;

    const [groundedRes, wikiFallback] = await Promise.all([
      runFastGroundedSearch(prompt),
      !params.existingPoster && cleanTitleHint
        ? fetchWikipediaSummary(`${cleanTitleHint} (${params.year || ''} film)`.trim())
        : Promise.resolve(null),
    ]);

    const jsonText = stripJsonFences(groundedRes.text);
    let parsed: GroundedSearchMovieRaw = {};
    try {
      const obj = JSON.parse(jsonText);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj as GroundedSearchMovieRaw;
      }
    } catch {
      // Fallback to bare info if JSON parse failed
    }

    const imdbId =
      params.imdbId ||
      (typeof parsed.imdbId === 'string' && /^tt\d{5,}$/.test(parsed.imdbId.trim()) ? parsed.imdbId.trim() : null);
    const title = (parsed.title || cleanTitleHint || imdbId || 'Film').trim();
    const year =
      typeof parsed.releaseYear === 'number' && parsed.releaseYear > 1888
        ? parsed.releaseYear
        : params.year ?? null;

    let posterPath = params.existingPoster || wikiFallback?.originalimage?.source || wikiFallback?.thumbnail?.source || null;
    if (!posterPath && parsed.wikipediaTitle) {
      const w = await fetchWikipediaSummary(parsed.wikipediaTitle);
      posterPath = w?.originalimage?.source || w?.thumbnail?.source || null;
    }

    const ratings = preferOfficialRatings(buildRatingsFromGrounded(parsed, imdbId, groundedRes.sources, lang), imdbId);
    const defaultNoSynopsis = lang === 'uz' ? "Qisqacha ma'lumot mavjud emas." : 'No synopsis available yet.';
    const movie: Movie = {
      id: params.id || makeStableId(title, year, imdbId),
      tmdbId: null,
      imdbId,
      wikidataId: null,
      sourceProvider: 'google_search',
      title,
      originalTitle: (parsed.originalTitle || title).trim(),
      tagline: null,
      releaseDate: parsed.releaseDate || (year ? `${year}-01-01` : null),
      releaseYear: year,
      overview:
        (lang === 'uz' ? parsed.overview || parsed.overviewUz : parsed.overview) ||
        wikiFallback?.extract ||
        defaultNoSynopsis,
      runtime:
        typeof parsed.runtimeMinutes === 'number' && parsed.runtimeMinutes > 0 && parsed.runtimeMinutes < 600
          ? Math.round(parsed.runtimeMinutes)
          : null,
      genres: (Array.isArray(parsed.genres) ? parsed.genres : []).slice(0, 5).map((name, i) => ({
        id: i + 1,
        name: String(name),
      })),
      posterPath,
      backdropPath: null,
      originalLanguage: (parsed.originalLanguage || 'en').slice(0, 2).toLowerCase(),
      productionCountries: Array.isArray(parsed.countries) ? parsed.countries.map(String) : [],
      productionCompanies: Array.isArray(parsed.studios) ? parsed.studios.map(String) : [],
      director: parsed.director
        ? { id: 1, name: parsed.director, job: 'Director', department: 'Directing', profilePath: null }
        : null,
      writers: (Array.isArray(parsed.writers) ? parsed.writers : []).slice(0, 4).map((w, i) => ({
        id: i + 2,
        name: String(w),
        job: 'Writer',
        department: 'Writing',
        profilePath: null,
      })),
      cast: (Array.isArray(parsed.mainCast) ? parsed.mainCast : []).slice(0, 10).map((name, i) => ({
        id: i + 10,
        name: String(name),
        character: '',
        profilePath: null,
      })),
      ratings,
      certification: parsed.certification || null,
      releaseStatus: 'Released',
      budget: null,
      revenue: null,
      awards: parsed.awards || null,
      keywords: [],
      videos: [],
      images: { backdrops: [], posters: [] },
      externalLinks: {
        homepage: null,
        imdbUrl: imdbId ? `https://www.imdb.com/title/${imdbId}/` : null,
        tmdbUrl: null,
        wikidataUrl: null,
      },
      similar: [],
      recommendations: [],
      popularity: 85,
      webSources: groundedRes.sources,
      metadataUpdatedAt: new Date().toISOString(),
    };

    googleMovieStore.set(movie.id, movie);
    return movie;
  });

  return value;
}

export async function searchMoviesWithGoogle(
  query: string,
  lang: 'en' | 'uz' = 'en'
): Promise<{
  results: MovieSummary[];
  sources: WebSourceLink[];
}> {
  const cleanQuery = query.trim();
  if (!cleanQuery || !isGoogleSearchMoviesEnabled()) return { results: [], sources: [] };

  const cacheKey = `gs:search:v2:${lang}:${cleanQuery.toLowerCase()}`;
  const { value } = await movieCache.getOrLoad<{ results: MovieSummary[]; sources: WebSourceLink[] }>(
    cacheKey,
    1000 * 60 * 30,
    async () => {
      const prompt = `Search Google for real movies matching: "${cleanQuery}".
Return ONLY a valid JSON array of up to 5 real movies with verified ratings from Google Search results (use null if not found):
[
  {
    "title": "Movie title",
    "originalTitle": "Original title",
    "releaseYear": 2022,
    "runtimeMinutes": 176,
    "genres": ["Action", "Crime"],
    "originalLanguage": "en",
    "director": "Director name or null",
    "mainCast": ["Actor 1", "Actor 2"],
    "imdbId": "tt1877830",
    "imdbRating": 7.8,
    "rottenTomatoesCritics": 85,
    "metascore": 72,
    "overview": "2 sentence spoiler-free description in ${lang === 'uz' ? 'Uzbek (Latin)' : 'English'}",
    "wikipediaTitle": "The_Batman_(film)"
  }
]`;

      const grounded = await runFastGroundedSearch(prompt);
      const jsonText = stripJsonFences(grounded.text || '[]');
      let parsed: GroundedSearchMovieRaw[] = [];
      try {
        const val = JSON.parse(jsonText);
        if (Array.isArray(val)) parsed = val;
      } catch {
        return { results: [], sources: grounded.sources };
      }

      const hydrated = await Promise.all(
        parsed.slice(0, 5).map(async (item): Promise<MovieSummary | null> => {
          const title = (item.title || item.originalTitle || '').trim();
          if (!title) return null;
          const year = typeof item.releaseYear === 'number' && item.releaseYear > 1880 ? item.releaseYear : null;
          const imdbId =
            typeof item.imdbId === 'string' && /^tt\d{5,}$/.test(item.imdbId.trim()) ? item.imdbId.trim() : null;
          const id = makeStableId(item.originalTitle || title, year, imdbId);

          let posterPath: string | null = null;
          if (item.wikipediaTitle) {
            const w = await fetchWikipediaSummary(item.wikipediaTitle);
            posterPath = w?.originalimage?.source || w?.thumbnail?.source || null;
          }

          const ratings = buildRatingsFromGrounded(item, imdbId, grounded.sources, lang);

          return {
            id,
            tmdbId: null,
            imdbId,
            wikidataId: null,
            sourceProvider: 'google_search',
            title,
            originalTitle: (item.originalTitle || title).trim(),
            releaseDate: year ? `${year}-01-01` : null,
            releaseYear: year,
            overview: ((lang === 'uz' ? item.overview || item.overviewUz : item.overview) || '').trim(),
            runtime:
              typeof item.runtimeMinutes === 'number' && item.runtimeMinutes > 0 && item.runtimeMinutes < 600
                ? Math.round(item.runtimeMinutes)
                : null,
            genres: (Array.isArray(item.genres) ? item.genres : []).slice(0, 4).map((name, i) => ({
              id: i + 1,
              name: String(name),
            })),
            posterPath,
            backdropPath: null,
            originalLanguage: (item.originalLanguage || 'en').slice(0, 2).toLowerCase(),
            ratings,
            popularity: 80,
            directorName: item.director || null,
            castNames: Array.isArray(item.mainCast) ? item.mainCast.slice(0, 6) : [],
            webSources: grounded.sources,
          };
        })
      );

      return {
        results: hydrated.filter((x): x is MovieSummary => Boolean(x)),
        sources: grounded.sources,
      };
    }
  );

  return value;
}

export function getGoogleCachedMovieById(id: string): Movie | null {
  return googleMovieStore.get(id) || null;
}

export function getGoogleSearchProviderHealth() {
  const enabled = isGoogleSearchMoviesEnabled();
  return {
    id: 'google_search' as const,
    name: 'Google Web Search (IMDb / Rotten Tomatoes)',
    configured: enabled,
    operational: enabled && googleSearchState.recentFailures < 5,
    mode: enabled ? 'Active (live Google web search & ratings)' : 'Requires GEMINI_API_KEY',
    maskedKey: null,
    lastSuccessAt: googleSearchState.lastSuccessAt,
    lastError: googleSearchState.lastError,
    recentFailures: googleSearchState.recentFailures,
    note: 'Retrieves supplemental IMDb, Rotten Tomatoes, and Metascore verification via Google Search.',
  };
}

export function safeSanitizeGoogleError(err: unknown): string {
  return sanitizeErrorMessage(err);
}
