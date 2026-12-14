import assert from 'node:assert/strict';
import test from 'node:test';
import { CircuitBreaker } from '../server/lib/circuitBreaker.ts';
import { TtlCache } from '../server/lib/cache.ts';
import { maskSecret, sanitizeErrorMessage } from '../server/lib/http.ts';
import { fetchOmdbSupplemental } from '../server/providers/omdb.ts';
import { fetchRottenTomatoesRatings } from '../server/providers/rottenTomatoes.ts';
import {
  getEnrichmentCacheKey,
  parseBoxOfficeMojoHtml,
  parseBoxOfficeMojoTitleFinancials,
  parseRottenTomatoesScorecardHtml,
  parseRottenTomatoesSearchHtml,
} from '../server/providers/charts.ts';
import {
  adjustUsDomesticForInflation,
  buildMovieBoxOfficeBreakdown,
  computeGrossToBudgetMultiple,
  CPI_REFERENCE_YEAR,
  parseWikipediaInfoboxFinancials,
} from '../server/providers/financials.ts';
import { mergeCachedRatingsSafe } from '../src/db/repository.ts';
import {
  extractImdbIdFromMetacriticImage,
  parseMetacriticFinderItems,
  toMetacriticSlugCandidates,
} from '../server/providers/metacritic.ts';
import { fastSuggestMovies, getStarterRecommendationPool } from '../server/providers/imdbSuggest.ts';
import {
  discoverMovies,
  getCatalogRuntimeBounds,
  getHomeRecommendations,
} from '../server/providers/movieEngine.ts';
import { recommendFromCandidates } from '../server/ai/gemini.ts';
import {
  formatMediaTypeUz,
  formatRatingStrip,
  formatRuntimeEn,
  getAutoAvatarStyle,
} from '../src/lib/assets.ts';
import {
  COPY,
  translateAwardSummary,
  translateCrewRole,
  translateFinancialLabel,
  translateReleaseStatus,
  translateSentiment,
} from '../src/lib/i18n.ts';
import {
  clampDecimalRating,
  DEFAULT_PREFERENCES,
  DEFAULT_WEIGHTS,
  mergeWithDefaults,
} from '../src/lib/storage/persistence.ts';
import {
  clearOutbox,
  enqueueOutboxMutation,
  loadOutbox,
  replaySyncOutbox,
  type OutboxStorageLike,
} from '../src/lib/storage/syncOutbox.ts';
import {
  createDuelSession,
  estimateRemainingDuelPicks,
  finalizePartialDuelRanking,
  getWorstCasePicksForCount,
  pickDuelWinner,
  undoDuelPick,
} from '../src/lib/duelRanking.ts';

test('TtlCache deduplicates concurrent loads and tracks hits/misses', async () => {
  const cache = new TtlCache(10);
  let calls = 0;
  const loader = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 20));
    return { ok: true };
  };

  const [a, b] = await Promise.all([
    cache.getOrLoad('key1', 5000, loader),
    cache.getOrLoad('key1', 5000, loader),
  ]);

  assert.equal(calls, 1);
  assert.deepEqual(a.value, { ok: true });
  assert.deepEqual(b.value, { ok: true });

  const c = await cache.getOrLoad('key1', 5000, loader);
  assert.equal(c.cached, true);
  assert.equal(calls, 1);
});

test('maskSecret and sanitizeErrorMessage never leak raw credentials', () => {
  assert.equal(maskSecret('AIzaSyD1234567890ABCD'), '••••CD');
  assert.equal(maskSecret(''), null);

  const sanitized = sanitizeErrorMessage(
    new Error('Failed with Bearer eyJhbGciOiJIUzI1NiJ9 and api_key=secret12345 and AIzaSyD99999999999')
  );
  assert.equal(sanitized.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(sanitized.includes('secret12345'), false);
  assert.equal(sanitized.includes('AIzaSyD99999999999'), false);
});

test('Rotten Tomatoes provider never fabricates scores when unlicensed', async () => {
  const prevKey = process.env.ROTTEN_TOMATOES_API_KEY;
  const prevUrl = process.env.ROTTEN_TOMATOES_API_URL;
  delete process.env.ROTTEN_TOMATOES_API_KEY;
  delete process.env.ROTTEN_TOMATOES_API_URL;

  const ratings = await fetchRottenTomatoesRatings('tt1877830');
  assert.equal(ratings.length, 2);
  for (const r of ratings) {
    assert.equal(r.isAvailable, false);
    assert.equal(r.value, null);
    assert.equal(r.displayValue, 'Unavailable');
  }

  if (prevKey) process.env.ROTTEN_TOMATOES_API_KEY = prevKey;
  if (prevUrl) process.env.ROTTEN_TOMATOES_API_URL = prevUrl;
});

test('OMDb provider returns unavailable attribution when unconfigured', async () => {
  const prevKey = process.env.OMDB_API_KEY;
  delete process.env.OMDB_API_KEY;

  const res = await fetchOmdbSupplemental('tt1877830');
  assert.equal(res.ratings.length, 2);
  assert.equal(res.ratings[0].isAvailable, false);
  assert.equal(res.ratings[0].provider, 'IMDb');
  assert.equal(res.revenueInfo, null);

  if (prevKey) process.env.OMDB_API_KEY = prevKey;
});

test('Gemini curator fails cleanly when GEMINI_API_KEY is missing', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  await assert.rejects(
    () =>
      recommendFromCandidates({
        candidates: [
          {
            id: 'tmdb:414906',
            tmdbId: 414906,
            imdbId: 'tt1877830',
            wikidataId: null,
            sourceProvider: 'tmdb',
            title: 'The Batman',
            originalTitle: 'The Batman',
            releaseDate: '2022-03-01',
            releaseYear: 2022,
            overview: 'A detective story in Gotham.',
            runtime: 176,
            genres: [{ id: 80, name: 'Crime' }],
            posterPath: null,
            backdropPath: null,
            originalLanguage: 'en',
            ratings: [],
            popularity: 100,
          },
        ],
        moodPrompt: 'Action',
        preferences: DEFAULT_PREFERENCES,
        weights: DEFAULT_WEIGHTS,
        watchedTitles: [],
      }),
    (err: Error) => err.message.includes('GEMINI_API_KEY')
  );

  if (prevKey) process.env.GEMINI_API_KEY = prevKey;
});

test('fastSuggestMovies returns instant suggestions even for 1-letter queries', async () => {
  const results = await fastSuggestMovies('i');
  assert.ok(results.length > 0);
  assert.ok(results.some((m) => m.title.toLowerCase().includes('i')));
});

test('Binary Insertion Duel ranks movies cleanly with zero repeated questions and undo support', () => {
  let s = createDuelSession(['m1', 'm2', 'm3', 'm4']);
  assert.equal(s.leftMovieId, 'm1');
  assert.equal(s.rightMovieId, 'm2');

  // Step 1: pick right (m2 > m1 -> sortedIds = [m2, m1])
  s = pickDuelWinner(s, 'right');
  assert.deepEqual(s.sortedIds, ['m2', 'm1']);

  // Undo restores m1 vs m2
  s = undoDuelPick(s);
  assert.equal(s.leftMovieId, 'm1');
  assert.equal(s.rightMovieId, 'm2');
  assert.deepEqual(s.sortedIds, ['m1']);

  // Now simulate full ranking with 10 items & strict ground-truth preferences -> 0 duplicate pairs
  const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  const trueOrder = ['g', 'b', 'j', 'a', 'e', 'd', 'i', 'c', 'h', 'f'];
  const rankOf = new Map(trueOrder.map((id, idx) => [id, idx]));

  let s10 = createDuelSession(items);
  const seenPairs = new Set<string>();
  const maxPicks = getWorstCasePicksForCount(items.length);
  assert.ok(maxPicks <= 25);

  while (!s10.completed) {
    const key =
      s10.leftMovieId < s10.rightMovieId
        ? `${s10.leftMovieId}|${s10.rightMovieId}`
        : `${s10.rightMovieId}|${s10.leftMovieId}`;
    assert.equal(seenPairs.has(key), false, `Repeated pair detected: ${key}`);
    seenPairs.add(key);

    const side =
      (rankOf.get(s10.leftMovieId) ?? 99) < (rankOf.get(s10.rightMovieId) ?? 99) ? 'left' : 'right';
    s10 = pickDuelWinner(s10, side);
  }

  assert.equal(s10.completed, true);
  assert.deepEqual(s10.rankedIds, trueOrder);
  assert.ok(s10.totalPicksDone <= maxPicks);

  const partial = finalizePartialDuelRanking(createDuelSession(['m1', 'm2', 'm3']), ['m1', 'm2', 'm3'], new Map());
  assert.equal(partial.length, 3);
});

test('formatRuntimeEn and formatMediaTypeUz format cleanly and normalize seconds', () => {
  assert.equal(formatRuntimeEn(148), '2h 28m');
  assert.equal(formatRuntimeEn(45), '45m');
  assert.equal(formatRuntimeEn(120), '2h');
  assert.equal(formatRuntimeEn(8880), '2h 28m');
  assert.equal(formatMediaTypeUz('series'), 'Serial');
  assert.equal(formatMediaTypeUz('animation'), 'Multfilm');
  assert.equal(formatMediaTypeUz('movie', [{ id: 16, name: 'Animation' }]), 'Multfilm');
});

test('mergeWithDefaults migrates legacy single selection into multi-list state and preserves AI memory & duelTasteEvents', () => {
  const migrated = mergeWithDefaults({
    selection: [
      {
        movieId: 'imdb:tt1375666',
        movie: {
          id: 'imdb:tt1375666',
          tmdbId: null,
          imdbId: 'tt1375666',
          wikidataId: null,
          sourceProvider: 'google_search',
          title: 'Inception',
          originalTitle: 'Inception',
          releaseDate: '2010-07-16',
          releaseYear: 2010,
          overview: 'Dream heist.',
          runtime: 148,
          genres: [],
          posterPath: null,
          backdropPath: null,
          originalLanguage: 'en',
          ratings: [],
          popularity: 90,
        },
        addedAt: '2026-01-01T00:00:00.000Z',
        swipeStatus: 'pending',
        position: 0,
        isShortlisted: false,
      },
    ],
    aiMemoryNotes: ['Sci-fi va slow-burn trillerlarni yoqtiraman'],
    duelTasteEvents: [
      {
        id: 'taste-1',
        winnerId: 'imdb:tt1375666',
        winnerTitle: 'Inception',
        winnerYear: 2010,
        winnerGenres: ['Sci-Fi', 'Thriller'],
        loserId: 'imdb:tt0111161',
        loserTitle: 'The Shawshank Redemption',
        loserYear: 1994,
        loserGenres: ['Drama'],
        timestamp: '2026-02-01T00:00:00.000Z',
      },
    ],
  });

  assert.equal(migrated.lists.length, 1);
  assert.equal(migrated.lists[0].items.length, 1);
  assert.equal(migrated.lists[0].items[0].movieId, 'imdb:tt1375666');
  assert.deepEqual(migrated.aiMemoryNotes, ['Sci-fi va slow-burn trillerlarni yoqtiraman']);
  assert.equal(migrated.duelTasteEvents.length, 1);
  assert.equal(migrated.duelTasteEvents[0].winnerTitle, 'Inception');
  assert.equal(migrated.language, 'en');
});

test('fastSuggestMovies matches Uzbek title "shoushenkdan qochish" to The Shawshank Redemption with IMDb rating', async () => {
  const results = await fastSuggestMovies('shoushenkdan qochish');
  assert.ok(results.length > 0);
  const shawshank = results.find((m) => m.imdbId === 'tt0111161');
  assert.ok(shawshank, 'Expected The Shawshank Redemption (tt0111161)');
  assert.match(shawshank.title, /Shawshank/i);
});

test('mergeWithDefaults defaults language to en, theme to dark, and preserves explicit uz/light', () => {
  assert.equal(mergeWithDefaults({}).language, 'en');
  assert.equal(mergeWithDefaults({}).theme, 'dark');
  assert.equal(mergeWithDefaults({ language: 'uz', theme: 'light' }).language, 'uz');
  assert.equal(mergeWithDefaults({ language: 'uz', theme: 'light' }).theme, 'light');
});

test('clampDecimalRating supports 0.1 decimal precision and clamps to 0.0-10.0', () => {
  assert.equal(clampDecimalRating(5.6), 5.6);
  assert.equal(clampDecimalRating(5.64), 5.6);
  assert.equal(clampDecimalRating(5.66), 5.7);
  assert.equal(clampDecimalRating(-2), 0);
  assert.equal(clampDecimalRating(12.4), 10);
  assert.equal(clampDecimalRating(null), null);
});

test('mergeWithDefaults migrates legacy viewingHistory ratings into independent movieUserStates', () => {
  const migrated = mergeWithDefaults({
    viewingHistory: [
      {
        movieId: 'tmdb:550',
        title: 'Fight Club',
        posterPath: null,
        releaseYear: 1999,
        status: 'liked',
        watchedAt: '2026-03-01T00:00:00.000Z',
        userRating: 9.4,
        notes: 'Classic',
      },
      {
        movieId: 'tmdb:27205',
        title: 'Inception',
        posterPath: null,
        releaseYear: 2010,
        status: 'watched',
        watchedAt: '2026-03-02T00:00:00.000Z',
        userRating: 9.2,
        notes: '',
      },
    ],
  });
  const fightClub = migrated.movieUserStates['tmdb:550'];
  assert.ok(fightClub, 'Expected Fight Club to be migrated into movieUserStates');
  assert.equal(fightClub.personalRating, 9.4);
  assert.equal(fightClub.liked, true);
  assert.equal(fightClub.watchStatus, 'none');

  const inception = migrated.movieUserStates['tmdb:27205'];
  assert.ok(inception);
  assert.equal(inception.watchStatus, 'watched');
  assert.equal(inception.personalRating, 9.2);
});

test('mergeWithDefaults enforces Duel winner synchronization with rankedIds[0]', () => {
  const normalized = mergeWithDefaults({
    activeListId: 'list-1',
    lists: [
      {
        id: 'list-1',
        name: 'Top Picks',
        description: '',
        items: [],
        rankedIds: ['tmdb:157336', 'tmdb:27205'],
        finalWinnerId: 'tmdb:27205',
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
    ],
  });
  assert.equal(normalized.lists[0].finalWinnerId, 'tmdb:157336');
});

test('formatRatingStrip orders My -> IMDb -> RT cleanly and omits My when unrated', () => {
  const sampleMovie = {
    id: 'tmdb:157336',
    tmdbId: 157336,
    imdbId: 'tt0816692',
    wikidataId: null,
    sourceProvider: 'tmdb' as const,
    title: 'Interstellar',
    originalTitle: 'Interstellar',
    releaseDate: '2014-11-05',
    releaseYear: 2014,
    overview: 'Space.',
    runtime: 169,
    genres: [{ id: 878, name: 'Science Fiction' }],
    posterPath: '/poster.jpg',
    backdropPath: null,
    originalLanguage: 'en',
    ratings: [
      {
        providerId: 'imdb_omdb' as const,
        provider: 'IMDb',
        value: 8.7,
        scale: '0–10',
        scaleMax: 10,
        displayValue: '8.7/10',
        voteCount: 2100000,
        sourceUrl: 'https://www.imdb.com/title/tt0816692/',
        isAvailable: true,
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
      {
        providerId: 'rotten_tomatoes_critics' as const,
        provider: 'Rotten Tomatoes Critics',
        value: 73,
        scale: '0–100%',
        scaleMax: 100,
        displayValue: '73%',
        voteCount: 370,
        sourceUrl: null,
        isAvailable: true,
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
    ],
    popularity: 95,
  };

  assert.deepEqual(
    formatRatingStrip({ personalRating: 9.3, movie: sampleMovie, lang: 'en' }),
    ['Personal 9.3', 'IMDb 8.7', 'RT 73%']
  );
  assert.deepEqual(
    formatRatingStrip({ personalRating: null, movie: sampleMovie, lang: 'en' }),
    ['IMDb 8.7', 'RT 73%']
  );
  assert.deepEqual(
    formatRatingStrip({ personalRating: 9.3, movie: sampleMovie, lang: 'uz' }),
    ['Shaxsiy 9.3', 'IMDb 8.7', 'RT 73%']
  );
});

test('i18n navigation keeps Assistant literally Assistant and translates crew, financial & award fields cleanly', () => {
  assert.equal(COPY.en.nav.assistant, 'Assistant');
  assert.equal(COPY.uz.nav.assistant, 'Assistant');
  assert.equal(translateCrewRole('Screenplay', 'uz'), 'Ssenariy muallifi');
  assert.equal(translateReleaseStatus('Released', 'uz'), 'Chiqarilgan');
  assert.equal(translateFinancialLabel('worldwide_box_office', 'revenue', 'uz'), 'Jahon kassa yig‘imi');
  assert.match(
    translateAwardSummary('Won 7 Oscars. Another 12 wins & 24 nominations', 'uz'),
    /7 ta Oscar mukofotini qo‘lga kiritgan/
  );
});

test('getHomeRecommendations always returns 6 picks even with 25+ excluded titles and adapts to taste', async () => {
  const pool = await getStarterRecommendationPool();
  const excludedIds = pool.slice(0, 26).map((m) => m.id);

  const actionRes = await getHomeRecommendations({
    userStates: [],
    duelTasteEvents: [],
    preferences: {
      ...DEFAULT_PREFERENCES,
      favoriteGenres: ['Action', 'Science Fiction'],
    },
    listMovieIds: excludedIds,
    lang: 'en',
  });
  assert.equal(actionRes.length, 6);

  const secondBatch = await getHomeRecommendations({
    userStates: [],
    duelTasteEvents: [],
    preferences: {
      ...DEFAULT_PREFERENCES,
      favoriteGenres: ['Action', 'Science Fiction'],
    },
    listMovieIds: excludedIds,
    excludeShownIds: actionRes.map((r) => r.movie.id),
    refreshNonce: 1,
    lang: 'en',
  });
  assert.equal(secondBatch.length, 6);
  const firstIds = new Set(actionRes.map((r) => r.movie.id));
  const overlapping = secondBatch.filter((r) => firstIds.has(r.movie.id));
  assert.ok(overlapping.length < 6, 'Refresh should rotate unseen picks');
});

test('discoverMovies separates series/animation/movie mediaTypes and applies 30m runtime bounds', async () => {
  const seriesRes = await discoverMovies({ category: 'trending', mediaType: 'series', page: 1 }, 'en');
  assert.ok(seriesRes.results.length > 0);
  assert.ok(seriesRes.results.every((m) => m.mediaType === 'series'));

  const animRes = await discoverMovies({ category: 'trending', mediaType: 'animation', page: 1 }, 'en');
  assert.ok(animRes.results.length > 0);
  assert.ok(
    animRes.results.every(
      (m) => m.mediaType === 'animation' || m.genres.some((g) => /animat/i.test(g.name))
    )
  );

  const bounds = await getCatalogRuntimeBounds();
  assert.ok(bounds.movieMaxMinutes >= 120);
  assert.ok(bounds.seriesEpisodeMaxMinutes >= 30);

  const rtRes = await discoverMovies(
    { category: 'trending', mediaType: 'movie', runtimeTargetMinutes: 120, page: 1 },
    'en'
  );
  for (const m of rtRes.results) {
    if (typeof m.runtime === 'number') {
      assert.ok(m.runtime >= 105 && m.runtime <= 135, `Expected ~120m runtime, got ${m.runtime}`);
    }
  }
});

test('getAutoAvatarStyle returns deterministic gradient and uppercase initial', () => {
  const a1 = getAutoAvatarStyle('Azizbek');
  const a2 = getAutoAvatarStyle('Azizbek');
  assert.equal(a1.initial, 'A');
  assert.equal(a1.backgroundImage, a2.backgroundImage);
  assert.match(a1.backgroundImage, /^linear-gradient\(/);

  const empty = getAutoAvatarStyle('   ');
  assert.equal(empty.initial, 'C');
});

test('Winner-Only Duel mode picks #1 champion in exactly N-1 steps with undo support', () => {
  const items = ['m1', 'm2', 'm3', 'm4', 'm5'];
  const trueOrder = ['m4', 'm2', 'm5', 'm1', 'm3'];
  const rankOf = new Map(trueOrder.map((id, idx) => [id, idx]));

  let s = createDuelSession(items, 'winner_only');
  assert.equal(s.mode, 'winner_only');
  assert.equal(getWorstCasePicksForCount(items.length, 'winner_only'), 4);
  assert.equal(estimateRemainingDuelPicks(s), 4);

  // First pick + undo check
  s = pickDuelWinner(s, 'right'); // m2 > m1
  assert.equal(s.championId, 'm2');
  assert.equal(s.totalPicksDone, 1);
  assert.equal(estimateRemainingDuelPicks(s), 3);

  s = undoDuelPick(s);
  assert.equal(s.totalPicksDone, 0);
  assert.equal(s.leftMovieId, 'm1');
  assert.equal(s.rightMovieId, 'm2');

  // Play to completion
  while (!s.completed) {
    const side =
      (rankOf.get(s.leftMovieId) ?? 99) < (rankOf.get(s.rightMovieId) ?? 99) ? 'left' : 'right';
    s = pickDuelWinner(s, side);
  }

  assert.equal(s.completed, true);
  assert.equal(s.totalPicksDone, items.length - 1);
  assert.equal(s.rankedIds[0], 'm4');
  assert.equal(s.rankedIds.length, items.length);
  assert.equal(new Set(s.rankedIds).size, items.length);

  // Partial finalize includes all movies
  const partialSession = pickDuelWinner(createDuelSession(items, 'winner_only'), 'right');
  const finalized = finalizePartialDuelRanking(partialSession, items, new Map());
  assert.equal(finalized.length, items.length);
  assert.equal(finalized[0], 'm2');

  assert.equal(mergeWithDefaults({}).duelMode, 'full_ranking');
  assert.equal(mergeWithDefaults({ duelMode: 'winner_only' }).duelMode, 'winner_only');
});

test('parseBoxOfficeMojoHtml extracts ranked gross rows with IMDb IDs and release years', () => {
  const sampleHtml = `
    <table>
      <tr>
        <td>1</td>
        <td><a href="/title/tt0499549/?ref_=bo_cso_table_1">Avatar</a></td>
        <td>$2,923,710,708</td>
        <td><a href="/year/2009/">2009</a></td>
      </tr>
      <tr>
        <td>2</td>
        <td><a href="/title/tt4154796/?ref_=bo_cso_table_2">Avengers: Endgame</a></td>
        <td>$2,799,439,100</td>
        <td><a href="/year/2019/">2019</a></td>
      </tr>
    </table>
  `;
  const rows = parseBoxOfficeMojoHtml(sampleHtml);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].rank, 1);
  assert.equal(rows[0].imdbId, 'tt0499549');
  assert.equal(rows[0].title, 'Avatar');
  assert.equal(rows[0].grossAmount, 2923710708);
  assert.equal(rows[0].releaseYear, 2009);
  assert.equal(rows[1].rank, 2);
  assert.equal(rows[1].imdbId, 'tt4154796');
});

test('parseRottenTomatoesSearchHtml extracts Tomatometer score, title, year, and link', () => {
  const sampleHtml = `
    <search-page-media-row tomatometer-score="87" release-year="2010">
      <img slot="thumbnail" src="https://resizing.flixster.com/inception.jpg" />
      <a slot="title" href="/m/inception">Inception</a>
    </search-page-media-row>
  `;
  const parsed = parseRottenTomatoesSearchHtml(sampleHtml);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'Inception');
  assert.equal(parsed[0].score, 87);
  assert.equal(parsed[0].year, 2010);
  assert.equal(parsed[0].url, 'https://www.rottentomatoes.com/m/inception');
});

test('fastSuggestMovies and starter pool always populate posterPath for IMDb items', async () => {
  const pool = await getStarterRecommendationPool();
  assert.ok(pool.length >= 20);
  for (const m of pool) {
    if (m.imdbId) {
      assert.ok(m.posterPath && m.posterPath.startsWith('http'), `Missing poster for ${m.title}`);
    }
  }
  const suggest = await fastSuggestMovies('inception');
  assert.ok(suggest.length > 0);
  assert.ok(suggest[0].posterPath && suggest[0].posterPath.startsWith('http'));
});

test('Metacritic helpers parse IMDb image IDs, slug candidates, and finder chart entries', () => {
  assert.equal(
    extractImdbIdFromMetacriticImage('tt0111161-poster.jpg', '/catalog/2020/tt0111161.jpg'),
    'tt0111161'
  );
  assert.equal(extractImdbIdFromMetacriticImage('no-id.jpg', '/catalog/sample.jpg'), null);

  assert.deepEqual(toMetacriticSlugCandidates("Schindler's List", 1993), [
    'schindlers-list',
    'schindlers-list-1993',
  ]);

  const parsed = parseMetacriticFinderItems(
    [
      {
        id: 1,
        type: 'movie',
        title: 'The Godfather (1972)',
        slug: 'the-godfather',
        premiereYear: 1972,
        releaseDate: '1972-03-24',
        description: 'Corleone family saga.',
        duration: 175,
        genres: [{ name: 'Drama' }, { name: 'Crime' }],
        image: { filename: 'tt0068646.jpg', bucketPath: '/movies/tt0068646.jpg' },
        criticScoreSummary: {
          score: 100,
          reviewCount: 16,
          sentiment: 'Universal Acclaim',
          url: '/movie/the-godfather/critic-reviews/',
        },
        userScore: { score: 9.2 },
      },
    ],
    1
  );

  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'The Godfather');
  assert.equal(parsed[0].imdbId, 'tt0068646');
  assert.equal(parsed[0].chartRank, 1);
  assert.equal(parsed[0].reviewSentiment, 'Universal Acclaim');
  assert.equal(
    parsed[0].ratings.find((r) => r.providerId === 'metacritic_omdb')?.value,
    100
  );
  assert.equal(
    parsed[0].ratings.find((r) => r.providerId === 'metacritic_user')?.value,
    9.2
  );
});

test('parseBoxOfficeMojoTitleFinancials parses budget and extracts primary Worldwide total accurately', () => {
  const realLayoutHtml = `
    <div class="mojo-hero-total mojo-hero-total-primary">
      <span class="mojo-hero-total-label">Worldwide (all releases)</span>
      <span class="money mojo-hero-total-value">$2,942,750,967</span>
    </div>
    <div class="mojo-hero-total">
      <span class="money mojo-hero-total-value">$898,471,864</span>
    </div>
    <div class="mojo-hero-total">
      <span class="money mojo-hero-total-value">$2,044,279,103</span>
    </div>
    <div class="mojo-hero-budget">
      <span class="money mojo-hero-budget-value">$356,000,000</span>
    </div>
  `;
  const realParsed = parseBoxOfficeMojoTitleFinancials(realLayoutHtml);
  assert.equal(realParsed.budgetAmount, 356000000);
  assert.equal(realParsed.worldwideAmount, 2942750967);
  assert.equal(realParsed.budgetUndisclosed, false);

  const withBudgetHtml = `
    <div class="mojo-hero-budget-value">$356,000,000</div>
    <div class="mojo-hero-total-value">$858,373,000</div>
    <div class="mojo-hero-total-value">$1,941,066,100</div>
  `;
  const parsed = parseBoxOfficeMojoTitleFinancials(withBudgetHtml);
  assert.equal(parsed.budgetAmount, 356000000);
  assert.equal(parsed.worldwideAmount, 2799439100);
  assert.equal(parsed.budgetUndisclosed, false);

  const missingBudget = parseBoxOfficeMojoTitleFinancials('<div class="mojo-hero-total-value">$120,000,000</div>');
  assert.equal(missingBudget.budgetAmount, null);
  assert.equal(missingBudget.worldwideAmount, 120000000);
  assert.equal(missingBudget.budgetUndisclosed, true);
});

test('formatRatingStrip includes M score alongside IMDb and RT in expected order', () => {
  const movie = {
    id: 'imdb:tt0816692',
    tmdbId: null,
    imdbId: 'tt0816692',
    wikidataId: null,
    sourceProvider: 'google_search' as const,
    title: 'Interstellar',
    originalTitle: 'Interstellar',
    releaseDate: '2014-11-05',
    releaseYear: 2014,
    overview: 'Space.',
    runtime: 169,
    genres: [{ id: 1, name: 'Sci-Fi' }],
    posterPath: '/poster.jpg',
    backdropPath: null,
    originalLanguage: 'en',
    ratings: [
      {
        providerId: 'imdb_omdb' as const,
        provider: 'IMDb',
        value: 8.7,
        scale: '10',
        displayValue: '8.7/10',
        voteCount: 2100000,
        sourceUrl: null,
        isAvailable: true,
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
      {
        providerId: 'rotten_tomatoes_critics' as const,
        provider: 'Rotten Tomatoes Critics',
        value: 73,
        scale: '100',
        displayValue: '73%',
        voteCount: 370,
        sourceUrl: null,
        isAvailable: true,
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
      {
        providerId: 'metacritic_omdb' as const,
        provider: 'Metascore',
        value: 74,
        scale: '100',
        displayValue: '74/100',
        voteCount: 46,
        sourceUrl: null,
        isAvailable: true,
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
    ],
    popularity: 95,
  };

  assert.deepEqual(
    formatRatingStrip({ personalRating: null, movie, lang: 'en' }),
    ['IMDb 8.7', 'RT 73%', 'Metascore 74']
  );
  assert.deepEqual(
    formatRatingStrip({ personalRating: 9.0, movie, lang: 'uz' }),
    ['Shaxsiy 9.0', 'IMDb 8.7', 'RT 73%', 'Metascore 74']
  );
});

test('mergeWithDefaults preserves planned watchStatus and financial/sentiment metadata', () => {
  const merged = mergeWithDefaults({
    activeListId: 'primary',
    lists: [
      {
        id: 'primary',
        name: "Asosiy ro'yxat",
        description: '',
        items: [
          {
            movieId: 'imdb:tt0499549',
            movie: {
              id: 'imdb:tt0499549',
              tmdbId: null,
              imdbId: 'tt0499549',
              wikidataId: null,
              sourceProvider: 'google_search',
              title: 'Avatar',
              originalTitle: 'Avatar',
              releaseDate: '2009-12-18',
              releaseYear: 2009,
              overview: 'Pandora.',
              runtime: 162,
              genres: [{ id: 1, name: 'Sci-Fi' }],
              posterPath: null,
              backdropPath: null,
              originalLanguage: 'en',
              ratings: [],
              popularity: 100,
              budgetAmount: 237000000,
              boxOfficeAmount: 2923710708,
              budgetUndisclosed: false,
              reviewSentiment: 'Generally Favorable',
            },
            addedAt: '2026-03-01T00:00:00.000Z',
            swipeStatus: 'pending',
            position: 0,
            isShortlisted: false,
          },
        ],
        rankedIds: [],
        finalWinnerId: null,
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
    ],
    movieUserStates: {
      'imdb:tt0499549': {
        movieId: 'imdb:tt0499549',
        watchStatus: 'planned',
        personalRating: null,
        liked: false,
        disliked: false,
        notes: '',
        movieSnapshot: {
          id: 'imdb:tt0499549',
          tmdbId: null,
          imdbId: 'tt0499549',
          wikidataId: null,
          sourceProvider: 'google_search',
          title: 'Avatar',
          originalTitle: 'Avatar',
          releaseDate: '2009-12-18',
          releaseYear: 2009,
          overview: 'Pandora.',
          runtime: 162,
          genres: [{ id: 1, name: 'Sci-Fi' }],
          posterPath: null,
          backdropPath: null,
          originalLanguage: 'en',
          ratings: [],
          popularity: 100,
        },
        watchedAt: null,
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
    },
  });

  const savedMovie = merged.lists[0].items[0].movie;
  assert.equal(savedMovie.budgetAmount, 237000000);
  assert.equal(savedMovie.budgetUndisclosed, false);
  assert.equal(savedMovie.reviewSentiment, 'Generally Favorable');
  assert.equal(merged.movieUserStates['imdb:tt0499549'].watchStatus, 'planned');
});

test('parseRottenTomatoesSearchHtml handles href before slot="title" and scorecard breakdown parsing', () => {
  const liveOrderHtml = `
    <search-page-media-row tomatometer-score="87" audience-score="91" tomatometer-is-certified="true" release-year="2010">
      <img slot="thumbnail" src="https://resizing.flixster.com/inception.jpg" />
      <a href="/m/inception" class="unset" data-qa="info-name" slot="title">Inception</a>
    </search-page-media-row>
  `;
  const searchRows = parseRottenTomatoesSearchHtml(liveOrderHtml);
  assert.equal(searchRows.length, 1);
  assert.equal(searchRows[0].title, 'Inception');
  assert.equal(searchRows[0].score, 87);
  assert.equal(searchRows[0].audienceScore, 91);
  assert.equal(searchRows[0].certified, true);
  assert.equal(searchRows[0].url, 'https://www.rottentomatoes.com/m/inception');

  const scorecardHtml = `
    <script id="media-scorecard-json" type="application/json">${JSON.stringify({
      criticsScore: {
        scorePercent: '87%',
        reviewCount: 364,
        likedCount: 317,
        notLikedCount: 47,
        averageRating: '8.1',
        certified: true,
        sentiment: 'POSITIVE',
      },
      audienceScore: {
        scorePercent: '91%',
        bandedRatingCount: '250,000+ Ratings',
        averageRating: '4.5',
        certified: true,
        sentiment: 'POSITIVE',
      },
      overlay: {
        criticsTop: {
          scorePercent: '83%',
          reviewCount: 83,
        },
      },
    })}</script>
  `;
  const scorecard = parseRottenTomatoesScorecardHtml(
    scorecardHtml,
    'https://www.rottentomatoes.com/m/inception'
  );
  assert.equal(scorecard.length, 2);
  const critics = scorecard.find((r) => r.providerId === 'rotten_tomatoes_critics');
  const audience = scorecard.find((r) => r.providerId === 'rotten_tomatoes_audience');
  assert.equal(critics?.value, 87);
  assert.equal(critics?.breakdown?.reviewCount, 364);
  assert.equal(critics?.breakdown?.positiveCount, 317);
  assert.equal(critics?.breakdown?.negativeCount, 47);
  assert.equal(critics?.breakdown?.averageScore, '8.1/10');
  assert.equal(critics?.breakdown?.certified, true);
  assert.equal(critics?.breakdown?.topCriticsScore, 83);
  assert.equal(critics?.breakdown?.topCriticsCount, 83);

  assert.equal(audience?.value, 91);
  assert.equal(audience?.breakdown?.bandedCountLabel, '250,000+ Ratings');
  assert.equal(audience?.breakdown?.averageScore, '4.5/5');
});

test('parseWikipediaInfoboxFinancials extracts USD budgets cleanly across ranges and mixed currencies', () => {
  assert.equal(
    parseWikipediaInfoboxFinancials('| budget = $200 million<ref name="abc" />\n| gross = $1.699 billion')
      .budgetAmount,
    200_000_000
  );
  assert.equal(
    parseWikipediaInfoboxFinancials('| budget = $250–260 million\n| gross = $1.662 billion').budgetAmount,
    255_000_000
  );
  assert.equal(
    parseWikipediaInfoboxFinancials('| budget = [[USD|US$]]80 million ([[RMB|¥]]600 million)').budgetAmount,
    80_000_000
  );
  assert.equal(
    parseWikipediaInfoboxFinancials('| gross = $1.662 billion').worldwideAmount,
    1_662_000_000
  );
  assert.equal(translateSentiment('Universal Acclaim', 'uz'), "Umumiy e'tirof");
  assert.equal(translateSentiment('Generally Favorable', 'uz'), 'Ijobiy baholar ustun');
});


test('cachedProviderLoad dedupes, caches valid payloads and skips invalid ones without a DB', async () => {
  const { cachedProviderLoad } = await import('../server/lib/persistentCache.ts');
  let calls = 0;
  const load = () =>
    cachedProviderLoad<{ ok: boolean }>({
      provider: 'test',
      entityId: 'valid-1',
      dataType: 'ratings',
      loader: async () => {
        calls += 1;
        return { ok: true };
      },
    });
  const [a, b] = await Promise.all([load(), load()]);
  assert.deepEqual(a, { ok: true });
  assert.deepEqual(b, { ok: true });
  await load();
  assert.equal(calls, 1);

  let badCalls = 0;
  const loadBad = () =>
    cachedProviderLoad<{ ok: boolean }>({
      provider: 'test',
      entityId: 'invalid-1',
      dataType: 'ratings',
      isValid: (v) => v.ok,
      loader: async () => {
        badCalls += 1;
        return { ok: false };
      },
    });
  await loadBad();
  await loadBad();
  assert.equal(badCalls, 2);
});

test('cleanGenreLabel normalizes Wikidata genre labels', async () => {
  const { cleanGenreLabel } = await import('../server/providers/wikidata.ts');
  assert.equal(cleanGenreLabel('crime television series'), 'Crime');
  assert.equal(cleanGenreLabel('drama film'), 'Drama');
  assert.equal(cleanGenreLabel('black comedy television series'), 'Black comedy');
  assert.equal(cleanGenreLabel('science fiction film'), 'Science fiction');
  assert.equal(cleanGenreLabel(undefined), 'Film');
});
test('CircuitBreaker opens on failure threshold, blocks during cooldown, probes half-open, and resets', () => {
  const breaker = new CircuitBreaker('test_provider', { failureThreshold: 3, cooldownMs: 1000 });
  const t0 = 10_000;

  assert.equal(breaker.canAttempt(t0), true);
  breaker.recordFailure(new Error('timeout 1'), t0);
  assert.equal(breaker.canAttempt(t0 + 1), true);
  breaker.recordFailure(new Error('timeout 2'), t0 + 2);
  assert.equal(breaker.canAttempt(t0 + 3), true);

  breaker.recordFailure(new Error('timeout 3'), t0 + 4);
  assert.equal(breaker.snapshot(t0 + 5).open, true);
  assert.equal(breaker.canAttempt(t0 + 500), false);

  // Cooldown expired -> transitions to half-open
  assert.equal(breaker.canAttempt(t0 + 1005), true);
  breaker.recordSuccess();
  const snap = breaker.snapshot(t0 + 1006);
  assert.equal(snap.open, false);
  assert.equal(snap.failures, 0);
  assert.equal(snap.lastError, null);
});

test('syncOutbox deduplicates settings patches, drops orphaned list ops on delete-list, and retains failed tail on replay', async () => {
  const mem = new Map<string, string>();
  const mockStorage: OutboxStorageLike = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => {
      mem.set(k, v);
    },
    removeItem: (k) => {
      mem.delete(k);
    },
  };

  clearOutbox(mockStorage);
  enqueueOutboxMutation('settings', 'prefs', { language: 'en', theme: 'dark' }, mockStorage);
  enqueueOutboxMutation('settings', 'prefs', { language: 'uz' }, mockStorage);
  enqueueOutboxMutation('upsert-list', 'list-42', { id: 'list-42', name: 'Watch' }, mockStorage);
  enqueueOutboxMutation('remove-list-item', 'list-42:tt1375666', { listId: 'list-42', movieId: 'tt1375666' }, mockStorage);
  enqueueOutboxMutation('delete-list', 'list-42', { listId: 'list-42' }, mockStorage);
  enqueueOutboxMutation('movie-state', 'tt0816692', { movieId: 'tt0816692', personalRating: 9.2 }, mockStorage);

  const queued = loadOutbox(mockStorage);
  assert.equal(queued.length, 3);
  assert.equal(queued[0].kind, 'settings');
  assert.deepEqual(queued[0].payload, { language: 'uz', theme: 'dark' });
  assert.equal(queued[1].kind, 'delete-list');
  assert.equal(queued[2].kind, 'movie-state');

  const executedKinds: string[] = [];
  const res = await replaySyncOutbox(
    {
      settings: async () => {
        executedKinds.push('settings');
      },
      'delete-list': async () => {
        executedKinds.push('delete-list');
        throw new Error('Network dropped');
      },
      'movie-state': async () => {
        executedKinds.push('movie-state');
      },
      'upsert-list': async () => {},
      'remove-list-item': async () => {},
      'duel-session': async () => {},
      'duel-taste': async () => {},
    },
    mockStorage
  );

  assert.equal(res.syncedCount, 1);
  assert.equal(res.remainingCount, 2);
  assert.deepEqual(executedKinds, ['settings', 'delete-list']);

  const remaining = loadOutbox(mockStorage);
  assert.equal(remaining.length, 2);
  assert.equal(remaining[0].kind, 'delete-list');
  assert.equal(remaining[0].attempts, 1);
  assert.equal(remaining[1].kind, 'movie-state');
  assert.equal(remaining[1].attempts, 0);
});

test('getEnrichmentCacheKey normalizes IMDb ID vs fallback movie ID and discoverMovies supports fast mode', async () => {
  assert.equal(getEnrichmentCacheKey({ id: 'curated-1', imdbId: 'TT1375666' }), 'imdb:tt1375666');
  assert.equal(getEnrichmentCacheKey({ id: 'curated-42' }), 'id:curated-42');

  const fastRes = await discoverMovies({ category: 'trending', mediaType: 'movie', page: 1 }, 'en', { fast: true });
  assert.ok(fastRes.results.length > 0);
});

test('adjustUsDomesticForInflation, computeGrossToBudgetMultiple, and buildMovieBoxOfficeBreakdown compute scoped financial metrics', () => {
  const inflation = adjustUsDomesticForInflation(100_000_000, 1994, 'en');
  assert.ok(inflation);
  assert.equal(inflation.marketScope, 'US Domestic');
  assert.equal(inflation.referenceYear, CPI_REFERENCE_YEAR);
  assert.equal(inflation.indexSource, 'US BLS CPI-U Annual Average');
  // 1994 CPI-U = 148.2, 2025 = 321.5 -> ~216.94M
  assert.ok(inflation.adjustedAmount > 210_000_000 && inflation.adjustedAmount < 225_000_000);
  assert.match(inflation.note, /US Domestic/i);

  assert.equal(adjustUsDomesticForInflation(100_000_000, null, 'en'), null);
  assert.equal(adjustUsDomesticForInflation(0, 1994, 'en'), null);

  assert.equal(computeGrossToBudgetMultiple(836_800_000, 160_000_000), 5.23);
  assert.equal(computeGrossToBudgetMultiple(836_800_000, null), null);
  assert.equal(computeGrossToBudgetMultiple(836_800_000, 500), null);

  const breakdown = buildMovieBoxOfficeBreakdown(
    {
      worldwideAmount: 836_836_967,
      domesticAmount: 292_576_195,
      openingWeekendAmount: 62_785_337,
      budgetAmount: 160_000_000,
      releaseYear: 2010,
      sources: { worldwide: 'Box Office Mojo' },
    },
    'uz'
  );
  assert.equal(breakdown.internationalAmount, 836_836_967 - 292_576_195);
  assert.equal(breakdown.grossToBudgetMultiple, 5.23);
  assert.equal(breakdown.budgetUndisclosed, false);
  assert.ok(breakdown.inflationAdjustedDomestic);
  assert.match(breakdown.inflationAdjustedDomestic.note, /AQSh/i);

  const missingDomestic = buildMovieBoxOfficeBreakdown(
    {
      worldwideAmount: 500_000_000,
      budgetUndisclosed: true,
      releaseYear: 2022,
    },
    'en'
  );
  assert.equal(missingDomestic.inflationAdjustedDomestic, null);
  assert.equal(missingDomestic.budgetUndisclosed, true);
  assert.match(missingDomestic.inflationUnavailableReason || '', /US Domestic/i);
});

test('parseBoxOfficeMojoTitleFinancials parses domestic, international, worldwide, opening, and budget cleanly', () => {
  const html = `
    <div class="mojo-hero-budget-value">$160,000,000</div>
    <div>Domestic (35%) <span class="money">$292,576,195</span></div>
    <div>International (65%) <span class="money">$544,260,772</span></div>
    <div>Domestic Opening <span class="money">$62,785,337</span></div>
    <div class="mojo-hero-total-primary"><span class="money">$836,836,967</span></div>
  `;
  const parsed = parseBoxOfficeMojoTitleFinancials(html);
  assert.equal(parsed.budgetAmount, 160_000_000);
  assert.equal(parsed.domesticAmount, 292_576_195);
  assert.equal(parsed.internationalAmount, 544_260_772);
  assert.equal(parsed.openingWeekendAmount, 62_785_337);
  assert.equal(parsed.worldwideAmount, 836_836_967);
  assert.equal(parsed.budgetUndisclosed, false);
});

test('mergeCachedRatingsSafe never overwrites richer or available ratings with unavailable incoming rows', () => {
  const existing = [
    {
      provider: 'IMDb',
      providerId: 'imdb_omdb' as const,
      value: 8.8,
      displayValue: '8.8/10',
      scale: '10',
      voteCount: 2500000,
      sourceUrl: 'https://www.imdb.com/title/tt1375666/',
      updatedAt: '2026-12-01T00:00:00.000Z',
      isAvailable: true,
      breakdown: { reviewCount: 100 },
    },
  ];
  const incoming = [
    {
      provider: 'IMDb',
      providerId: 'imdb_omdb' as const,
      value: null,
      displayValue: 'N/A',
      scale: '10',
      voteCount: null,
      sourceUrl: null,
      updatedAt: '2026-12-10T00:00:00.000Z',
      isAvailable: false,
    },
    {
      provider: 'Metacritic',
      providerId: 'metacritic_omdb' as const,
      value: 74,
      displayValue: '74/100',
      scale: '100',
      voteCount: 42,
      sourceUrl: null,
      updatedAt: '2026-12-10T00:00:00.000Z',
      isAvailable: true,
    },
  ];
  const merged = mergeCachedRatingsSafe(existing, incoming);
  const imdb = merged.find((r) => r.providerId === 'imdb_omdb');
  const mc = merged.find((r) => r.providerId === 'metacritic_omdb');
  assert.equal(imdb?.value, 8.8);
  assert.equal(imdb?.breakdown?.reviewCount, 100);
  assert.equal(mc?.value, 74);
});

test('getHomeRecommendations honors negative signals, excludes shown IDs strictly when requested, and caps to limit', async () => {
  const pool = await getStarterRecommendationPool();
  const excludedIds = pool.slice(0, 6).map((m) => m.id);
  const dislikedMovie = pool[6];

  const recs = await getHomeRecommendations({
    userStates: dislikedMovie
      ? [
          {
            movieId: dislikedMovie.id,
            watchStatus: 'none',
            personalRating: 3.0,
            liked: false,
            disliked: true,
            notes: '',
            movieSnapshot: dislikedMovie,
            watchedAt: null,
            updatedAt: new Date().toISOString(),
          },
        ]
      : [],
    duelTasteEvents: [],
    preferences: {
      ...DEFAULT_PREFERENCES,
      favoriteGenres: ['Sci-Fi', 'Thriller'],
      dislikedGenres: ['Horror'],
    },
    listMovieIds: [],
    lang: 'en',
    excludeShownIds: excludedIds,
    refreshNonce: 1,
    limit: 6,
    strictExcludeShown: true,
  });

  assert.ok(recs.length > 0 && recs.length <= 6);
  for (const item of recs) {
    assert.ok(!excludedIds.includes(item.movie.id), `Should not repeat ${item.movie.id}`);
    if (dislikedMovie) {
      assert.notEqual(item.movie.id, dislikedMovie.id);
    }
  }
});



test('syncOutbox replays only the signed-in owner entries and drops others', async () => {
  const mem = new Map<string, string>();
  const store: OutboxStorageLike = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => void mem.set(k, v),
    removeItem: (k) => void mem.delete(k),
  };
  enqueueOutboxMutation('settings', 'settings', { a: 1 }, store, 'user-a');
  enqueueOutboxMutation('movie-state', 'm1', { id: 'm1' }, store, 'user-b');
  const seen: unknown[] = [];
  const exec = async (p: unknown) => void seen.push(p);
  const res = await replaySyncOutbox(
    {
      settings: exec,
      'movie-state': exec,
      'upsert-list': exec,
      'delete-list': exec,
      'remove-list-item': exec,
      'duel-session': exec,
      'duel-taste': exec,
    },
    store,
    'user-a'
  );
  assert.equal(res.syncedCount, 1);
  assert.deepEqual(seen, [{ a: 1 }]);
  assert.equal(loadOutbox(store).length, 0);
});

test('aggregateReviewRows keeps the latest statement per title and the earliest year', async () => {
  const { aggregateReviewRows } = await import('../server/providers/studioCharts.ts');
  const rows = aggregateReviewRows([
    { imdbId: 'tt0000001', score: 90, reviewCount: 100, asOf: '2020-01-01', title: 'A', year: 2001, kind: 'movie' },
    { imdbId: 'tt0000001', score: 92, reviewCount: 140, asOf: '2024-05-01', title: null, year: 2000, kind: 'movie' },
    { imdbId: 'tt0000002', score: 70, reviewCount: 50, asOf: null, title: 'B', year: 1999, kind: 'series' },
  ]);
  const a = rows.find((r) => r.imdbId === 'tt0000001');
  assert.equal(rows.length, 2);
  assert.equal(a?.score, 92);
  assert.equal(a?.reviewCount, 140);
  assert.equal(a?.asOf, '2024-05-01');
  assert.equal(a?.year, 2000);
  assert.equal(a?.title, 'A');
});

test('studio chart config keeps provider sections independent', async () => {
  const { STUDIO_CHARTS, isStudioSectionForProvider, decadeRange } = await import('../src/lib/studioCharts.ts');
  assert.deepEqual(STUDIO_CHARTS.imdb.sections, ['imdb_top_rated', 'imdb_most_votes']);
  assert.equal(isStudioSectionForProvider('imdb', 'rt_tomatometer'), false);
  assert.equal(isStudioSectionForProvider('metascore', 'mc_most_reviews'), true);
  assert.ok(STUDIO_CHARTS.rotten_tomatoes.unsupported.includes('rt_certified_fresh'));
  assert.deepEqual(decadeRange('1970s'), { from: 1970, to: 1979 });
  assert.equal(decadeRange('all'), null);
});

test('shared ranking snapshots keep only checked ratings, links and artwork', async () => {
  const { sanitizeSharedMovie } = await import('../server/lib/shareSanitize.ts');
  const m = sanitizeSharedMovie({
    id: 'x', tmdbId: 1, imdbId: 'javascript:alert(1)', wikidataId: null, sourceProvider: 'tmdb',
    title: 'T'.repeat(500), originalTitle: 'T', releaseDate: null, releaseYear: 2020, overview: '',
    runtime: null, genres: [], posterPath: 'https://evil.example/p.jpg', backdropPath: '/abcd1234.jpg',
    originalLanguage: 'en', popularity: 1,
    ratings: [
      { provider: 'IMDb', providerId: 'imdb_omdb', value: 99, displayValue: '', scale: '10', voteCount: null, sourceUrl: null, updatedAt: '', isAvailable: true },
      { provider: 'RT', providerId: 'rotten_tomatoes_critics', value: 91, displayValue: '', scale: '100', voteCount: null,
        sourceUrl: 'https://phish.example/rt', updatedAt: '', isAvailable: true, breakdown: { certified: true, reviewCount: 120 } },
      { provider: 'Fake', providerId: 'web_search', value: 5, displayValue: '', scale: '10', voteCount: null, sourceUrl: null, updatedAt: '', isAvailable: true },
    ],
  } as never);
  assert.equal(m.imdbId, null);
  assert.equal(m.title.length, 200);
  assert.equal(m.posterPath, null);
  assert.equal(m.backdropPath, '/abcd1234.jpg');
  assert.deepEqual(m.ratings.map((r) => r.providerId), ['rotten_tomatoes_critics']);
  assert.equal(m.ratings[0].sourceUrl, null);
  assert.equal(m.ratings[0].breakdown?.certified, undefined);
  assert.equal(m.ratings[0].breakdown?.reviewCount, 120);
});
