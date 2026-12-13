import type { MovieSummary, Rating } from '../../src/types/movie.ts';
import { movieCache } from '../lib/cache.ts';
import { fetchJsonWithRetry } from '../lib/http.ts';
import {
  buildMetahubPosterUrl,
  ensureImdbRatingsIndex,
  lookupCinemetaMetadata,
  lookupImdbRatingSync,
} from './imdbRatings.ts';

interface ImdbSuggestResponse {
  d?: Array<{
    id: string;
    l: string;
    q?: string;
    qid?: string;
    rank?: number;
    s?: string;
    y?: number;
    i?: {
      imageUrl?: string;
      width?: number;
      height?: number;
    };
  }>;
}

interface WikiOpenSearchResponse {
  0: string;
  1: string[];
  2: string[];
  3: string[];
}

interface UzWikiGeneratorResponse {
  query?: {
    pages?: Record<
      string,
      {
        title?: string;
        extract?: string;
        thumbnail?: { source?: string };
        pageprops?: { wikibase_item?: string };
      }
    >;
  };
}

interface WikidataQuickResponse {
  entities?: Record<
    string,
    {
      id: string;
      labels?: Record<string, { value: string }>;
      claims?: Record<
        string,
        Array<{
          mainsnak?: {
            datavalue?: { value?: unknown };
          };
        }>
      >;
      sitelinks?: Record<string, { title: string }>;
    }
  >;
}

const WIKIMEDIA_HEADERS = {
  'User-Agent': 'CinePick/1.0 (https://cinepick.app; support@cinepick.app)',
};

function normalizeSearchKey(input: string): string {
  return input
    .toLowerCase()
    .replace(/[‘’ʻʼ`´]/g, "'")
    .replace(/o'|oʻ|o‘/g, "o'")
    .replace(/g'|gʻ|g‘/g, "g'")
    .replace(/\s+/g, ' ')
    .trim();
}

// Fast local prefix index of widely-searched classics/modern movies, series & animations (with Uzbek aliases)
const INSTANT_SEED_INDEX: Array<{
  imdbId: string;
  title: string;
  uzAliases?: string[];
  year: number;
  runtime?: number;
  cast: string;
  genres: string[];
  mediaType?: 'movie' | 'series' | 'animation';
}> = [
  { imdbId: 'tt1375666', title: 'Inception', uzAliases: ['muqaddima', 'ibtido', 'tush'], year: 2010, runtime: 148, cast: 'Leonardo DiCaprio, Joseph Gordon-Levitt', genres: ['Action', 'Sci-Fi'], mediaType: 'movie' },
  { imdbId: 'tt0816692', title: 'Interstellar', uzAliases: ['yulduzlararo'], year: 2014, runtime: 169, cast: 'Matthew McConaughey, Anne Hathaway', genres: ['Adventure', 'Sci-Fi'], mediaType: 'movie' },
  { imdbId: 'tt1877830', title: 'The Batman', uzAliases: ['betmen'], year: 2022, runtime: 176, cast: 'Robert Pattinson, Zoë Kravitz', genres: ['Action', 'Crime'], mediaType: 'movie' },
  { imdbId: 'tt0468569', title: 'The Dark Knight', uzAliases: ['qora ritsar', 'zulmat ritsari'], year: 2008, runtime: 152, cast: 'Christian Bale, Heath Ledger', genres: ['Action', 'Crime'], mediaType: 'movie' },
  { imdbId: 'tt15398776', title: 'Oppenheimer', uzAliases: ['oppengaymer'], year: 2023, runtime: 180, cast: 'Cillian Murphy, Emily Blunt', genres: ['Biography', 'Drama'], mediaType: 'movie' },
  { imdbId: 'tt15239678', title: 'Dune: Part Two', uzAliases: ['dyuna 2', 'qumtepa 2'], year: 2024, runtime: 166, cast: 'Timothée Chalamet, Zendaya', genres: ['Action', 'Sci-Fi'], mediaType: 'movie' },
  { imdbId: 'tt1160419', title: 'Dune', uzAliases: ['dyuna', 'qumtepa'], year: 2021, runtime: 155, cast: 'Timothée Chalamet, Rebecca Ferguson', genres: ['Adventure', 'Sci-Fi'], mediaType: 'movie' },
  { imdbId: 'tt6751668', title: 'Parasite', uzAliases: ['parazit', 'tekinxorlar'], year: 2019, runtime: 132, cast: 'Song Kang-ho, Lee Sun-kyun', genres: ['Drama', 'Thriller'], mediaType: 'movie' },
  { imdbId: 'tt0111161', title: 'The Shawshank Redemption', uzAliases: ['shoushenkdan qochish', 'shoushenk', 'shawshank'], year: 1994, runtime: 142, cast: 'Tim Robbins, Morgan Freeman', genres: ['Drama'], mediaType: 'movie' },
  { imdbId: 'tt0068646', title: 'The Godfather', uzAliases: ["cho'qintirgan ota", 'choqintirgan ota'], year: 1972, runtime: 175, cast: 'Marlon Brando, Al Pacino', genres: ['Crime', 'Drama'], mediaType: 'movie' },
  { imdbId: 'tt0133093', title: 'The Matrix', uzAliases: ['matritsa'], year: 1999, runtime: 136, cast: 'Keanu Reeves, Laurence Fishburne', genres: ['Action', 'Sci-Fi'], mediaType: 'movie' },
  { imdbId: 'tt0109830', title: 'Forrest Gump', uzAliases: ['forrest gamp'], year: 1994, runtime: 142, cast: 'Tom Hanks, Robin Wright', genres: ['Drama', 'Romance'], mediaType: 'movie' },
  { imdbId: 'tt0137523', title: 'Fight Club', uzAliases: ['jang klubi', 'jangchi klub'], year: 1999, runtime: 139, cast: 'Brad Pitt, Edward Norton', genres: ['Drama'], mediaType: 'movie' },
  { imdbId: 'tt0110912', title: 'Pulp Fiction', uzAliases: ['jinoiy asar', 'kriminal oqish'], year: 1994, runtime: 154, cast: 'John Travolta, Uma Thurman', genres: ['Crime', 'Drama'], mediaType: 'movie' },
  { imdbId: 'tt1130884', title: 'Shutter Island', uzAliases: ["la'natlangan orol", 'lanatlangan orol', 'shatter oroli'], year: 2010, runtime: 138, cast: 'Leonardo DiCaprio, Mark Ruffalo', genres: ['Mystery', 'Thriller'], mediaType: 'movie' },
  { imdbId: 'tt0482571', title: 'The Prestige', uzAliases: ['prestij', 'obro'], year: 2006, runtime: 130, cast: 'Christian Bale, Hugh Jackman', genres: ['Drama', 'Mystery'], mediaType: 'movie' },
  { imdbId: 'tt0114369', title: 'Se7en', uzAliases: ['yetti'], year: 1995, runtime: 127, cast: 'Brad Pitt, Morgan Freeman', genres: ['Crime', 'Mystery'], mediaType: 'movie' },
  { imdbId: 'tt0172495', title: 'Gladiator', uzAliases: ['gladiator'], year: 2000, runtime: 155, cast: 'Russell Crowe, Joaquin Phoenix', genres: ['Action', 'Drama'], mediaType: 'movie' },
  { imdbId: 'tt2582802', title: 'Whiplash', uzAliases: ['qamchi', 'viplash'], year: 2014, runtime: 106, cast: 'Miles Teller, J.K. Simmons', genres: ['Drama', 'Music'], mediaType: 'movie' },
  { imdbId: 'tt7286456', title: 'Joker', uzAliases: ['joker'], year: 2019, runtime: 122, cast: 'Joaquin Phoenix, Robert De Niro', genres: ['Crime', 'Drama'], mediaType: 'movie' },
  { imdbId: 'tt0372784', title: 'Batman Begins', uzAliases: ['betmen boshlanishi'], year: 2005, runtime: 140, cast: 'Christian Bale, Michael Caine', genres: ['Action', 'Crime'], mediaType: 'movie' },
  { imdbId: 'tt1856101', title: 'Blade Runner 2049', uzAliases: ['tig ustida yuguruvchi 2049'], year: 2017, runtime: 164, cast: 'Ryan Gosling, Harrison Ford', genres: ['Action', 'Sci-Fi'], mediaType: 'movie' },
  { imdbId: 'tt2543164', title: 'Arrival', uzAliases: ['kelish', 'tashrif'], year: 2016, runtime: 116, cast: 'Amy Adams, Jeremy Renner', genres: ['Drama', 'Sci-Fi'], mediaType: 'movie' },
  { imdbId: 'tt0120689', title: 'The Green Mile', uzAliases: ['yashil mil', 'yashil milya'], year: 1999, runtime: 189, cast: 'Tom Hanks, Michael Clarke Duncan', genres: ['Crime', 'Drama'], mediaType: 'movie' },
  { imdbId: 'tt0108052', title: "Schindler's List", uzAliases: ["shindler ro'yxati", 'shindler royxati'], year: 1993, runtime: 195, cast: 'Liam Neeson, Ralph Fiennes', genres: ['Biography', 'Drama'], mediaType: 'movie' },
  { imdbId: 'tt4633694', title: 'Spider-Man: Into the Spider-Verse', uzAliases: ["o'rgimchak odam", 'orgimchak odam'], year: 2018, runtime: 117, cast: 'Shameik Moore, Jake Johnson', genres: ['Animation', 'Action'], mediaType: 'animation' },
  { imdbId: 'tt9362722', title: 'Spider-Man: Across the Spider-Verse', uzAliases: ["o'rgimchak odam 2", 'orgimchak odam 2'], year: 2023, runtime: 140, cast: 'Shameik Moore, Hailee Steinfeld', genres: ['Animation', 'Action'], mediaType: 'animation' },
  { imdbId: 'tt0245429', title: 'Spirited Away', uzAliases: ['ruhlar olami', 'ruhlar bilan olib ketilganlar'], year: 2001, runtime: 125, cast: 'Daveigh Chase, Suzanne Pleshette', genres: ['Animation', 'Adventure'], mediaType: 'animation' },
  { imdbId: 'tt0910970', title: 'WALL·E', uzAliases: ['vall-i', 'valli'], year: 2008, runtime: 98, cast: 'Ben Burtt, Elissa Knight', genres: ['Animation', 'Sci-Fi'], mediaType: 'animation' },
  { imdbId: 'tt2948356', title: 'Zootopia', uzAliases: ['hayvonlar shahri', 'zootopiya'], year: 2016, runtime: 108, cast: 'Ginnifer Goodwin, Jason Bateman', genres: ['Animation', 'Adventure'], mediaType: 'animation' },
  { imdbId: 'tt0903747', title: 'Breaking Bad', uzAliases: ['yomonlik sari', 'ogir jinoyat'], year: 2008, runtime: 49, cast: 'Bryan Cranston, Aaron Paul', genres: ['Crime', 'Drama'], mediaType: 'series' },
  { imdbId: 'tt11126994', title: 'Arcane', uzAliases: ['arkeyn'], year: 2021, runtime: 41, cast: 'Hailee Steinfeld, Ella Purnell', genres: ['Animation', 'Action'], mediaType: 'animation' },
  { imdbId: 'tt7366338', title: 'Chernobyl', uzAliases: ['chernobil'], year: 2019, runtime: 60, cast: 'Jessie Buckley, Jared Harris', genres: ['Drama', 'History'], mediaType: 'series' },
  { imdbId: 'tt0944947', title: 'Game of Thrones', uzAliases: ["taxtlar o'yini", 'taxtlar oyini'], year: 2011, runtime: 57, cast: 'Emilia Clarke, Peter Dinklage', genres: ['Action', 'Adventure'], mediaType: 'series' },
  { imdbId: 'tt0417299', title: 'Avatar: The Last Airbender', uzAliases: ['avatar oxirgi havo sehrgari'], year: 2005, runtime: 23, cast: 'Zach Tyler Eisen, Mae Whitman', genres: ['Animation', 'Adventure'], mediaType: 'animation' },
  { imdbId: 'tt2560140', title: 'Attack on Titan', uzAliases: ['titanlar hujumi'], year: 2013, runtime: 24, cast: 'Yuki Kaji, Yui Ishikawa', genres: ['Animation', 'Action'], mediaType: 'animation' },
  { imdbId: 'tt1392190', title: 'Mad Max: Fury Road', uzAliases: ['telba maks'], year: 2015, runtime: 120, cast: 'Tom Hardy, Charlize Theron', genres: ['Action', 'Adventure'], mediaType: 'movie' },
  { imdbId: 'tt0407887', title: 'The Departed', uzAliases: ['murtadlar'], year: 2006, runtime: 151, cast: 'Leonardo DiCaprio, Matt Damon', genres: ['Crime', 'Thriller'], mediaType: 'movie' },
  { imdbId: 'tt0264464', title: 'Catch Me If You Can', uzAliases: ['meni tuta olsang tut'], year: 2002, runtime: 141, cast: 'Leonardo DiCaprio, Tom Hanks', genres: ['Biography', 'Crime'], mediaType: 'movie' },
  { imdbId: 'tt0167260', title: 'The Lord of the Rings: The Return of the King', year: 2003, runtime: 201, cast: 'Elijah Wood, Viggo Mortensen', genres: ['Adventure', 'Fantasy'], mediaType: 'movie' },
  { imdbId: 'tt0120737', title: 'The Lord of the Rings: The Fellowship of the Ring', year: 2001, runtime: 178, cast: 'Elijah Wood, Ian McKellen', genres: ['Adventure', 'Fantasy'], mediaType: 'movie' },
  { imdbId: 'tt0167261', title: 'The Lord of the Rings: The Two Towers', year: 2002, runtime: 179, cast: 'Elijah Wood, Viggo Mortensen', genres: ['Adventure', 'Fantasy'], mediaType: 'movie' },
  { imdbId: 'tt0076759', title: 'Star Wars: Episode IV - A New Hope', year: 1977, runtime: 121, cast: 'Mark Hamill, Harrison Ford', genres: ['Action', 'Adventure', 'Sci-Fi'], mediaType: 'movie' },
  { imdbId: 'tt0080684', title: 'Star Wars: Episode V - The Empire Strikes Back', year: 1980, runtime: 124, cast: 'Mark Hamill, Harrison Ford', genres: ['Action', 'Adventure', 'Sci-Fi'], mediaType: 'movie' },
  { imdbId: 'tt0099685', title: 'Goodfellas', year: 1990, runtime: 145, cast: 'Robert De Niro, Ray Liotta', genres: ['Crime', 'Drama'], mediaType: 'movie' },
  { imdbId: 'tt0102926', title: 'The Silence of the Lambs', year: 1991, runtime: 118, cast: 'Jodie Foster, Anthony Hopkins', genres: ['Crime', 'Thriller'], mediaType: 'movie' },
  { imdbId: 'tt0245712', title: 'Amores Perros', year: 2000, runtime: 154, cast: 'Emilio Echevarría, Gael García Bernal', genres: ['Drama', 'Thriller'], mediaType: 'movie' },
  { imdbId: 'tt0209144', title: 'Memento', year: 2000, runtime: 113, cast: 'Guy Pearce, Carrie-Anne Moss', genres: ['Mystery', 'Thriller'], mediaType: 'movie' },
  { imdbId: 'tt0364569', title: 'Oldboy', year: 2003, runtime: 120, cast: 'Choi Min-sik, Yoo Ji-tae', genres: ['Action', 'Drama', 'Mystery'], mediaType: 'movie' },
  { imdbId: 'tt0477348', title: 'No Country for Old Men', year: 2007, runtime: 122, cast: 'Tommy Lee Jones, Javier Bardem', genres: ['Crime', 'Drama', 'Thriller'], mediaType: 'movie' },
  { imdbId: 'tt0469494', title: 'There Will Be Blood', year: 2007, runtime: 158, cast: 'Daniel Day-Lewis, Paul Dano', genres: ['Drama'], mediaType: 'movie' },
  { imdbId: 'tt1675434', title: 'The Intouchables', year: 2011, runtime: 112, cast: 'François Cluzet, Omar Sy', genres: ['Comedy', 'Drama'], mediaType: 'movie' },
  { imdbId: 'tt2278388', title: 'The Grand Budapest Hotel', year: 2014, runtime: 99, cast: 'Ralph Fiennes, Tony Revolori', genres: ['Adventure', 'Comedy'], mediaType: 'movie' },
  { imdbId: 'tt5052448', title: 'Get Out', year: 2017, runtime: 104, cast: 'Daniel Kaluuya, Allison Williams', genres: ['Horror', 'Mystery', 'Thriller'], mediaType: 'movie' },
  { imdbId: 'tt8946378', title: 'Knives Out', year: 2019, runtime: 130, cast: 'Daniel Craig, Ana de Armas', genres: ['Comedy', 'Crime', 'Mystery'], mediaType: 'movie' },
  { imdbId: 'tt6710474', title: 'Everything Everywhere All at Once', year: 2022, runtime: 139, cast: 'Michelle Yeoh, Ke Huy Quan', genres: ['Action', 'Adventure', 'Sci-Fi'], mediaType: 'movie' },
  { imdbId: 'tt1745960', title: 'Top Gun: Maverick', year: 2022, runtime: 130, cast: 'Tom Cruise, Miles Teller', genres: ['Action', 'Drama'], mediaType: 'movie' },
  { imdbId: 'tt0110357', title: 'The Lion King', year: 1994, runtime: 88, cast: 'Matthew Broderick, Jeremy Irons', genres: ['Animation', 'Adventure', 'Drama'], mediaType: 'animation' },
  { imdbId: 'tt2380307', title: 'Coco', year: 2017, runtime: 105, cast: 'Anthony Gonzalez, Gael García Bernal', genres: ['Animation', 'Adventure', 'Family'], mediaType: 'animation' },
  { imdbId: 'tt5311514', title: 'Your Name.', year: 2016, runtime: 106, cast: 'Ryunosuke Kamiki, Mone Kamishiraishi', genres: ['Animation', 'Drama', 'Romance'], mediaType: 'animation' },
  { imdbId: 'tt3032476', title: 'Better Call Saul', year: 2015, runtime: 46, cast: 'Bob Odenkirk, Rhea Seehorn', genres: ['Crime', 'Drama'], mediaType: 'series' },
  { imdbId: 'tt2356777', title: 'True Detective', year: 2014, runtime: 55, cast: 'Matthew McConaughey, Woody Harrelson', genres: ['Crime', 'Drama', 'Mystery'], mediaType: 'series' },
  { imdbId: 'tt11280740', title: 'Severance', year: 2022, runtime: 50, cast: 'Adam Scott, Zach Cherry', genres: ['Drama', 'Mystery', 'Sci-Fi'], mediaType: 'series' },
  { imdbId: 'tt4574334', title: 'Stranger Things', year: 2016, runtime: 51, cast: 'Millie Bobby Brown, Finn Wolfhard', genres: ['Drama', 'Fantasy', 'Horror'], mediaType: 'series' },
  { imdbId: 'tt3581920', title: 'The Last of Us', year: 2023, runtime: 58, cast: 'Pedro Pascal, Bella Ramsey', genres: ['Action', 'Adventure', 'Drama'], mediaType: 'series' },
  { imdbId: 'tt5753856', title: 'Dark', year: 2017, runtime: 60, cast: 'Louis Hofmann, Karoline Eichhorn', genres: ['Crime', 'Drama', 'Mystery', 'Sci-Fi'], mediaType: 'series' },
];

const imdbSeedCache = new Map<string, MovieSummary>();

const ALLOWED_IMDB_QIDS = new Set([
  'movie',
  'tvMovie',
  'tvSpecial',
  'short',
  'tvShort',
  'tvSeries',
  'tvMiniSeries',
  'video',
]);

function inferMediaType(qid?: string, qText?: string, genres?: Array<{ name: string }>): MovieSummary['mediaType'] {
  if (genres?.some((g) => /animat|anime|cartoon/i.test(g.name))) return 'animation';
  if (qid === 'tvSeries' || qid === 'tvMiniSeries' || /series|mini-series/i.test(qText || '')) {
    return 'series';
  }
  return 'movie';
}

function buildSyncImdbRatings(imdbId: string): Rating[] {
  const entry = lookupImdbRatingSync(imdbId);
  if (!entry) return [];
  return [
    {
      provider: 'IMDb',
      providerId: 'imdb_omdb',
      value: entry.rating,
      displayValue: `${entry.rating.toFixed(1)}/10`,
      scale: '10',
      voteCount: entry.votes,
      sourceUrl: `https://www.imdb.com/title/${imdbId}/`,
      updatedAt: new Date().toISOString(),
      isAvailable: true,
      attributionNote: 'IMDb Official Dataset',
    },
  ];
}

function optimizeAmazonPosterUrl(url: string | undefined): string | null {
  if (!url) return null;
  return url.replace(/\._V1_.*\.jpg$/i, '._V1_UX600_.jpg');
}

export function getCachedSuggestSummary(id: string): MovieSummary | null {
  return imdbSeedCache.get(id) || null;
}

export async function lookupImdbSummaryById(id: string): Promise<MovieSummary | null> {
  const cached = imdbSeedCache.get(id);
  if (cached) {
    if (cached.ratings.length === 0 && cached.imdbId) {
      const syncRatings = buildSyncImdbRatings(cached.imdbId);
      if (syncRatings.length > 0) cached.ratings = syncRatings;
    }
    return cached;
  }

  if (!id.startsWith('imdb:')) return null;
  const imdbId = id.slice(5).trim();
  if (!/^tt\d{5,}$/.test(imdbId)) return null;

  await Promise.race([ensureImdbRatingsIndex(), new Promise((r) => setTimeout(r, 450))]);

  const seed = INSTANT_SEED_INDEX.find((s) => s.imdbId === imdbId);
  if (seed) {
    const genres = seed.genres.map((name, i) => ({ id: i + 1, name }));
    const summary: MovieSummary = {
      id,
      tmdbId: null,
      imdbId: seed.imdbId,
      wikidataId: null,
      sourceProvider: 'google_search',
      title: seed.title,
      originalTitle: seed.title,
      releaseDate: `${seed.year}-01-01`,
      releaseYear: seed.year,
      overview: '',
      runtime: null,
      genres,
      posterPath: buildMetahubPosterUrl(seed.imdbId),
      backdropPath: null,
      originalLanguage: 'en',
      ratings: buildSyncImdbRatings(seed.imdbId),
      popularity: 95,
      mediaType: seed.mediaType || inferMediaType(undefined, undefined, genres),
      castNames: seed.cast.split(',').map((x) => x.trim()),
    };
    imdbSeedCache.set(id, summary);
    return summary;
  }

  try {
    const res = await fetchJsonWithRetry<ImdbSuggestResponse>(
      'IMDb Suggest',
      `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(imdbId)}.json`,
      { headers: { Accept: 'application/json' } },
      { timeoutMs: 2500, retries: 0 }
    );
    const match = (res.d || []).find((item) => item.id === imdbId) || res.d?.[0];
    if (match && match.l) {
      if (match.qid && !ALLOWED_IMDB_QIDS.has(match.qid)) {
        return null;
      }
      const castNames = match.s
        ? match.s
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
      const summary: MovieSummary = {
        id,
        tmdbId: null,
        imdbId,
        wikidataId: null,
        sourceProvider: 'google_search',
        title: match.l,
        originalTitle: match.l,
        releaseDate: match.y ? `${match.y}-01-01` : null,
        releaseYear: match.y ?? null,
        overview: '',
        runtime: null,
        genres: [],
        posterPath: optimizeAmazonPosterUrl(match.i?.imageUrl) || buildMetahubPosterUrl(imdbId),
        backdropPath: null,
        originalLanguage: 'en',
        ratings: buildSyncImdbRatings(imdbId),
        popularity: 75,
        mediaType: inferMediaType(match.qid, match.q),
        castNames,
      };
      imdbSeedCache.set(id, summary);
      return summary;
    }
  } catch {
    // ignore and let downstream resolve by IMDb ID directly
  }

  return null;
}

async function queryImdbSuggestEndpoint(term: string): Promise<MovieSummary[]> {
  const lower = term.toLowerCase().trim();
  if (!lower) return [];
  try {
    const encoded = encodeURIComponent(lower.replace(/\s+/g, ' '));
    const res = await fetchJsonWithRetry<ImdbSuggestResponse>(
      'IMDb Suggest',
      `https://v3.sg.media-imdb.com/suggestion/x/${encoded}.json`,
      { headers: { Accept: 'application/json' } },
      { timeoutMs: 2600, retries: 0 }
    );

    const items = (res.d || []).filter(
      (item) => item.id?.startsWith('tt') && (!item.qid || ALLOWED_IMDB_QIDS.has(item.qid))
    );

    const scoreItem = (title: string, qid?: string, rank?: number, year?: number, hasPoster?: boolean) => {
      const tl = title.toLowerCase().trim();
      let score = 0;
      if (tl === lower) score += 1000;
      else if (tl.startsWith(lower)) score += 500;
      else if (tl.includes(lower)) score += 250;

      if (qid === 'movie') score += 40;
      else if (qid === 'tvSeries' || qid === 'tvMiniSeries') score += 35;

      const currentYear = new Date().getFullYear();
      if (year && year <= currentYear) score += 20;
      if (hasPoster) score += 10;
      if (rank && rank > 0) score += Math.max(0, 30 - Math.log10(rank) * 5);
      return score;
    };

    items.sort((a, b) => {
      const sa = scoreItem(a.l, a.qid, a.rank, a.y, Boolean(a.i?.imageUrl));
      const sb = scoreItem(b.l, b.qid, b.rank, b.y, Boolean(b.i?.imageUrl));
      return sb - sa;
    });

    return items.slice(0, 10).map((item) => {
      const id = `imdb:${item.id}`;
      const castNames = item.s
        ? item.s
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
      const summary: MovieSummary = {
        id,
        tmdbId: null,
        imdbId: item.id,
        wikidataId: null,
        sourceProvider: 'google_search',
        title: item.l,
        originalTitle: item.l,
        releaseDate: item.y ? `${item.y}-01-01` : null,
        releaseYear: item.y ?? null,
        overview: '',
        runtime: null,
        genres: [],
        posterPath: optimizeAmazonPosterUrl(item.i?.imageUrl) || buildMetahubPosterUrl(item.id),
        backdropPath: null,
        originalLanguage: 'en',
        ratings: buildSyncImdbRatings(item.id),
        popularity: item.rank ? Math.max(1, 100 - Math.log10(item.rank) * 15) : 60,
        mediaType: inferMediaType(item.qid, item.q),
        castNames,
      };
      imdbSeedCache.set(id, summary);
      return summary;
    });
  } catch {
    return [];
  }
}

async function resolveUzWikipediaToMovies(query: string): Promise<MovieSummary[]> {
  try {
    const wikiData = await fetchJsonWithRetry<UzWikiGeneratorResponse>(
      'UzWikipedia',
      `https://uz.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        query
      )}&gsrlimit=6&prop=pageprops|pageimages|extracts&exintro=1&explaintext=1&pithumbsize=500&format=json`,
      { headers: WIKIMEDIA_HEADERS },
      { timeoutMs: 2800, retries: 0 }
    );

    const pages = Object.values(wikiData.query?.pages || {});
    const qids = pages
      .map((p) => p.pageprops?.wikibase_item)
      .filter((q): q is string => Boolean(q && /^Q\d+$/.test(q)));

    if (qids.length === 0) return [];

    const wdData = await fetchJsonWithRetry<WikidataQuickResponse>(
      'Wikidata',
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qids.join(
        '|'
      )}&props=labels|claims|sitelinks&languages=en|uz&format=json`,
      { headers: WIKIMEDIA_HEADERS },
      { timeoutMs: 3200, retries: 0 }
    );

    const FILM_QIDS = new Set([
      'Q11424',
      'Q24869',
      'Q202866',
      'Q2431196',
      'Q506240',
      'Q5398426',
      'Q581714',
      'Q63952888',
      'Q15416',
      'Q21191270',
      'Q1259759',
      'Q1107',
    ]);

    const results: MovieSummary[] = [];
    for (const p of pages) {
      const qid = p.pageprops?.wikibase_item;
      if (!qid) continue;
      const ent = wdData.entities?.[qid];
      if (!ent) continue;

      const p31Ids = (ent.claims?.P31 || [])
        .map((c) => (c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id)
        .filter((id): id is string => Boolean(id));
      const imdbId = ent.claims?.P345?.[0]?.mainsnak?.datavalue?.value;
      const cleanImdb = typeof imdbId === 'string' && /^tt\d{5,}$/.test(imdbId) ? imdbId : null;
      const isFilm = p31Ids.some((id) => FILM_QIDS.has(id)) || Boolean(cleanImdb);
      if (!isFilm) continue;

      const rawTitle =
        ent.labels?.en?.value ||
        ent.sitelinks?.enwiki?.title?.replace(/\s*\((?:\d{4}\s+)?(?:film|TV series)\)$/i, '') ||
        p.title ||
        qid;
      const timeRaw = (ent.claims?.P577?.[0]?.mainsnak?.datavalue?.value as { time?: string } | undefined)?.time;
      const yearMatch = timeRaw?.match(/^\+?(\d{4})/);
      const year = yearMatch ? Number(yearMatch[1]) : null;
      const isSeries = p31Ids.some((id) => ['Q5398426', 'Q15416', 'Q21191270', 'Q1259759'].includes(id));
      const isAnim = p31Ids.some((id) => ['Q202866', 'Q581714', 'Q63952888', 'Q1107'].includes(id));

      const id = cleanImdb ? `imdb:${cleanImdb}` : `wd:${qid}`;
      const ratings = cleanImdb ? buildSyncImdbRatings(cleanImdb) : [];
      const summary: MovieSummary = {
        id,
        tmdbId: null,
        imdbId: cleanImdb,
        wikidataId: qid,
        sourceProvider: cleanImdb ? 'google_search' : 'wikidata',
        title: rawTitle,
        originalTitle: rawTitle,
        releaseDate: year ? `${year}-01-01` : null,
        releaseYear: year,
        overview: p.extract ? p.extract.slice(0, 220) : '',
        runtime: null,
        genres: [],
        posterPath: p.thumbnail?.source || null,
        backdropPath: null,
        originalLanguage: 'en',
        ratings,
        popularity: cleanImdb ? 88 : 55,
        mediaType: isAnim ? 'animation' : isSeries ? 'series' : 'movie',
      };
      imdbSeedCache.set(id, summary);
      results.push(summary);
    }
    return results;
  } catch {
    return [];
  }
}

async function translateQueryToEnglish(_query: string): Promise<string | null> {
  return null;
}

async function backfillMissingSuggestRatings(items: MovieSummary[]): Promise<void> {
  for (const item of items) {
    if (!item.posterPath && item.imdbId) {
      item.posterPath = buildMetahubPosterUrl(item.imdbId);
      imdbSeedCache.set(item.id, item);
    }
  }
  const candidates = items.filter(
    (m) =>
      m.imdbId &&
      (!m.posterPath || !m.ratings.some((r) => r.providerId === 'imdb_omdb' && r.isAvailable))
  );
  if (candidates.length === 0) return;

  await Promise.race([
    Promise.allSettled(
      candidates.slice(0, 8).map(async (item) => {
        if (!item.imdbId) return;
        const meta = await lookupCinemetaMetadata(item.imdbId, item.mediaType ?? null);
        if (meta?.rating && !item.ratings.some((r) => r.providerId === 'imdb_omdb' && r.isAvailable)) {
          item.ratings = [meta.rating, ...item.ratings];
          item.popularity = Math.max(item.popularity, 75);
        }
        if (meta?.poster) {
          item.posterPath = meta.poster;
        }
        if (!item.backdropPath && meta?.background) {
          item.backdropPath = meta.background;
        }
        if (!item.runtime && meta?.runtime) {
          item.runtime = meta.runtime;
        }
        imdbSeedCache.set(item.id, item);
      })
    ),
    new Promise((resolve) => setTimeout(resolve, 900)),
  ]);
}

export async function fastSuggestMovies(query: string): Promise<MovieSummary[]> {
  const clean = query.trim();
  if (!clean) return [];

  // Give local IMDb TSV index a quick warm-up window on cold start so scores appear immediately
  await Promise.race([ensureImdbRatingsIndex(), new Promise((r) => setTimeout(r, 450))]);

  const lower = normalizeSearchKey(clean);
  const seedMatches: MovieSummary[] = INSTANT_SEED_INDEX.filter((s) => {
    const t = normalizeSearchKey(s.title);
    const aliases = (s.uzAliases || []).map(normalizeSearchKey);
    if (lower.length === 1) {
      return t.startsWith(lower) || aliases.some((a) => a.startsWith(lower));
    }
    return (
      t.startsWith(lower) ||
      t.includes(lower) ||
      aliases.some((a) => a.startsWith(lower) || a.includes(lower) || lower.includes(a))
    );
  })
    .sort((a, b) => {
      const aExact =
        normalizeSearchKey(a.title).startsWith(lower) ||
        (a.uzAliases || []).some((al) => normalizeSearchKey(al).includes(lower))
          ? 1
          : 0;
      const bExact =
        normalizeSearchKey(b.title).startsWith(lower) ||
        (b.uzAliases || []).some((al) => normalizeSearchKey(al).includes(lower))
          ? 1
          : 0;
      return bExact - aExact;
    })
    .slice(0, 6)
    .map((s) => {
      const id = `imdb:${s.imdbId}`;
      const existing = imdbSeedCache.get(id);
      const genres = s.genres.map((name, i) => ({ id: i + 1, name }));
      const ratings = existing?.ratings?.length ? existing.ratings : buildSyncImdbRatings(s.imdbId);
      const summary: MovieSummary = {
        id,
        tmdbId: null,
        imdbId: s.imdbId,
        wikidataId: null,
        sourceProvider: 'google_search',
        title: s.title,
        originalTitle: s.title,
        releaseDate: `${s.year}-01-01`,
        releaseYear: s.year,
        overview: '',
        runtime: existing?.runtime ?? null,
        genres,
        posterPath: existing?.posterPath || buildMetahubPosterUrl(s.imdbId),
        backdropPath: existing?.backdropPath || null,
        originalLanguage: 'en',
        ratings,
        popularity: 95,
        mediaType: s.mediaType || inferMediaType(undefined, undefined, genres),
        castNames: s.cast.split(',').map((x) => x.trim()),
      };
      imdbSeedCache.set(id, summary);
      return summary;
    });

  const { value } = await movieCache.getOrLoad<MovieSummary[]>(
    `imdb:suggest:v3:${lower}`,
    1000 * 60 * 30,
    async () => {
      const directMapped = await queryImdbSuggestEndpoint(lower);

      const looksNonEnglish =
        /[^\x00-\x7F]/.test(clean) ||
        /(dan|ga|ning|lar|chi|qochish|odam|ota|ritsar|yulduz|shahri|dunyosi|oyin|o'yin|o'tkan|qora|yashil|olami)/i.test(
          lower
        );

      let multilingualMatches: MovieSummary[] = [];
      if (directMapped.length < 3 || looksNonEnglish) {
        const [uzWikiHits, translatedEn] = await Promise.all([
          resolveUzWikipediaToMovies(clean),
          clean.length >= 3 ? translateQueryToEnglish(clean) : Promise.resolve(null),
        ]);
        const enSuggestHits = translatedEn ? await queryImdbSuggestEndpoint(translatedEn) : [];
        multilingualMatches = [...uzWikiHits, ...enSuggestHits];
      }

      const combinedRaw = [...seedMatches, ...directMapped, ...multilingualMatches];
      if (combinedRaw.length > 0) {
        const deduped: MovieSummary[] = [];
        const byImdb = new Map<string, MovieSummary>();
        const byId = new Map<string, MovieSummary>();

        for (const m of combinedRaw) {
          const existing = (m.imdbId ? byImdb.get(m.imdbId) : undefined) || byId.get(m.id);
          if (existing) {
            if (!existing.posterPath && m.posterPath) existing.posterPath = m.posterPath;
            if (!existing.backdropPath && m.backdropPath) existing.backdropPath = m.backdropPath;
            if (!existing.runtime && m.runtime) existing.runtime = m.runtime;
            if (existing.ratings.length === 0 && m.ratings.length > 0) existing.ratings = m.ratings;
            imdbSeedCache.set(existing.id, existing);
            continue;
          }
          byId.set(m.id, m);
          if (m.imdbId) byImdb.set(m.imdbId, m);
          deduped.push(m);
        }

        const topList = deduped.slice(0, 10);
        await backfillMissingSuggestRatings(topList);
        return topList;
      }

      // Wikipedia OpenSearch fast fallback
      try {
        const wiki = await fetchJsonWithRetry<WikiOpenSearchResponse>(
          'Wikipedia',
          `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(
            clean + ' film'
          )}&limit=6&namespace=0&format=json`,
          { headers: { 'User-Agent': 'CinePickApp/1.0' } },
          { timeoutMs: 2500, retries: 0 }
        );
        const titles = wiki[1] || [];
        if (titles.length > 0) {
          const wikiMapped = titles.map((t, i) => {
            const cleanTitle = t.replace(/\s*\((?:\d{4}\s+)?film\)$/i, '').trim();
            const yearMatch = t.match(/\((\d{4})\s+film\)/i);
            const id = `wiki:${encodeURIComponent(t)}`;
            const summary: MovieSummary = {
              id,
              tmdbId: null,
              imdbId: null,
              wikidataId: null,
              sourceProvider: 'google_search',
              title: cleanTitle,
              originalTitle: cleanTitle,
              releaseDate: yearMatch ? `${yearMatch[1]}-01-01` : null,
              releaseYear: yearMatch ? Number(yearMatch[1]) : null,
              overview: wiki[2]?.[i] || '',
              runtime: null,
              genres: [],
              posterPath: null,
              backdropPath: null,
              originalLanguage: 'en',
              ratings: [],
              popularity: 40,
            };
            imdbSeedCache.set(id, summary);
            return summary;
          });
          return [...seedMatches, ...wikiMapped].slice(0, 8);
        }
      } catch {
        // ignore
      }

      return seedMatches;
    }
  );

  if (value.length === 0 && seedMatches.length > 0) {
    return seedMatches;
  }
  return value;
}

export async function getStarterRecommendationPool(limit = INSTANT_SEED_INDEX.length): Promise<MovieSummary[]> {
  await Promise.race([ensureImdbRatingsIndex(), new Promise((r) => setTimeout(r, 350))]);
  return INSTANT_SEED_INDEX.slice(0, Math.max(18, limit)).map((s) => {
    const id = `imdb:${s.imdbId}`;
    const existing = imdbSeedCache.get(id);
    const genres = s.genres.map((name, i) => ({ id: i + 1, name }));
    const summary: MovieSummary = existing || {
      id,
      tmdbId: null,
      imdbId: s.imdbId,
      wikidataId: null,
      sourceProvider: 'google_search' as const,
      title: s.title,
      originalTitle: s.title,
      releaseDate: `${s.year}-01-01`,
      releaseYear: s.year,
      overview: '',
      runtime: s.runtime ?? null,
      genres,
      posterPath: buildMetahubPosterUrl(s.imdbId),
      backdropPath: null,
      originalLanguage: 'en',
      ratings: buildSyncImdbRatings(s.imdbId),
      popularity: 95,
      mediaType: s.mediaType || 'movie',
      castNames: s.cast.split(',').map((x) => x.trim()),
    };
    if (!summary.posterPath) summary.posterPath = buildMetahubPosterUrl(s.imdbId);
    if (!summary.runtime && s.runtime) summary.runtime = s.runtime;
    imdbSeedCache.set(id, summary);
    return summary;
  });
}

export function getSeedRuntimeCeiling(): {
  movieMax: number;
  seriesMax: number;
  animationMax: number;
} {
  let movieMax = 180;
  let seriesMax = 60;
  let animationMax = 120;
  for (const s of INSTANT_SEED_INDEX) {
    if (!s.runtime) continue;
    if (s.mediaType === 'series') seriesMax = Math.max(seriesMax, s.runtime);
    else if (s.mediaType === 'animation') animationMax = Math.max(animationMax, s.runtime);
    else movieMax = Math.max(movieMax, s.runtime);
  }
  return { movieMax, seriesMax, animationMax };
}

export async function expandCuratedFallbackPool(seedTerms: string[] = []): Promise<MovieSummary[]> {
  const cleanTerms = seedTerms
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 2)
    .slice(0, 4);
  const cacheKey = `imdb:expanded-pool:${cleanTerms.join(',') || 'default'}`;
  const { value } = await movieCache.getOrLoad<MovieSummary[]>(
    cacheKey,
    1000 * 60 * 60 * 4,
    async () => {
      const queries = cleanTerms.length > 0 ? cleanTerms : ['best', 'star', 'dark', 'love'];
      const settled = await Promise.allSettled([
        ...queries.map((q) => queryImdbSuggestEndpoint(q)),
        fetchJsonWithRetry<{ metas?: Array<{ id?: string; name?: string; poster?: string; background?: string; releaseInfo?: string; imdbRating?: string; genres?: string[]; type?: string }> }>(
          'Cinemeta Catalog',
          'https://v3-cinemeta.strem.io/catalog/movie/top.json',
          { headers: { Accept: 'application/json' } },
          { timeoutMs: 2200, retries: 0 }
        ).catch(() => ({ metas: [] })),
        fetchJsonWithRetry<{ metas?: Array<{ id?: string; name?: string; poster?: string; background?: string; releaseInfo?: string; imdbRating?: string; genres?: string[]; type?: string }> }>(
          'Cinemeta Series Catalog',
          'https://v3-cinemeta.strem.io/catalog/series/top.json',
          { headers: { Accept: 'application/json' } },
          { timeoutMs: 2200, retries: 0 }
        ).catch(() => ({ metas: [] })),
      ]);

      const out: MovieSummary[] = [];
      const seen = new Set<string>();
      for (const r of settled) {
        if (r.status !== 'fulfilled') continue;
        if (Array.isArray(r.value)) {
          for (const item of r.value) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              out.push(item);
            }
          }
        } else if (r.value && Array.isArray(r.value.metas)) {
          for (const meta of r.value.metas.slice(0, 36)) {
            const imdbId = meta.id && /^tt\d{5,}$/.test(meta.id) ? meta.id : null;
            if (!imdbId || !meta.name) continue;
            const id = `imdb:${imdbId}`;
            if (seen.has(id)) continue;
            seen.add(id);
            const yearMatch = String(meta.releaseInfo || '').match(/(19\d{2}|20\d{2})/);
            const year = yearMatch ? Number(yearMatch[1]) : null;
            const genres = (meta.genres || []).map((g, idx) => ({ id: idx + 1, name: g }));
            const score = Number(meta.imdbRating);
            const hasScore = Number.isFinite(score) && score > 0 && score <= 10;
            const isAnim = genres.some((g) => /animat|anime/i.test(g.name));
            const mediaType: MovieSummary['mediaType'] = isAnim
              ? 'animation'
              : meta.type === 'series'
              ? 'series'
              : 'movie';
            const ratings = hasScore
              ? [
                  {
                    provider: 'IMDb',
                    providerId: 'imdb_omdb' as const,
                    value: Number(score.toFixed(1)),
                    displayValue: `${score.toFixed(1)}/10`,
                    scale: '10',
                    voteCount: null,
                    sourceUrl: `https://www.imdb.com/title/${imdbId}/`,
                    updatedAt: new Date().toISOString(),
                    isAvailable: true,
                    attributionNote: 'IMDb (Cinemeta catalog)',
                  },
                ]
              : buildSyncImdbRatings(imdbId);
            const summary: MovieSummary = {
              id,
              tmdbId: null,
              imdbId,
              wikidataId: null,
              sourceProvider: 'google_search',
              title: meta.name,
              originalTitle: meta.name,
              releaseDate: year ? `${year}-01-01` : null,
              releaseYear: year,
              overview: '',
              runtime: null,
              genres,
              posterPath:
                meta.poster && meta.poster.startsWith('http')
                  ? meta.poster
                  : buildMetahubPosterUrl(imdbId),
              backdropPath: meta.background && meta.background.startsWith('http') ? meta.background : null,
              originalLanguage: 'en',
              ratings,
              popularity: 85,
              mediaType,
            };
            imdbSeedCache.set(id, summary);
            out.push(summary);
          }
        }
      }
      return out;
    }
  );
  return value;
}


