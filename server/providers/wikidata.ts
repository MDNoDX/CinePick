import type {
  CastMember,
  CrewMember,
  FinancialMetric,
  Genre,
  Movie,
  MovieSummary,
  PersonProfileDetail,
  Rating,
} from '../../src/types/movie.ts';
import { movieCache } from '../lib/cache.ts';
import { fetchJsonWithRetry, sanitizeErrorMessage } from '../lib/http.ts';

interface WikidataSearchResponse {
  search?: Array<{
    id: string;
    label?: string;
    description?: string;
  }>;
}

interface WikidataEntity {
  id: string;
  labels?: Record<string, { value: string }>;
  descriptions?: Record<string, { value: string }>;
  claims?: Record<
    string,
    Array<{
      mainsnak?: {
        datavalue?: {
          value?: unknown;
          type?: string;
        };
      };
      qualifiers?: Record<
        string,
        Array<{
          datavalue?: {
            value?: unknown;
            type?: string;
          };
        }>
      >;
    }>
  >;
  sitelinks?: Record<string, { title: string }>;
}

interface WikidataEntitiesResponse {
  entities?: Record<string, WikidataEntity>;
}

interface WikipediaSummaryResponse {
  title?: string;
  extract?: string;
  thumbnail?: { source: string; width: number; height: number };
  originalimage?: { source: string; width: number; height: number };
  content_urls?: { desktop?: { page?: string } };
}

const wikidataState = {
  lastSuccessAt: null as string | null,
  lastError: null as string | null,
  recentFailures: 0,
};

const WIKIDATA_CURATED_DISCOVERY_IDS: Record<string, string[]> = {
  trending: ['Q61117344', 'Q25188', 'Q13417189', 'Q102225', 'Q172241', 'Q47703', 'Q184843', 'Q104123'],
  top_rated: ['Q47703', 'Q172241', 'Q25188', 'Q13417189', 'Q104123', 'Q102225', 'Q171787', 'Q232009'],
  action: ['Q61117344', 'Q102225', 'Q25188', 'Q184843', 'Q22006653', 'Q19355'],
  scifi: ['Q13417189', 'Q25188', 'Q102225', 'Q184843', 'Q22006653', 'Q182218'],
  thriller: ['Q172241', 'Q25188', 'Q104123', 'Q61117344', 'Q223716', 'Q188473'],
  animation: ['Q152706', 'Q1048408', 'Q21574074', 'Q223209', 'Q21188749', 'Q185658'],
};

/** "crime television series" / "drama film" -> "Crime" / "Drama". */
export function cleanGenreLabel(label: string | undefined): string {
  if (!label) return 'Film';
  const core = label
    .replace(/\b(television|tv)\s+(series|program(me)?|drama)\b/gi, '')
    .replace(/\b(feature\s+)?film\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const base = core || label;
  return base.charAt(0).toUpperCase() + base.slice(1);
}

export function getWikidataHealth() {
  return {
    id: 'wikidata' as const,
    name: 'Wikidata / Wikipedia (Open Fallback)',
    configured: true,
    operational: wikidataState.recentFailures < 5,
    mode: 'Active (CC0 open metadata)',
    maskedKey: null,
    lastSuccessAt: wikidataState.lastSuccessAt,
    lastError: wikidataState.lastError,
    recentFailures: wikidataState.recentFailures,
    note: 'Provides open filmography, encyclopedic synopses, credits, and structured awards.',
  };
}

function getClaimString(entity: WikidataEntity, prop: string): string | null {
  const claim = entity.claims?.[prop]?.[0]?.mainsnak?.datavalue?.value;
  return typeof claim === 'string' ? claim : null;
}

function getClaimEntityIds(entity: WikidataEntity, prop: string): string[] {
  const claims = entity.claims?.[prop] || [];
  const ids: string[] = [];
  for (const c of claims) {
    const val = c.mainsnak?.datavalue?.value as { id?: string } | undefined;
    if (val?.id) ids.push(val.id);
  }
  return ids;
}

function getClaimYear(entity: WikidataEntity, prop: string): { date: string | null; year: number | null } {
  const val = entity.claims?.[prop]?.[0]?.mainsnak?.datavalue?.value as { time?: string } | undefined;
  if (!val?.time) return { date: null, year: null };
  const match = val.time.match(/^\+?(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return { date: null, year: null };
  const y = Number(match[1]);
  const m = match[2] === '00' ? '01' : match[2];
  const d = match[3] === '00' ? '01' : match[3];
  return { date: `${match[1]}-${m}-${d}`, year: y };
}

function getClaimDuration(entity: WikidataEntity): number | null {
  const val = entity.claims?.P2047?.[0]?.mainsnak?.datavalue?.value as
    | { amount?: string; unit?: string }
    | undefined;
  if (!val?.amount) return null;
  let num = Number(val.amount.replace('+', ''));
  if (!Number.isFinite(num) || num <= 0) return null;

  const unit = val.unit || '';
  if (unit.endsWith('/Q11574') || unit.endsWith('Q11574')) {
    // seconds -> minutes
    num = num / 60;
  } else if (unit.endsWith('/Q25235') || unit.endsWith('Q25235')) {
    // hours -> minutes
    num = num * 60;
  } else if (num > 600 && num < 36000) {
    // Unmarked seconds
    num = num / 60;
  }

  const rounded = Math.round(num);
  return rounded > 0 && rounded <= 500 ? rounded : null;
}

const TV_SERIES_TYPES = new Set(['Q5398426', 'Q581714', 'Q63952888', 'Q15416', 'Q21191270', 'Q1259759', 'Q526877']);
const ANIMATION_TYPES = new Set(['Q202866', 'Q581714', 'Q63952888', 'Q1107']);

function isFilmEntity(entity: WikidataEntity): boolean {
  const instanceIds = getClaimEntityIds(entity, 'P31');
  return instanceIds.some((id) =>
    [
      'Q11424',
      'Q24869',
      'Q202866',
      'Q2431196',
      'Q506240',
      'Q24856',
      ...TV_SERIES_TYPES,
    ].includes(id)
  );
}

function getWikidataMediaType(entity: WikidataEntity): 'movie' | 'series' | 'animation' {
  const instanceIds = getClaimEntityIds(entity, 'P31');
  if (instanceIds.some((id) => ANIMATION_TYPES.has(id))) return 'animation';
  if (instanceIds.some((id) => TV_SERIES_TYPES.has(id))) return 'series';
  return 'movie';
}

const WIKIMEDIA_HEADERS = {
  'User-Agent': 'CinePick/1.0 (https://cinepick.app; support@cinepick.app)',
};

async function fetchWikipediaSummary(
  title: string | undefined,
  wikiLang: 'en' | 'uz' = 'en'
): Promise<WikipediaSummaryResponse | null> {
  if (!title) return null;
  const clean = title.trim().replace(/ /g, '_');
  try {
    const { value } = await movieCache.getOrLoad<WikipediaSummaryResponse | null>(
      `wiki:summary:${wikiLang}:${clean.toLowerCase()}`,
      1000 * 60 * 60 * 24,
      async () => {
        try {
          return await fetchJsonWithRetry<WikipediaSummaryResponse>(
            `Wikipedia(${wikiLang})`,
            `https://${wikiLang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(clean)}`,
            { headers: WIKIMEDIA_HEADERS },
            { timeoutMs: 4000, retries: 0 }
          );
        } catch {
          return null;
        }
      }
    );
    return value;
  } catch {
    return null;
  }
}

function getClaimFinancialMetric(
  entity: WikidataEntity,
  prop: string,
  metricType?: FinancialMetric['metricType']
): FinancialMetric | null {
  const claims = entity.claims?.[prop] || [];
  for (const c of claims) {
    const val = c.mainsnak?.datavalue?.value as { amount?: string; unit?: string } | undefined;
    if (!val?.amount) continue;
    const rawNum = Number(val.amount.replace('+', ''));
    if (!Number.isFinite(rawNum) || rawNum <= 0) continue;
    const amount = Math.round(rawNum);
    const unit = val.unit || '';
    const isUsd = unit.includes('Q4917') || unit.includes('USD') || !unit || unit === '1';
    const isEur = unit.includes('Q4916') || unit.includes('EUR');
    const currency = isUsd ? 'USD' : isEur ? 'EUR' : 'USD';
    const symbol = currency === 'EUR' ? '€' : '$';
    return {
      amount,
      currency,
      formatted: `${symbol}${amount.toLocaleString('en-US')}`,
      source: 'Wikidata',
      updatedAt: new Date().toISOString(),
      metricType,
    };
  }
  return null;
}

function getWikimediaThumbUrl(fileName: string | null | undefined): string | null {
  if (!fileName) return null;
  const clean = fileName.trim().replace(/ /g, '_');
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(clean)}?width=280`;
}

const entityLabelCache = new Map<string, string>();
const entityImageCache = new Map<string, string | null>();

async function fetchEntityLabels(ids: string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids)).filter(Boolean).slice(0, 45);
  const map = new Map<string, string>();
  const missing: string[] = [];

  for (const id of unique) {
    const cached = entityLabelCache.get(id);
    if (cached) map.set(id, cached);
    else missing.push(id);
  }

  if (missing.length === 0) return map;

  try {
    const data = await fetchJsonWithRetry<WikidataEntitiesResponse>(
      'Wikidata',
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${missing.join('|')}&props=labels|claims&languages=en&languagefallback=1&format=json`,
      { headers: WIKIMEDIA_HEADERS },
      { timeoutMs: 6500, retries: 0 }
    );
    for (const [id, ent] of Object.entries(data.entities || {})) {
      const label = ent.labels?.en?.value || ent.labels?.mul?.value;
      if (label) {
        entityLabelCache.set(id, label);
        map.set(id, label);
      }
      const p18 = getClaimString(ent, 'P18');
      if (p18) {
        entityImageCache.set(id, getWikimediaThumbUrl(p18));
      } else if (!entityImageCache.has(id)) {
        entityImageCache.set(id, null);
      }
    }
  } catch {
    // Return partial labels gracefully instead of failing whole request
  }
  return map;
}

function cleanWikiFilmTitle(title: string): string {
  return title
    .replace(/\s*\((?:\d{4}\s+)?(?:film|TV series|animated series|miniseries)\)$/i, '')
    .trim();
}

function extractWikidataRatings(entity: WikidataEntity, imdbId: string | null): Rating[] {
  const now = new Date().toISOString();
  const p444 = entity.claims?.P444 || [];
  const rtSlug = getClaimString(entity, 'P1258');
  const metaSlug = getClaimString(entity, 'P1712');

  let imdbScore: number | null = null;
  let imdbVotes: number | null = null;
  let rtCriticsScore: number | null = null;
  let rtCriticsCount: number | null = null;
  let rtAudienceScore: number | null = null;
  let metaScore: number | null = null;
  let metaCount: number | null = null;

  for (const claim of p444) {
    const rawVal = claim.mainsnak?.datavalue?.value;
    if (typeof rawVal !== 'string') continue;
    const byObj = claim.qualifiers?.P447?.[0]?.datavalue?.value as { id?: string } | undefined;
    const methodObj = claim.qualifiers?.P459?.[0]?.datavalue?.value as { id?: string } | undefined;
    const votesObj = claim.qualifiers?.P7887?.[0]?.datavalue?.value as { amount?: string } | undefined;
    const byId = byObj?.id || '';
    const methodId = methodObj?.id || '';
    const votesNum = votesObj?.amount ? Math.round(Number(votesObj.amount.replace('+', ''))) : null;

    if (byId === 'Q37312') {
      // IMDb
      const match = rawVal.match(/(\d+(?:\.\d+)?)/);
      if (match) {
        const val = Number(match[1]);
        if (val > 0 && val <= 10) {
          imdbScore = val;
          imdbVotes = votesNum && Number.isFinite(votesNum) ? votesNum : null;
        }
      }
    } else if (byId === 'Q105584') {
      // Rotten Tomatoes
      const pctMatch = rawVal.match(/(\d+(?:\.\d+)?)\s*%/);
      if (pctMatch) {
        const pct = Math.round(Number(pctMatch[1]));
        if (pct >= 0 && pct <= 100) {
          if (methodId === 'Q108403394') {
            rtAudienceScore = pct;
          } else {
            rtCriticsScore = pct;
            rtCriticsCount = votesNum && Number.isFinite(votesNum) ? votesNum : null;
          }
        }
      }
    } else if (byId === 'Q150248') {
      // Metacritic
      const match = rawVal.match(/(\d+(?:\.\d+)?)/);
      if (match) {
        const score = Math.round(Number(match[1]));
        if (score >= 0 && score <= 100) {
          metaScore = score;
          metaCount = votesNum && Number.isFinite(votesNum) ? votesNum : null;
        }
      }
    }
  }

  const ratings: Rating[] = [];
  if (imdbScore !== null) {
    ratings.push({
      provider: 'IMDb',
      providerId: 'imdb_omdb',
      value: Number(imdbScore.toFixed(1)),
      displayValue: `${imdbScore.toFixed(1)}/10`,
      scale: '10',
      voteCount: imdbVotes,
      sourceUrl: imdbId ? `https://www.imdb.com/title/${imdbId}/` : null,
      updatedAt: now,
      isAvailable: true,
      attributionNote: 'IMDb (via Wikidata)',
    });
  }
  if (rtCriticsScore !== null) {
    ratings.push({
      provider: 'Rotten Tomatoes Critics',
      providerId: 'rotten_tomatoes_critics',
      value: rtCriticsScore,
      displayValue: `${rtCriticsScore}%`,
      scale: '100%',
      voteCount: rtCriticsCount,
      sourceUrl: rtSlug ? `https://www.rottentomatoes.com/${rtSlug}` : null,
      updatedAt: now,
      isAvailable: true,
      attributionNote: 'Tomatometer (via Wikidata)',
    });
  }
  if (rtAudienceScore !== null) {
    ratings.push({
      provider: 'Rotten Tomatoes Audience',
      providerId: 'rotten_tomatoes_audience',
      value: rtAudienceScore,
      displayValue: `${rtAudienceScore}%`,
      scale: '100%',
      voteCount: null,
      sourceUrl: rtSlug ? `https://www.rottentomatoes.com/${rtSlug}` : null,
      updatedAt: now,
      isAvailable: true,
      attributionNote: 'Popcornmeter (via Wikidata)',
    });
  }
  if (metaScore !== null) {
    ratings.push({
      provider: 'Metascore',
      providerId: 'metacritic_omdb',
      value: metaScore,
      displayValue: `${metaScore}/100`,
      scale: '100',
      voteCount: metaCount,
      sourceUrl: metaSlug ? `https://www.metacritic.com/${metaSlug}` : null,
      updatedAt: now,
      isAvailable: true,
      attributionNote: 'Metacritic (via Wikidata)',
    });
  }

  return ratings;
}

async function hydrateWikidataSummaries(
  entities: WikidataEntity[],
  lang: 'en' | 'uz' = 'en'
): Promise<MovieSummary[]> {
  const labelIds: string[] = [];
  for (const ent of entities) {
    labelIds.push(...getClaimEntityIds(ent, 'P136').slice(0, 3));
    labelIds.push(...getClaimEntityIds(ent, 'P364').slice(0, 1));
  }
  const labelsMap = await fetchEntityLabels(labelIds);

  const summaries = await Promise.all(
    entities.map(async (ent) => {
      const rawEnTitle = ent.labels?.en?.value || ent.sitelinks?.enwiki?.title || ent.id;
      const enTitle = cleanWikiFilmTitle(rawEnTitle);
      const imdbId = getClaimString(ent, 'P345');
      const [enWikiSummary, uzWikiSummary] = await Promise.all([
        fetchWikipediaSummary(ent.sitelinks?.enwiki?.title, 'en'),
        lang === 'uz' && ent.sitelinks?.uzwiki?.title
          ? fetchWikipediaSummary(ent.sitelinks.uzwiki.title, 'uz')
          : Promise.resolve(null),
      ]);
      const genreIds = getClaimEntityIds(ent, 'P136').slice(0, 3);
      const genres: Genre[] = genreIds.map((gid, idx) => ({
        id: idx + 1,
        name: cleanGenreLabel(labelsMap.get(gid)),
      }));
      const langId = getClaimEntityIds(ent, 'P364')[0];
      const langLabel = langId ? labelsMap.get(langId) || 'en' : 'en';
      const posterUrl =
        enWikiSummary?.originalimage?.source ||
        enWikiSummary?.thumbnail?.source ||
        uzWikiSummary?.originalimage?.source ||
        uzWikiSummary?.thumbnail?.source ||
        null;
      const ratings = extractWikidataRatings(ent, imdbId);
      const releaseDates = getClaimYear(ent, 'P577').year ? getClaimYear(ent, 'P577') : getClaimYear(ent, 'P580');

      const overview =
        (lang === 'uz' && uzWikiSummary?.extract && uzWikiSummary.extract.length >= 40
          ? uzWikiSummary.extract
          : null) ||
        enWikiSummary?.extract ||
        (lang === 'uz' ? ent.descriptions?.uz?.value : null) ||
        ent.descriptions?.en?.value ||
        '';

      return {
        id: `wd:${ent.id}`,
        tmdbId: null,
        imdbId,
        wikidataId: ent.id,
        sourceProvider: 'wikidata' as const,
        title: enTitle,
        originalTitle: enTitle,
        releaseDate: releaseDates.date,
        releaseYear: releaseDates.year,
        overview,
        runtime: getClaimDuration(ent),
        genres,
        posterPath: posterUrl,
        backdropPath: null,
        originalLanguage: langLabel.slice(0, 2).toLowerCase(),
        ratings,
        popularity: imdbId ? 50 : 10,
        mediaType: getWikidataMediaType(ent),
      };
    })
  );

  return summaries;
}

export async function searchWikidataMovies(query: string): Promise<{ results: MovieSummary[]; totalResults: number }> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return { results: [], totalResults: 0 };

  const yearMatch = cleanQuery.match(/\b(19\d{2}|20\d{2})\b/);
  const extractedYear = yearMatch ? Number(yearMatch[1]) : null;
  const titleOnly = (yearMatch ? cleanQuery.replace(yearMatch[0], '').trim() : cleanQuery) || cleanQuery;

  const { value } = await movieCache.getOrLoad<{ results: MovieSummary[]; totalResults: number }>(
    `wd:search:${cleanQuery.toLowerCase()}`,
    1000 * 60 * 30,
    async () => {
      try {
        const searchRes = await fetchJsonWithRetry<WikidataSearchResponse>(
          'Wikidata',
          `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
            titleOnly
          )}&language=en&format=json&limit=14`,
          { headers: WIKIMEDIA_HEADERS },
          { timeoutMs: 7000, retries: 1 }
        );

        const ids = (searchRes.search || []).map((s) => s.id);
        if (ids.length === 0) return { results: [], totalResults: 0 };

        const entitiesRes = await fetchJsonWithRetry<WikidataEntitiesResponse>(
          'Wikidata',
          `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${ids.join('|')}&props=labels|descriptions|claims|sitelinks&languages=en|uz&languagefallback=1&format=json`,
          { headers: WIKIMEDIA_HEADERS },
          { timeoutMs: 9000, retries: 0 }
        );

        const films = ids
          .map((id) => entitiesRes.entities?.[id])
          .filter((ent): ent is WikidataEntity => Boolean(ent && isFilmEntity(ent)));

        const results = await hydrateWikidataSummaries(films.slice(0, 8));
        if (extractedYear) {
          results.sort((a, b) => Number(b.releaseYear === extractedYear) - Number(a.releaseYear === extractedYear));
        }
        wikidataState.lastSuccessAt = new Date().toISOString();
        wikidataState.lastError = null;
        wikidataState.recentFailures = 0;

        return { results, totalResults: results.length };
      } catch (err) {
        wikidataState.lastError = sanitizeErrorMessage(err);
        wikidataState.recentFailures += 1;
        throw err;
      }
    }
  );

  return value;
}

export async function getWikidataMovieDetails(
  wikidataId: string,
  lang: 'en' | 'uz' = 'en'
): Promise<Movie> {
  const cleanId = wikidataId.replace(/^wd:/, '');
  const { value } = await movieCache.getOrLoad<Movie>(`wd:detail:v2:${lang}:${cleanId}`, 1000 * 60 * 60 * 6, async () => {
    const entitiesRes = await fetchJsonWithRetry<WikidataEntitiesResponse>(
      'Wikidata',
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
        cleanId
      )}&props=labels|descriptions|claims|sitelinks&languages=en|uz&languagefallback=1&format=json`,
      { headers: WIKIMEDIA_HEADERS },
      { timeoutMs: 8000, retries: 0 }
    );
    const ent = entitiesRes.entities?.[cleanId];
    if (!ent) {
      throw new Error(lang === 'uz' ? 'Wikidata da film topilmadi' : 'Movie not found on Wikidata');
    }

    const directorIds = getClaimEntityIds(ent, 'P57').slice(0, 1);
    const writerIds = getClaimEntityIds(ent, 'P58').slice(0, 3);
    const castIds = getClaimEntityIds(ent, 'P161').slice(0, 10);
    const genreIds = getClaimEntityIds(ent, 'P136').slice(0, 4);
    const countryIds = getClaimEntityIds(ent, 'P495').slice(0, 3);
    const studioIds = getClaimEntityIds(ent, 'P272').slice(0, 3);
    const awardIds = getClaimEntityIds(ent, 'P166').slice(0, 8);

    const [labels, enWikiSummary, uzWikiSummary] = await Promise.all([
      fetchEntityLabels([
        ...directorIds,
        ...writerIds,
        ...castIds,
        ...genreIds,
        ...countryIds,
        ...studioIds,
        ...awardIds,
      ]),
      fetchWikipediaSummary(ent.sitelinks?.enwiki?.title, 'en'),
      lang === 'uz' && ent.sitelinks?.uzwiki?.title
        ? fetchWikipediaSummary(ent.sitelinks.uzwiki.title, 'uz')
        : Promise.resolve(null),
    ]);

    const enTitle = cleanWikiFilmTitle(ent.labels?.en?.value || ent.sitelinks?.enwiki?.title || ent.id);
    const pubDate = getClaimYear(ent, 'P577');
    const startDate = getClaimYear(ent, 'P580');
    const date = pubDate.date || startDate.date;
    const year = pubDate.year || startDate.year;
    const imdbId = getClaimString(ent, 'P345');
    const posterUrl =
      enWikiSummary?.originalimage?.source ||
      enWikiSummary?.thumbnail?.source ||
      uzWikiSummary?.originalimage?.source ||
      uzWikiSummary?.thumbnail?.source ||
      null;

    const awardNames = awardIds
      .map((aid) => labels.get(aid) || '')
      .filter(Boolean);
    const totalAwards = (ent.claims?.P166 || []).length;
    const awardsText =
      awardNames.length > 0
        ? `${awardNames.slice(0, 4).join(', ')}${
            totalAwards > 4
              ? lang === 'uz'
                ? ` va yana ${totalAwards - 4} ta mukofot`
                : ` + ${totalAwards - 4} more`
              : ''
          }`
        : null;

    const director: CrewMember | null = directorIds[0]
      ? {
          id: 1,
          name: labels.get(directorIds[0]) || 'Unknown',
          job: 'Director',
          department: 'Directing',
          profilePath: entityImageCache.get(directorIds[0]) || null,
          roleCategory: 'Director',
        }
      : null;

    const writers: CrewMember[] = writerIds.map((wid, i) => ({
      id: i + 10,
      name: labels.get(wid) || 'Unknown',
      job: 'Screenplay',
      department: 'Writing',
      profilePath: entityImageCache.get(wid) || null,
      roleCategory: 'Screenplay',
    }));

    const cast: CastMember[] = castIds.map((cid, i) => ({
      id: i + 100,
      name: labels.get(cid) || 'Unknown',
      character: '',
      profilePath: entityImageCache.get(cid) || null,
      wikidataId: cid,
    }));

    const genres: Genre[] = genreIds.map((gid, i) => ({
      id: i + 1,
      name: cleanGenreLabel(labels.get(gid)),
    }));
    const ratings = extractWikidataRatings(ent, imdbId);

    const localizedOverview =
      (lang === 'uz' && uzWikiSummary?.extract && uzWikiSummary.extract.length >= 40
        ? uzWikiSummary.extract
        : null) ||
      enWikiSummary?.extract ||
      (lang === 'uz' ? ent.descriptions?.uz?.value : null) ||
      ent.descriptions?.en?.value ||
      (lang === 'uz' ? "Qisqacha ma'lumot mavjud emas." : 'No synopsis available yet.');

    const budgetInfo = getClaimFinancialMetric(ent, 'P2130', 'production_budget');
    const revenueInfo = getClaimFinancialMetric(ent, 'P2142', 'worldwide_box_office');
    const wikipediaTitle =
      lang === 'uz' && ent.sitelinks?.uzwiki?.title
        ? { lang: 'uz', title: ent.sitelinks.uzwiki.title }
        : ent.sitelinks?.enwiki?.title
        ? { lang: 'en', title: ent.sitelinks.enwiki.title }
        : null;

    return {
      id: `wd:${cleanId}`,
      tmdbId: null,
      imdbId,
      wikidataId: cleanId,
      sourceProvider: 'wikidata',
      title: enTitle,
      originalTitle: enTitle,
      tagline: ent.descriptions?.en?.value || null,
      releaseDate: date,
      releaseYear: year,
      overview: localizedOverview,
      runtime: getClaimDuration(ent),
      genres,
      posterPath: posterUrl,
      backdropPath: null,
      originalLanguage: 'en',
      productionCountries: countryIds.map((id) => labels.get(id) || '').filter(Boolean),
      productionCompanies: studioIds.map((id) => labels.get(id) || '').filter(Boolean),
      director,
      writers,
      cast,
      ratings,
      certification: null,
      releaseStatus: 'Released',
      budget: budgetInfo?.amount ?? null,
      revenue: revenueInfo?.amount ?? null,
      budgetInfo,
      revenueInfo,
      awards: awardsText,
      mediaType: getWikidataMediaType(ent),
      keywords: [],
      videos: [],
      images: { backdrops: [], posters: [] },
      externalLinks: {
        homepage: getClaimString(ent, 'P856'),
        imdbUrl: imdbId ? `https://www.imdb.com/title/${imdbId}/` : null,
        tmdbUrl: null,
        wikidataUrl: `https://www.wikidata.org/wiki/${cleanId}`,
        wikipediaUrl: wikipediaTitle
          ? `https://${wikipediaTitle.lang}.wikipedia.org/wiki/${encodeURIComponent(wikipediaTitle.title.replace(/ /g, '_'))}`
          : null,
      },
      similar: [],
      recommendations: [],
      popularity: 20,
      metadataUpdatedAt: new Date().toISOString(),
    };
  });
  return value;
}

export async function getWikidataPersonProfile(
  personName: string,
  lang: 'en' | 'uz' = 'en'
): Promise<PersonProfileDetail | null> {
  const cleanName = personName.trim();
  if (!cleanName) return null;

  const { value } = await movieCache.getOrLoad<PersonProfileDetail | null>(
    `wd:person:${lang}:${cleanName.toLowerCase()}`,
    1000 * 60 * 60 * 12,
    async () => {
      try {
        const [wikiEn, wikiUz, searchWd] = await Promise.all([
          fetchWikipediaSummary(cleanName, 'en'),
          lang === 'uz' ? fetchWikipediaSummary(cleanName, 'uz') : Promise.resolve(null),
          searchWikidataMovies(cleanName).catch(() => ({ results: [] as MovieSummary[] })),
        ]);

        const bio =
          (lang === 'uz' && wikiUz?.extract ? wikiUz.extract : null) ||
          wikiEn?.extract ||
          null;
        const photo =
          wikiEn?.originalimage?.source ||
          wikiEn?.thumbnail?.source ||
          wikiUz?.originalimage?.source ||
          wikiUz?.thumbnail?.source ||
          null;

        if (!bio && !photo && searchWd.results.length === 0) {
          return null;
        }

        return {
          id: 0,
          name: cleanName,
          bio,
          profilePath: photo,
          knownForDepartment: null,
          birthday: null,
          placeOfBirth: null,
          imdbUrl: null,
          tmdbUrl: null,
          wikipediaUrl: `https://${lang === 'uz' && wikiUz ? 'uz' : 'en'}.wikipedia.org/wiki/${encodeURIComponent(cleanName.replace(/ /g, '_'))}`,
          movies: searchWd.results.slice(0, 6),
        };
      } catch {
        return null;
      }
    }
  );
  return value;
}

export async function getWikidataRtSlugByImdbId(imdbId: string | null | undefined): Promise<string | null> {
  if (!imdbId || !/^tt\d{5,}$/.test(imdbId)) return null;
  try {
    const details = await getWikidataMovieDetailsByImdbId(imdbId);
    const rtRating = details?.ratings.find((r) => r.providerId === 'rotten_tomatoes_critics' && r.sourceUrl);
    if (rtRating?.sourceUrl) {
      return rtRating.sourceUrl.replace(/^https?:\/\/www\.rottentomatoes\.com\//, '');
    }
    return null;
  } catch {
    return null;
  }
}

interface WikidataListSearchResponse {
  query?: {
    search?: Array<{ title: string }>;
  };
}

export async function getWikidataMovieDetailsByImdbId(
  imdbId: string,
  lang: 'en' | 'uz' = 'en'
): Promise<Movie | null> {
  if (!/^tt\d{5,}$/.test(imdbId)) return null;
  try {
    const { value: qid } = await movieCache.getOrLoad<string | null>(
      `wd:byimdb:${imdbId}`,
      1000 * 60 * 60 * 24,
      async () => {
        const res = await fetchJsonWithRetry<WikidataListSearchResponse>(
          'Wikidata',
          `https://www.wikidata.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
            `haswbstatement:P345=${imdbId}`
          )}&srlimit=1&format=json`,
          { headers: WIKIMEDIA_HEADERS },
          { timeoutMs: 4500, retries: 0 }
        );
        return res.query?.search?.[0]?.title || null;
      }
    );
    if (!qid) return null;
    return await getWikidataMovieDetails(qid, lang);
  } catch {
    return null;
  }
}

export async function discoverWikidataMovies(
  category: string,
  lang: 'en' | 'uz' = 'en'
): Promise<{ results: MovieSummary[]; totalPages: number }> {
  const ids = (WIKIDATA_CURATED_DISCOVERY_IDS[category] || WIKIDATA_CURATED_DISCOVERY_IDS.trending).slice(0, 6);
  const { value } = await movieCache.getOrLoad<{ results: MovieSummary[]; totalPages: number }>(
    `wd:discover:v2:${lang}:${category}`,
    1000 * 60 * 60 * 24,
    async () => {
      const batches = [ids.slice(0, 3), ids.slice(3, 6)].filter((b) => b.length > 0);
      const responses = await Promise.all(
        batches.map((batch) =>
          fetchJsonWithRetry<WikidataEntitiesResponse>(
            'Wikidata',
            `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${batch.join('|')}&props=labels|descriptions|claims|sitelinks&languages=en|uz&languagefallback=1&format=json`,
            { headers: WIKIMEDIA_HEADERS },
            { timeoutMs: 10000, retries: 0 }
          )
        )
      );
      const entityMap: Record<string, WikidataEntity> = {};
      for (const r of responses) {
        Object.assign(entityMap, r.entities || {});
      }
      const films = ids
        .map((id) => entityMap[id])
        .filter((ent): ent is WikidataEntity => Boolean(ent));
      const results = await hydrateWikidataSummaries(films, lang);
      return { results, totalPages: 1 };
    }
  );
  return value;
}
