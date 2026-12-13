import type { MovieSummary } from '../../src/types/movie.ts';
import { movieCache } from '../lib/cache.ts';
import { lookupBoxOfficeMojoTitleFinancials } from './charts.ts';

export interface ResolvedMovieFinancials {
  budgetAmount: number | null;
  worldwideAmount: number | null;
  budgetSource: string | null;
  enwikiTitle: string | null;
  checked: boolean;
}

const WIKIMEDIA_HEADERS = {
  'User-Agent': 'CinePick/1.0 (https://cinepick.app; support@cinepick.app)',
  Accept: 'application/json',
};

function parseUsdTokenToAmount(rawSnippet: string): number | null {
  if (!rawSnippet) return null;
  // Clean wiki markup, HTML entities, refs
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

  // Prioritize explicit US$ / $ figure over non-USD parenthetical figures like RMB/GBP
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
        budgetSource: null,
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

export async function hydrateBoxOfficeBatchFinancials(items: MovieSummary[]): Promise<void> {
  const needBudget: MovieSummary[] = [];

  for (const item of items) {
    if (typeof item.budgetAmount === 'number' && item.budgetAmount > 0) continue;
    if (!item.imdbId) continue;
    const cacheKey = `fin:resolved:v1:${item.imdbId}`;
    const cached = movieCache.get<ResolvedMovieFinancials>(cacheKey);
    if (cached && !cached.isStale && cached.value.budgetAmount) {
      item.budgetAmount = cached.value.budgetAmount;
      item.budgetUndisclosed = false;
      if (!item.boxOfficeAmount && cached.value.worldwideAmount) {
        item.boxOfficeAmount = cached.value.worldwideAmount;
      }
      continue;
    }
    needBudget.push(item);
  }

  if (needBudget.length === 0) return;

  const imdbIds = needBudget.map((m) => m.imdbId!).filter(Boolean);

  // Run 1 batched Wikidata SPARQL + Box Office Mojo HTML lookups in parallel
  const [wdMap, bomResults] = await Promise.all([
    queryWikidataFinancialsBatch(imdbIds),
    Promise.all(
      needBudget.map(async (item) => ({
        imdbId: item.imdbId!,
        fin: await lookupBoxOfficeMojoTitleFinancials(item.imdbId).catch(() => null),
      }))
    ),
  ]);

  const bomMap = new Map(bomResults.map((r) => [r.imdbId, r.fin]));
  const stillMissingForWiki: Array<{ item: MovieSummary; wikiTitle: string }> = [];

  for (const item of needBudget) {
    const imdbId = item.imdbId!;
    const wd = wdMap.get(imdbId);
    const bom = bomMap.get(imdbId);

    const budget = bom?.budgetAmount || wd?.budgetAmount || null;
    const gross = item.boxOfficeAmount || bom?.worldwideAmount || wd?.worldwideAmount || null;

    if (budget && budget > 0) {
      item.budgetAmount = budget;
      item.budgetUndisclosed = false;
      if (gross && !item.boxOfficeAmount) item.boxOfficeAmount = gross;
      movieCache.set(
        `fin:resolved:v1:${imdbId}`,
        {
          budgetAmount: budget,
          worldwideAmount: gross,
          budgetSource: bom?.budgetAmount ? 'Box Office Mojo' : 'Wikidata',
          enwikiTitle: wd?.enwikiTitle || null,
          checked: true,
        },
        1000 * 60 * 60 * 12
      );
    } else {
      const candidateWiki =
        wd?.enwikiTitle ||
        (item.releaseYear ? `${item.title} (${item.releaseYear} film)` : item.title);
      stillMissingForWiki.push({ item, wikiTitle: candidateWiki });
    }
  }

  // Batched Wikipedia infobox parse for any titles whose budget wasn't in BOM/Wikidata USD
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
        movieCache.set(
          `fin:resolved:v1:${imdbId}`,
          {
            budgetAmount: hit.budgetAmount,
            worldwideAmount: item.boxOfficeAmount || hit.worldwideAmount || null,
            budgetSource: 'Wikipedia',
            enwikiTitle: wikiTitle,
            checked: true,
          },
          1000 * 60 * 60 * 12
        );
      } else if (wdMap.has(imdbId) || bomMap.get(imdbId)) {
        // Truly not disclosed across BOM, Wikidata, and Wikipedia
        item.budgetUndisclosed = true;
      }
    }
  }
}
