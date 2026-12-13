# CinePick — Final Comprehensive Engineering, Localization, Duel & UI/UX Plan

This plan incorporates your **Final Master Implementation Specification** alongside your confirmed Phase 1 choices, upgrading the existing CinePick application across domain-separated architecture, PostgreSQL integrity, multi-source movie provenance, atomic English/Uzbek localization, authoritative Duel ranking, focused Assistant film research, responsive image performance, and Warm Cinema Amber Dark/Light gradient design.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> **Locked Product Constraints & Phase 1 Decisions**: Your confirmed choices and non-negotiable naming rules govern execution. No file-system paths or unused features are introduced, and existing user data, watch history, personal ratings, custom lists, and Cloud SQL records are strictly preserved during schema updates.
>
> **Sandbox Repository Note**: During our workspace audit, no local Git history directory or remote push credentials were detected inside this container environment. All engineering changes, schema migrations, automated suites, network checks, browser visual checks, and production build checks will run and verify cleanly here, and the exact blocker plus ready-to-push verification summary will be reported accurately without fabricating remote push confirmation.

- **Non-Negotiable Identity & Navigation**: Brand stays **CinePick**. Main navigation contains strictly five views—English: **Home | Search | Duel | Assistant | Profile**; Uzbek: **Bosh sahifa | Qidiruv | Duel | Assistant | Profil**. No separate Discovery tab, and zero occurrences of **`AI Kino Kuratori`** or **`AI Curator`** anywhere in the interface; the conversational workspace is named **Assistant**.
- **Confirmed Decision 1 — Unwatching a Rated Film Safely**: Unmarking a film as watched triggers an explicit confirmation explaining the transition and **keeps the `0.0–10.0` decimal personal rating preserved in Rating History** while removing only the watched status badge—never silently erasing historical ratings.
- **Confirmed Decision 2 — Expanded Desktop Duel Arena**: The desktop Duel view uses a three-region layout with **Active Queue** (left), a dominant **Duel Arena** (center) displaying **left and right film posters side-by-side with crisp key metadata clearly positioned directly underneath each poster**, and **Live Leaderboard** (right)—with zero `Choose Left` / `Choose Right` text buttons.
- **Confirmed Decision 3 — Warm Cinema Amber Gradient System**: Dedicated, high-contrast **Dark** and **Light** themes built with **Warm Cinema Amber radial ambient lighting**, crisp layered surfaces, subtle border highlights, enlarged navigation typography and touch targets, and a **Globe icon** language menu.

---

## 1. Overview & Core Concept

- **What It Delivers**: One cohesive cinema platform unified around **Discover → Collect → Rate → Compare → Decide → Remember → Recommend**, where every user action is instantaneous, state transitions never leak or overwrite unrelated history, and every film dossier pairs verified multi-provider metadata with seamless English (`en`) and Uzbek (`uz`) presentation.
- **Zero Streaming Availability**: Complete removal of all `Where to Watch` / `Watch Availability` sections, provider badges, region-availability filters/settings, and background streaming provider requests while retaining production companies, countries, studios, and verified financial records.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Enlarged Header & Globe Atomic Language Control**:
   - Comfortably proportioned top header (`64px` desktop height, clear 5-destination navigation, enlarged clickable icons `>= 40px` desktop / `>= 44px` mobile touch targets, subtle gradient active route indicator, active watchlist switcher, theme cycle button, and profile trigger).
   - Literal `EN | UZ` text buttons are replaced by a clear **Globe icon button** that opens a compact dropdown showing **`O'zbekcha`** and **`English`** with an active indicator and smooth close-on-select.
   - Selecting a language runs an **atomic language transition**: target dictionaries, cached translations, active view/modal metadata, awards, crew roles, and Home recommendations are prepared and validated first—if preparation fails, the current language remains cleanly intact with a localized error alert so mixed-language views never appear.
2. **Home — Six Poster-Only Personalized Recommendations**:
   - Clean, distraction-free entry with prominent search (`Search movies...` / `Film qidirish...`, inline search icon, no separate Search submit button—`Enter` submits, live autocomplete starting at 1 non-whitespace character) and zero instructional onboarding paragraphs or competing mini-stat panels.
   - Displays **exactly six personalized recommendations** (rendered in a balanced desktop 3×2 grid) whenever 6 suitable candidates exist, or fewer honestly without filler.
   - **Strict Poster-Only Rule**: Recommendation cards display the actual movie poster (`aspect-[2/3]`, never backdrops, film stills, dual-image blends, or full-screen background blurs), computed hybrid compatibility score (e.g., `96% match` / `96% moslik`), unified **`My · IMDb · RT`** rating line, and unobtrusive watch/rating/list controls.
3. **Unified Search & Discovery + Dossier Modal + Lightbox Viewer**:
   - Search unifies instant 1-character debounced live lookup (~280ms debounce, stale request cancellation, request deduplication) with curated discovery shelves (`Trending`, `Popular`, `Top Rated`, `Now Playing`, `Hidden Gems`, genres, decades, runtime, score, sort) and pagination—with streaming region filters completely removed.
   - Film Dossier modal organizes verified external scores (`IMDb`, `TMDB`, `RT Critics`, verified `RT Audience` or explicit unavailable status, `Metascore`), personal `0.0–10.0` decimal score, categorized financials (distinguishing confirmed production budget, estimates, domestic/international/worldwide/opening-weekend box office without ever summing incompatible figures), `Director`, categorized `Writers`, interactive `Cast` portraits with real TMDB profile photos and bio/filmography drawer, trailers, and localized structured `Awards`.
   - Clicking a poster, backdrop, or gallery photo opens a non-blocking progressive **Image Lightbox Viewer** with cached immediate preview, smooth high-res upgrade, preserved proportions, and `Escape` key dismissal.
4. **Duel — Large Three-Region Arena & Live Authoritative Ranking**:
   - **Left Column: Active Queue** showing the active list, candidate posters, compact status, and progress.
   - **Center Dominant Arena**: large side-by-side movie posters with key details directly below each card (`title`, year, runtime, genres, `My · IMDb · RT` scores, awards, director, concise synopsis) and a separate non-intrusive Details button. Direct interaction via horizontal pointer spring-physics swipe (natural pointer tracking, subtle card rotation, directional cue, immediate reveal of next pair underneath, zero double-selection), direct click/tap on left or right card zone, or `←` / `→` arrow keys. No `Choose Left` / `Choose Right` text buttons.
   - **Right Column: Live Leaderboard** listing ranked posters, positions `#1..#N`, manual drag-and-drop and up/down reordering controls, and live **#1 Winner** badge that updates synchronously on every swipe, manual reorder, or undo.
   - **Responsive Mobile Duel**: Focuses full viewport width on the comparison arena while providing accessible slide/tab drawers for Active Queue and Live Leaderboard without poster cramping or horizontal overflow.
5. **Assistant — Focused Conversational Film Research**:
   - Clean ChatGPT-style workspace: left searchable saved-conversations sidebar (collapsible drawer on mobile) with auto-titled threads, rename, delete, and full Cloud SQL persistence; centered readable thread (`max-w-3xl`) with copy, stop, retry, and regenerate actions; and one bottom multiline auto-growing composer (`Enter` sends, `Shift+Enter` newline). Zero decorative images, side memory boxes, or secondary forms.
   - Follows selected UI language for new replies cleanly without mixing languages, starts movie analysis **spoiler-free** with an explicit option for spoiler breakdown, and separates **`Verified facts` / `Tasdiqlangan ma'lumot`** from **`AI analysis` / `AI tahlili`** backed by real server-retrieved metadata, credits, ratings, awards, and financials.
6. **Profile — Real Account Hub & Settings**:
   - Unified hub containing avatar upload/presets, first/last name, `@username`, bio, real library statistics, editable decimal Rating History, Watched & Planned shelves, Duel History & past winners, Assistant conversation count, theme/language settings, taste preferences, and lossless JSON export/import—reflecting actual guest vs. authenticated Cloud SQL state honestly without fabricated stats.

### Visual Identity & Dual-Theme Design System

- **Typography**: Clean cohesive pairing using **Plus Jakarta Sans** & **Outfit** (with full crisp Latin Uzbek apostrophe support `o‘`/`g‘`) paired with **JetBrains Mono** (`tabular-nums`) for ratings, currency, and leaderboard numbers.
- **Dark Theme (`.dark`, default)**: Deep obsidian charcoal `#0B0B0E` layered with subtle overhead Warm Cinema Amber radial glow (`rgba(232,155,60,0.08)`), elevated slate surfaces `#141419`, crisp 1px borders `#292935`, warm ivory `#F5F2EB` ink, and refined amber gradient CTAs (`#E89B3C` -> `#D18224`)—zero neon glare or rainbow gradients.
- **Light Theme**: Purpose-built warm paper ivory `#FAF7F1` canvas with soft amber atmospheric glow, crisp `#FFFFFF` elevated surfaces, warm stone insets `#F1ECE3`, deep ink `#17161B`, and rich contrasted `#C27616` gradient highlights across active nav indicators, primary CTAs, Winner highlights, and Duel Arena framing.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — 15-Domain Cache Separation & Mutation Invalidation Matrix**:
  - *Chosen Approach*: Configure TanStack Query with independent cache keys (`movieMetadata(id, lang)`, `movieCredits`, `movieFinancials`, `movieRatings`, `personalRating(userId, id)`, `userMovieState(userId, id)`, `userLists(userId)`, `listItems(listId)`, `duelRanking(listId)`, `profile(userId)`, `assistantHistory(userId)`, `recommendations(userId, prefVersion)`), distinct stale policies, request deduplication, optimistic local updates with targeted rollback on error, and strict enforcement of your **Mutation Invalidation Matrix**:
    - Rating update -> mutates `personalRating` / `userMovieState`, updates personal stats and recommendation version only.
    - Watched toggle -> mutates `userMovieState` and watched stats only.
    - Add/Remove list item -> mutates target list membership only.
    - Duel reorder -> mutates `duelRanking` and recomputes derived Winner `[0]` transactionally.
    - Profile / Avatar update -> mutates Profile slice only.
    - Modal close -> updates local UI state only (zero network requests).
    - Language change -> prepares missing localized presentations without re-fetching financial data, credits, or images.
  - *Why*: Eliminates the root bug where liking, rating, or toggling watch status re-triggered full TMDB/OMDb fetches or caused modal reloads.

- **Decision 2 — One Authoritative Personal Rating & Watch-State Graph**:
  - *Chosen Approach*: Store `personalRating` (`0.0–10.0`, nullable `null`—never `0` when unrated), `watchStatus` (`none` | `planned` | `watched`), and preference feedback strictly in `UserMovieState` per `(userId, movieId)` and render via one shared decimal rating component everywhere, always ordered **`My X.X · IMDb Y.Y · RT Z%`** / **`Mening bahom X.X · IMDb Y.Y · RT Z%`**. Backend and UI enforce that rating unlocks upon `watched`, saving a rating promotes status to `watched`, and removing a title from any list never affects ratings, viewing history, feedback, or Duel records.
  - *Why*: Guarantees single source of truth across Home, Search, Lists, Duel, Detail Modal, and Profile.

- **Decision 3 — Authoritative Duel Rank Order (`winner = rankOrder[0] ?? null`)**:
  - *Chosen Approach*: Persist one deduplicated ordered rank array + transactional item positions; every swipe decision inserts/moves the preferred title above the compared contender while preserving relative order of unaffected films and preventing duplicate pair inflation; manual leaderboard moves update `rankOrder` transactionally and derive `winnerMovieId = rankOrder[0] ?? null` instantaneously; Undo restores exact prior `rankOrder` and step state.
  - *Why*: Eliminates out-of-sync stale winners across refreshes and reorders.

- **Decision 4 — Versioned Atomic Translation Cache & Provenance**:
  - *Chosen Approach*: Cache translations keyed by `entityId + lang + sourceVersion + translationVersion`, prioritizing: (1) official provider localization, (2) verified localized source, (3) factual Gemini translation preserving proper names, dates, numbers, and credits, (4) explicit localized fallback state. Structured award objects localize categories (`Best Picture` <-> `Eng yaxshi film`, `Best Supporting Actor` <-> `Eng yaxshi ikkinchi darajali aktyor`) cleanly without per-view Gemini re-translation.
  - *Why*: Prevents mixed-language UI/metadata bugs and minimizes latency and AI quota use.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Independent Domain Data Flow

```text
┌──────────────────────────────────────────────────────────────────────────────────┐
│                      CINEPICK SPA (React 19 + TanStack Query)                    │
│  Dark/Light Warm Amber System · Globe Menu (Atomic en|uz Switch) · Lightbox      │
├──────────────────────────────────────────────────────────────────────────────────┤
│  Header: Home/Bosh sahifa · Search/Qidiruv · Duel · Assistant · Profile/Profil   │
│                                                                                  │
│  ┌─────────────┐ ┌─────────────┐ ┌──────────────────────────────┐ ┌───────────┐  │
│  │ HomeView    │ │ SearchView  │ │ DuelWorkspace                │ │ Assistant │  │
│  │ - Enter Input│ │ - 1-char    │ │ [Active Queue]               │ │ - Threads │  │
│  │ - 6 Poster  │ │   Debounce  │ │   | [Large 2-Poster Arena]   │ │ - Facts vs│  │
│  │   AI Picks  │ │ - Discovery │ │   | [Live Leaderboard]       │ │   AI Note │  │
│  └──────┬──────┘ └──────┬──────┘ └──────────────┬───────────────┘ └─────┬─────┘  │
│         └───────────────┴───────────────────────┴───────────────────────┘        │
│    Domain Query Keys (Optimistic Mutations + Mutation Invalidation Matrix)       │
│  movieMetadata(id,lang) · userMovieState · userLists · duelRanking · profile     │
└─────────────────────────────────────────┬────────────────────────────────────────┘
                                          │ HTTPS + Firebase Auth Bearer JWT
┌─────────────────────────────────────────▼────────────────────────────────────────┐
│                 EXPRESS API · MOVIE RESEARCH · TRANSLATION CACHE                 │
├─────────────────────────────┬──────────────────────────┬─────────────────────────┤
│ Multi-Provider Aggregator   │ AI & Research Engine     │ Cloud SQL PostgreSQL    │
│ - TMDB (no watch/providers) │ - Entity Resolver        │ (Drizzle ORM + Tx)      │
│ - OMDb / Cinemeta / IMDb    │ - Research Pipeline:     │ - users & profile       │
│ - Wikidata / Wikipedia      │   Credits, Awards,       │ - movie_user_states     │
│ - Budget / Box Office Roles │   Financials, Ratings    │ - custom_lists/items    │
│ - Award & Crew Localizer    │ - Hybrid 6-Pick Scorer   │ - duel_sessions/events  │
│ - Versioned Cache (id+lang+ │ - Spoiler-Free Default   │ - assistant_chats/msgs  │
│   sourceVer+transVer)       │ - Server-Only Gemini     │ - localized_movie_cache │
└─────────────────────────────┴──────────────────────────┴─────────────────────────┘
```

### Logical Data Model & Persistence Invariants

- **Global Movie Entities (`Movie`, `MovieMetadata`, `MovieTranslation`)**: Cached independently of user interactions with source URLs, confidence/estimate flags, timestamps, responsive TMDB artwork tiers (`thumb`, `card`, `detail`, `full`), and explicit `translationVersion` + `sourceVersion` invalidation keys.
- **User Movie Relationships (`UserMovieState`, `PersonalRating`, `ViewingHistory`)**: Stored per `(userId, movieId)` with transactional backend validation (personal rating requires/promotes `watched`; unmarking `watched` prompts confirmation and preserves historical score unless explicitly cleared).
- **Lists & Duel (`MovieList`, `MovieListItem`, `DuelSession`, `DuelDecision`, `DuelRanking`)**: Independent per-list membership (`position` unique per list), pairwise decision ledger (updates existing pair comparisons instead of duplicating), and authoritative `rankOrder` from which `winnerMovieId = rankOrder[0] ?? null` is always derived.
- **Assistant & Personalization (`AssistantConversation`, `AssistantMessage`, `RecommendationHistory`)**: Per-user persisted threads with summary compaction for long conversations and versioned taste signals driving both hybrid 6-pick Home recommendations and grounded movie research.

### Comprehensive Verification & Browser Matrix

1. **Automated Unit & Integration Tests**: Rating persistence after list removal and unwatch confirmation; Duel swipe + manual reorder Winner derivation + undo + page refresh; zero watch-availability requests; incomplete-translation fallback invariants; and grounded Assistant research payloads.
2. **Request-Count Instrumentation**: Verify detail modal actions (rate, like, add to list, remove from list, close modal) trigger **zero** redundant TMDB/OMDb/credits/images/financial fetches.
3. **Browser & Responsive Inspection**: Playwright/headless inspection across both Dark and Light themes in both English and Uzbek at `1920×1080`, `1440×900`, `1366×768`, `1280×800`, `768×1024`, and `390×844` verifying poster ratios, image viewer UX, zero horizontal overflow, legible iconography, zero mixed-language strings, plus lint, typecheck, and production Vite/Node build.
