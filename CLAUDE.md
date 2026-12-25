# CinePick

Vite + React 19 frontend, Express (`server.ts`) backend, Drizzle + Cloud SQL Postgres, Firebase Auth, Gemini.

## Commands
- `npm run dev` (tsx server.ts, Vite middleware) · `npx tsc --noEmit` · `npx tsx --test tests/cinepick.test.ts` · `npx vite build`

## Invariants
- Ratings are always shown with an explicit source label (IMDb / TMDB / RT Critics / RT Audience / Metascore / Personal): a text label or a brand mark from `StudioRatingBadges.tsx` with the provider name as aria-label/title. Never infer "Certified Fresh"; never label a TMDB score as IMDb.
- DB upserts must be scoped to `userId` (`setWhere`), never trust client ids.
- Secrets stay server-side; no `VITE_` secrets. Local `.env` is gitignored.
- z-index: use `z-(--z-*)` layer tokens from `src/index.css`.

## Status (2026-12-14)
Done: IDOR fixes, cache-clear admin guard, source-labelled rating chips, type scale >=12px, gradient tokens, z-layer tokens, new logo/favicon/PWA icons, code splitting, L2 Postgres provider cache (`server/lib/persistentCache.ts`), scrapers off unless `ENABLE_UNOFFICIAL_SOURCES=true`, Search discover on useInfiniteQuery, Vercel build (`scripts/build-vercel.mjs`), mobile duel side-by-side, browser QA (Home/Search/Detail/Rate/Duel/Assistant UI/Profile, 1440/1280/390, light+dark).
Done (studio charts): `/api/movies/studio-chart` + `StudioChartNav` for IMDb (dataset), RT Tomatometer and Metascore (Wikidata snapshots); unsupported sections listed in `src/lib/studioCharts.ts`. Rating dialog = draggable 0.1-step stars, saves on release/Enter. "Hidden Gems" chip is now "Classics" (pre-1990 films / pre-2000 series).
Done (2026-12-25): shared daily AI quota (`server/lib/aiQuota.ts`, Postgres `ai_quota`, env AI_DAILY_LIMIT_PER_CLIENT/GLOBAL), SSE abort on disconnect, web-search ratings only when the provider site is cited and replaced by IMDb dataset / Wikidata index when known, ensureUserRecord memo, guest->cloud merge adds only missing entries.
Open: Assistant research quality.
Deploy (2026-12-14): Vercel project `mdnodx/cinepick` (GitHub `MDNoDX/CinePick` main, auto-deploy), prod https://reelduel.vercel.app (alias; old https://cinepick-cyan-mu.vercel.app still works), region sin1. DB = Neon `cinepick-db` (sin1) via `DATABASE_URL`; schema via `npx drizzle-kit push --config src/db/drizzle.config.ts`. Env set: GEMINI_API_KEY, OMDB_API_KEY, CRON_SECRET, Neon vars. Firebase authorized domains include both Vercel hosts + localhost (edit via Identity Toolkit admin API with updateMask; never PATCH an empty body). Daily cron `/api/cron/warm?part=index|pools` (Bearer CRON_SECRET). RT/Metascore come from a Wikidata index (`lookupReviewScores`).
Without TMDB, Trending/Popular/Now Playing come from Cinemeta 'top' catalogs (`server/providers/cinemetaFeeds.ts`). iOS home-screen app: PWA meta + `public/sw.js`; in standalone mode Google sign-in uses redirect with authDomain = own host, `/__/auth/*` proxied to firebaseapp.com (`scripts/build-vercel.mjs`); needs `https://<host>/__/auth/handler` in the Google OAuth web client's redirect URIs. RT unofficial clients (e.g. rotten_tomatoes_client) are out of policy. Still missing: TMDB_API_READ_ACCESS_TOKEN (optional). Proposed brand name: ReelDuel (code/UI still says CinePick until the user confirms).
