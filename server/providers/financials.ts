import type {
  InflationAdjustmentInfo,
  MovieBoxOfficeBreakdown,
  MovieSummary,
} from '../../src/types/movie.ts';
import {
  getFinancialBreakdownCacheBatch,
  saveFinancialBreakdownCacheBatch,
} from '../../src/db/repository.ts';
import { movieCache } from '../lib/cache.ts';
import { lookupBoxOfficeMojoTitleFinancials } from './charts.ts';

export interface ResolvedMovieFinancials {
  budgetAmount: number | null;
  worldwideAmount: number | null;
  domesticAmount: number | null;
  internationalAmount: number | null;
  openingWeekendAmount: number | null;
  budgetSource: string | null;
  worldwideSource: string | null;
  domesticSource: string | null;
  openingSource: string | null;
  enwikiTitle: string | null;
  checked: boolean;
}

export const CPI_REFERENCE_YEAR = 2025;

// Historical US Bureau of Labor Statistics CPI-U Annual Averages (1982-84 = 100)
const US_BLS_CPI_U_ANNUAL: Record<number, number> = {
  1913: 9.9, 1914: 10.0, 1915: 10.1, 1916: 10.9, 1917: 12.8, 1918: 15.1, 1919: 17.3,
  1920: 20.0, 1921: 17.9, 1922: 16.8, 1923: 17.1, 1924: 17.1, 1925: 17.5, 1926: 17.7,
  1927: 17.4, 1928: 17.1, 1929: 17.1, 1930: 16.7, 1931: 15.2, 1932: 13.7, 1933: 13.0,
  1934: 13.4, 1935: 13.7, 1936: 13.9, 1937: 14.4, 1938: 14.1, 1939: 13.9, 1940: 14.0,
  1941: 14.7, 1942: 16.3, 1943: 17.3, 1944: 17.6, 1945: 18.0, 1946: 19.5, 1947: 22.3,
  1948: 24.1, 1949: 23.8, 1950: 24.1, 1951: 26.0, 1952: 26.5, 1953: 26.7, 1954: 26.9,
  1955: 26.8, 1956: 27.2, 1957: 28.1, 1958: 28.9, 1959: 29.1, 1960: 29.6, 1961: 29.9,
  1962: 30.2, 1963: 30.6, 1964: 31.0, 1965: 31.5, 1966: 32.4, 1967: 33.4, 1968: 34.8,
  1969: 36.7, 1970: 38.8, 1971: 40.5, 1972: 41.8, 1973: 44.4, 1974: 49.3, 1975: 53.8,
  1976: 56.9, 1977: 60.6, 1978: 65.2, 1979: 72.6, 1980: 82.4, 1981: 90.9, 1982: 96.5,
  1983: 99.6, 1984: 103.9, 1985: 107.6, 1986: 109.6, 1987: 113.6, 1988: 118.3, 1989: 124.0,
  1990: 130.7, 1991: 136.2, 1992: 140.3, 1993: 144.5, 1994: 148.2, 1995: 152.4, 1996: 156.9,
  1997: 160.5, 1998: 163.0, 1999: 166.6, 2000: 172.2, 2001: 177.1, 2002: 179.9, 2003: 184.0,
  2004: 188.9, 2005: 195.3, 2006: 201.6, 2007: 207.3, 2008: 215.3, 2009: 214.5, 2010: 218.1,
  2011: 224.9, 2012: 229.6, 2013: 233.0, 2014: 236.7, 2015: 237.0, 2016: 240.0, 2017: 245.1,
  2018: 251.1, 2019: 255.7, 2020: 258.8, 2021: 271.0, 2022: 292.7, 2023: 304.7, 2024: 313.7,
  2025: 321.5,
};

export function getUsCpiIndex(year: number): number | null {
  if (!Number.isInteger(year) || year < 1913) return null;
  if (year >= CPI_REFERENCE_YEAR) return US_BLS_CPI_U_ANNUAL[CPI_REFERENCE_YEAR];
  return US_BLS_CPI_U_ANNUAL[year] ?? null;
}

export function adjustUsDomesticForInflation(
  domesticAmount: number | null | undefined,
  releaseYear: number | null | undefined,
  lang: 'en' | 'uz' = 'en',
  referenceYear = CPI_REFERENCE_YEAR
): InflationAdjustmentInfo | null {
  if (!domesticAmount || !Number.isFinite(domesticAmount) || domesticAmount <= 0) return null;
  if (!releaseYear || !Number.isInteger(releaseYear) || releaseYear < 1913 || releaseYear > referenceYear) {
    return null;
  }

  const cpiReleaseYear = getUsCpiIndex(releaseYear);
  const cpiReferenceYear = getUsCpiIndex(referenceYear);
  if (!cpiReleaseYear || !cpiReferenceYear || cpiReleaseYear <= 0) return null;

  const adjustedAmount = Math.round(domesticAmount * (cpiReferenceYear / cpiReleaseYear));
  return {
    nominalAmount: Math.round(domesticAmount),
    adjustedAmount,
    currency: 'USD',
    marketScope: 'US Domestic',
    releaseYear,
    referenceYear,
    indexSource: 'US BLS CPI-U Annual Average',
    cpiReleaseYear,
    cpiReferenceYear,
    note:
      lang === 'uz'
        ? `Faqat AQSh ichki kassasiga (USD) AQSh BLS CPI-U yillik o'rtacha indeksi (${releaseYear} → ${referenceYear}) qo'llanildi; jahon bo'yicha ko'p valyutali daromadga ekstrapolyatsiya qilinmaydi.`
        : `Adjusted strictly on US Domestic gross (USD) using US BLS CPI-U annual averages (${releaseYear} → ${referenceYear}); worldwide multi-currency totals are not extrapolated via US CPI.`,
  };
}

export function computeGrossToBudgetMultiple(
  worldwideAmount: number | null | undefined,
  budgetAmount: number | null | undefined
): number | null {
  if (
    typeof worldwideAmount !== 'number' ||
    typeof budgetAmount !== 'number' ||
    !Number.isFinite(worldwideAmount) ||
    !Number.isFinite(budgetAmount) ||
    worldwideAmount <= 0 ||
    budgetAmount < 1000
  ) {
    return null;
  }
  return Number((worldwideAmount / budgetAmount).toFixed(2));
}

export function buildMovieBoxOfficeBreakdown(
  params: {
    worldwideAmount?: number | null;
    domesticAmount?: number | null;
    internationalAmount?: number | null;
    openingWeekendAmount?: number | null;
    budgetAmount?: number | null;
    budgetUndisclosed?: boolean;
    releaseYear?: number | null;
    sources?: MovieBoxOfficeBreakdown['sources'];
  },
  lang: 'en' | 'uz' = 'en'
): MovieBoxOfficeBreakdown {
  const worldwideAmount =
    typeof params.worldwideAmount === 'number' && params.worldwideAmount > 0
      ? Math.round(params.worldwideAmount)
      : null;
  const domesticAmount =
    typeof params.domesticAmount === 'number' && params.domesticAmount > 0
      ? Math.round(params.domesticAmount)
      : null;
  const internationalAmount =
    typeof params.internationalAmount === 'number' && params.internationalAmount > 0
      ? Math.round(params.internationalAmount)
      : worldwideAmount && domesticAmount && worldwideAmount > domesticAmount
      ? Math.round(worldwideAmount - domesticAmount)
      : null;
  const openingWeekendAmount =
    typeof params.openingWeekendAmount === 'number' && params.openingWeekendAmount > 0
      ? Math.round(params.openingWeekendAmount)
      : null;
  const budgetAmount =
    typeof params.budgetAmount === 'number' && params.budgetAmount > 0
      ? Math.round(params.budgetAmount)
      : null;

  const inflationAdjustedDomestic = adjustUsDomesticForInflation(domesticAmount, params.releaseYear, lang);
  const inflationUnavailableReason = inflationAdjustedDomestic
    ? null
    : !domesticAmount
    ? lang === 'uz'
      ? "Inflyatsiya hisobi uchun AQSh ichki kassasi ma'lumoti topilmadi."
      : 'Verified US Domestic gross unavailable for CPI adjustment.'
    : lang === 'uz'
    ? 'Chiqarilgan yil CPI-U indeksi oralig‘ida emas.'
    : 'Release year is outside the supported 1913–2025 US BLS CPI-U range.';

  return {
    worldwideAmount,
    domesticAmount,
    internationalAmount,
    openingWeekendAmount,
    budgetAmount,
    grossToBudgetMultiple: computeGrossToBudgetMultiple(worldwideAmount, budgetAmount),
    budgetUndisclosed: Boolean(params.budgetUndisclosed && !budgetAmount),
    inflationAdjustedDomestic,
    inflationUnavailableReason,
    sources: {
      worldwide: params.sources?.worldwide ?? null,
      domestic: params.sources?.domestic ?? null,
      opening: params.sources?.opening ?? null,
      budget: params.sources?.budget ?? null,
    },
  };
}

const WIKIMEDIA_HEADERS = {
  'User-Agent': 'CinePick/1.0 (https://cinepick.app; support@cinepick.app)',
  Accept: 'application/json',
};

function parseUsdTokenToAmount(rawSnippet: string): number | null {
  if (!rawSnippet) return null;
  const cleaned = rawSnippet
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, ' ')
    .replace(/<ref[^>]*\/>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(/\{\{[^}]*\}\}/g, ' ')
    .replace(/[–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

  const rangeMatch = cleaned.match(
    /(?:US\s*)?\$\s*(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)\s*(billion|million|thousand|[bm])\b/i
  );
  if (rangeMatch) {
    const low = Number(rangeMatch[1].replace(/,/g, ''));
    const high = Number(rangeMatch[2].replace(/,/g, ''));
    const unit = rangeMatch[3].toLowerCase();
    if (Number.isFinite(low) && Number.isFinite(high)) {
      const mid = (low + high) / 2;
      const mult =
        unit === 'billion' || unit === 'b'
          ? 1_000_000_000
          : unit === 'million' || unit === 'm'
          ? 1_000_000
          : 1_000;
      return Math.round(mid * mult);
    }
  }

  const singleUnitMatch = cleaned.match(
    /(?:US\s*)?\$\s*(\d+(?:[.,]\d+)?)\s*(billion|million|thousand|[bm])\b/i
  );
  if (singleUnitMatch) {
    const num = Number(singleUnitMatch[1].replace(/,/g, ''));
    const unit = singleUnitMatch[2].toLowerCase();
    if (Number.isFinite(num) && num > 0) {
      const mult =
        unit === 'billion' || unit === 'b'
          ? 1_000_000_000
          : unit === 'million' || unit === 'm'
          ? 1_000_000
          : 1_000;
      return Math.round(num * mult);
    }
  }

  const exactMatch = cleaned.match(/(?:US\s*)?\$\s*([\d,]{5,})/);
  if (exactMatch) {
    const val = Number(exactMatch[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val > 1000) return Math.round(val);
  }

  return null;
}

export function parseWikipediaInfoboxFinancials(wikitext: string): {
  budgetAmount: number | null;
  worldwideAmount: number | null;
} {
  const budgetLine = wikitext.match(/^\s*\|\s*budget\s*=\s*([^\n]+)/im)?.[1] || '';
  const grossLine = wikitext.match(/^\s*\|\s*gross\s*=\s*([^\n]+)/im)?.[1] || '';

  return {
    budgetAmount: parseUsdTokenToAmount(budgetLine),
    worldwideAmount: parseUsdTokenToAmount(grossLine),
  };
}

interface WikidataSparqlResponse {
  results?: {
    bindings?: Array<{
      imdb?: { value?: string };
      budget?: { value?: string };
      unit?: { value?: string };
      boxoffice?: { value?: string };
      enwiki?: { value?: string };
    }>;
  };
}

interface WikipediaPagesResponse {
  query?: {
    normalized?: Array<{ from: string; to: string }>;
    redirects?: Array<{ from: string; to: string }>;
    pages?: Record<
      string,
      {
        title?: string;
        missing?: string;
        revisions?: Array<{ '*'?: string; slots?: { main?: { '*'?: string } } }>;
      }
    >;
  };
}

async function queryWikidataFinancialsBatch(
  imdbIds: string[]
): Promise<Map<string, ResolvedMovieFinancials>> {
  const result = new Map<string, ResolvedMovieFinancials>();
  const cleanIds = Array.from(new Set(imdbIds.filter((id) => /^tt\d{5,}$/i.test(id)))).slice(0, 30);
  if (cleanIds.length === 0) return result;

  const valuesClause = cleanIds.map((id) => `"${id}"`).join(' ');
  const sparql = `
    SELECT ?imdb ?budget ?unit ?boxoffice ?enwiki WHERE {
      VALUES ?imdb { ${valuesClause} }
      ?item wdt:P345 ?imdb .
      OPTIONAL {
        ?item p:P2130 ?bStmt .
        ?bStmt psv:P2130 [ wikibase:quantityAmount ?budget ; wikibase:quantityUnit ?unit ] .
      }
      OPTIONAL { ?item wdt:P2142 ?boxoffice . }
      OPTIONAL { ?enwiki schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
    }
  `;

  try {
    const res = await fetch(
      `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
      {
        headers: {
          ...WIKIMEDIA_HEADERS,
          Accept: 'application/sparql-results+json',
        },
        signal: AbortSignal.timeout(2200),
      }
    );
    if (!res.ok) return result;
    const json = (await res.json()) as WikidataSparqlResponse;

    for (const row of json.results?.bindings || []) {
      const imdbId = row.imdb?.value;
      if (!imdbId) continue;

      const cur: ResolvedMovieFinancials = result.get(imdbId) || {
        budgetAmount: null,
        worldwideAmount: null,
        domesticAmount: null,
        internationalAmount: null,
        openingWeekendAmount: null,
        budgetSource: null,
        worldwideSource: null,
        domesticSource: null,
        openingSource: null,
        enwikiTitle: null,
        checked: true,
      };

      const rawBudget = row.budget?.value ? Number(row.budget.value) : NaN;
      const unitUri = row.unit?.value || '';
      const isUsd = !unitUri || unitUri.endsWith('/Q4917');
      if (isUsd && Number.isFinite(rawBudget) && rawBudget > 1000 && !cur.budgetAmount) {
        cur.budgetAmount = Math.round(rawBudget);
        cur.budgetSource = 'Wikidata';
      }

      const rawGross = row.boxoffice?.value ? Number(row.boxoffice.value) : NaN;
      if (Number.isFinite(rawGross) && rawGross > 1000 && !cur.worldwideAmount) {
        cur.worldwideAmount = Math.round(rawGross);
        cur.worldwideSource = 'Wikidata';
      }

      if (row.enwiki?.value && !cur.enwikiTitle) {
        const slug = row.enwiki.value.split('/wiki/')[1];
        if (slug) cur.enwikiTitle = decodeURIComponent(slug).replace(/_/g, ' ');
      }

      result.set(imdbId, cur);
    }
  } catch {
    // non-fatal; fall back cleanly
  }

  return result;
}

async function queryWikipediaBudgetsBatch(
  titles: string[]
): Promise<Map<string, { budgetAmount: number | null; worldwideAmount: number | null }>> {
  const map = new Map<string, { budgetAmount: number | null; worldwideAmount: number | null }>();
  const unique = Array.from(new Set(titles.map((t) => t.trim()).filter(Boolean))).slice(0, 30);
  if (unique.length === 0) return map;

  try {
    const url =
      `https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvsection=0` +
      `&titles=${encodeURIComponent(unique.join('|'))}&format=json&redirects=1`;
    const res = await fetch(url, {
      headers: WIKIMEDIA_HEADERS,
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return map;
    const json = (await res.json()) as WikipediaPagesResponse;

    const aliasMap = new Map<string, string>();
    for (const n of json.query?.normalized || []) {
      aliasMap.set(n.to, n.from);
    }
    for (const r of json.query?.redirects || []) {
      const origin = aliasMap.get(r.from) || r.from;
      aliasMap.set(r.to, origin);
    }

    for (const page of Object.values(json.query?.pages || {})) {
      if (!page?.title || page.missing !== undefined) continue;
      const rev = page.revisions?.[0];
      const text = rev?.['*'] || rev?.slots?.main?.['*'] || '';
      if (!text) continue;
      const parsed = parseWikipediaInfoboxFinancials(text);
      const keysToSet = new Set([page.title, aliasMap.get(page.title)].filter(Boolean) as string[]);
      for (const k of keysToSet) {
        map.set(k.toLowerCase(), parsed);
      }
    }
  } catch {
    // non-fatal
  }

  return map;
}

export async function lookupSingleWikipediaFinancials(params: {
  title: string;
  year?: number | null;
  enwikiTitle?: string | null;
}): Promise<{ budgetAmount: number | null; worldwideAmount: number | null } | null> {
  const candidates: string[] = [];
  if (params.enwikiTitle) candidates.push(params.enwikiTitle);
  const cleanTitle = params.title.trim();
  if (cleanTitle) {
    if (params.year) {
      candidates.push(`${cleanTitle} (${params.year} film)`);
    }
    candidates.push(`${cleanTitle} (film)`);
    candidates.push(cleanTitle);
  }
  if (candidates.length === 0) return null;

  const cacheKey = `wiki:fin:v1:${candidates[0].toLowerCase()}|${params.year ?? ''}`;
  const hit = movieCache.get<{ budgetAmount: number | null; worldwideAmount: number | null } | null>(cacheKey);
  if (hit && !hit.isStale) return hit.value;

  const { value } = await movieCache.getOrLoad<{
    budgetAmount: number | null;
    worldwideAmount: number | null;
  } | null>(cacheKey, 1000 * 60 * 60 * 12, async () => {
    const batch = await queryWikipediaBudgetsBatch(candidates.slice(0, 4));
    for (const cand of candidates) {
      const hitVal = batch.get(cand.toLowerCase());
      if (hitVal && (hitVal.budgetAmount || hitVal.worldwideAmount)) {
        return hitVal;
      }
    }
    return null;
  });

  return value;
}

export async function hydrateBoxOfficeBatchFinancials(
  items: MovieSummary[],
  lang: 'en' | 'uz' = 'en',
  options: { requireBomBreakdown?: boolean } = {}
): Promise<void> {
  const imdbIdsAll = items.map((m) => m.imdbId).filter((id): id is string => Boolean(id));
  const dbFinancials = await getFinancialBreakdownCacheBatch(imdbIdsAll).catch(() => new Map());

  const needFetch: MovieSummary[] = [];

  for (const item of items) {
    if (!item.imdbId) continue;
    const dbHit = dbFinancials.get(item.imdbId.toLowerCase());
    if (dbHit) {
      if (!item.budgetAmount && dbHit.budgetAmount) {
        item.budgetAmount = dbHit.budgetAmount;
        item.budgetUndisclosed = false;
      }
      if (!item.boxOfficeAmount && dbHit.worldwideAmount) {
        item.boxOfficeAmount = dbHit.worldwideAmount;
      }
      item.boxOfficeBreakdown = buildMovieBoxOfficeBreakdown(
        {
          worldwideAmount: item.boxOfficeAmount ?? dbHit.worldwideAmount,
          domesticAmount: item.boxOfficeBreakdown?.domesticAmount ?? dbHit.domesticAmount,
          internationalAmount: item.boxOfficeBreakdown?.internationalAmount ?? dbHit.internationalAmount,
          openingWeekendAmount: item.boxOfficeBreakdown?.openingWeekendAmount ?? dbHit.openingWeekendAmount,
          budgetAmount: item.budgetAmount ?? dbHit.budgetAmount,
          budgetUndisclosed: item.budgetUndisclosed ?? dbHit.budgetUndisclosed,
          releaseYear: item.releaseYear,
          sources: {
            worldwide: item.boxOfficeBreakdown?.sources?.worldwide ?? dbHit.sources?.worldwide ?? 'Box Office Mojo',
            domestic: item.boxOfficeBreakdown?.sources?.domestic ?? dbHit.sources?.domestic,
            opening: item.boxOfficeBreakdown?.sources?.opening ?? dbHit.sources?.opening,
            budget: item.boxOfficeBreakdown?.sources?.budget ?? dbHit.sources?.budget,
          },
        },
        lang
      );
    }

    const memHit = movieCache.get<ResolvedMovieFinancials>(`fin:resolved:v2:${item.imdbId}`);
    if (memHit && !memHit.isStale) {
      if (!item.budgetAmount && memHit.value.budgetAmount) {
        item.budgetAmount = memHit.value.budgetAmount;
        item.budgetUndisclosed = false;
      }
      if (!item.boxOfficeAmount && memHit.value.worldwideAmount) {
        item.boxOfficeAmount = memHit.value.worldwideAmount;
      }
      item.boxOfficeBreakdown = buildMovieBoxOfficeBreakdown(
        {
          worldwideAmount: item.boxOfficeAmount ?? memHit.value.worldwideAmount,
          domesticAmount: item.boxOfficeBreakdown?.domesticAmount ?? memHit.value.domesticAmount,
          internationalAmount: item.boxOfficeBreakdown?.internationalAmount ?? memHit.value.internationalAmount,
          openingWeekendAmount: item.boxOfficeBreakdown?.openingWeekendAmount ?? memHit.value.openingWeekendAmount,
          budgetAmount: item.budgetAmount ?? memHit.value.budgetAmount,
          releaseYear: item.releaseYear,
          sources: {
            worldwide: memHit.value.worldwideSource || item.boxOfficeBreakdown?.sources?.worldwide,
            domestic: memHit.value.domesticSource || item.boxOfficeBreakdown?.sources?.domestic,
            opening: memHit.value.openingSource || item.boxOfficeBreakdown?.sources?.opening,
            budget: memHit.value.budgetSource || item.boxOfficeBreakdown?.sources?.budget,
          },
        },
        lang
      );
    }

    const hasBudgetOrKnownUndisclosed = Boolean(item.budgetAmount || item.budgetUndisclosed);
    const hasBomBreakout = Boolean(
      item.boxOfficeBreakdown?.domesticAmount || item.boxOfficeBreakdown?.openingWeekendAmount
    );
    if (!hasBudgetOrKnownUndisclosed || (options.requireBomBreakdown && !hasBomBreakout)) {
      needFetch.push(item);
    } else if (!item.boxOfficeBreakdown) {
      item.boxOfficeBreakdown = buildMovieBoxOfficeBreakdown(
        {
          worldwideAmount: item.boxOfficeAmount,
          budgetAmount: item.budgetAmount,
          budgetUndisclosed: item.budgetUndisclosed,
          releaseYear: item.releaseYear,
        },
        lang
      );
    }
  }

  if (needFetch.length === 0) return;

  const imdbIds = needFetch.map((m) => m.imdbId!).filter(Boolean);

  const [wdMap, bomResults] = await Promise.all([
    queryWikidataFinancialsBatch(imdbIds),
    Promise.all(
      needFetch.slice(0, 18).map(async (item) => ({
        imdbId: item.imdbId!,
        fin: await lookupBoxOfficeMojoTitleFinancials(item.imdbId).catch(() => null),
      }))
    ),
  ]);

  const bomMap = new Map(bomResults.map((r) => [r.imdbId, r.fin]));
  const stillMissingForWiki: Array<{ item: MovieSummary; wikiTitle: string }> = [];
  const dbWrites: Array<{ imdbId: string; breakdown: MovieBoxOfficeBreakdown }> = [];

  for (const item of needFetch) {
    const imdbId = item.imdbId!;
    const wd = wdMap.get(imdbId);
    const bom = bomMap.get(imdbId);

    const budget = item.budgetAmount || bom?.budgetAmount || wd?.budgetAmount || null;
    const gross = item.boxOfficeAmount || bom?.worldwideAmount || wd?.worldwideAmount || null;
    const domestic = item.boxOfficeBreakdown?.domesticAmount ?? bom?.domesticAmount ?? null;
    const international = item.boxOfficeBreakdown?.internationalAmount ?? bom?.internationalAmount ?? null;
    const opening = item.boxOfficeBreakdown?.openingWeekendAmount ?? bom?.openingWeekendAmount ?? null;

    if (budget && budget > 0) {
      item.budgetAmount = budget;
      item.budgetUndisclosed = false;
    }
    if (gross && gross > 0 && !item.boxOfficeAmount) {
      item.boxOfficeAmount = gross;
    }

    const breakdown = buildMovieBoxOfficeBreakdown(
      {
        worldwideAmount: gross,
        domesticAmount: domestic,
        internationalAmount: international,
        openingWeekendAmount: opening,
        budgetAmount: budget,
        budgetUndisclosed: !budget && Boolean(bom?.budgetUndisclosed),
        releaseYear: item.releaseYear,
        sources: {
          worldwide: bom?.worldwideAmount
            ? 'Box Office Mojo'
            : wd?.worldwideAmount
            ? 'Wikidata'
            : item.boxOfficeBreakdown?.sources?.worldwide ?? null,
          domestic: domestic ? 'Box Office Mojo' : null,
          opening: opening ? 'Box Office Mojo' : null,
          budget: bom?.budgetAmount ? 'Box Office Mojo' : wd?.budgetAmount ? 'Wikidata' : null,
        },
      },
      lang
    );
    item.boxOfficeBreakdown = breakdown;

    if (budget || domestic || opening || gross) {
      movieCache.set(
        `fin:resolved:v2:${imdbId}`,
        {
          budgetAmount: budget,
          worldwideAmount: gross,
          domesticAmount: domestic,
          internationalAmount: international,
          openingWeekendAmount: opening,
          budgetSource: breakdown.sources.budget ?? null,
          worldwideSource: breakdown.sources.worldwide ?? null,
          domesticSource: breakdown.sources.domestic ?? null,
          openingSource: breakdown.sources.opening ?? null,
          enwikiTitle: wd?.enwikiTitle || null,
          checked: true,
        },
        1000 * 60 * 60 * 24
      );
      dbWrites.push({ imdbId, breakdown });
    }

    if (!budget) {
      const candidateWiki =
        wd?.enwikiTitle ||
        (item.releaseYear ? `${item.title} (${item.releaseYear} film)` : item.title);
      stillMissingForWiki.push({ item, wikiTitle: candidateWiki });
    }
  }

  if (stillMissingForWiki.length > 0) {
    const wikiTitles = stillMissingForWiki.flatMap((entry) => [
      entry.wikiTitle,
      entry.item.title,
    ]);
    const wikiMap = await queryWikipediaBudgetsBatch(wikiTitles);

    for (const entry of stillMissingForWiki) {
      const { item, wikiTitle } = entry;
      const imdbId = item.imdbId!;
      const hit =
        wikiMap.get(wikiTitle.toLowerCase()) ||
        wikiMap.get(item.title.toLowerCase());

      if (hit?.budgetAmount && hit.budgetAmount > 0) {
        item.budgetAmount = hit.budgetAmount;
        item.budgetUndisclosed = false;
        if (!item.boxOfficeAmount && hit.worldwideAmount) {
          item.boxOfficeAmount = hit.worldwideAmount;
        }
        const updatedBreakdown = buildMovieBoxOfficeBreakdown(
          {
            worldwideAmount: item.boxOfficeAmount ?? hit.worldwideAmount ?? null,
            domesticAmount: item.boxOfficeBreakdown?.domesticAmount ?? null,
            internationalAmount: item.boxOfficeBreakdown?.internationalAmount ?? null,
            openingWeekendAmount: item.boxOfficeBreakdown?.openingWeekendAmount ?? null,
            budgetAmount: hit.budgetAmount,
            releaseYear: item.releaseYear,
            sources: {
              ...(item.boxOfficeBreakdown?.sources || {}),
              worldwide:
                item.boxOfficeBreakdown?.sources?.worldwide ||
                (hit.worldwideAmount ? 'Wikipedia' : null),
              budget: 'Wikipedia',
            },
          },
          lang
        );
        item.boxOfficeBreakdown = updatedBreakdown;
        movieCache.set(
          `fin:resolved:v2:${imdbId}`,
          {
            budgetAmount: hit.budgetAmount,
            worldwideAmount: updatedBreakdown.worldwideAmount,
            domesticAmount: updatedBreakdown.domesticAmount,
            internationalAmount: updatedBreakdown.internationalAmount,
            openingWeekendAmount: updatedBreakdown.openingWeekendAmount,
            budgetSource: 'Wikipedia',
            worldwideSource: updatedBreakdown.sources.worldwide ?? null,
            domesticSource: updatedBreakdown.sources.domestic ?? null,
            openingSource: updatedBreakdown.sources.opening ?? null,
            enwikiTitle: wikiTitle,
            checked: true,
          },
          1000 * 60 * 60 * 24
        );
        dbWrites.push({ imdbId, breakdown: updatedBreakdown });
      } else if (wdMap.has(imdbId) || bomMap.get(imdbId)) {
        item.budgetUndisclosed = true;
        if (item.boxOfficeBreakdown) {
          item.boxOfficeBreakdown.budgetUndisclosed = true;
        }
      }
    }
  }

  if (dbWrites.length > 0) {
    void saveFinancialBreakdownCacheBatch(dbWrites);
  }
}
