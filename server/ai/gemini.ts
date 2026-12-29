import { getGeminiModelChain, getPrimaryGeminiModel } from './models.ts';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type {
  AiChatMessage,
  AiParsedQueryResult,
  AiRecommendationResult,
  DiscoverFilters,
  DuelTasteEvent,
  Genre,
  MovieSummary,
  ScoringWeights,
  UserPreferences,
} from '../../src/types/movie.ts';
import { aiCache } from '../lib/cache.ts';
import { maskSecret, sanitizeErrorMessage, UpstreamError } from '../lib/http.ts';

interface KeySlotState {
  slot: string;
  key: string;
  masked: string;
  active: boolean;
  cooldownUntil: number;
  failures: number;
  lastSuccessAt: string | null;
  lastError: string | null;
}

export function getActiveGeminiModel(): string {
  return getPrimaryGeminiModel();
}

const keyPool: KeySlotState[] = [];
let keyPoolSignature = '';

function syncKeyPool(): KeySlotState[] {
  const primary = process.env.GEMINI_API_KEY?.trim() || '';
  const backups = (process.env.GEMINI_BACKUP_KEYS || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);

  const rawList: Array<{ slot: string; key: string }> = [];
  if (primary) rawList.push({ slot: 'Asosiy kalit', key: primary });
  backups.forEach((k, idx) => {
    if (k !== primary) {
      rawList.push({ slot: `Zaxira kalit #${idx + 1}`, key: k });
    }
  });

  const sig = rawList.map((r) => `${r.slot}:${r.key}`).join('|');
  if (sig !== keyPoolSignature) {
    keyPool.length = 0;
    for (const item of rawList) {
      keyPool.push({
        slot: item.slot,
        key: item.key,
        masked: maskSecret(item.key) || '••••',
        active: true,
        cooldownUntil: 0,
        failures: 0,
        lastSuccessAt: null,
        lastError: null,
      });
    }
    keyPoolSignature = sig;
  }
  return keyPool;
}

export function getGeminiHealth() {
  const pool = syncKeyPool();
  const now = Date.now();
  const configured = pool.length > 0;
  const availableKey = pool.find((k) => k.active && k.cooldownUntil <= now);
  const latestSuccess =
    pool
      .map((k) => k.lastSuccessAt)
      .filter((v): v is string => Boolean(v))
      .sort()
      .pop() || null;
  const totalFailures = pool.reduce((acc, k) => acc + k.failures, 0);
  const lastErr = pool.find((k) => k.lastError)?.lastError || null;

  return {
    providerStatus: {
      id: 'gemini' as const,
      name: 'Gemini Cinema Assistant',
      configured,
      operational: Boolean(availableKey),
      mode: configured
        ? availableKey
          ? `Active (${getActiveGeminiModel()})`
          : 'Cooldown'
        : 'GEMINI_API_KEY not configured',
      maskedKey: pool[0]?.masked || null,
      lastSuccessAt: latestSuccess,
      lastError: lastErr,
      recentFailures: totalFailures,
      note: configured
        ? 'Powers personalized picks, translation cache, and grounded film analysis via server.'
        : 'Set GEMINI_API_KEY in server environment variables.',
    },
    model: getActiveGeminiModel(),
    keyCount: pool.length,
    keys: pool.map((k) => ({
      slot: k.slot,
      masked: k.masked,
      active: k.active,
      cooldownUntil: k.cooldownUntil > now ? new Date(k.cooldownUntil).toISOString() : null,
      failures: k.failures,
      lastSuccessAt: k.lastSuccessAt,
    })),
  };
}

function createClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface KeyPoolAttempt {
  /** Aborts when the attempt's deadline passes or the caller's signal aborts. Pass it to the SDK config. */
  signal: AbortSignal;
  /** Streaming calls: call on the first received chunk to stop the "no response" deadline. */
  markProgress: () => void;
}

interface KeyPoolOptions {
  /** Try the fast model first (short structured tasks). */
  preferFast?: boolean;
  /** Max wait for a response (or first stream chunk) per attempt. */
  timeoutMs?: number;
  /** Caller cancellation, e.g. the client disconnected. */
  signal?: AbortSignal;
}

// When a model stops answering in time, skip it for a while instead of making every request wait for it.
const SLOW_MODEL_SKIP_MS = 5 * 60_000;
const slowModelUntil = new Map<string, number>();

function isAbortError(err: unknown): boolean {
  const e = err as { name?: string; message?: string } | null;
  return Boolean(e && (e.name === 'AbortError' || e.name === 'TimeoutError' || /aborted|timed? ?out/i.test(e.message || '')));
}

async function runWithKeyPool<T>(
  task: (ai: GoogleGenAI, model: string, attempt: KeyPoolAttempt) => Promise<T>,
  options: KeyPoolOptions = {}
): Promise<T> {
  const pool = syncKeyPool();
  if (pool.length === 0) {
    throw new UpstreamError(
      'Gemini',
      503,
      "Gemini API kaliti sozlanmagan. Iltimos, Settings > Secrets panelida GEMINI_API_KEY ni kiriting.",
      false
    );
  }

  const now = Date.now();
  const eligible = pool.filter((k) => k.active && k.cooldownUntil <= now);
  if (eligible.length === 0) {
    const earliest = Math.min(...pool.map((k) => k.cooldownUntil));
    const waitSec = Math.max(1, Math.ceil((earliest - now) / 1000));
    throw new UpstreamError(
      'Gemini',
      429,
      `Gemini so'rov limiti vaqtincha to'ldi. Iltimos, ${waitSec} soniyadan keyin qayta urinib ko'ring.`,
      false
    );
  }

  const fullChain = getGeminiModelChain(Boolean(options.preferFast));
  const healthy = fullChain.filter((m) => (slowModelUntil.get(m) || 0) <= now);
  const chain = (healthy.length > 0 ? healthy : fullChain).slice(0, 2);
  const timeoutMs = options.timeoutMs ?? 25_000;
  let lastError: unknown;

  for (const slot of eligible) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (options.signal?.aborted) throw lastError ?? new Error('Request aborted');
      const model = chain[Math.min(attempt, chain.length - 1)];
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => controller.abort(new Error('Gemini response timed out')), timeoutMs);
      const onParentAbort = () => controller.abort(new Error('Request aborted'));
      options.signal?.addEventListener('abort', onParentAbort, { once: true });
      const markProgress = () => {
        if (timer) clearTimeout(timer);
        timer = null;
      };
      try {
        const ai = createClient(slot.key);
        const result = await task(ai, model, { signal: controller.signal, markProgress });
        slot.lastSuccessAt = new Date().toISOString();
        slot.lastError = null;
        slot.failures = 0;
        slot.cooldownUntil = 0;
        slowModelUntil.delete(model);
        return result;
      } catch (err) {
        lastError = err;
        if (options.signal?.aborted) throw err;
        if (controller.signal.aborted || isAbortError(err)) {
          // The model did not answer in time: not the key's fault. Skip this model for a while and
          // move to the next one; a second timeout means Gemini is too slow right now.
          slowModelUntil.set(model, Date.now() + SLOW_MODEL_SKIP_MS);
          if (attempt === 1 || chain.length < 2) {
            throw new UpstreamError(
              'Gemini',
              504,
              "AI javobi juda uzoq cho'zildi. Bir ozdan keyin qayta urinib ko'ring.",
              true
            );
          }
          continue;
        }
        const msg = sanitizeErrorMessage(err);
        slot.lastError = msg;
        slot.failures += 1;

        const is429 = /429|RESOURCE_EXHAUSTED|quota/i.test(msg);
        const isAuth = /400|401|403|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg);

        if (isAuth) {
          slot.active = false;
          break;
        }

        if (is429) {
          // Put slot on a 45s cooldown to avoid hammering rate limits
          slot.cooldownUntil = Date.now() + 45_000;
          break;
        }

        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 250));
        }
      } finally {
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener('abort', onParentAbort);
      }
    }
  }

  const cleanMsg = sanitizeErrorMessage(lastError);
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(cleanMsg)) {
    throw new UpstreamError(
      'Gemini',
      429,
      "Gemini API so'rov limiti tugadi (429). Biroz kutib qayta urinib ko'ring yoki Settings > Secrets da hisob rejasini tekshiring.",
      false
    );
  }
  if (/503|UNAVAILABLE|high demand/i.test(cleanMsg)) {
    throw new UpstreamError(
      'Gemini',
      503,
      "Gemini modeli hozir vaqtincha yuqori yuklama ostida (503). Bir necha soniyadan so'ng qayta urinib ko'ring.",
      true
    );
  }
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(cleanMsg)) {
    throw new UpstreamError(
      'Gemini',
      403,
      "Gemini API kaliti yaroqsiz yoki ruxsat etilmagan. Settings > Secrets panelidagi GEMINI_API_KEY ni tekshiring.",
      false
    );
  }
  throw new UpstreamError('Gemini', 502, `Gemini xizmati bilan xatolik yuz berdi: ${cleanMsg}`, true);
}

const AiResponseSchema = z.object({
  topPickMovieId: z.string(),
  summaryUz: z.string(),
  rankings: z.array(
    z.object({
      movieId: z.string(),
      matchScore: z.number().min(0).max(100),
      verdictUz: z.string(),
      strengthsUz: z.array(z.string()).default([]),
      tradeoffsUz: z.array(z.string()).default([]),
      breakdown: z.object({
        genre: z.number().min(0).max(100),
        mood: z.number().min(0).max(100),
        atmospherePacing: z.number().min(0).max(100),
        runtime: z.number().min(0).max(100),
        ratingQuality: z.number().min(0).max(100),
        castDirector: z.number().min(0).max(100),
        history: z.number().min(0).max(100),
      }),
    })
  ),
});

function summarizeMovieForPrompt(m: MovieSummary, lang: 'en' | 'uz' = 'en') {
  const ratingsText = m.ratings
    .filter((r) => r.isAvailable)
    .map((r) => `${r.provider}: ${r.displayValue}`)
    .join(', ');

  return {
    id: m.id,
    title: m.title,
    originalTitle: m.originalTitle,
    releaseYear: m.releaseYear,
    runtimeMinutes: m.runtime,
    genres: m.genres.map((g) => g.name),
    originalLanguage: m.originalLanguage,
    verifiedRatings: ratingsText || (lang === 'uz' ? 'Mavjud emas' : 'Unavailable'),
    overview: m.overview.slice(0, 320),
  };
}

export interface AssistantMovieDossier {
  id: string;
  title: string;
  originalTitle: string;
  releaseYear: number | null;
  releaseDate: string | null;
  runtimeMinutes: number | null;
  genres: string[];
  certification: string | null;
  releaseStatus: string | null;
  director: string | null;
  writers: Array<{ name: string; role: string }>;
  topCast: Array<{ name: string; character: string }>;
  ratings: Array<{
    provider: string;
    displayValue: string;
    voteCount: number | null;
    attributionNote?: string;
  }>;
  discrepancyNote: string | null;
  financials: {
    productionBudget: { formatted: string; source: string; metricType: string } | null;
    boxOfficeRevenue: { formatted: string; source: string; metricType: string } | null;
    caution: string;
  };
  awards: string | null;
  overview: string;
  sources: {
    imdbUrl: string | null;
    tmdbUrl: string | null;
    wikipediaUrl: string | null;
  };
}

function buildConversationMemory(history: AiChatMessage[], lang: 'en' | 'uz') {
  const recent = history.slice(-10).map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content}`);
  if (history.length <= 10) {
    return { earlierThreadSummary: null, recentConversation: recent };
  }
  const older = history.slice(0, -10);
  const olderTopics = older
    .filter((h) => h.role === 'user')
    .slice(-8)
    .map((h) => h.content.replace(/\s+/g, ' ').trim().slice(0, 90));
  const earlierThreadSummary =
    olderTopics.length > 0
      ? lang === 'uz'
        ? `Oldingi ${older.length} ta xabardagi asosiy mavzular: ${olderTopics.join(' | ')}`
        : `Earlier ${older.length} turns covered: ${olderTopics.join(' | ')}`
      : null;
  return { earlierThreadSummary, recentConversation: recent };
}

function hashPayload(data: unknown): string {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 24);
}

function buildDuelTasteSummary(events: DuelTasteEvent[]) {
  if (!events || events.length === 0) return null;
  const genreWins = new Map<string, number>();
  const genreLosses = new Map<string, number>();
  for (const ev of events) {
    for (const g of ev.winnerGenres) {
      genreWins.set(g, (genreWins.get(g) || 0) + 1);
    }
    for (const g of ev.loserGenres) {
      genreLosses.set(g, (genreLosses.get(g) || 0) + 1);
    }
  }
  const preferredGenres = Array.from(genreWins.entries())
    .sort((a, b) => b[1] - (genreLosses.get(b[0]) || 0) * 0.4 - (a[1] - (genreLosses.get(a[0]) || 0) * 0.4))
    .slice(0, 5)
    .map(([g, w]) => `${g} (+${w})`);

  return {
    totalChoicesRecorded: events.length,
    inferredPreferredGenresFromDuels: preferredGenres,
    recentHeadToHeadPicks: events.slice(0, 14).map((e) => ({
      chosen: `${e.winnerTitle}${e.winnerYear ? ` (${e.winnerYear})` : ''} [${e.winnerGenres.slice(0, 2).join(', ')}]`,
      passed: `${e.loserTitle}${e.loserYear ? ` (${e.loserYear})` : ''} [${e.loserGenres.slice(0, 2).join(', ')}]`,
    })),
  };
}

export async function recommendFromCandidates(params: {
  candidates: MovieSummary[];
  moodPrompt: string;
  preferences: UserPreferences;
  weights: ScoringWeights;
  watchedTitles: string[];
  lang?: 'en' | 'uz';
  viewingHistory?: Array<{
    title: string;
    releaseYear: number | null;
    status: 'watched' | 'liked' | 'disliked';
    userRating: number | null;
    notes: string;
  }>;
  rankedLists?: Array<{
    listName: string;
    winnerTitle: string | null;
    rankedTitles: string[];
  }>;
  duelTasteEvents?: DuelTasteEvent[];
  memoryNotes?: string[];
  activeListName?: string;
}): Promise<AiRecommendationResult> {
  const {
    candidates,
    moodPrompt,
    preferences,
    weights,
    watchedTitles,
    lang = 'en',
    viewingHistory = [],
    rankedLists = [],
    duelTasteEvents = [],
    memoryNotes = [],
    activeListName,
  } = params;
  if (candidates.length === 0) {
    throw new UpstreamError(
      'Gemini',
      400,
      lang === 'uz'
        ? "Tavsiya berish uchun kamida bitta film tanlangan bo'lishi kerak."
        : 'Select at least one movie before requesting AI recommendations.',
      false
    );
  }

  const compactCandidates = candidates.slice(0, 15).map((c) => summarizeMovieForPrompt(c, lang));
  const validIds = new Set(compactCandidates.map((c) => c.id));
  const titleById = new Map(compactCandidates.map((c) => [c.id, c.title]));
  const duelDigest = buildDuelTasteSummary(duelTasteEvents);

  const cacheKey = `ai:rec:v2:${lang}:${hashPayload({
    compactCandidates,
    moodPrompt,
    preferences,
    weights,
    viewingHistory: viewingHistory.slice(0, 15),
    rankedLists: rankedLists.slice(0, 5),
    duelDigest,
    memoryNotes: memoryNotes.slice(0, 15),
  })}`;
  const hit = aiCache.get<AiRecommendationResult>(cacheKey);
  if (hit && !hit.isStale) {
    return { ...hit.value, cached: true };
  }

  const systemInstruction =
    lang === 'uz'
      ? `Sen CinePick platformasining tajribali shaxsiy kino kuratori va tahlilchisisan.
QAT'IY QOIDALAR:
1. Faqat foydalanuvchi taqdim etgan nomzod filmlar ro'yxatidagi movieId lardan foydalan. Hech qachon yangi film o'ylab topma.
2. Foydalanuvchiga tabiiy, tushunarli, jonli O'zbek tilida javob ber. Asl film nomlari va xalqaro kino atamalarini saqla.
3. Hech qachon mavjud bo'lmagan IMDb yoki Rotten Tomatoes ballarini to'qima. Faqat berilgan tasdiqlangan reytinglarga tayan.
4. Foydalanuvchining 1-10 yulduzli shaxsiy baholari (userRating), kayfiyati, did xotirasi, yoqtirmagan filmlari, duelda qaysi filmlarni qaysilaridan ustun qo'ygani (duelTasteSignals) va oldingi duel g'oliblarini chuqur inobatga ol.
5. Uzoq muddatli xotira (memoryNotes), tomosha tarixi (liked/disliked/watched + userRating 1..10), duel tanlovlari va oldingi ro'yxatlardagi reyting natijalarini tahlil qil.
6. Har bir nomzod uchun berilgan vaznlar asosida 0-100 oralig'ida sub-ballarni aniq bahola:
   - Janr mosligi: ${weights.genrePreference}%
   - Kayfiyat mosligi: ${weights.moodMatch}%
   - Atmosfera va temp: ${weights.atmosphereAndPacing}%
   - Davomiylik mosligi: ${weights.runtimeSuitability}%
   - Tasdiqlangan reyting sifati: ${weights.verifiedRatingQuality}%
   - Rejissyor/aktyor mosligi: ${weights.castAndDirector}%
   - Oldingi did va tarix: ${weights.historyPreference}%`
      : `You are CinePick's expert personal film curator and decision analyst.
STRICT RULES:
1. Only use exact movieId values from the provided candidate list. Never invent new candidates.
2. Respond in crisp, insightful, natural English while preserving original titles and film terminology.
3. Never fabricate IMDb or Rotten Tomatoes ratings; rely strictly on the verified scores provided.
4. Heavily respect the user's 1–10 star personal ratings (userRating in viewingHistory), mood, disliked titles, duel head-to-head preferences (duelTasteSignals), and past ranked winners.
5. Synthesize longTermMemoryNotes, viewingHistory (1–10 ratings & liked/disliked status), duelTasteSignals, and previousRankedLists when scoring.
6. Score each sub-criterion from 0 to 100 using the user's weights:
   - Genre match: ${weights.genrePreference}%
   - Mood match: ${weights.moodMatch}%
   - Atmosphere & pacing: ${weights.atmosphereAndPacing}%
   - Runtime suitability: ${weights.runtimeSuitability}%
   - Verified rating quality: ${weights.verifiedRatingQuality}%
   - Cast & director fit: ${weights.castAndDirector}%
   - Taste history & star ratings: ${weights.historyPreference}%`;

  const userPayload = JSON.stringify(
    {
      responseLanguage: lang,
      activeListName: activeListName || (lang === 'uz' ? "Asosiy ro'yxat" : 'Main Watchlist'),
      userMoodOrRequest:
        moodPrompt ||
        (lang === 'uz' ? "Bugun tomosha qilish uchun eng mos filmni tanlab ber." : 'Pick the best movie to watch tonight.'),
      userPreferences: preferences,
      longTermMemoryNotes: memoryNotes.slice(0, 20),
      duelTasteSignals: duelDigest,
      viewingHistory: viewingHistory.slice(0, 20),
      previousRankedLists: rankedLists.slice(0, 8),
      recentlyWatchedOrLikedTitles: watchedTitles.slice(0, 10),
      candidates: compactCandidates,
    },
    null,
    2
  );

  const result = await runWithKeyPool(async (ai, model, attempt) => {
    const response = await ai.models.generateContent({
      model,
      contents: userPayload,
      config: {
        abortSignal: attempt.signal,
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            topPickMovieId: {
              type: Type.STRING,
              description:
                lang === 'uz'
                  ? 'Eng yaxshi mos keladigan filmning aniq id qiymati'
                  : 'Exact id of the top-matched film',
            },
            summaryUz: {
              type: Type.STRING,
              description:
                lang === 'uz'
                  ? "Foydalanuvchining bugungi kayfiyati va xotiradagi didi uchun qisqa va aniq xulosa (O'zbek tilida)"
                  : 'Concise summary tailored to the user’s mood and taste history (in English)',
            },
            rankings: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  movieId: { type: Type.STRING },
                  matchScore: { type: Type.NUMBER },
                  verdictUz: { type: Type.STRING },
                  strengthsUz: { type: Type.ARRAY, items: { type: Type.STRING } },
                  tradeoffsUz: { type: Type.ARRAY, items: { type: Type.STRING } },
                  breakdown: {
                    type: Type.OBJECT,
                    properties: {
                      genre: { type: Type.NUMBER },
                      mood: { type: Type.NUMBER },
                      atmospherePacing: { type: Type.NUMBER },
                      runtime: { type: Type.NUMBER },
                      ratingQuality: { type: Type.NUMBER },
                      castDirector: { type: Type.NUMBER },
                      history: { type: Type.NUMBER },
                    },
                    required: ['genre', 'mood', 'atmospherePacing', 'runtime', 'ratingQuality', 'castDirector', 'history'],
                  },
                },
                required: ['movieId', 'matchScore', 'verdictUz', 'strengthsUz', 'tradeoffsUz', 'breakdown'],
              },
            },
          },
          required: ['topPickMovieId', 'summaryUz', 'rankings'],
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      throw new UpstreamError('Gemini', 502, "AI noto'g'ri JSON formatda javob qaytardi. Qayta urinib ko'ring.", true);
    }

    const validated = AiResponseSchema.safeParse(parsedJson);
    if (!validated.success) {
      throw new UpstreamError('Gemini', 502, "AI javobi kutilgan tuzilmaga mos kelmadi.", true);
    }

    const totalWeight =
      weights.genrePreference +
        weights.moodMatch +
        weights.atmosphereAndPacing +
        weights.runtimeSuitability +
        weights.verifiedRatingQuality +
        weights.castAndDirector +
        weights.historyPreference || 100;

    const cleanRankings = validated.data.rankings
      .filter((r) => validIds.has(r.movieId))
      .map((r) => {
        const b = r.breakdown;
        const computedScore = Math.round(
          (b.genre * weights.genrePreference +
            b.mood * weights.moodMatch +
            b.atmospherePacing * weights.atmosphereAndPacing +
            b.runtime * weights.runtimeSuitability +
            b.ratingQuality * weights.verifiedRatingQuality +
            b.castDirector * weights.castAndDirector +
            b.history * weights.historyPreference) /
            totalWeight
        );
        return {
          movieId: r.movieId,
          title: titleById.get(r.movieId) || r.movieId,
          matchScore: Math.max(0, Math.min(100, computedScore)),
          verdictUz: r.verdictUz,
          strengthsUz: r.strengthsUz.slice(0, 3),
          tradeoffsUz: r.tradeoffsUz.slice(0, 2),
          breakdown: b,
        };
      })
      .sort((a, b) => b.matchScore - a.matchScore);

    if (cleanRankings.length === 0) {
      throw new UpstreamError('Gemini', 502, "AI nomzod filmlardan birortasini ham mos ID bilan baholamadi.", true);
    }

    const topId = validIds.has(validated.data.topPickMovieId)
      ? validated.data.topPickMovieId
      : cleanRankings[0].movieId;

    return {
      topPickMovieId: topId,
      summaryUz: validated.data.summaryUz,
      rankings: cleanRankings,
      modelUsed: model,
      cached: false,
      generatedAt: new Date().toISOString(),
    };
  }, { timeoutMs: 30_000 });

  aiCache.set(cacheKey, result, 1000 * 60 * 10);
  return result;
}

export async function chatWithCurator(params: {
  message: string;
  history: AiChatMessage[];
  candidates: MovieSummary[];
  shortlistedIds: string[];
  preferences: UserPreferences;
  allowNewSuggestions: boolean;
  lang?: 'en' | 'uz';
  viewingHistory?: Array<{
    title: string;
    releaseYear: number | null;
    status: 'watched' | 'liked' | 'disliked';
    userRating: number | null;
    notes: string;
  }>;
  rankedLists?: Array<{
    listName: string;
    winnerTitle: string | null;
    rankedTitles: string[];
  }>;
  duelTasteEvents?: DuelTasteEvent[];
  memoryNotes?: string[];
  activeListName?: string;
  researchDossiers?: AssistantMovieDossier[];
  spoilerFree?: boolean;
}): Promise<{
  reply: string;
  recommendedMovieIds: string[];
  learnedMemoryNote: string | null;
  modelUsed: string;
}> {
  const {
    message,
    history,
    candidates,
    shortlistedIds,
    preferences,
    allowNewSuggestions,
    lang = 'en',
    viewingHistory = [],
    rankedLists = [],
    duelTasteEvents = [],
    memoryNotes = [],
    activeListName,
    researchDossiers = [],
    spoilerFree = true,
  } = params;

  const compactCandidates = candidates.slice(0, 20).map((m) => ({
    ...summarizeMovieForPrompt(m, lang),
    inShortlist: shortlistedIds.includes(m.id),
  }));
  const validIds = new Set(compactCandidates.map((c) => c.id));
  const duelDigest = buildDuelTasteSummary(duelTasteEvents);
  const { earlierThreadSummary, recentConversation } = buildConversationMemory(history, lang);

  const systemInstruction =
    lang === 'uz'
      ? `Sen CinePick Assistant — shaxsiy kino maslahatchisi va tekshirilgan kino tadqiqotchisisisan.
Foydalanuvchi bilan tabiiy, aniq O'zbek (lotin) tilida muloqot qil. Asl film nomlarini saqla.
MUHIM QOIDALAR:
1. Foydalanuvchi ro'yxatlari, 0.0–10.0 shaxsiy baholari (userRating), duel natijalari, did xotirasi va tomosha tarixidan oqilona foydalan.
2. ${
          allowNewSuggestions
            ? "Yangi variantlar tavsiya qilishing mumkin, faqat haqiqiy filmlarni yoz va reyting to'qima."
            : "Tavsiyalarni asosan hozirgi nomzodlar ro'yxati ichidan ber."
        }
3. Agar "verifiedResearchDossiers" da film faktlari berilgan bo'lsa, faktik javoblarni (IMDb, TMDB, Rotten Tomatoes Critics vs Audience, Metascore, byudjet va kassa yig'imi, rejissyor, mukofotlar) faqat o'sha tasdiqlangan ma'lumotlarga tayanib yoz.
4. MOLIYAVIY QOIDA: Ishlab chiqarish byudjeti bilan kassa yig'imini hech qachon qo'shib yuborma; mahalliy va jahon kassa yig'imini qo'shma; manbalar farqlansa qisqacha izoh ber.
5. ${spoilerFree ? "SPOYLERSIZ REJIM YOQILGAN: Syujet burilishlari va yakunini oshkor qilma!" : "Foydalanuvchi spoylerlarga ruxsat bergan, so'ralganda syujetni to'liq tahlil qilishing mumkin."}
6. Javobda tasdiqlangan faktlar ("**Tasdiqlangan ma'lumot:**") va tahlil/tavsiyani ("**AI tahlili:**") aniq ajratib ko'rsat.
7. Foydalanuvchi didi haqida doimiy yangi fakt aytsa, qisqa 1 gapda "learnedMemoryNote" maydoniga yoz (aks holda null).
8. JSON formatida qaytar: { "reply": "...", "recommendedMovieIds": ["..."], "learnedMemoryNote": "..." | null }.`
      : `You are CinePick Assistant, a personal cinema advisor and grounded film researcher.
Communicate in crisp, insightful, natural English while preserving international film titles.
CRITICAL RULES:
1. Reference the user's watchlists, 0.0–10.0 personal ratings, duel rankings, taste memory, and viewing history naturally.
2. ${
          allowNewSuggestions
            ? 'You may thoughtfully suggest verified external films alongside candidates without inventing ratings.'
            : 'Focus recommendations strictly on the candidate list provided unless asked otherwise.'
        }
3. When "verifiedResearchDossiers" includes factual data (IMDb, TMDB, Rotten Tomatoes Critics vs Audience, Metascore, budget, box office, credits, awards), ground factual claims strictly in those verified numbers.
4. FINANCIAL RULE: Never combine production budget with box office revenue, never sum domestic + international + worldwide figures, and note any provider discrepancies explicitly.
5. ${spoilerFree ? 'SPOILER-FREE MODE IS ON: Do not reveal plot twists or endings.' : 'Spoilers are permitted for this question when relevant.'}
6. Clearly separate verified facts ("**Verified facts:**") from interpretive commentary ("**AI analysis:**").
7. If the user reveals a durable taste preference, capture it concisely in "learnedMemoryNote" (otherwise null).
8. Return valid JSON: { "reply": "...", "recommendedMovieIds": ["..."], "learnedMemoryNote": "..." | null }.`;

  const promptContent = JSON.stringify(
    {
      responseLanguage: lang,
      spoilerFree,
      activeListName: activeListName || (lang === 'uz' ? "Asosiy ro'yxat" : 'Main Watchlist'),
      preferences,
      longTermMemoryNotes: memoryNotes.slice(0, 20),
      duelTasteSignals: duelDigest,
      viewingHistory: viewingHistory.slice(0, 20),
      previousRankedLists: rankedLists.slice(0, 8),
      selectedMovies: compactCandidates,
      verifiedResearchDossiers: researchDossiers,
      earlierThreadSummary,
      recentConversation,
      currentUserMessage: message,
    },
    null,
    2
  );

  const normalizeChatResult = (
    raw: string,
    modelUsed: string
  ): {
    reply: string;
    recommendedMovieIds: string[];
    learnedMemoryNote: string | null;
    modelUsed: string;
  } => {
    try {
      const parsed = JSON.parse(raw) as {
        reply?: string;
        recommendedMovieIds?: string[];
        learnedMemoryNote?: string | null;
      };
      const cleanIds = Array.isArray(parsed.recommendedMovieIds)
        ? parsed.recommendedMovieIds.filter((id) => validIds.has(id))
        : [];
      const learned =
        typeof parsed.learnedMemoryNote === 'string' && parsed.learnedMemoryNote.trim().length > 3
          ? parsed.learnedMemoryNote.trim().slice(0, 160)
          : null;
      return {
        reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply : raw,
        recommendedMovieIds: cleanIds,
        learnedMemoryNote: learned,
        modelUsed,
      };
    } catch {
      return {
        reply:
          raw ||
          (lang === 'uz'
            ? "Javobni qayta ishlashda muammo bo'ldi, iltimos qayta urinib ko'ring."
            : 'There was an issue parsing the response. Please try again.'),
        recommendedMovieIds: [],
        learnedMemoryNote: null,
        modelUsed,
      };
    }
  };

  try {
    return await runWithKeyPool(async (ai, model, attempt) => {
      const response = await ai.models.generateContent({
        model,
        contents: promptContent,
        config: {
          abortSignal: attempt.signal,
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description:
                  lang === 'uz'
                    ? "O'zbek tilida batafsil, aniq va faktlarga tayangan javob"
                    : 'Clear, helpful, factually grounded reply in English',
              },
              recommendedMovieIds: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description:
                  lang === 'uz'
                    ? "Tavsiya etilgan nomzod filmlarning ro'yxatdagi aniq id lari"
                    : 'Exact ids of recommended candidate movies from the provided list',
              },
              learnedMemoryNote: {
                type: Type.STRING,
                nullable: true,
                description:
                  lang === 'uz'
                    ? "Foydalanuvchi didi haqida saqlab qolinadigan yangi qisqa eslatma (agar bo'lsa)"
                    : 'Optional concise taste preference note to remember (or null)',
              },
            },
            required: ['reply', 'recommendedMovieIds'],
          },
        },
      });

      return normalizeChatResult((response.text ?? '').trim(), model);
    }, { timeoutMs: 30_000 });
  } catch (err) {
    const metaKey = process.env.META_LLAMA_API_KEY?.trim();
    if (!metaKey) throw err;

    const metaRes = await fetch('https://api.llama.com/compat/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${metaKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'Llama-4-Maverick-17B-128E-Instruct-FP8',
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: promptContent },
        ],
      }),
      signal: AbortSignal.timeout(12000),
    });

    if (!metaRes.ok) throw err;
    const data = (await metaRes.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = (data.choices?.[0]?.message?.content || '').trim();
    return normalizeChatResult(content, 'Llama-4-Maverick (Meta fallback)');
  }
}

export async function generateConversationTitle(message: string, lang: 'en' | 'uz' = 'en'): Promise<string> {
  const clean = message.trim().replace(/\s+/g, ' ');
  if (!clean) return lang === 'uz' ? 'Yangi suhbat' : 'New Chat';
  const fallback = clean.split(' ').slice(0, 6).join(' ').slice(0, 48);

  const pool = syncKeyPool();
  const now = Date.now();
  const ready = pool.some((k) => k.active && k.cooldownUntil <= now);
  if (!ready) return fallback;

  try {
    return await runWithKeyPool(async (ai, model, attempt) => {
      const response = await ai.models.generateContent({
        model,
        contents: clean.slice(0, 300),
        config: {
          abortSignal: attempt.signal,
          systemInstruction:
            lang === 'uz'
              ? "Berilgan kino so'roviga 3-5 so'zli qisqa, tushunarli sarlavha tuzing. Faqat sarlavhani yozing, qo'shtirnoqsiz."
              : 'Write a concise 3–5 word conversation title for this cinema request. Output only the title without quotes.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const out = (response.text ?? '').trim().replace(/^["']|["']$/g, '');
      return out ? out.slice(0, 56) : fallback;
    }, { preferFast: true, timeoutMs: 10_000 });
  } catch {
    return fallback;
  }
}

export async function streamAssistantChat(params: {
  message: string;
  history: AiChatMessage[];
  candidates: MovieSummary[];
  shortlistedIds: string[];
  preferences: UserPreferences;
  allowNewSuggestions: boolean;
  lang?: 'en' | 'uz';
  viewingHistory?: Array<{
    title: string;
    releaseYear: number | null;
    status: 'watched' | 'liked' | 'disliked' | 'planned';
    userRating: number | null;
    notes: string;
  }>;
  rankedLists?: Array<{
    listName: string;
    winnerTitle: string | null;
    rankedTitles: string[];
  }>;
  duelTasteEvents?: DuelTasteEvent[];
  memoryNotes?: string[];
  activeListName?: string;
  researchDossiers?: AssistantMovieDossier[];
  spoilerFree?: boolean;
  onToken: (delta: string) => void;
  /** Stops reading the model stream once the client disconnects. */
  signal?: AbortSignal;
}): Promise<{
  reply: string;
  recommendedMovieIds: string[];
  learnedMemoryNote: string | null;
  modelUsed: string;
}> {
  const {
    message,
    history,
    candidates,
    shortlistedIds,
    preferences,
    allowNewSuggestions,
    lang = 'en',
    viewingHistory = [],
    rankedLists = [],
    duelTasteEvents = [],
    memoryNotes = [],
    activeListName,
    researchDossiers = [],
    spoilerFree = true,
    onToken,
  } = params;

  const compactCandidates = candidates.slice(0, 20).map((m) => ({
    ...summarizeMovieForPrompt(m, lang),
    inShortlist: shortlistedIds.includes(m.id),
  }));
  const validIds = new Set(compactCandidates.map((c) => c.id));
  const duelDigest = buildDuelTasteSummary(duelTasteEvents);
  const { earlierThreadSummary, recentConversation } = buildConversationMemory(history, lang);

  const systemInstruction =
    lang === 'uz'
      ? `Sen CinePick Assistant — shaxsiy kino maslahatchisi va faktik kino tadqiqotchisisisan. Foydalanuvchi bilan aniq O'zbek (lotin) tilida Markdown formatda muloqot qil.
QOIDALAR:
1. Foydalanuvchining ro'yxatlari, 0.0–10.0 shaxsiy baholari, duel g'oliblari, did xotirasi va tomosha tarixidan foydalan.
2. ${
          allowNewSuggestions
            ? "Yangi filmlar taklif qilishga ruxsat berilgan — haqiqiy filmlarni tavsiya qil, reyting to'qima."
            : "Asosan hozirgi nomzodlar ro'yxatidagi filmlardan tavsiya ber."
        }
3. Agar "verifiedResearchDossiers" berilgan bo'lsa, faktlarni (IMDb, TMDB, Rotten Tomatoes Critics vs Audience, Metascore, byudjet/kassa, rejissyor, ssenariy, mukofotlar) faqat shu tekshirilgan manbadan ol. Byudjet bilan kassa yig'imini qo'shib yuborma va farqlar bo'lsa izohla.
4. ${spoilerFree ? "SPOYLERSIZ REJIM: Syujet burilishlari va finalni aytma." : "Spoylerlarga ruxsat berilgan."}
5. Tasdiqlangan ma'lumot ("**Tasdiqlangan ma'lumot:**") va shaxsiy tahlilni ("**AI tahlili:**") aniq ajrat.
6. Hech qachon soxta reyting yozma.
7. Javob oxirida alohida oxirgi qator sifatida faqat shunday metadata tegi qo'sh:
<<META:{"recommendedMovieIds":["id1"],"learnedMemoryNote":null}>>`
      : `You are CinePick Assistant, a personal film advisor and grounded cinema researcher. Respond in crisp, insightful natural Markdown English.
RULES:
1. Reference the user's watchlists, 0.0–10.0 personal ratings, duel winners, taste memory, and viewing history naturally.
2. ${
          allowNewSuggestions
            ? 'You may suggest verified real external films alongside candidate picks without fabricating ratings.'
            : 'Focus recommendations strictly on the candidate list provided unless asked otherwise.'
        }
3. When "verifiedResearchDossiers" is present, cite verified facts (IMDb, TMDB, RT Critics vs Audience, Metascore, budget vs box office, credits, awards) strictly from those dossiers. Never sum budget with box office or combine domestic/international/worldwide revenues, and flag discrepancies.
4. ${spoilerFree ? 'SPOILER-FREE MODE: Do not reveal plot twists or endings.' : 'Spoilers are allowed for this question.'}
5. Clearly separate "**Verified facts:**" from "**AI analysis:**".
6. Never fabricate scores or metrics.
7. End your response on a new line with strictly this metadata tag:
<<META:{"recommendedMovieIds":["id1"],"learnedMemoryNote":null}>>`;

  const promptContent = JSON.stringify(
    {
      responseLanguage: lang,
      spoilerFree,
      activeListName: activeListName || 'Main Watchlist',
      preferences,
      longTermMemoryNotes: memoryNotes.slice(0, 20),
      duelTasteSignals: duelDigest,
      viewingHistory: viewingHistory.slice(0, 20),
      previousRankedLists: rankedLists.slice(0, 8),
      selectedMovies: compactCandidates,
      verifiedResearchDossiers: researchDossiers,
      earlierThreadSummary,
      recentConversation,
      currentUserMessage: message,
    },
    null,
    2
  );

  try {
    return await runWithKeyPool(async (ai, model, attempt) => {
      const responseStream = await ai.models.generateContentStream({
        model,
        contents: promptContent,
        config: {
          abortSignal: attempt.signal,
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      let fullRaw = '';
      let sentLength = 0;

      for await (const chunk of responseStream) {
        attempt.markProgress();
        if (params.signal?.aborted) break;
        const piece = chunk.text || '';
        if (!piece) continue;
        fullRaw += piece;

        // Hold back trailing potential `<<META:...` marker while streaming
        const metaStart = fullRaw.indexOf('<<META:');
        const safeLimit = metaStart !== -1 ? metaStart : Math.max(0, fullRaw.length - 8);
        if (safeLimit > sentLength) {
          const delta = fullRaw.slice(sentLength, safeLimit);
          sentLength = safeLimit;
          if (delta) onToken(delta);
        }
      }

      const metaMatch = fullRaw.match(/<<META:([\s\S]*?)>>\s*$/);
      let recommendedMovieIds: string[] = [];
      let learnedMemoryNote: string | null = null;
      let cleanText = fullRaw;

      if (metaMatch) {
        cleanText = fullRaw.slice(0, metaMatch.index).trimEnd();
        try {
          const metaObj = JSON.parse(metaMatch[1]) as {
            recommendedMovieIds?: string[];
            learnedMemoryNote?: string | null;
          };
          recommendedMovieIds = Array.isArray(metaObj.recommendedMovieIds)
            ? metaObj.recommendedMovieIds.filter((id) => validIds.has(id))
            : [];
          if (typeof metaObj.learnedMemoryNote === 'string' && metaObj.learnedMemoryNote.trim().length > 3) {
            learnedMemoryNote = metaObj.learnedMemoryNote.trim().slice(0, 160);
          }
        } catch {
          // Ignore malformed meta tag
        }
      } else {
        cleanText = fullRaw.trimEnd();
      }

      if (cleanText.length > sentLength) {
        onToken(cleanText.slice(sentLength));
      }

      return {
        reply: cleanText,
        recommendedMovieIds,
        learnedMemoryNote,
        modelUsed: model,
      };
    }, { timeoutMs: 20_000, signal: params.signal });
  } catch (err) {
    const fallback = await chatWithCurator({
      ...params,
      viewingHistory: (viewingHistory || [])
        .filter((v): v is { title: string; releaseYear: number | null; status: 'watched' | 'liked' | 'disliked'; userRating: number | null; notes: string } =>
          v.status === 'watched' || v.status === 'liked' || v.status === 'disliked'
        ),
    });
    onToken(fallback.reply);
    return fallback;
  }
}

function isLikelyUzbekText(text: string): boolean {
  if (!text) return false;
  return /o'|g'|o‘|g‘|\b(haqida|voqea|qiladi|uchun|bilan|bo'lgan|qahramon|kurash|tomonidan)\b/i.test(text);
}

// Removed unauthorized translate scraping endpoint — localization runs strictly via Gemini/Meta AI cache & deterministic formatting.

function condenseAwardsDeterministicUz(rawAwards: string | null): string | null {
  if (!rawAwards) return null;
  const parts = rawAwards
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  const oscarCount = parts.filter((p) => /Academy Award/i.test(p)).length;
  const emmyCount = parts.filter((p) => /Emmy Award/i.test(p)).length;
  const globeCount = parts.filter((p) => /Golden Globe/i.test(p)).length;
  const baftaCount = parts.filter((p) => /BAFTA/i.test(p)).length;
  const annieCount = parts.filter((p) => /Annie Award/i.test(p)).length;

  const badges: string[] = [];
  if (oscarCount > 0) badges.push(`${oscarCount} ta Oscar`);
  if (emmyCount > 0) badges.push(`${emmyCount} ta Emmy`);
  if (globeCount > 0) badges.push(`${globeCount} ta Golden Globe`);
  if (baftaCount > 0) badges.push(`${baftaCount} ta BAFTA`);
  if (annieCount > 0) badges.push(`${annieCount} ta Annie Award`);

  if (badges.length > 0) {
    return `${badges.join(' · ')} sovrindori`;
  }
  return parts.slice(0, 2).join(', ');
}

export async function translateOverviewAndAwardsToUz(params: {
  title: string;
  year?: number | null;
  overview: string;
  awards?: string | null;
  mediaType?: 'movie' | 'series' | 'animation' | null;
}): Promise<{ overviewUz: string; awardsUz: string | null; translationMethod: 'native' | 'gemini' | 'meta' | 'deterministic' }> {
  const { title, year, overview, awards, mediaType } = params;
  const cleanOverview = overview.trim();
  const cleanAwards = awards?.trim() || null;

  if (!cleanOverview && !cleanAwards) {
    return { overviewUz: '', awardsUz: null, translationMethod: 'deterministic' };
  }

  const overviewAlreadyUz =
    isLikelyUzbekText(cleanOverview) &&
    cleanOverview.length > 25 &&
    cleanOverview.length <= 460 &&
    !/^(Rollarda:|Starring:)/i.test(cleanOverview);

  if (overviewAlreadyUz && !cleanAwards) {
    return { overviewUz: cleanOverview, awardsUz: null, translationMethod: 'native' };
  }

  const cacheKey = `ai:uz:v2:${hashPayload({ title, year, overview: cleanOverview.slice(0, 400), awards: cleanAwards })}`;
  const hit = aiCache.get<{
    overviewUz: string;
    awardsUz: string | null;
    translationMethod: 'native' | 'gemini' | 'meta' | 'deterministic';
  }>(cacheKey);
  if (hit && !hit.isStale) {
    return hit.value;
  }

  const prompt = JSON.stringify({
    title,
    year: year ?? null,
    mediaType: mediaType || 'movie',
    rawOverview: cleanOverview.slice(0, 600),
    rawAwards: cleanAwards,
  });

  const sys = `Sen kino tarjimonisan. Berilgan film/serial/multfilm haqida quyidagilarni O'zbek (lotin) tilida juda qisqa, qiziqarli va aniq qilib JSON qaytargin:
1. "overviewUz": Tomoshabinni qiziqtiradigan, SPOYLERSIZ, 1-2 gapdan iborat jozibali syujet tavsifi (130-240 belgi atrofida). Agar rawOverview faqat aktyorlar ro'yxati bo'lsa, o'zing bilgan haqiqiy syujetdan qisqacha 1-2 gap yoz.
2. "awardsUz": Agar rawAwards mavjud bo'lsa yoki asar mashhur yirik mukofot (Oscar, Emmy, Golden Globe, BAFTA, Cannes) olgan bo'lsa, qisqa O'zbek tilida yoz (masalan: "4 ta Oscar g'olibi (Eng yaxshi film, rejissyor)" yoki "16 ta Emmy mukofoti sovrindori"). Agar yirik mukofoti bo'lmasa null qo'y.
Faqat toza JSON qaytar: { "overviewUz": "...", "awardsUz": "..." | null }.`;

  const parseJsonText = (raw: string): { overviewUz: string; awardsUz: string | null } | null => {
    try {
      const match = raw.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(match ? match[0] : raw) as {
        overviewUz?: string;
        awardsUz?: string | null;
      };
      const ov = typeof parsed.overviewUz === 'string' && parsed.overviewUz.trim() ? parsed.overviewUz.trim() : '';
      const aw =
        typeof parsed.awardsUz === 'string' && parsed.awardsUz.trim() && parsed.awardsUz.trim().toLowerCase() !== 'null'
          ? parsed.awardsUz.trim()
          : condenseAwardsDeterministicUz(cleanAwards);
      if (!ov) return null;
      return { overviewUz: ov, awardsUz: aw };
    } catch {
      return null;
    }
  };

  try {
    const metaKey = process.env.META_LLAMA_API_KEY?.trim();
    const pool = syncKeyPool();
    const now = Date.now();
    const geminiReady = pool.some((k) => k.active && k.cooldownUntil <= now);

    let translated: {
      overviewUz: string;
      awardsUz: string | null;
      translationMethod: 'gemini' | 'meta';
    } | null = null;

    if (geminiReady) {
      try {
        const res = await runWithKeyPool(async (ai, model, attempt) => {
          const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              abortSignal: attempt.signal,
              systemInstruction: sys,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  overviewUz: { type: Type.STRING },
                  awardsUz: { type: Type.STRING, nullable: true },
                },
                required: ['overviewUz'],
              },
            },
          });
          return parseJsonText((response.text ?? '').trim());
        }, { preferFast: true, timeoutMs: 20_000 });
        if (res) {
          translated = { ...res, translationMethod: 'gemini' };
        }
      } catch {
        translated = null;
      }
    }

    if (!translated && metaKey) {
      try {
        const metaRes = await fetch('https://api.llama.com/compat/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${metaKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'Llama-4-Maverick-17B-128E-Instruct-FP8',
            messages: [
              { role: 'system', content: sys },
              { role: 'user', content: prompt },
            ],
          }),
          signal: AbortSignal.timeout(4500),
        });
        if (metaRes.ok) {
          const data = (await metaRes.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const content = (data.choices?.[0]?.message?.content || '').trim();
          const res = parseJsonText(content);
          if (res) {
            translated = { ...res, translationMethod: 'meta' };
          }
        }
      } catch {
        translated = null;
      }
    }

    if (translated) {
      aiCache.set(cacheKey, translated, 1000 * 60 * 60 * 24);
      return translated;
    }
  } catch {
    // fallback gracefully below
  }

  return {
    overviewUz: cleanOverview,
    awardsUz: condenseAwardsDeterministicUz(cleanAwards),
    translationMethod: 'deterministic',
  };
}

function condenseAwardsDeterministicEn(rawAwards: string | null): string | null {
  if (!rawAwards) return null;
  const trimmed = rawAwards.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 95 && !trimmed.includes(', Academy Award')) {
    return trimmed;
  }
  const parts = trimmed
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const oscarCount = parts.filter((p) => /Academy Award/i.test(p)).length;
  const emmyCount = parts.filter((p) => /Emmy Award/i.test(p)).length;
  const globeCount = parts.filter((p) => /Golden Globe/i.test(p)).length;
  const baftaCount = parts.filter((p) => /BAFTA/i.test(p)).length;
  const badges: string[] = [];
  if (oscarCount > 0) badges.push(`${oscarCount} Oscar${oscarCount > 1 ? 's' : ''}`);
  if (emmyCount > 0) badges.push(`${emmyCount} Emmy${emmyCount > 1 ? 's' : ''}`);
  if (globeCount > 0) badges.push(`${globeCount} Golden Globe${globeCount > 1 ? 's' : ''}`);
  if (baftaCount > 0) badges.push(`${baftaCount} BAFTA`);
  if (badges.length > 0) return badges.join(' · ');
  return parts.slice(0, 2).join(', ');
}

export async function localizeMovieText(params: {
  title: string;
  year?: number | null;
  overview: string;
  awards?: string | null;
  mediaType?: 'movie' | 'series' | 'animation' | null;
  lang: 'en' | 'uz';
}): Promise<{
  overview: string;
  awards: string | null;
  translationMethod: 'native' | 'gemini' | 'meta' | 'deterministic';
}> {
  const { lang, overview, awards } = params;
  if (lang === 'uz') {
    const res = await translateOverviewAndAwardsToUz(params);
    return { overview: res.overviewUz, awards: res.awardsUz, translationMethod: res.translationMethod };
  }

  const clean = overview.trim();
  if (!clean) {
    return { overview: '', awards: condenseAwardsDeterministicEn(awards ?? null), translationMethod: 'native' };
  }

  return {
    overview: clean,
    awards: condenseAwardsDeterministicEn(awards ?? null),
    translationMethod: 'native',
  };
}

const VALID_PARSE_CATEGORIES = new Set<DiscoverFilters['category']>([
  'trending',
  'popular',
  'top_rated',
  'imdb_top_100',
  'box_office_top_100',
  'rotten_tomatoes',
  'metascore_top_100',
  'now_playing',
  'hidden_gems',
  'plot_twist',
  'custom',
]);

const VALID_MEDIA_TYPES = new Set<NonNullable<DiscoverFilters['mediaType']>>([
  'all',
  'movie',
  'series',
  'animation',
]);

const VALID_SORT_BY = new Set<NonNullable<DiscoverFilters['sortBy']>>([
  'popularity.desc',
  'vote_average.desc',
  'primary_release_date.desc',
  'revenue.desc',
]);

const GENRE_SYNONYMS: Record<string, string[]> = {
  'Science Fiction': ['sci-fi', 'scifi', 'science fiction', 'ilmiy fantastika', 'fantastik'],
  Action: ['action', 'jangari', 'boyevik'],
  Adventure: ['adventure', 'sarguzasht'],
  Comedy: ['comedy', 'komediya', 'funny'],
  Crime: ['crime', 'jinoyat', 'kriminal', 'detective'],
  Documentary: ['documentary', 'hujjatli', 'doc'],
  Drama: ['drama'],
  Fantasy: ['fantasy', 'fantastika', 'magic'],
  History: ['history', 'historical', 'tarixiy'],
  Horror: ['horror', 'scary', 'qorqinchli', "qo'rqinchli", 'ujas'],
  Mystery: ['mystery', 'sirli', 'detektiv'],
  Romance: ['romance', 'romantic', 'romantika', 'sevgi'],
  Thriller: ['thriller', 'triller', 'suspense'],
};

function resolveGenreIdsFromNames(names: string[], availableGenres: Genre[]): number[] {
  const resolved: number[] = [];
  const seen = new Set<number>();

  for (const rawName of names) {
    const clean = rawName.trim().toLowerCase();
    if (!clean) continue;

    let match = availableGenres.find((g) => g.name.toLowerCase() === clean);
    if (!match) {
      for (const [canonical, aliases] of Object.entries(GENRE_SYNONYMS)) {
        if (aliases.some((a) => clean.includes(a) || a.includes(clean))) {
          match = availableGenres.find((g) => g.name.toLowerCase() === canonical.toLowerCase());
          if (match) break;
        }
      }
    }
    if (!match) {
      match = availableGenres.find(
        (g) => g.name.toLowerCase().includes(clean) || clean.includes(g.name.toLowerCase())
      );
    }

    if (match && match.id !== 16 && !seen.has(match.id)) {
      seen.add(match.id);
      resolved.push(match.id);
      if (resolved.length >= 3) break;
    }
  }

  return resolved;
}

export async function parseNaturalSearchQuery(
  query: string,
  availableGenres: Genre[],
  lang: 'en' | 'uz' = 'en'
): Promise<AiParsedQueryResult> {
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2) {
    throw new UpstreamError(
      'Gemini',
      400,
      lang === 'uz' ? "AI filtr uchun kamida 2 ta belgi kiriting." : 'Enter at least 2 characters for AI filtering.',
      false
    );
  }

  const cacheKey = `ai:parse-query:v1:${lang}:${hashPayload({ q: cleanQuery.toLowerCase(), genres: availableGenres.map((g) => g.id) })}`;
  const hit = aiCache.get<AiParsedQueryResult>(cacheKey);
  if (hit && !hit.isStale) {
    return hit.value;
  }

  const genreCatalog = availableGenres
    .filter((g) => g.id !== 16)
    .map((g) => g.name)
    .join(', ');

  const systemInstruction =
    lang === 'uz'
      ? `Sen CinePick qidiruv filtrlarini tushunuvchi AI yordamchisan. Foydalanuvchining tabiiy tildagi so'rovini tuzilgan qidiruv filtrlariga aylantir.
Mavjud janrlar (faqat shulardan tanla, maksimal 3 ta): ${genreCatalog}.
QOIDALAR:
- category: plot_twist (syujet burilishi), hidden_gems (kam tanilgan durdonalar), now_playing (yangi premyeralar), top_rated (eng yuqori ball), imdb_top_100, box_office_top_100, rotten_tomatoes, metascore_top_100, trending, popular, yoki aniq filtrlar bo'lsa "custom".
- mediaType: "movie", "series", "animation", yoki "all".
- minImdbRating: 0..10 (masalan 8.0), minRtRating: 0..100, minMetascore: 0..100.
- minBoxOfficeMillions: million AQSH dollarida (masalan $500M+ uchun 500).
- runtimeTargetMinutes: 30 daqiqalik qadamlarda davomiylik (30, 60, 90, 120, 150, 180).
- explanation: Foydalanuvchi uchun O'zbek (lotin) tilida 1 qisqa jumla — qaysi filtrlar qo'llangani haqida.`
      : `You are CinePick's natural-language discovery filter parser. Convert the user's film request into structured discovery filters.
Available genres (pick up to 3 exact matches from this list only): ${genreCatalog}.
RULES:
- category: one of "trending", "popular", "top_rated", "imdb_top_100", "box_office_top_100", "rotten_tomatoes", "metascore_top_100", "now_playing", "hidden_gems", "plot_twist", or "custom" when combining specific filters.
- mediaType: "all", "movie", "series", or "animation".
- minImdbRating: 0..10 scale, minRtRating: 0..100 percentage, minMetascore: 0..100 scale.
- minBoxOfficeMillions: gross box office in millions USD (e.g. 500 for $500M+).
- runtimeTargetMinutes: approximate duration target in 30-minute increments (30, 60, 90, 120, 150, 180).
- explanation: 1 concise English sentence summarizing the applied filters.`;

  const result = await runWithKeyPool(async (ai, model, attempt) => {
    const response = await ai.models.generateContent({
      model,
      contents: cleanQuery,
      config: {
        abortSignal: attempt.signal,
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            category: { type: Type.STRING, nullable: true },
            mediaType: { type: Type.STRING, nullable: true },
            genreNames: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            yearFrom: { type: Type.INTEGER, nullable: true },
            yearTo: { type: Type.INTEGER, nullable: true },
            minImdbRating: { type: Type.NUMBER, nullable: true },
            minRtRating: { type: Type.INTEGER, nullable: true },
            minMetascore: { type: Type.INTEGER, nullable: true },
            minBoxOfficeMillions: { type: Type.NUMBER, nullable: true },
            runtimeTargetMinutes: { type: Type.INTEGER, nullable: true },
            sortBy: { type: Type.STRING, nullable: true },
            explanation: { type: Type.STRING },
          },
          required: ['genreNames', 'explanation'],
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    let parsedRaw: {
      category?: string | null;
      mediaType?: string | null;
      genreNames?: string[];
      yearFrom?: number | null;
      yearTo?: number | null;
      minImdbRating?: number | null;
      minRtRating?: number | null;
      minMetascore?: number | null;
      minBoxOfficeMillions?: number | null;
      runtimeTargetMinutes?: number | null;
      sortBy?: string | null;
      explanation?: string;
    };

    try {
      parsedRaw = JSON.parse(rawText);
    } catch {
      throw new UpstreamError('Gemini', 502, 'AI returned malformed filter JSON.', true);
    }

    const genreIds = resolveGenreIdsFromNames(
      Array.isArray(parsedRaw.genreNames) ? parsedRaw.genreNames : [],
      availableGenres
    );

    let yearFrom =
      typeof parsedRaw.yearFrom === 'number' && Number.isFinite(parsedRaw.yearFrom)
        ? Math.max(1920, Math.min(2027, Math.round(parsedRaw.yearFrom)))
        : null;
    let yearTo =
      typeof parsedRaw.yearTo === 'number' && Number.isFinite(parsedRaw.yearTo)
        ? Math.max(1920, Math.min(2027, Math.round(parsedRaw.yearTo)))
        : null;
    if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
      [yearFrom, yearTo] = [yearTo, yearFrom];
    }

    const minImdbRating =
      typeof parsedRaw.minImdbRating === 'number' && parsedRaw.minImdbRating > 0
        ? Math.max(5, Math.min(9.5, Math.round(parsedRaw.minImdbRating * 10) / 10))
        : null;
    const minRtRating =
      typeof parsedRaw.minRtRating === 'number' && parsedRaw.minRtRating > 0
        ? Math.max(40, Math.min(100, Math.round(parsedRaw.minRtRating)))
        : null;
    const minMetascore =
      typeof parsedRaw.minMetascore === 'number' && parsedRaw.minMetascore > 0
        ? Math.max(40, Math.min(100, Math.round(parsedRaw.minMetascore)))
        : null;
    const minBoxOffice =
      typeof parsedRaw.minBoxOfficeMillions === 'number' && parsedRaw.minBoxOfficeMillions > 0
        ? Math.round(parsedRaw.minBoxOfficeMillions * 1_000_000)
        : null;
    const runtimeTargetMinutes =
      typeof parsedRaw.runtimeTargetMinutes === 'number' && parsedRaw.runtimeTargetMinutes > 0
        ? Math.max(30, Math.min(240, Math.round(parsedRaw.runtimeTargetMinutes / 30) * 30))
        : null;

    const mediaType =
      parsedRaw.mediaType && VALID_MEDIA_TYPES.has(parsedRaw.mediaType as NonNullable<DiscoverFilters['mediaType']>)
        ? (parsedRaw.mediaType as DiscoverFilters['mediaType'])
        : 'all';

    const sortBy =
      parsedRaw.sortBy && VALID_SORT_BY.has(parsedRaw.sortBy as NonNullable<DiscoverFilters['sortBy']>)
        ? (parsedRaw.sortBy as DiscoverFilters['sortBy'])
        : 'popularity.desc';

    const rawCat = parsedRaw.category as DiscoverFilters['category'] | null;
    const hasSpecificFilters = Boolean(
      genreIds.length > 0 ||
        yearFrom !== null ||
        yearTo !== null ||
        minImdbRating !== null ||
        minRtRating !== null ||
        minMetascore !== null ||
        minBoxOffice !== null
    );
    const category: DiscoverFilters['category'] =
      rawCat && VALID_PARSE_CATEGORIES.has(rawCat)
        ? genreIds.length > 0 && (rawCat === 'trending' || rawCat === 'popular')
          ? 'custom'
          : rawCat
        : hasSpecificFilters
        ? 'custom'
        : 'trending';

    const filters: Partial<DiscoverFilters> = {
      category,
      mediaType,
      genreId: genreIds[0] ?? null,
      genreIds,
      yearFrom,
      yearTo,
      minImdbRating,
      minRtRating,
      minMetascore,
      minBoxOffice,
      runtimeTargetMinutes,
      sortBy,
      page: 1,
    };

    const explanation =
      typeof parsedRaw.explanation === 'string' && parsedRaw.explanation.trim()
        ? parsedRaw.explanation.trim().slice(0, 220)
        : lang === 'uz'
        ? "So'rovingiz bo'yicha aqlli filtrlar qo'llandi."
        : 'Applied smart discovery filters for your query.';

    return {
      filters,
      explanation,
      modelUsed: model,
    };
  }, { preferFast: true, timeoutMs: 12_000 });

  aiCache.set(cacheKey, result, 1000 * 60 * 30);
  return result;
}


