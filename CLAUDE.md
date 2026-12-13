# CinePick

Vite + React 19 frontend, Express (`server.ts`) backend, Drizzle + Cloud SQL Postgres, Firebase Auth, Gemini.

## Commands
- `npm run dev` (tsx server.ts, Vite middleware) · `npx tsc --noEmit` · `npx tsx --test tests/cinepick.test.ts` · `npx vite build`

## Invariants
- Ratings are always shown with an explicit source label (IMDb / TMDB / RT Critics / RT Audience / Metascore / Personal). Never infer "Certified Fresh"; never label a TMDB score as IMDb.
- DB upserts must be scoped to `userId` (`setWhere`), never trust client ids.
- Secrets stay server-side; no `VITE_` secrets. Local `.env` is gitignored.
- z-index: use `z-(--z-*)` layer tokens from `src/index.css`.

## Status (2026-12-14)
Done: IDOR fixes, cache-clear admin guard, rating chips, type scale >=12px, gradient tokens, Home simplification, grounded rec reasons.
Open: Postgres L2 provider cache, scraper removal (RT/Metacritic/BOM/Google), Search -> useInfiniteQuery, logo/favicon, Box Office modes, Vercel deploy.
Deploy blockers: TMDB token not configured; Cloud SQL `ai-studio-4c36c441` (asia-southeast1) has no public IP.
